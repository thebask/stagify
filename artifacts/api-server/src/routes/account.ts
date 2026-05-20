import { Router, type IRouter, type Request, type Response } from "express";
import { eq, desc, and, inArray } from "drizzle-orm";
import { db, users, creditTransactions, jobs, photos, deletedClerkAccounts } from "@workspace/db";
import { ObjectStorageService } from "../lib/objectStorage";

const router: IRouter = Router();
const storage = new ObjectStorageService();

router.get("/credits/transactions", async (req: Request, res: Response) => {
  const userId = req.userId!;
  const limit = Math.min(Math.max(Number(req.query["limit"] ?? 100), 1), 500);
  const rows = await db
    .select()
    .from(creditTransactions)
    .where(eq(creditTransactions.userId, userId))
    .orderBy(desc(creditTransactions.createdAt))
    .limit(limit);
  res.json(
    rows.map((r) => ({
      id: r.id,
      delta: r.delta,
      reason: r.reason,
      stripeSessionId: r.stripeSessionId,
      createdAt: r.createdAt.toISOString(),
    })),
  );
});

router.get("/account/export", async (req: Request, res: Response) => {
  const userId = req.userId!;
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const userJobs = await db.select().from(jobs).where(eq(jobs.userId, userId));
  const jobIds = userJobs.map((j) => j.id);
  const userPhotos = jobIds.length
    ? await db.select().from(photos).where(inArray(photos.jobId, jobIds))
    : [];
  const tx = await db
    .select()
    .from(creditTransactions)
    .where(eq(creditTransactions.userId, userId));
  const payload = {
    exportedAt: new Date().toISOString(),
    user: u ? { id: u.id, email: u.email, credits: u.credits, createdAt: u.createdAt } : null,
    jobs: userJobs,
    photos: userPhotos,
    creditTransactions: tx,
  };
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="stagify-export-${userId}.json"`,
  );
  res.send(JSON.stringify(payload, null, 2));
});

router.delete("/account", async (req: Request, res: Response) => {
  const userId = req.userId!;
  const userJobs = await db.select().from(jobs).where(eq(jobs.userId, userId));
  const jobIds = userJobs.map((j) => j.id);
  const userPhotos = jobIds.length
    ? await db.select().from(photos).where(inArray(photos.jobId, jobIds))
    : [];

  // Best-effort GCS object cleanup before DB delete (paths live on photos rows).
  for (const p of userPhotos) {
    for (const path of [p.originalPath, p.previewPath, p.finalPath, ...(p.previousPreviews ?? [])]) {
      if (!path) continue;
      try {
        const file = await storage.getObjectEntityFile(path);
        await file.delete();
      } catch (err) {
        req.log.warn({ err, path }, "Failed to delete object during account deletion");
      }
    }
  }

  // Single transactional delete; FK cascades remove jobs, photos and
  // credit_transactions atomically. Any in-flight background pipeline that
  // tries to insert credit_transactions or update users afterwards will
  // fail on FK / no-rows and is swallowed by the per-photo error handler,
  // so personal data cannot reappear after this returns.
  //
  // We also write a deletion tombstone (deleted_clerk_accounts) before
  // removing the user row. This prevents the signup bonus from being
  // re-granted if the same Clerk identity (same user ID or same email)
  // makes an authenticated request after deletion and triggers the lazy
  // user-row creation path in resolveUserRow().
  const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  await db.transaction(async (tx) => {
    await tx
      .insert(deletedClerkAccounts)
      .values({ clerkUserId: userId, email: userRow?.email ?? null })
      .onConflictDoNothing();
    await tx.delete(users).where(eq(users.id, userId));
  });

  res.status(204).end();
});

router.post("/jobs/:id/retry", async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const userId = req.userId!;
  const [job] = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.id, id), eq(jobs.userId, userId)))
    .limit(1);
  if (!job) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (job.status === "analyzing" || job.status === "finalizing") {
    res.status(409).json({ error: "Job currently processing" });
    return;
  }
  const errored = await db
    .select()
    .from(photos)
    .where(and(eq(photos.jobId, id), eq(photos.status, "error")));
  if (errored.length === 0) {
    res.status(400).json({ error: "No failed photos to retry" });
    return;
  }
  await db
    .update(photos)
    .set({ status: "uploaded", errorMessage: null, updatedAt: new Date() })
    .where(and(eq(photos.jobId, id), eq(photos.status, "error")));
  // Reset job status to a sensible value based on remaining photos.
  const all = await db.select().from(photos).where(eq(photos.jobId, id));
  const anyReady = all.some((p) => p.status === "preview_ready" || p.status === "final_ready");
  await db
    .update(jobs)
    .set({ status: anyReady ? "previews_ready" : "draft", updatedAt: new Date() })
    .where(eq(jobs.id, id));

  res.json({ retried: errored.map((p) => p.id) });
});

export default router;
