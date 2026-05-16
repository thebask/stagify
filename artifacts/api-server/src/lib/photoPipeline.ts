import { eq, sql } from "drizzle-orm";
import { db, jobs, photos } from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";
import { runPreviewPipeline, runFinalPipeline } from "./staging";
import { refundCredit, refundCredits } from "./credits";

// Pricing: HD final renders cost more than low-res previews. Mirrored in
// routes/jobs.ts and in index.ts (boot recovery). Search the codebase before
// changing — UI copy in landing.tsx and buy-credits-modal.tsx must stay in
// sync.
export const FINAL_CREDIT_COST = 3;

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

export async function processPhotoFinal(
  photoId: number,
  userId: string,
): Promise<void> {
  const [p] = await db.select().from(photos).where(eq(photos.id, photoId)).limit(1);
  if (!p || !p.previewPath) return;
  if (await isPhotoCancelled(photoId)) {
    await refundCredits(
      userId,
      FINAL_CREDIT_COST,
      `refund_final_cancelled:${photoId}`,
    );
    return;
  }
  await db
    .update(photos)
    .set({ status: "finalizing", errorMessage: null, updatedAt: new Date() })
    .where(eq(photos.id, photoId));
  try {
    const { finalObjectPath } = await runFinalPipeline(storage, p.previewPath);
    if (await isPhotoCancelled(photoId)) {
      await refundCredits(
        userId,
        FINAL_CREDIT_COST,
        `refund_final_cancelled_post:${photoId}`,
      );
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
      await refundCredits(
        userId,
        FINAL_CREDIT_COST,
        `refund_final_cancelled:${photoId}`,
      );
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(photos)
      .set({ status: "error", errorMessage: msg, updatedAt: new Date() })
      .where(eq(photos.id, photoId));
    await refundCredits(
      userId,
      FINAL_CREDIT_COST,
      `refund_final_error:${photoId}`,
    );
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
