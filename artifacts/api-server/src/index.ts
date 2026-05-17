import app from "./app";
import { logger } from "./lib/logger";
import { db } from "@workspace/db";
import { jobs, photos } from "@workspace/db/schema";
import { inArray, eq, and, lt, sql } from "drizzle-orm";
import { refundCreditsIdempotent } from "./lib/credits";

// Cost of one HD final render in credits. Mirrors FINAL_CREDIT_COST in
// routes/jobs.ts; kept here to avoid a circular import on boot.
const FINAL_CREDIT_COST = 3;

// Periodic sweep: any photo that has been in analyzing/finalizing for longer
// than this is considered stuck and gets refunded + reset to error. Chosen
// well above the longest legitimate single-photo processing time (HD final
// renders peak around ~2 minutes).
const STUCK_PHOTO_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes
const SWEEP_INTERVAL_MS = 60 * 1000; // 1 minute

/**
 * Find photos stuck in analyzing/finalizing, refund the user, and flip them
 * to error. Used both at boot (mode='boot', no age filter — every in-flight
 * photo was interrupted by the restart) and on a recurring interval
 * (mode='sweep', only photos older than STUCK_PHOTO_MAX_AGE_MS).
 */
async function recoverStuckJobs(mode: "boot" | "sweep") {
  try {
    const ageFilter =
      mode === "sweep"
        ? lt(
            photos.updatedAt,
            sql`NOW() - INTERVAL '${sql.raw(String(STUCK_PHOTO_MAX_AGE_MS))} milliseconds'`,
          )
        : undefined;
    const statusFilter = inArray(photos.status, ["analyzing", "finalizing"]);
    const photoWhere = ageFilter ? and(statusFilter, ageFilter) : statusFilter;

    // Capture the in-flight photos BEFORE flipping them, joined to the
    // owning user so we can refund the credits that were charged for an
    // attempt that the (now-restarted) process never completed.
    const stuck = await db
      .select({
        photoId: photos.id,
        status: photos.status,
        updatedAt: photos.updatedAt,
        userId: jobs.userId,
      })
      .from(photos)
      .innerJoin(jobs, eq(jobs.id, photos.jobId))
      .where(photoWhere);

    if (stuck.length === 0) return;

    // REFUND FIRST, FLIP STATUS SECOND. If the process crashes mid-recovery
    // the photos stay in analyzing/finalizing and the next sweep retries the
    // refund — which is now safe thanks to the unique (user_id, idempotency_key)
    // index in credit_transactions (refundCredits dedupes on 23505).
    // 'analyzing' = preview (1 credit); 'finalizing' = HD final (FINAL_CREDIT_COST).
    const reason = mode === "boot" ? "refund_boot_recovery" : "refund_stuck_sweep";
    for (const p of stuck) {
      const amount = p.status === "finalizing" ? FINAL_CREDIT_COST : 1;
      try {
        // Attempt-scoped idempotency: include the photo's updatedAt at the
        // moment of the stuck attempt (i.e. when it was last flipped into
        // analyzing/finalizing). This makes the key unique per paid attempt
        // — repeated runs for the same stuck event dedupe, but a future
        // independent attempt on the same photo refunds correctly.
        await refundCreditsIdempotent(
          p.userId,
          amount,
          reason,
          `${reason}:photo:${p.photoId}:attempt:${p.updatedAt.getTime()}`,
        );
      } catch (err) {
        logger.error(
          { err, photoId: p.photoId, userId: p.userId, mode },
          "Failed to refund credits for stuck photo",
        );
      }
    }

    const stuckPhotoIds = stuck.map((s) => s.photoId);
    const stuckPhotos = await db
      .update(photos)
      .set({
        status: "error",
        errorMessage:
          mode === "boot"
            ? "Processing interrupted by server restart"
            : "Processing timed out and was automatically reset",
        updatedAt: new Date(),
      })
      .where(inArray(photos.id, stuckPhotoIds))
      .returning({ id: photos.id, jobId: photos.jobId });

    // Flip the owning jobs out of analyzing/finalizing too. On boot we flip
    // every job; during a sweep we only flip jobs that owned a stuck photo
    // (and are themselves in a processing state), so we don't disrupt jobs
    // that are legitimately mid-pipeline on other photos.
    const affectedJobIds = Array.from(new Set(stuckPhotos.map((p) => p.jobId)));
    const jobWhere =
      mode === "boot"
        ? inArray(jobs.status, ["analyzing", "finalizing"])
        : and(
            inArray(jobs.status, ["analyzing", "finalizing"]),
            inArray(jobs.id, affectedJobIds),
          );
    const stuckJobs = await db
      .update(jobs)
      .set({ status: "error", updatedAt: new Date() })
      .where(jobWhere)
      .returning({ id: jobs.id });

    logger.warn(
      {
        mode,
        jobs: stuckJobs.length,
        photos: stuckPhotos.length,
        refunded: stuck.length,
      },
      "Recovered stuck jobs/photos",
    );
  } catch (err) {
    logger.error({ err, mode }, "Failed to recover stuck jobs");
  }
}

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function start() {
  await recoverStuckJobs("boot");
  // Periodic sweep: catches photos that get stuck while the server is still
  // running (e.g. AI provider hangs, upstream timeouts, crashed background
  // tasks) without requiring a restart. Refunds credits automatically.
  setInterval(() => {
    void recoverStuckJobs("sweep");
  }, SWEEP_INTERVAL_MS);
  app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }
    logger.info(
      { port, sweepIntervalMs: SWEEP_INTERVAL_MS, stuckMaxAgeMs: STUCK_PHOTO_MAX_AGE_MS },
      "Server listening",
    );
  });
}

start().catch((err) => {
  logger.error({ err }, "Failed to start server");
  process.exit(1);
});
