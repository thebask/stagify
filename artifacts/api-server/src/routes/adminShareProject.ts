import {
  Router,
  type IRouter,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { eq, and, sql } from "drizzle-orm";
import { db, jobs, photos, users } from "@workspace/db";

const router: IRouter = Router();

router.use((req: Request, res: Response, next: NextFunction) => {
  if (req.impersonating) {
    res.status(403).json({
      error:
        "Stop impersonation to share projects (sharing must run as your real admin account).",
    });
    return;
  }
  next();
});

/**
 * Copy a whole job (with all its photos) under another user's account.
 *
 * Object-storage paths are shared verbatim — bytes are content-addressed
 * and never overwritten, so the recipient effectively gets a free, fully
 * generated project. From the recipient's perspective it looks like a
 * normal project of theirs: they can rename, regenerate, delete, download.
 * Changes they make do not feed back to the source.
 *
 * Admin-only (mounted under /admin) and blocked while impersonating, so an
 * admin can never use this to leak photos by acting as someone else.
 */
router.post(
  "/jobs/:jobId/share",
  async (req: Request, res: Response) => {
    const jobId = Number(req.params["jobId"]);
    if (!Number.isInteger(jobId) || jobId <= 0) {
      res.status(400).json({ error: "Invalid jobId" });
      return;
    }
    const adminId = req.userId;
    if (!adminId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const body = req.body as { targetEmail?: unknown };
    const targetEmailRaw =
      typeof body.targetEmail === "string" ? body.targetEmail.trim() : "";
    if (!targetEmailRaw || !targetEmailRaw.includes("@")) {
      res.status(400).json({ error: "targetEmail must be a valid email" });
      return;
    }
    const targetEmail = targetEmailRaw.toLowerCase();

    // Source job must exist AND belong to the admin. Sharing someone else's
    // project would let an admin republish another tenant's private photos
    // (including downstream into the public homepage slots), so this is
    // restricted to admin-owned source projects only.
    const [sourceJob] = await db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.userId, adminId)))
      .limit(1);
    if (!sourceJob) {
      res.status(404).json({
        error:
          "Source project not found, or it does not belong to your admin account. You can only share your own projects.",
      });
      return;
    }
    // Refuse to share mid-processing jobs: the recipient would see a job
    // stuck in analyzing/finalizing with no worker behind it.
    if (sourceJob.status === "analyzing" || sourceJob.status === "finalizing") {
      res.status(409).json({
        error: "Wait for this project to finish processing before sharing it.",
      });
      return;
    }

    const [target] = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.email}) = ${targetEmail}`)
      .limit(1);
    if (!target) {
      res.status(404).json({
        error:
          "No user with that email. Ask them to sign in once first, then share again.",
      });
      return;
    }
    if (target.id === sourceJob.userId) {
      res.status(400).json({ error: "That user already owns this project." });
      return;
    }

    const sourcePhotos = await db
      .select()
      .from(photos)
      .where(eq(photos.jobId, jobId))
      .orderBy(photos.id);

    // Normalize statuses to safe terminal states for the recipient: no
    // background workers exist for the new copy.
    const normalizeJobStatus = (s: string) => {
      if (s === "finals_ready" || s === "previews_ready") return s;
      return "uploaded";
    };
    const normalizePhotoStatus = (s: string, hasFinal: boolean, hasPreview: boolean) => {
      if (s === "analyzing" || s === "finalizing") {
        return hasFinal ? "final_ready" : hasPreview ? "preview_ready" : "uploaded";
      }
      return s;
    };

    const newJob = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(jobs)
        .values({
          userId: target.id,
          name: sourceJob.name,
          status: normalizeJobStatus(sourceJob.status),
          photoCount: sourcePhotos.length,
        })
        .returning();
      if (!created) throw new Error("Failed to create shared job");
      if (sourcePhotos.length > 0) {
        await tx.insert(photos).values(
          sourcePhotos.map((p) => ({
            jobId: created.id,
            originalPath: p.originalPath,
            originalName: p.originalName,
            previewPath: p.previewPath,
            previousPreviews: [],
            // Like the Examples seeding: charge the recipient on their first
            // regeneration (they didn't pay for the initial preview).
            previewAttemptCount: p.previewPath ? 5 : 0,
            finalPath: p.finalPath,
            ultraPath: p.ultraPath,
            processingTier: null,
            status: normalizePhotoStatus(p.status, !!p.finalPath, !!p.previewPath),
            errorMessage: null,
            vision: p.vision,
            prompt: p.prompt,
            userNotes: p.userNotes,
            approved: p.approved,
          })),
        );
      }
      return created;
    });

    res.status(201).json({
      ok: true,
      newJobId: newJob.id,
      targetUserId: target.id,
      targetEmail: target.email ?? null,
      photoCount: sourcePhotos.length,
    });
  },
);

export default router;
