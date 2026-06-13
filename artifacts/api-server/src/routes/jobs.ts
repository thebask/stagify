import { Router, type IRouter, type Request, type Response } from "express";
import { eq, desc, and, inArray, isNull, isNotNull, sql } from "drizzle-orm";
import { db, jobs, photos } from "@workspace/db";
import { CreateJobBody, UpdateJobBody, AddJobPhotoBody, ApprovePhotoBody, UpdatePhotoBody, RestorePhotoPreviewBody, DeletePhotoPreviewVersionBody } from "@workspace/api-zod";
import { ObjectStorageService } from "../lib/objectStorage";
import {
  downloadObjectToTemp,
  fileToDataUrl,
  improveUserNotes,
  FileTooLargeError,
  ImageDimensionsError,
} from "../lib/staging";
import {
  refundCredit,
  refundCredits,
  InsufficientCreditsError,
  PhotoClaimRaceError,
  chargeAndClaimPhoto,
  refundAndResetPhoto,
} from "../lib/credits";
import {
  HD_CREDIT_COST,
  ULTRA_CREDIT_COST,
  isPhotoCancelled,
  processPhotoPreview,
  processPhotoHd,
  processPhotoUltra,
  runWithConcurrency,
} from "../lib/photoPipeline";
import { sendJobReadyEmail } from "../lib/email";
import { ensureUserHasExamplesJob } from "../lib/examples";
import { generationRateLimit } from "../middlewares/rateLimit";

async function maybeNotifyJobReady(
  jobId: number,
  status: "previews_ready" | "finals_ready",
  userEmail: string | null | undefined,
  baseUrl: string,
) {
  if (!userEmail) return;
  try {
    const [j] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
    if (!j) return;
    const list = await db
      .select()
      .from(photos)
      .where(and(eq(photos.jobId, jobId), isNull(photos.archivedAt)));
    const count =
      status === "previews_ready"
        ? list.filter((p) => p.status === "preview_ready" || p.status === "final_ready").length
        : list.filter((p) => p.status === "final_ready").length;
    if (count === 0) return;
    await sendJobReadyEmail({
      to: userEmail,
      jobName: j.name,
      photoCount: count,
      jobUrl: `${baseUrl}/stagify/app/jobs/${jobId}`,
      kind: status === "previews_ready" ? "previews" : "finals",
    });
  } catch {
    // best-effort; never block the pipeline
  }
}

function getBaseUrl(req: Request): string {
  const proto =
    (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0] ||
    req.protocol ||
    "https";
  const host = req.get("host");
  return `${proto}://${host}`;
}

const router: IRouter = Router();
const storage = new ObjectStorageService();

async function loadOwnedJob(id: number, userId: string) {
  const [job] = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.id, id), eq(jobs.userId, userId)))
    .limit(1);
  return job ?? null;
}

async function loadJobWithPhotos(id: number, userId: string) {
  const job = await loadOwnedJob(id, userId);
  if (!job) return null;
  // Archived photos are hidden from the working view; they are only returned
  // by GET /jobs/:id/archived.
  const list = await db
    .select()
    .from(photos)
    .where(and(eq(photos.jobId, id), isNull(photos.archivedAt)))
    .orderBy(photos.id);
  return { ...job, photos: list };
}

async function loadOwnedPhoto(id: number, userId: string) {
  const [row] = await db
    .select({ photo: photos, job: jobs })
    .from(photos)
    .innerJoin(jobs, eq(jobs.id, photos.jobId))
    .where(and(eq(photos.id, id), eq(jobs.userId, userId)))
    .limit(1);
  return row ?? null;
}

router.get("/jobs", async (req, res) => {
  // Lazy-seed: first authenticated load of the project list duplicates
  // the admin-curated Examples gallery into a personal project. No-op
  // after the first call (idempotent via users.examplesSeededAt).
  await ensureUserHasExamplesJob(req.userId!);
  const rows = await db
    .select({
      job: jobs,
      processingPhotoCount: sql<number>`COALESCE(SUM(CASE WHEN ${photos.status} IN ('analyzing','finalizing') THEN 1 ELSE 0 END), 0)::int`,
      approvedPhotoCount: sql<number>`COALESCE(SUM(CASE WHEN ${photos.approved} = 1 THEN 1 ELSE 0 END), 0)::int`,
    })
    .from(jobs)
    .leftJoin(photos, eq(photos.jobId, jobs.id))
    .where(eq(jobs.userId, req.userId!))
    .groupBy(jobs.id)
    .orderBy(desc(jobs.createdAt));
  res.json(
    rows.map((r) => ({
      ...r.job,
      processingPhotoCount: r.processingPhotoCount,
      approvedPhotoCount: r.approvedPhotoCount,
    })),
  );
});

router.post("/jobs", async (req: Request, res: Response) => {
  const parsed = CreateJobBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body" });
    return;
  }
  const [created] = await db
    .insert(jobs)
    .values({
      userId: req.userId!,
      name: parsed.data.name,
      status: "draft",
      photoCount: 0,
    })
    .returning();
  res.status(201).json(created);
});

router.get("/jobs/:id", async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const job = await loadJobWithPhotos(id, req.userId!);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.json(job);
});

router.patch("/jobs/:id", async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const parsed = UpdateJobBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body" });
    return;
  }
  const job = await loadOwnedJob(id, req.userId!);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const patch: { name?: string; updatedAt: Date } = { updatedAt: new Date() };
  if (typeof parsed.data.name === "string") {
    const trimmed = parsed.data.name.trim();
    if (!trimmed) {
      res.status(400).json({ error: "Name cannot be empty" });
      return;
    }
    patch.name = trimmed.slice(0, 200);
  }
  const [updated] = await db.update(jobs).set(patch).where(eq(jobs.id, id)).returning();
  res.status(200).json(updated);
});

router.delete("/jobs/:id", async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const job = await loadOwnedJob(id, req.userId!);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  await db.delete(jobs).where(eq(jobs.id, id));
  res.status(204).end();
});

router.post("/jobs/:id/photos", async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const parsed = AddJobPhotoBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body" });
    return;
  }
  const job = await loadOwnedJob(id, req.userId!);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (job.status === "analyzing" || job.status === "finalizing") {
    res.status(409).json({ error: "Job is currently processing" });
    return;
  }
  const normalized = storage.normalizeObjectEntityPath(parsed.data.originalPath);
  // Bind-on-upload ownership check: the upload URL endpoint embeds the
  // uploader's userId in the path (/objects/uploads/<userId>/<objectId>).
  // Reject any path that isn't prefixed with the current user — otherwise
  // an attacker who knows another user's object path could attach it to
  // their own job and then read it via /storage/objects/*.
  const expectedPrefix = `/objects/uploads/${req.userId!}/`;
  if (!normalized.startsWith(expectedPrefix)) {
    res.status(403).json({ error: "Object not owned by caller" });
    return;
  }

  // Server-side re-validation of the stored object. Because the signed upload
  // URL is not bound to a declared size or MIME type, an attacker could upload
  // an oversized blob or a non-image file after obtaining the URL and then
  // attach it here. We check both GCS metadata AND magic bytes before inserting
  // the photo row so that such objects never enter the processing pipeline.
  const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB — same limit as the UI
  const ALLOWED_UPLOAD_TYPES = new Set([
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
    "image/tiff",
  ]);
  try {
    const objectFile = await storage.getObjectEntityFile(normalized);
    const [objectMeta] = await objectFile.getMetadata();
    const storedSize = Number(objectMeta.size ?? 0);
    const storedType = ((objectMeta.contentType as string | undefined) ?? "").toLowerCase();
    if (storedSize > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: "Uploaded file exceeds the 25 MB limit" });
      return;
    }
    if (!ALLOWED_UPLOAD_TYPES.has(storedType)) {
      res.status(400).json({ error: "Uploaded file is not a supported image type" });
      return;
    }
    // Magic-byte verification: read the first 16 bytes from the actual stored
    // object and confirm the binary signature matches a known image format.
    // This catches files whose MIME metadata was spoofed (e.g. a PDF or
    // executable uploaded with contentType "image/jpeg") before they can
    // reach Sharp, the AI image-edit pipeline, or disk storage at scale.
    const header = await storage.readObjectMagicBytes(normalized, 16);
    if (!isKnownImageMagicBytes(header)) {
      res.status(400).json({ error: "Uploaded file does not appear to be a valid image" });
      return;
    }
  } catch {
    res.status(400).json({ error: "Could not verify uploaded object" });
    return;
  }

  const userNotes =
    typeof parsed.data.userNotes === "string"
      ? parsed.data.userNotes.trim().slice(0, 1000) || null
      : null;
  const [created] = await db
    .insert(photos)
    .values({
      jobId: id,
      originalPath: normalized,
      originalName: parsed.data.originalName,
      status: "uploaded",
      userNotes,
    })
    .returning();
  const count = (
    await db
      .select()
      .from(photos)
      .where(and(eq(photos.jobId, id), isNull(photos.archivedAt)))
  ).length;
  await db
    .update(jobs)
    .set({ photoCount: count, updatedAt: new Date() })
    .where(eq(jobs.id, id));
  res.status(201).json(created);
});

/**
 * Check the first bytes of a stored object against known image magic bytes.
 * Supported: JPEG, PNG, WebP, HEIC/HEIF, TIFF (LE and BE).
 * We do NOT rely on the GCS contentType header here — this is an independent
 * verification of the binary content so that spoofed MIME metadata cannot slip
 * a non-image file into the processing pipeline.
 */
function isKnownImageMagicBytes(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf.length >= 8 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return true;
  // WebP: "RIFF" at 0–3 and "WEBP" at 8–11
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf.length >= 12 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return true;
  // HEIC / HEIF: "ftyp" at bytes 4–7 (ISO base media file) + brand allowlist
  // at bytes 8–11. The "ftyp" box is present in many ISO-BMFF containers
  // (MP4, MOV, etc.) so we further require the major brand to be one of the
  // known HEIC/HEIF variants. Without this, MP4/MOV files with spoofed
  // image/heic MIME metadata would pass the check.
  if (
    buf.length >= 12 &&
    buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70
  ) {
    const brand = buf.slice(8, 12).toString("ascii");
    if (["heic", "heix", "hevc", "hevx", "heif", "mif1", "msf1", "miaf"].includes(brand)) {
      return true;
    }
  }
  // TIFF LE: II 2A 00 | TIFF BE: MM 00 2A
  if (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) return true;
  if (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a) return true;
  return false;
}

function parseId(raw: string | string[] | undefined): number | null {
  const s = Array.isArray(raw) ? raw[0] : raw;
  if (typeof s !== "string") return null;
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function finalizeJobStatusAfterError(jobId: number) {
  await db
    .update(jobs)
    .set({ status: "error", updatedAt: new Date() })
    .where(eq(jobs.id, jobId));
}

router.post("/jobs/:id/cancel", async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const job = await loadOwnedJob(id, req.userId!);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const wasFinalizing = job.status === "finalizing";
  if (job.status !== "analyzing" && job.status !== "finalizing") {
    res.status(409).json({ error: "Job is not currently processing" });
    return;
  }
  const list = await db
    .select()
    .from(photos)
    .where(and(eq(photos.jobId, id), isNull(photos.archivedAt)));
  const hasFinals = list.some((p) => p.status === "final_ready");
  const hasPreviews = list.some(
    (p) => p.status === "preview_ready" || p.status === "final_ready",
  );
  let nextStatus: "finals_ready" | "previews_ready" | "error";
  if (wasFinalizing && hasFinals) nextStatus = "finals_ready";
  else if (hasPreviews) nextStatus = "previews_ready";
  else nextStatus = "error";
  await db
    .update(jobs)
    .set({ status: nextStatus, updatedAt: new Date() })
    .where(eq(jobs.id, id));
  for (const p of list) {
    if (p.status === "analyzing" || p.status === "finalizing") {
      await db
        .update(photos)
        .set({
          status: "error",
          errorMessage: "Staging canceled by user",
          updatedAt: new Date(),
        })
        .where(eq(photos.id, p.id));
    }
  }
  const result = await loadJobWithPhotos(id, req.userId!);
  res.json(result);
});

router.post("/jobs/:id/generate-previews", generationRateLimit, async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const userId = req.userId!;
  const job = await loadOwnedJob(id, userId);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (job.status === "analyzing" || job.status === "finalizing") {
    res.status(409).json({ error: "Job already processing" });
    return;
  }
  const list = await db
    .select()
    .from(photos)
    .where(and(eq(photos.jobId, id), isNull(photos.archivedAt)));
  if (list.length === 0) {
    res.status(400).json({ error: "No photos in job" });
    return;
  }
  const targets = list.filter(
    (p) => p.status === "uploaded" || p.status === "error",
  );
  if (targets.length === 0) {
    res.status(400).json({ error: "No photos to process" });
    return;
  }

  // Atomic job claim: flip status="analyzing" only if NOT already processing.
  // This is the gate that prevents a double-click / two-tabs race from
  // double-charging the user. Charging happens AFTER the claim wins.
  const previousStatus = job.status;
  const claimedJob = await db
    .update(jobs)
    .set({ status: "analyzing", updatedAt: new Date() })
    .where(
      sql`${jobs.id} = ${id} AND ${jobs.userId} = ${userId} AND ${jobs.status} NOT IN ('analyzing','finalizing')`,
    )
    .returning({ id: jobs.id });
  if (claimedJob.length === 0) {
    res.status(409).json({ error: "Job already processing" });
    return;
  }

  // Charge + flip-to-analyzing in a single transaction per photo. This closes
  // the crash window where the user was charged but the photo was never
  // transitioned to 'analyzing' — boot/sweep recovery only refunds photos in
  // analyzing/finalizing, so a crash here would silently swallow the credit.
  // Per-batch attempt token so rollback idempotency keys are unique across
  // independent batch-abort events for the same photo (a static per-photo key
  // would dedupe a second legitimate refund via the unique index).
  const attemptToken = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const claimed: number[] = [];
  try {
    for (const p of targets) {
      await chargeAndClaimPhoto({
        userId,
        amount: 1,
        reason: `preview:${p.id}`,
        photoId: p.id,
        nextStatus: "analyzing",
        claimWhereStatuses: ["uploaded", "error"],
        // Always set processingTier explicitly so a leftover "preview_free"
        // from a prior failed free regen can't bleed into this paid attempt
        // and cause the failure path to skip a legitimate refund.
        // Bump the attempt counter inside the same tx as the claim.
        extraSet: {
          processingTier: "preview",
          previewAttemptCount: (p.previewAttemptCount ?? 0) + 1,
        },
        extraWhereSql: sql`${photos.archivedAt} IS NULL`,
      });
      claimed.push(p.id);
    }
  } catch (err) {
    // Refund + reset each photo we already flipped. Boot/sweep recovery
    // would also catch them, but resetting here is immediate and avoids
    // leaving the user staring at "Waiting…" cards for 10 minutes.
    for (const photoId of claimed) {
      await refundAndResetPhoto({
        userId,
        amount: 1,
        reason: `refund_charge_failed:preview:${photoId}`,
        idempotencyKey: `refund_charge_failed:preview:${photoId}:${attemptToken}`,
        photoId,
        fromStatuses: ["analyzing"],
        toStatus: "error",
        errorMessage: "Batch aborted",
      });
    }
    await db
      .update(jobs)
      .set({ status: previousStatus, updatedAt: new Date() })
      .where(eq(jobs.id, id));
    if (err instanceof InsufficientCreditsError) {
      res.status(402).json({ error: "Insufficient credits" });
      return;
    }
    throw err;
  }

  const userEmail = req.userEmail;
  const baseUrl = getBaseUrl(req);
  void (async () => {
    try {
      // Process up to 3 photos in parallel. The AI integrations proxy can
      // handle small bursts; 3 is a conservative cap that still cuts a
      // 30-photo job from ~15 min down to ~5 min.
      await runWithConcurrency(targets, 3, (p) =>
        processPhotoPreview(p.id, userId),
      );
      const refreshed = await db
        .select()
        .from(photos)
        .where(and(eq(photos.jobId, id), isNull(photos.archivedAt)));
      const anyReady = refreshed.some(
        (p) => p.status === "preview_ready" || p.status === "final_ready",
      );
      const next = anyReady ? "previews_ready" : "error";
      await db
        .update(jobs)
        .set({ status: next, updatedAt: new Date() })
        .where(eq(jobs.id, id));
      if (next === "previews_ready") {
        await maybeNotifyJobReady(id, "previews_ready", userEmail, baseUrl);
      }
    } catch (err) {
      req.log.error({ err }, "Preview batch failed");
      await finalizeJobStatusAfterError(id).catch(() => undefined);
    }
  })();

  const refreshed = await loadJobWithPhotos(id, userId);
  res.json(refreshed);
});

router.post("/jobs/:id/generate-finals", generationRateLimit, async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const userId = req.userId!;
  const job = await loadOwnedJob(id, userId);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (job.status === "analyzing" || job.status === "finalizing") {
    res.status(409).json({ error: "Job already processing" });
    return;
  }
  const list = await db
    .select()
    .from(photos)
    .where(and(eq(photos.jobId, id), isNull(photos.archivedAt)));
  // Require previewPath: processPhotoHd early-returns without it, which would
  // strand a charged photo until the stuck-job sweep refunds it. Filter here so
  // charge/claim only happens for photos the worker can actually process.
  const targets = list.filter(
    (p) => p.approved === 1 && p.prompt && p.previewPath && !p.finalPath,
  );
  if (targets.length === 0) {
    res.status(400).json({ error: "No approved photos to finalize" });
    return;
  }

  // Atomic job claim before charging — prevents double-click double-charge.
  const previousStatus = job.status;
  const claimedJob = await db
    .update(jobs)
    .set({ status: "finalizing", updatedAt: new Date() })
    .where(
      sql`${jobs.id} = ${id} AND ${jobs.userId} = ${userId} AND ${jobs.status} NOT IN ('analyzing','finalizing')`,
    )
    .returning({ id: jobs.id });
  if (claimedJob.length === 0) {
    res.status(409).json({ error: "Job already processing" });
    return;
  }

  // Charge + flip-to-finalizing per photo in a single transaction (see the
  // preview batch above for the rationale).
  const finalAttemptToken = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const chargedFinal: number[] = [];
  try {
    for (const p of targets) {
      await chargeAndClaimPhoto({
        userId,
        amount: HD_CREDIT_COST,
        reason: `hd:${p.id}`,
        photoId: p.id,
        nextStatus: "finalizing",
        claimWhereStatuses: ["preview_ready", "error"],
        extraSet: { processingTier: "hd" },
        extraWhereSql: sql`${photos.archivedAt} IS NULL`,
      });
      chargedFinal.push(p.id);
    }
  } catch (err) {
    for (const photoId of chargedFinal) {
      await refundAndResetPhoto({
        userId,
        amount: HD_CREDIT_COST,
        reason: `refund_hd_charge_failed:${photoId}`,
        idempotencyKey: `refund_hd_charge_failed:${photoId}:${finalAttemptToken}`,
        photoId,
        fromStatuses: ["finalizing"],
        toStatus: "preview_ready",
        errorMessage: "Batch aborted",
      });
    }
    await db
      .update(jobs)
      .set({ status: previousStatus, updatedAt: new Date() })
      .where(eq(jobs.id, id));
    if (err instanceof InsufficientCreditsError) {
      res.status(402).json({ error: "Insufficient credits" });
      return;
    }
    throw err;
  }
  const userEmail = req.userEmail;
  const baseUrl = getBaseUrl(req);
  void (async () => {
    try {
      // Parallel pool, same cap as previews.
      await runWithConcurrency(targets, 3, (p) =>
        processPhotoHd(p.id, userId),
      );
      const refreshed = await db
        .select()
        .from(photos)
        .where(and(eq(photos.jobId, id), isNull(photos.archivedAt)));
      const finalsCount = refreshed.filter((p) => p.status === "final_ready").length;
      const previewsCount = refreshed.filter((p) => p.status === "preview_ready").length;
      // Failing a batch must never erase valid state. If any photo still has
      // a HD (final_ready), the job is finals_ready. If none have HD but some
      // have approved/usable previews, fall back to previews_ready (users
      // have already been refunded per-photo on failure). Only mark "error"
      // when nothing usable remains.
      const next: "finals_ready" | "previews_ready" | "error" =
        finalsCount > 0 ? "finals_ready" : previewsCount > 0 ? "previews_ready" : "error";
      await db
        .update(jobs)
        .set({ status: next, updatedAt: new Date() })
        .where(eq(jobs.id, id));
      if (next === "finals_ready") {
        await maybeNotifyJobReady(id, "finals_ready", userEmail, baseUrl);
      }
    } catch (err) {
      req.log.error({ err }, "Final batch failed");
      await finalizeJobStatusAfterError(id).catch(() => undefined);
    }
  })();
  const refreshed = await loadJobWithPhotos(id, userId);
  res.json(refreshed);
});

// Batch: generate Ultra renders for every approved photo in the job that
// doesn't already have one. Costs ULTRA_CREDIT_COST per photo.
router.post("/jobs/:id/generate-ultras", generationRateLimit, async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const userId = req.userId!;
  const job = await loadOwnedJob(id, userId);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (job.status === "analyzing" || job.status === "finalizing") {
    res.status(409).json({ error: "Job already processing" });
    return;
  }
  const list = await db
    .select()
    .from(photos)
    .where(and(eq(photos.jobId, id), isNull(photos.archivedAt)));
  // Ultra requires an approved staging ref (preview at minimum). HD is
  // preferred but optional.
  const targets = list.filter(
    (p) => p.approved === 1 && p.previewPath && !p.ultraPath,
  );
  if (targets.length === 0) {
    res.status(400).json({ error: "No approved photos eligible for Ultra" });
    return;
  }

  const previousStatus = job.status;
  const claimedJob = await db
    .update(jobs)
    .set({ status: "finalizing", updatedAt: new Date() })
    .where(
      sql`${jobs.id} = ${id} AND ${jobs.userId} = ${userId} AND ${jobs.status} NOT IN ('analyzing','finalizing')`,
    )
    .returning({ id: jobs.id });
  if (claimedJob.length === 0) {
    res.status(409).json({ error: "Job already processing" });
    return;
  }

  const ultraAttemptToken = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  // Remember each photo's prior logical state so a rollback restores it
  // correctly: HD-backed photos must go back to final_ready, preview-only
  // photos to preview_ready. Without this, Ultra failure would regress a
  // user's already-approved HD render to "preview_ready".
  const chargedUltra: Array<{ id: number; priorStatus: "final_ready" | "preview_ready" }> = [];
  try {
    for (const p of targets) {
      await chargeAndClaimPhoto({
        userId,
        amount: ULTRA_CREDIT_COST,
        reason: `ultra:${p.id}`,
        photoId: p.id,
        nextStatus: "finalizing",
        claimWhereStatuses: ["preview_ready", "final_ready", "error"],
        extraSet: { processingTier: "ultra" },
        extraWhereSql: sql`${photos.archivedAt} IS NULL`,
      });
      chargedUltra.push({
        id: p.id,
        priorStatus: p.finalPath ? "final_ready" : "preview_ready",
      });
    }
  } catch (err) {
    for (const entry of chargedUltra) {
      await refundAndResetPhoto({
        userId,
        amount: ULTRA_CREDIT_COST,
        reason: `refund_ultra_charge_failed:${entry.id}`,
        idempotencyKey: `refund_ultra_charge_failed:${entry.id}:${ultraAttemptToken}`,
        photoId: entry.id,
        fromStatuses: ["finalizing"],
        toStatus: entry.priorStatus,
        errorMessage: "Batch aborted",
      });
    }
    await db
      .update(jobs)
      .set({ status: previousStatus, updatedAt: new Date() })
      .where(eq(jobs.id, id));
    if (err instanceof InsufficientCreditsError) {
      res.status(402).json({ error: "Insufficient credits" });
      return;
    }
    throw err;
  }
  const userEmail = req.userEmail;
  const baseUrl = getBaseUrl(req);
  void (async () => {
    try {
      await runWithConcurrency(targets, 3, (p) =>
        processPhotoUltra(p.id, userId),
      );
      const refreshed = await db
        .select()
        .from(photos)
        .where(and(eq(photos.jobId, id), isNull(photos.archivedAt)));
      const finalsCount = refreshed.filter((p) => p.status === "final_ready").length;
      const previewsCount = refreshed.filter((p) => p.status === "preview_ready").length;
      // Failing a batch must never erase valid state. If any photo still has
      // a HD (final_ready), the job is finals_ready. If none have HD but some
      // have approved/usable previews, fall back to previews_ready (users
      // have already been refunded per-photo on failure). Only mark "error"
      // when nothing usable remains.
      const next: "finals_ready" | "previews_ready" | "error" =
        finalsCount > 0 ? "finals_ready" : previewsCount > 0 ? "previews_ready" : "error";
      await db
        .update(jobs)
        .set({ status: next, updatedAt: new Date() })
        .where(eq(jobs.id, id));
      if (next === "finals_ready") {
        await maybeNotifyJobReady(id, "finals_ready", userEmail, baseUrl);
      }
    } catch (err) {
      req.log.error({ err }, "Ultra batch failed");
      await finalizeJobStatusAfterError(id).catch(() => undefined);
    }
  })();
  const refreshed = await loadJobWithPhotos(id, userId);
  res.json(refreshed);
});

router.delete("/photos/:id", async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const owned = await loadOwnedPhoto(id, req.userId!);
  if (!owned) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const { photo, job } = owned;
  if (job.status === "analyzing" || job.status === "finalizing") {
    res.status(409).json({ error: "Job is currently processing" });
    return;
  }
  await db.delete(photos).where(eq(photos.id, id));
  const remaining = await db
    .select()
    .from(photos)
    .where(and(eq(photos.jobId, photo.jobId), isNull(photos.archivedAt)));
  await db
    .update(jobs)
    .set({ photoCount: remaining.length, updatedAt: new Date() })
    .where(eq(jobs.id, photo.jobId));
  res.status(204).end();
});

// Recompute jobs.photoCount as the number of active (non-archived) photos.
async function syncActivePhotoCount(jobId: number) {
  const active = await db
    .select()
    .from(photos)
    .where(and(eq(photos.jobId, jobId), isNull(photos.archivedAt)));
  await db
    .update(jobs)
    .set({ photoCount: active.length, updatedAt: new Date() })
    .where(eq(jobs.id, jobId));
}

// Archive a photo: hide it from the working view and skip it in all batch
// operations. The bytes are never deleted; the user can restore it later.
router.post("/photos/:id/archive", async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const owned = await loadOwnedPhoto(id, req.userId!);
  if (!owned) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const { photo } = owned;
  // Archiving is allowed even while OTHER photos in the same job are being
  // generated (batch in progress). We only refuse to archive a photo that is
  // ITSELF mid-pipeline — otherwise the running worker would keep processing an
  // archived (and uncancellable) photo. Safety against the batch-claim race is
  // guaranteed by the atomic CAS below plus the `archivedAt IS NULL` condition
  // on every credit-charging claim site, which make archive and claim mutually
  // exclusive at the row level.
  if (photo.status === "analyzing" || photo.status === "finalizing") {
    res.status(409).json({ error: "Photo is currently being generated" });
    return;
  }
  if (!photo.archivedAt) {
    // Atomic CAS: only archive if the photo is still NOT mid-pipeline. This
    // closes the TOCTOU window where a concurrent per-photo generation claims
    // the photo (status -> analyzing/finalizing) between the read above and
    // this write.
    const claimed = await db
      .update(photos)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(
        sql`${photos.id} = ${id} AND ${photos.archivedAt} IS NULL AND ${photos.status} NOT IN ('analyzing','finalizing')`,
      )
      .returning({ id: photos.id });
    if (claimed.length === 0) {
      res.status(409).json({ error: "Photo is currently being generated" });
      return;
    }
    await syncActivePhotoCount(photo.jobId);
  }
  const refreshed = await loadJobWithPhotos(photo.jobId, req.userId!);
  res.json(refreshed);
});

// Restore an archived photo back into the working view.
router.post("/photos/:id/unarchive", async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const owned = await loadOwnedPhoto(id, req.userId!);
  if (!owned) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const { photo } = owned;
  // Restoring a photo never collides with an in-flight batch: a batch's target
  // list is read at start, so an unarchived photo is simply not part of any
  // running batch. No job-level guard needed.
  if (photo.archivedAt) {
    await db
      .update(photos)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(eq(photos.id, id));
    await syncActivePhotoCount(photo.jobId);
  }
  const refreshed = await loadJobWithPhotos(photo.jobId, req.userId!);
  res.json(refreshed);
});

// List the archived photos for a job (most-recently archived first).
router.get("/jobs/:id/archived", async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const job = await loadOwnedJob(id, req.userId!);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const list = await db
    .select()
    .from(photos)
    .where(and(eq(photos.jobId, id), isNotNull(photos.archivedAt)))
    .orderBy(desc(photos.archivedAt));
  res.json(list);
});

router.patch("/photos/:id", async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = UpdatePhotoBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body" });
    return;
  }
  const owned = await loadOwnedPhoto(id, req.userId!);
  if (!owned) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const { job } = owned;
  if (job.status === "analyzing" || job.status === "finalizing") {
    res.status(409).json({ error: "Job is currently processing" });
    return;
  }
  const next =
    typeof parsed.data.userNotes === "string"
      ? parsed.data.userNotes.trim().slice(0, 1000) || null
      : null;
  const [updated] = await db
    .update(photos)
    .set({ userNotes: next, updatedAt: new Date() })
    .where(eq(photos.id, id))
    .returning();
  res.json(updated);
});

router.post("/photos/:id/improve-notes", async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const owned = await loadOwnedPhoto(id, req.userId!);
  if (!owned) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const { photo } = owned;
  const draft = typeof req.body?.draft === "string" ? req.body.draft : (photo.userNotes ?? "");
  const storage = new ObjectStorageService();
  let downloaded: Awaited<ReturnType<typeof downloadObjectToTemp>> | null = null;
  try {
    downloaded = await downloadObjectToTemp(storage, photo.originalPath);
    const dataUrl = await fileToDataUrl(downloaded.filePath, downloaded.contentType);
    const improved = await improveUserNotes(dataUrl, draft);
    res.json({ improved });
  } catch (err) {
    if (err instanceof FileTooLargeError || err instanceof ImageDimensionsError) {
      res.status(400).json({ error: (err as Error).message });
      return;
    }
    req.log.error({ err, photoId: id }, "improve-notes failed");
    res.status(500).json({ error: "Could not improve the note" });
  } finally {
    downloaded?.cleanup();
  }
});

router.post("/photos/:id/approve", async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const parsed = ApprovePhotoBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body" });
    return;
  }
  const owned = await loadOwnedPhoto(id, req.userId!);
  if (!owned) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const [updated] = await db
    .update(photos)
    .set({ approved: parsed.data.approved ? 1 : 0, updatedAt: new Date() })
    .where(eq(photos.id, id))
    .returning();
  res.json(updated);
});

router.post(
  "/photos/:id/regenerate-preview",
  generationRateLimit,
  async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const userId = req.userId!;
    // Optional body flag: render this preview to look like an authentic iPhone
    // photo instead of the editorial finish. Sticky per-photo once set.
    const iphoneStyle =
      typeof req.body?.iphoneStyle === "boolean" ? req.body.iphoneStyle : undefined;
    const owned = await loadOwnedPhoto(id, userId);
    if (!owned) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const { photo: p, job: parentJob } = owned;
    if (p.status === "analyzing" || p.status === "finalizing") {
      res.status(409).json({ error: "Photo is already being generated" });
      return;
    }
    if (parentJob.status === "analyzing" || parentJob.status === "finalizing") {
      res.status(409).json({ error: "Job is currently processing" });
      return;
    }
    if (p.archivedAt) {
      res.status(409).json({ error: "Photo is archived; restore it first" });
      return;
    }

    // Charge + atomic claim in a single transaction. If another request
    // already claimed the photo, the whole tx rolls back — no charge.
    const history = Array.isArray(p.previousPreviews) ? p.previousPreviews : [];
    const nextHistory = p.previewPath
      ? [...history, p.previewPath].slice(-10)
      : history;
    // "5 attempts per credit" rule, based on the monotonic
    // previewAttemptCount (NOT previousPreviews.length, which is capped at
    // 10 entries and editable via /photos/:id/delete-preview-version — both
    // of which would let a user bypass charges).
    //
    // After this regen, the photo will be on attempt #N = prevCount + 1.
    // Charge when (N - 1) % 5 === 0, i.e. prevCount % 5 === 0.
    // Cadence: initial preview = attempt 1 (charged), regens 2–5 free,
    // regen 6 charged, regens 7–10 free, etc.
    const prevAttemptCount = p.previewAttemptCount ?? 0;
    const shouldCharge = prevAttemptCount % 5 === 0;
    const amount = shouldCharge ? 1 : 0;
    try {
      await chargeAndClaimPhoto({
        userId,
        amount,
        reason: shouldCharge ? `regenerate:${id}` : `regenerate_free:${id}`,
        photoId: id,
        nextStatus: "analyzing",
        claimWhereStatuses: ["uploaded", "preview_ready", "final_ready", "error"],
        // processingTier flags the attempt so failure/recovery code knows
        // whether to refund anything: "preview_free" → refund 0,
        // "preview" → refund 1. Always set explicitly to clear any stale
        // value from a previous attempt.
        extraSet: {
          previousPreviews: nextHistory,
          processingTier: shouldCharge ? "preview" : "preview_free",
          previewAttemptCount: prevAttemptCount + 1,
          // Persist the iPhone-look choice only when the caller explicitly
          // sent it; otherwise keep whatever the photo already had (sticky).
          ...(iphoneStyle !== undefined
            ? { iphoneStyle: iphoneStyle ? 1 : 0 }
            : {}),
        },
        extraWhereSql: sql`${photos.archivedAt} IS NULL`,
      });
    } catch (err) {
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({ error: "Insufficient credits" });
        return;
      }
      if (err instanceof PhotoClaimRaceError) {
        res.status(409).json({ error: "Photo is already being generated" });
        return;
      }
      throw err;
    }
    // NOTE: do NOT flip jobs.status to "analyzing" here — this is a single-photo
    // regeneration, not a batch. Other photos in the same job must stay in
    // their previous state so the UI does not show "Waiting to start…" on them.
    // The job status is normalized at the end of the pipeline if needed.
    void (async () => {
      try {
        await processPhotoPreview(id, userId);
      } catch (err) {
        req.log.error({ err }, "Regenerate failed");
      } finally {
        const refreshed = await db
          .select()
          .from(photos)
          .where(and(eq(photos.jobId, p.jobId), isNull(photos.archivedAt)));
        const anyAnalyzing = refreshed.some(
          (ph) => ph.status === "analyzing" || ph.status === "uploaded",
        );
        if (!anyAnalyzing) {
          const anyReady = refreshed.some(
            (ph) => ph.status === "preview_ready" || ph.status === "final_ready",
          );
          await db
            .update(jobs)
            .set({
              status: anyReady ? "previews_ready" : "error",
              updatedAt: new Date(),
            })
            .where(eq(jobs.id, p.jobId));
        }
      }
    })();
    const [updated] = await db
      .select()
      .from(photos)
      .where(eq(photos.id, id))
      .limit(1);
    res.json(updated);
  },
);

router.post(
  "/photos/:id/generate-final",
  generationRateLimit,
  async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const owned = await loadOwnedPhoto(id, req.userId!);
    if (!owned) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const { photo: p, job: parentJob } = owned;
    if (p.status === "analyzing" || p.status === "finalizing") {
      res.status(409).json({ error: "Photo is already being generated" });
      return;
    }
    if (parentJob.status === "analyzing" || parentJob.status === "finalizing") {
      res.status(409).json({ error: "Job is currently processing" });
      return;
    }
    if (p.archivedAt) {
      res.status(409).json({ error: "Photo is archived; restore it first" });
      return;
    }
    if (p.approved !== 1 || !p.previewPath) {
      res
        .status(400)
        .json({ error: "Photo must be approved before generating the final" });
      return;
    }
    if (p.finalPath) {
      res.status(400).json({ error: "Final already generated" });
      return;
    }

    const userId = req.userId!;
    try {
      await chargeAndClaimPhoto({
        userId,
        amount: HD_CREDIT_COST,
        reason: `hd:${id}`,
        photoId: id,
        nextStatus: "finalizing",
        claimWhereStatuses: ["preview_ready", "error"],
        extraSet: { processingTier: "hd" },
        extraWhereSql: sql`${photos.finalPath} IS NULL AND ${photos.archivedAt} IS NULL`,
      });
    } catch (err) {
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({ error: "Insufficient credits" });
        return;
      }
      if (err instanceof PhotoClaimRaceError) {
        res.status(409).json({ error: "Photo is already being generated" });
        return;
      }
      throw err;
    }
    // NOTE: do NOT flip jobs.status to "finalizing" here — this is a single-photo
    // HD render, not a batch. Other photos in the same job must stay in their
    // previous state so the UI does not show "Waiting to start…" on them.
    // The job status is normalized at the end of the pipeline if needed.
    void (async () => {
      try {
        await processPhotoHd(id, userId);
      } catch (err) {
        req.log.error({ err }, "Per-photo HD failed");
      } finally {
        const refreshed = await db
          .select()
          .from(photos)
          .where(and(eq(photos.jobId, p.jobId), isNull(photos.archivedAt)));
        const stillProcessing = refreshed.some(
          (ph) => ph.status === "finalizing" || ph.status === "analyzing",
        );
        if (!stillProcessing) {
          const finalsCount = refreshed.filter(
            (ph) => ph.status === "final_ready",
          ).length;
          await db
            .update(jobs)
            .set({
              status: finalsCount > 0 ? "finals_ready" : "previews_ready",
              updatedAt: new Date(),
            })
            .where(eq(jobs.id, p.jobId));
        }
      }
    })();
    const [updated] = await db
      .select()
      .from(photos)
      .where(eq(photos.id, id))
      .limit(1);
    res.json(updated);
  },
);

router.post(
  "/photos/:id/generate-ultra",
  generationRateLimit,
  async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const owned = await loadOwnedPhoto(id, req.userId!);
    if (!owned) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const { photo: p, job: parentJob } = owned;
    if (p.status === "analyzing" || p.status === "finalizing") {
      res.status(409).json({ error: "Photo is already being generated" });
      return;
    }
    if (parentJob.status === "analyzing" || parentJob.status === "finalizing") {
      res.status(409).json({ error: "Job is currently processing" });
      return;
    }
    if (p.archivedAt) {
      res.status(409).json({ error: "Photo is archived; restore it first" });
      return;
    }
    if (p.approved !== 1 || !p.previewPath) {
      res
        .status(400)
        .json({ error: "Photo must be approved before generating Ultra" });
      return;
    }
    if (p.ultraPath) {
      res.status(400).json({ error: "Ultra already generated" });
      return;
    }

    const userId = req.userId!;
    try {
      await chargeAndClaimPhoto({
        userId,
        amount: ULTRA_CREDIT_COST,
        reason: `ultra:${id}`,
        photoId: id,
        nextStatus: "finalizing",
        claimWhereStatuses: ["preview_ready", "final_ready", "error"],
        extraSet: { processingTier: "ultra" },
        extraWhereSql: sql`${photos.ultraPath} IS NULL AND ${photos.archivedAt} IS NULL`,
      });
    } catch (err) {
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({ error: "Insufficient credits" });
        return;
      }
      if (err instanceof PhotoClaimRaceError) {
        res.status(409).json({ error: "Photo is already being generated" });
        return;
      }
      throw err;
    }
    void (async () => {
      try {
        await processPhotoUltra(id, userId);
      } catch (err) {
        req.log.error({ err }, "Per-photo Ultra failed");
      } finally {
        const refreshed = await db
          .select()
          .from(photos)
          .where(and(eq(photos.jobId, p.jobId), isNull(photos.archivedAt)));
        const stillProcessing = refreshed.some(
          (ph) => ph.status === "finalizing" || ph.status === "analyzing",
        );
        if (!stillProcessing) {
          const finalsCount = refreshed.filter(
            (ph) => ph.status === "final_ready",
          ).length;
          await db
            .update(jobs)
            .set({
              status: finalsCount > 0 ? "finals_ready" : "previews_ready",
              updatedAt: new Date(),
            })
            .where(eq(jobs.id, p.jobId));
        }
      }
    })();
    const [updated] = await db
      .select()
      .from(photos)
      .where(eq(photos.id, id))
      .limit(1);
    res.json(updated);
  },
);

router.post(
  "/photos/:id/generate-preview",
  generationRateLimit,
  async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const userId = req.userId!;
    const owned = await loadOwnedPhoto(id, userId);
    if (!owned) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const { photo: p, job: parentJob } = owned;
    if (p.status === "analyzing" || p.status === "finalizing") {
      res.status(409).json({ error: "Photo is already being generated" });
      return;
    }
    if (parentJob.status === "analyzing" || parentJob.status === "finalizing") {
      res.status(409).json({ error: "Job is currently processing" });
      return;
    }
    if (p.archivedAt) {
      res.status(409).json({ error: "Photo is archived; restore it first" });
      return;
    }
    if (p.status !== "uploaded" && p.status !== "error") {
      res.status(400).json({ error: "Photo already has a preview" });
      return;
    }

    try {
      await chargeAndClaimPhoto({
        userId,
        amount: 1,
        reason: `preview:${id}`,
        photoId: id,
        nextStatus: "analyzing",
        claimWhereStatuses: ["uploaded", "error"],
        // See batch /generate-previews above for the rationale on
        // explicitly resetting processingTier and bumping the counter.
        extraSet: {
          processingTier: "preview",
          previewAttemptCount: (p.previewAttemptCount ?? 0) + 1,
        },
        extraWhereSql: sql`${photos.archivedAt} IS NULL`,
      });
    } catch (err) {
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({ error: "Insufficient credits" });
        return;
      }
      if (err instanceof PhotoClaimRaceError) {
        res.status(409).json({ error: "Photo is already being generated" });
        return;
      }
      throw err;
    }
    // NOTE: do NOT flip jobs.status to "analyzing" here — this is a single-photo
    // analyze, not a batch. Other photos in the same job must stay in their
    // previous state so the UI does not show "Waiting to start…" on them.
    // The job status is normalized at the end of the pipeline if needed.

    void (async () => {
      try {
        await processPhotoPreview(id, userId);
      } catch (err) {
        req.log.error({ err }, "Per-photo preview failed");
      } finally {
        const refreshed = await db
          .select()
          .from(photos)
          .where(and(eq(photos.jobId, p.jobId), isNull(photos.archivedAt)));
        const stillProcessing = refreshed.some(
          (ph) => ph.status === "analyzing" || ph.status === "finalizing",
        );
        if (!stillProcessing) {
          const anyReady = refreshed.some(
            (ph) => ph.status === "preview_ready" || ph.status === "final_ready",
          );
          await db
            .update(jobs)
            .set({
              status: anyReady ? "previews_ready" : "error",
              updatedAt: new Date(),
            })
            .where(eq(jobs.id, p.jobId));
        }
      }
    })();

    const [updated] = await db
      .select()
      .from(photos)
      .where(eq(photos.id, id))
      .limit(1);
    res.json(updated);
  },
);

router.post(
  "/photos/:id/restore-preview",
  async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const parsed = RestorePhotoPreviewBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid body" });
      return;
    }
    const owned = await loadOwnedPhoto(id, req.userId!);
    if (!owned) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const { photo: p, job } = owned;
    if (job.status === "analyzing" || job.status === "finalizing") {
      res.status(409).json({ error: "Job is currently processing" });
      return;
    }
    const history = Array.isArray(p.previousPreviews) ? p.previousPreviews : [];
    const target = parsed.data.previewPath;
    if (!history.includes(target)) {
      res.status(400).json({ error: "previewPath is not in this photo's history" });
      return;
    }
    const remaining = history.filter((x) => x !== target);
    const nextHistory = p.previewPath
      ? [...remaining, p.previewPath].slice(-10)
      : remaining;
    // Restoring a previous preview means the user picked a different starting
    // point. Any HD/Ultra render was derived from the OLD preview, so it no
    // longer represents the user's choice — clear those derived renders and
    // reset photo status so the UI shows the restored preview as the current
    // "After" and lets the user regenerate HD/Ultra if they want.
    const [updated] = await db
      .update(photos)
      .set({
        previewPath: target,
        previousPreviews: nextHistory,
        approved: 0,
        finalPath: null,
        ultraPath: null,
        status: "preview_ready",
        updatedAt: new Date(),
      })
      .where(eq(photos.id, id))
      .returning();
    res.json(updated);
  },
);

// Drop a single previous-preview version from a photo's history (without
// promoting it). The user just doesn't want to see that variant anymore.
router.post(
  "/photos/:id/delete-preview-version",
  async (req: Request, res: Response) => {
    const id = parseId(req.params.id);
    if (id === null) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const parsed = DeletePhotoPreviewVersionBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid body" });
      return;
    }
    const owned = await loadOwnedPhoto(id, req.userId!);
    if (!owned) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const { photo: p, job } = owned;
    if (job.status === "analyzing" || job.status === "finalizing") {
      res.status(409).json({ error: "Job is currently processing" });
      return;
    }
    const history = Array.isArray(p.previousPreviews) ? p.previousPreviews : [];
    const target = parsed.data.previewPath;
    if (!history.includes(target)) {
      res.status(400).json({ error: "previewPath is not in this photo's history" });
      return;
    }
    const nextHistory = history.filter((x) => x !== target);
    const [updated] = await db
      .update(photos)
      .set({
        previousPreviews: nextHistory,
        updatedAt: new Date(),
      })
      .where(eq(photos.id, id))
      .returning();
    res.json(updated);
  },
);

export default router;
