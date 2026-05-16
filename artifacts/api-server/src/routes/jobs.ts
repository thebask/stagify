import { Router, type IRouter, type Request, type Response } from "express";
import { eq, desc, and, inArray, sql } from "drizzle-orm";
import { db, jobs, photos } from "@workspace/db";
import { CreateJobBody, UpdateJobBody, AddJobPhotoBody, ApprovePhotoBody, UpdatePhotoBody, RestorePhotoPreviewBody, DeletePhotoPreviewVersionBody } from "@workspace/api-zod";
import { ObjectStorageService } from "../lib/objectStorage";
import {
  runPreviewPipeline,
  runFinalPipeline,
  downloadObjectToTemp,
  fileToDataUrl,
  improveUserNotes,
} from "../lib/staging";
import {
  chargeCredit,
  refundCredit,
  chargeCredits,
  refundCredits,
  InsufficientCreditsError,
} from "../lib/credits";

// Pricing: HD final renders cost more than low-res previews, so they're
// billed at a higher rate. Keep these in one place — search the codebase
// before changing them; UI copy in landing.tsx / buy-credits-modal.tsx
// must stay in sync.
const FINAL_CREDIT_COST = 3;
import { sendJobReadyEmail } from "../lib/email";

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
    const list = await db.select().from(photos).where(eq(photos.jobId, jobId));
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
  const list = await db
    .select()
    .from(photos)
    .where(eq(photos.jobId, id))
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
  const list = await db
    .select()
    .from(jobs)
    .where(eq(jobs.userId, req.userId!))
    .orderBy(desc(jobs.createdAt));
  res.json(list);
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
  const count = (await db.select().from(photos).where(eq(photos.jobId, id))).length;
  await db
    .update(jobs)
    .set({ photoCount: count, updatedAt: new Date() })
    .where(eq(jobs.id, id));
  res.status(201).json(created);
});

async function isJobCancelled(jobId: number, expected: "analyzing" | "finalizing") {
  const [j] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  return !j || j.status !== expected;
}

// Photo-level cancellation check. The cancel endpoint flips in-flight photos
// to status='error' with a "Staging canceled by user" message. This check
// works for BOTH batch flows (where the job is in "analyzing") AND single-photo
// regeneration (where the job stays in "previews_ready"), unlike
// isJobCancelled which incorrectly treats the regen case as "cancelled".
async function isPhotoCancelled(photoId: number): Promise<boolean> {
  const [p] = await db
    .select({ status: photos.status, errorMessage: photos.errorMessage })
    .from(photos)
    .where(eq(photos.id, photoId))
    .limit(1);
  if (!p) return true;
  return p.status === "error" && p.errorMessage === "Staging canceled by user";
}

async function processPhotoPreview(photoId: number, userId: string) {
  const [p] = await db.select().from(photos).where(eq(photos.id, photoId)).limit(1);
  if (!p) return;
  if (await isPhotoCancelled(photoId)) {
    await refundCredit(userId, `refund_preview_cancelled_pre:${photoId}`);
    return;
  }
  await db
    .update(photos)
    .set({ status: "analyzing", errorMessage: null, updatedAt: new Date() })
    .where(eq(photos.id, photoId));
  try {
    const { vision, prompt, previewObjectPath } = await runPreviewPipeline(
      storage,
      p.originalPath,
      p.userNotes,
      {
        getCommittedAccents: async (roomType) => {
          const key = roomType.toLowerCase().trim();
          const [j] = await db.select().from(jobs).where(eq(jobs.id, p.jobId)).limit(1);
          const map = j?.stagingAccents ?? {};
          return map[key] ?? null;
        },
        commitAccents: async (roomType, accents) => {
          const key = roomType.toLowerCase().trim();
          // Race-safe upsert via jsonb_set so concurrent photos of different
          // room types don't clobber each other's entries.
          await db.execute(sql`
            UPDATE jobs
            SET staging_accents = jsonb_set(
              COALESCE(staging_accents, '{}'::jsonb),
              ${'{' + key + '}'},
              ${JSON.stringify(accents)}::jsonb,
              true
            ),
            updated_at = now()
            WHERE id = ${p.jobId}
              AND NOT (COALESCE(staging_accents, '{}'::jsonb) ? ${key})
          `);
        },
      },
    );
    if (await isPhotoCancelled(photoId)) {
      await refundCredit(userId, `refund_preview_cancelled_post:${photoId}`);
      return;
    }
    await db
      .update(photos)
      .set({
        previewPath: previewObjectPath,
        vision,
        prompt,
        status: "preview_ready",
        approved: 0,
        updatedAt: new Date(),
      })
      .where(eq(photos.id, photoId));
  } catch (err) {
    if (await isJobCancelled(p.jobId, "analyzing")) {
      await refundCredit(userId, `refund_preview_cancelled:${photoId}`);
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(photos)
      .set({ status: "error", errorMessage: msg, updatedAt: new Date() })
      .where(eq(photos.id, photoId));
    await refundCredit(userId, `refund_preview_error:${photoId}`);
  }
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
  const list = await db.select().from(photos).where(eq(photos.jobId, id));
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

router.post("/jobs/:id/generate-previews", async (req: Request, res: Response) => {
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
  const list = await db.select().from(photos).where(eq(photos.jobId, id));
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
  // Charge credits up-front (1 per photo). Refund per-photo on failure/cancel.
  const charged: number[] = [];
  try {
    for (const p of targets) {
      await chargeCredit(userId, `preview:${p.id}`);
      charged.push(p.id);
    }
  } catch (err) {
    for (const _ of charged) await refundCredit(userId, `refund_charge_failed`);
    if (err instanceof InsufficientCreditsError) {
      res.status(402).json({ error: "Insufficient credits" });
      return;
    }
    throw err;
  }

  await db
    .update(jobs)
    .set({ status: "analyzing", updatedAt: new Date() })
    .where(eq(jobs.id, id));

  const userEmail = req.userEmail;
  const baseUrl = getBaseUrl(req);
  void (async () => {
    try {
      for (const p of targets) {
        await processPhotoPreview(p.id, userId);
      }
      const refreshed = await db.select().from(photos).where(eq(photos.jobId, id));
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

async function processPhotoFinal(photoId: number, userId: string) {
  const [p] = await db.select().from(photos).where(eq(photos.id, photoId)).limit(1);
  if (!p || !p.previewPath) return;
  if (await isPhotoCancelled(photoId)) {
    await refundCredits(userId, FINAL_CREDIT_COST, `refund_final_cancelled:${photoId}`);
    return;
  }
  await db
    .update(photos)
    .set({ status: "finalizing", errorMessage: null, updatedAt: new Date() })
    .where(eq(photos.id, photoId));
  try {
    const { finalObjectPath } = await runFinalPipeline(
      storage,
      p.previewPath,
    );
    if (await isPhotoCancelled(photoId)) {
      await refundCredits(userId, FINAL_CREDIT_COST, `refund_final_cancelled_post:${photoId}`);
      return;
    }
    await db
      .update(photos)
      .set({
        finalPath: finalObjectPath,
        status: "final_ready",
        updatedAt: new Date(),
      })
      .where(eq(photos.id, photoId));
  } catch (err) {
    if (await isJobCancelled(p.jobId, "finalizing")) {
      await refundCredits(userId, FINAL_CREDIT_COST, `refund_final_cancelled:${photoId}`);
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(photos)
      .set({ status: "error", errorMessage: msg, updatedAt: new Date() })
      .where(eq(photos.id, photoId));
    await refundCredits(userId, FINAL_CREDIT_COST, `refund_final_error:${photoId}`);
  }
}

router.post("/jobs/:id/generate-finals", async (req: Request, res: Response) => {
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
  const list = await db.select().from(photos).where(eq(photos.jobId, id));
  const targets = list.filter(
    (p) => p.approved === 1 && p.prompt && !p.finalPath,
  );
  if (targets.length === 0) {
    res.status(400).json({ error: "No approved photos to finalize" });
    return;
  }
  // Charge FINAL_CREDIT_COST credits per approved photo up-front.
  // Refunded per-photo by processPhotoFinal on failure or cancel.
  const chargedFinal: number[] = [];
  try {
    for (const p of targets) {
      await chargeCredits(userId, FINAL_CREDIT_COST, `final:${p.id}`);
      chargedFinal.push(p.id);
    }
  } catch (err) {
    for (const _ of chargedFinal) {
      await refundCredits(userId, FINAL_CREDIT_COST, `refund_final_charge_failed`);
    }
    if (err instanceof InsufficientCreditsError) {
      res.status(402).json({ error: "Insufficient credits" });
      return;
    }
    throw err;
  }
  await db
    .update(jobs)
    .set({ status: "finalizing", updatedAt: new Date() })
    .where(eq(jobs.id, id));
  const userEmail = req.userEmail;
  const baseUrl = getBaseUrl(req);
  void (async () => {
    try {
      for (const p of targets) {
        await processPhotoFinal(p.id, userId);
      }
      const refreshed = await db.select().from(photos).where(eq(photos.jobId, id));
      const finalsCount = refreshed.filter((p) => p.status === "final_ready").length;
      const next = finalsCount > 0 ? "finals_ready" : "error";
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
  const remaining = await db.select().from(photos).where(eq(photos.jobId, photo.jobId));
  await db
    .update(jobs)
    .set({ photoCount: remaining.length, updatedAt: new Date() })
    .where(eq(jobs.id, photo.jobId));
  res.status(204).end();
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
  const { filePath, cleanup, contentType } = await downloadObjectToTemp(
    storage,
    photo.originalPath,
  );
  try {
    const dataUrl = await fileToDataUrl(filePath, contentType);
    const improved = await improveUserNotes(dataUrl, draft);
    res.json({ improved });
  } catch (err) {
    req.log.error({ err, photoId: id }, "improve-notes failed");
    res.status(500).json({ error: "Could not improve the note" });
  } finally {
    cleanup();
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
    const { photo: p } = owned;
    if (p.status === "analyzing" || p.status === "finalizing") {
      res.status(409).json({ error: "Photo is already being generated" });
      return;
    }

    try {
      await chargeCredit(userId, `regenerate:${id}`);
    } catch (err) {
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({ error: "Insufficient credits" });
        return;
      }
      throw err;
    }

    // Atomic claim: only one concurrent caller can flip the photo into
    // 'analyzing'. Refund the loser to prevent double-charge.
    const history = Array.isArray(p.previousPreviews) ? p.previousPreviews : [];
    const nextHistory = p.previewPath
      ? [...history, p.previewPath].slice(-10)
      : history;
    const claimed = await db
      .update(photos)
      .set({
        status: "analyzing",
        errorMessage: null,
        previousPreviews: nextHistory,
        updatedAt: new Date(),
      })
      .where(
        sql`${photos.id} = ${id} AND ${photos.status} NOT IN ('analyzing','finalizing')`,
      )
      .returning({ id: photos.id });
    if (claimed.length === 0) {
      await refundCredit(userId, `regenerate:${id}:race-refund`);
      res.status(409).json({ error: "Photo is already being generated" });
      return;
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
          .where(eq(photos.jobId, p.jobId));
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
    const { photo: p } = owned;
    if (p.status === "analyzing" || p.status === "finalizing") {
      res.status(409).json({ error: "Photo is already being generated" });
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
      await chargeCredits(userId, FINAL_CREDIT_COST, `final:${id}`);
    } catch (err) {
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({ error: "Insufficient credits" });
        return;
      }
      throw err;
    }

    // Atomic claim: only one concurrent caller can flip the photo into
    // 'finalizing'. Refund the loser to prevent double-charge.
    const claimed = await db
      .update(photos)
      .set({ status: "finalizing", errorMessage: null, updatedAt: new Date() })
      .where(
        sql`${photos.id} = ${id} AND ${photos.status} NOT IN ('analyzing','finalizing') AND ${photos.finalPath} IS NULL`,
      )
      .returning({ id: photos.id });
    if (claimed.length === 0) {
      await refundCredits(userId, FINAL_CREDIT_COST, `final:${id}:race-refund`);
      res.status(409).json({ error: "Photo is already being generated" });
      return;
    }
    // NOTE: do NOT flip jobs.status to "finalizing" here — this is a single-photo
    // HD render, not a batch. Other photos in the same job must stay in their
    // previous state so the UI does not show "Waiting to start…" on them.
    // The job status is normalized at the end of the pipeline if needed.
    void (async () => {
      try {
        await processPhotoFinal(id, userId);
      } catch (err) {
        req.log.error({ err }, "Per-photo final failed");
      } finally {
        const refreshed = await db
          .select()
          .from(photos)
          .where(eq(photos.jobId, p.jobId));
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
    const { photo: p } = owned;
    if (p.status === "analyzing" || p.status === "finalizing") {
      res.status(409).json({ error: "Photo is already being generated" });
      return;
    }
    if (p.status !== "uploaded" && p.status !== "error") {
      res.status(400).json({ error: "Photo already has a preview" });
      return;
    }

    try {
      await chargeCredit(userId, `preview:${id}`);
    } catch (err) {
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({ error: "Insufficient credits" });
        return;
      }
      throw err;
    }

    // Atomic claim: only one concurrent caller can transition the photo
    // out of 'uploaded'/'error'. Refund the loser to prevent double-charge.
    const claimed = await db
      .update(photos)
      .set({ status: "analyzing", errorMessage: null, updatedAt: new Date() })
      .where(sql`${photos.id} = ${id} AND ${photos.status} IN ('uploaded','error')`)
      .returning({ id: photos.id });
    if (claimed.length === 0) {
      await refundCredit(userId, `preview:${id}:race-refund`);
      res.status(409).json({ error: "Photo is already being generated" });
      return;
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
          .where(eq(photos.jobId, p.jobId));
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
    const [updated] = await db
      .update(photos)
      .set({
        previewPath: target,
        previousPreviews: nextHistory,
        approved: 0,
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
