import { eq, sql } from "drizzle-orm";
import { db, jobs, photos } from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";
import { runPreviewPipeline, runHdPipeline, runUltraPipeline } from "./staging";
import { refundCredit, refundCredits } from "./credits";

// Per-tier pricing. Mirrored in routes/jobs.ts and in index.ts (boot/sweep
// recovery — which reads photos.processingTier to refund the right amount).
// UI copy in landing.tsx and buy-credits-modal.tsx must stay in sync.
export const PREVIEW_CREDIT_COST = 1;
export const HD_CREDIT_COST = 2;
export const ULTRA_CREDIT_COST = 4;
// Back-compat alias — older imports still reference FINAL_*; HD is the new
// "final" tier (gpt-image-2 high quality at 1536x1024 / 1024x1536).
export const FINAL_CREDIT_COST = HD_CREDIT_COST;

const storage = new ObjectStorageService();

// Job-level cancellation: used by the batch flows where job.status flips
// to "analyzing"/"finalizing" while in flight. If the job is no longer in
// the expected state, the batch was cancelled or moved on.
export async function isJobCancelled(
  jobId: number,
  expected: "analyzing" | "finalizing",
): Promise<boolean> {
  const [j] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  return !j || j.status !== expected;
}

// Photo-level cancellation check. The cancel endpoint flips in-flight photos
// to status='error' with a "Staging canceled by user" message. This check
// works for BOTH batch flows (where the job is in "analyzing") AND single-photo
// regeneration (where the job stays in "previews_ready"), unlike
// isJobCancelled which would incorrectly treat the regen case as "cancelled".
export async function isPhotoCancelled(photoId: number): Promise<boolean> {
  const [p] = await db
    .select({ status: photos.status, errorMessage: photos.errorMessage })
    .from(photos)
    .where(eq(photos.id, photoId))
    .limit(1);
  if (!p) return true;
  return p.status === "error" && p.errorMessage === "Staging canceled by user";
}

export async function processPhotoPreview(
  photoId: number,
  userId: string,
): Promise<void> {
  const [p] = await db.select().from(photos).where(eq(photos.id, photoId)).limit(1);
  if (!p) return;
  // Free-regeneration attempts (the 1st–4th regen after a paid preview) were
  // claimed with amount=0. On any failure we must NOT refund a credit the
  // user never spent. The regenerate route flags these with
  // processingTier="preview_free".
  const wasFree = p.processingTier === "preview_free";
  const refundPreview = async (reason: string) => {
    if (wasFree) return;
    await refundCredit(userId, reason);
  };
  if (await isPhotoCancelled(photoId)) {
    await refundPreview(`refund_preview_cancelled_pre:${photoId}`);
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
          const [j] = await db
            .select()
            .from(jobs)
            .where(eq(jobs.id, p.jobId))
            .limit(1);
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
              ${"{" + key + "}"},
              ${JSON.stringify(accents)}::jsonb,
              true
            ),
            updated_at = now()
            WHERE id = ${p.jobId}
              AND NOT (COALESCE(staging_accents, '{}'::jsonb) ? ${key})
          `);
        },
      },
      p.iphoneStyle === 1,
    );
    if (await isPhotoCancelled(photoId)) {
      await refundPreview(`refund_preview_cancelled_post:${photoId}`);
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
      await refundPreview(`refund_preview_cancelled:${photoId}`);
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(photos)
      .set({ status: "error", errorMessage: msg, updatedAt: new Date() })
      .where(eq(photos.id, photoId));
    await refundPreview(`refund_preview_error:${photoId}`);
  }
}

export async function processPhotoHd(
  photoId: number,
  userId: string,
): Promise<void> {
  const [p] = await db.select().from(photos).where(eq(photos.id, photoId)).limit(1);
  if (!p || !p.previewPath) return;
  if (await isPhotoCancelled(photoId)) {
    await refundCredits(userId, HD_CREDIT_COST, `refund_hd_cancelled:${photoId}`);
    return;
  }
  await db
    .update(photos)
    .set({
      status: "finalizing",
      processingTier: "hd",
      errorMessage: null,
      updatedAt: new Date(),
    })
    .where(eq(photos.id, photoId));
  try {
    const { hdObjectPath } = await runHdPipeline(
      storage,
      p.originalPath,
      p.previewPath,
    );
    if (await isPhotoCancelled(photoId)) {
      await refundCredits(userId, HD_CREDIT_COST, `refund_hd_cancelled_post:${photoId}`);
      return;
    }
    await db
      .update(photos)
      .set({
        finalPath: hdObjectPath,
        status: "final_ready",
        processingTier: null,
        updatedAt: new Date(),
      })
      .where(eq(photos.id, photoId));
  } catch (err) {
    if (await isJobCancelled(p.jobId, "finalizing")) {
      await refundCredits(userId, HD_CREDIT_COST, `refund_hd_cancelled:${photoId}`);
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(photos)
      .set({
        status: "error",
        processingTier: null,
        errorMessage: msg,
        updatedAt: new Date(),
      })
      .where(eq(photos.id, photoId));
    await refundCredits(userId, HD_CREDIT_COST, `refund_hd_error:${photoId}`);
  }
}

// Back-compat alias so existing callers continue to work.
export const processPhotoFinal = processPhotoHd;

export async function processPhotoUltra(
  photoId: number,
  userId: string,
): Promise<void> {
  const [p] = await db.select().from(photos).where(eq(photos.id, photoId)).limit(1);
  if (!p) return;
  // Ultra needs the original + the best staging reference we have (HD if
  // present, else the approved preview). We never run Ultra without one.
  const stagingRef = p.finalPath ?? p.previewPath;
  if (!stagingRef) return;
  if (await isPhotoCancelled(photoId)) {
    await refundCredits(userId, ULTRA_CREDIT_COST, `refund_ultra_cancelled:${photoId}`);
    return;
  }
  await db
    .update(photos)
    .set({
      status: "finalizing",
      processingTier: "ultra",
      errorMessage: null,
      updatedAt: new Date(),
    })
    .where(eq(photos.id, photoId));
  try {
    const { ultraObjectPath } = await runUltraPipeline(
      storage,
      p.originalPath,
      stagingRef,
    );
    if (await isPhotoCancelled(photoId)) {
      await refundCredits(
        userId,
        ULTRA_CREDIT_COST,
        `refund_ultra_cancelled_post:${photoId}`,
      );
      return;
    }
    // Ultra coexists with HD: status returns to whatever it was logically.
    // If finalPath (HD) is set, photo stays final_ready; if it isn't but the
    // user generated Ultra straight from preview, we still mark final_ready.
    await db
      .update(photos)
      .set({
        ultraPath: ultraObjectPath,
        status: "final_ready",
        processingTier: null,
        updatedAt: new Date(),
      })
      .where(eq(photos.id, photoId));
  } catch (err) {
    if (await isJobCancelled(p.jobId, "finalizing")) {
      await refundCredits(userId, ULTRA_CREDIT_COST, `refund_ultra_cancelled:${photoId}`);
      return;
    }
    // Ultra is purely ADDITIVE — failing it must NEVER invalidate a valid HD or
    // preview the user already has. Restore the logical prior state instead of
    // forcing 'error'. We still refund the Ultra charge and surface the error
    // message so the UI can show "Ultra render failed" without losing the HD.
    const priorStatus: "final_ready" | "preview_ready" = p.finalPath
      ? "final_ready"
      : "preview_ready";
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(photos)
      .set({
        status: priorStatus,
        processingTier: null,
        errorMessage: msg,
        updatedAt: new Date(),
      })
      .where(eq(photos.id, photoId));
    await refundCredits(userId, ULTRA_CREDIT_COST, `refund_ultra_error:${photoId}`);
  }
}

// Run `fn` over `items` with at most `limit` tasks in flight. Errors per item
// are isolated (the pipeline functions never throw — they record per-photo
// error state and refund — but we still wrap to keep the pool resilient).
export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  const queue = items.slice();
  const max = Math.max(1, Math.min(limit, queue.length));
  const workers = Array.from({ length: max }, async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (item === undefined) return;
      try {
        await fn(item);
      } catch {
        // swallow — per-photo state is already persisted by fn
      }
    }
  });
  await Promise.all(workers);
}
