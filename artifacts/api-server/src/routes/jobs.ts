import { Router, type IRouter, type Request, type Response } from "express";
import { eq, desc } from "drizzle-orm";
import { db, jobs, photos } from "@workspace/db";
import { CreateJobBody, AddJobPhotoBody, ApprovePhotoBody } from "@workspace/api-zod";
import { ObjectStorageService } from "../lib/objectStorage";
import { runPreviewPipeline, runFinalPipeline } from "../lib/staging";

const router: IRouter = Router();
const storage = new ObjectStorageService();

async function loadJobWithPhotos(id: number) {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  if (!job) return null;
  const list = await db
    .select()
    .from(photos)
    .where(eq(photos.jobId, id))
    .orderBy(photos.id);
  return { ...job, photos: list };
}

router.get("/jobs", async (_req, res) => {
  const list = await db.select().from(jobs).orderBy(desc(jobs.createdAt));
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
    .values({ name: parsed.data.name, status: "draft", photoCount: 0 })
    .returning();
  res.status(201).json(created);
});

router.get("/jobs/:id", async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const job = await loadJobWithPhotos(id);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.json(job);
});

router.delete("/jobs/:id", async (req: Request, res: Response) => {
  const id = Number(req.params.id);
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
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (job.status === "analyzing" || job.status === "finalizing") {
    res.status(409).json({ error: "Job is currently processing" });
    return;
  }
  const normalized = storage.normalizeObjectEntityPath(parsed.data.originalPath);
  const [created] = await db
    .insert(photos)
    .values({
      jobId: id,
      originalPath: normalized,
      originalName: parsed.data.originalName,
      status: "uploaded",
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

async function processPhotoPreview(photoId: number) {
  const [p] = await db.select().from(photos).where(eq(photos.id, photoId)).limit(1);
  if (!p) return;
  if (await isJobCancelled(p.jobId, "analyzing")) return;
  await db
    .update(photos)
    .set({ status: "analyzing", errorMessage: null, updatedAt: new Date() })
    .where(eq(photos.id, photoId));
  try {
    const { vision, prompt, previewObjectPath } = await runPreviewPipeline(
      storage,
      p.originalPath,
    );
    if (await isJobCancelled(p.jobId, "analyzing")) return;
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
    if (await isJobCancelled(p.jobId, "analyzing")) return;
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(photos)
      .set({ status: "error", errorMessage: msg, updatedAt: new Date() })
      .where(eq(photos.id, photoId));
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
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const wasFinalizing = job.status === "finalizing";
  if (job.status !== "analyzing" && job.status !== "finalizing") {
    res.status(409).json({ error: "Job is not currently processing" });
    return;
  }
  // Flip job status FIRST so cooperative checks in the pipeline short-circuit
  // before any further DB writes from in-flight photo workers.
  const list = await db.select().from(photos).where(eq(photos.jobId, id));
  const hasFinals = list.some((p) => p.status === "final_ready");
  const hasPreviews = list.some(
    (p) => p.status === "preview_ready" || p.status === "final_ready",
  );
  let nextStatus: "finals_ready" | "previews_ready" | "error";
  if (wasFinalizing && hasFinals) {
    nextStatus = "finals_ready";
  } else if (hasPreviews) {
    nextStatus = "previews_ready";
  } else {
    nextStatus = "error";
  }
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
          errorMessage: "Elaborazione annullata dall'utente",
          updatedAt: new Date(),
        })
        .where(eq(photos.id, p.id));
    }
  }
  const result = await loadJobWithPhotos(id);
  res.json(result);
});

router.post("/jobs/:id/generate-previews", async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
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
  await db
    .update(jobs)
    .set({ status: "analyzing", updatedAt: new Date() })
    .where(eq(jobs.id, id));

  const targets = list.filter(
    (p) => p.status === "uploaded" || p.status === "error",
  );

  void (async () => {
    try {
      for (const p of targets) {
        await processPhotoPreview(p.id);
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
    } catch (err) {
      req.log.error({ err }, "Preview batch failed");
      await finalizeJobStatusAfterError(id).catch(() => undefined);
    }
  })();

  const refreshed = await loadJobWithPhotos(id);
  res.json(refreshed);
});

async function processPhotoFinal(photoId: number) {
  const [p] = await db.select().from(photos).where(eq(photos.id, photoId)).limit(1);
  if (!p || !p.prompt) return;
  if (await isJobCancelled(p.jobId, "finalizing")) return;
  await db
    .update(photos)
    .set({ status: "finalizing", errorMessage: null, updatedAt: new Date() })
    .where(eq(photos.id, photoId));
  try {
    const { finalObjectPath } = await runFinalPipeline(
      storage,
      p.originalPath,
      p.prompt,
    );
    if (await isJobCancelled(p.jobId, "finalizing")) return;
    await db
      .update(photos)
      .set({
        finalPath: finalObjectPath,
        status: "final_ready",
        updatedAt: new Date(),
      })
      .where(eq(photos.id, photoId));
  } catch (err) {
    if (await isJobCancelled(p.jobId, "finalizing")) return;
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(photos)
      .set({ status: "error", errorMessage: msg, updatedAt: new Date() })
      .where(eq(photos.id, photoId));
  }
}

router.post("/jobs/:id/generate-finals", async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (job.status === "analyzing" || job.status === "finalizing") {
    res.status(409).json({ error: "Job already processing" });
    return;
  }
  const list = await db.select().from(photos).where(eq(photos.jobId, id));
  const targets = list.filter((p) => p.approved === 1 && p.prompt);
  if (targets.length === 0) {
    res.status(400).json({ error: "No approved photos to finalize" });
    return;
  }
  await db
    .update(jobs)
    .set({ status: "finalizing", updatedAt: new Date() })
    .where(eq(jobs.id, id));
  void (async () => {
    try {
      for (const p of targets) {
        await processPhotoFinal(p.id);
      }
      const refreshed = await db.select().from(photos).where(eq(photos.jobId, id));
      const finalsCount = refreshed.filter((p) => p.status === "final_ready").length;
      const next = finalsCount > 0 ? "finals_ready" : "error";
      await db
        .update(jobs)
        .set({ status: next, updatedAt: new Date() })
        .where(eq(jobs.id, id));
    } catch (err) {
      req.log.error({ err }, "Final batch failed");
      await finalizeJobStatusAfterError(id).catch(() => undefined);
    }
  })();
  const refreshed = await loadJobWithPhotos(id);
  res.json(refreshed);
});

router.delete("/photos/:id", async (req: Request, res: Response) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [photo] = await db.select().from(photos).where(eq(photos.id, id)).limit(1);
  if (!photo) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const [job] = await db.select().from(jobs).where(eq(jobs.id, photo.jobId)).limit(1);
  if (job && (job.status === "analyzing" || job.status === "finalizing")) {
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

router.post("/photos/:id/approve", async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const parsed = ApprovePhotoBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body" });
    return;
  }
  const [updated] = await db
    .update(photos)
    .set({ approved: parsed.data.approved ? 1 : 0, updatedAt: new Date() })
    .where(eq(photos.id, id))
    .returning();
  if (!updated) {
    res.status(404).json({ error: "Not found" });
    return;
  }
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
    const [p] = await db.select().from(photos).where(eq(photos.id, id)).limit(1);
    if (!p) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    await db
      .update(jobs)
      .set({ status: "analyzing", updatedAt: new Date() })
      .where(eq(jobs.id, p.jobId));
    await db
      .update(photos)
      .set({ status: "analyzing", errorMessage: null, updatedAt: new Date() })
      .where(eq(photos.id, id));
    void (async () => {
      try {
        await processPhotoPreview(id);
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

export default router;
