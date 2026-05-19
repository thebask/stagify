import app from "./app";
import { logger } from "./lib/logger";
import { db, users, creditTransactions } from "@workspace/db";
import { jobs, photos } from "@workspace/db/schema";
import { inArray, eq, and, lt, sql } from "drizzle-orm";

// Per-tier credit costs. Mirrors photoPipeline.ts; kept here to avoid a
// circular import on boot. Refund amount is selected from photos.processing_tier
// captured at flip-to-finalizing time: 'hd' → 2, 'ultra' → 4, otherwise 1.
const PREVIEW_CREDIT_COST = 1;
const HD_CREDIT_COST = 2;
const ULTRA_CREDIT_COST = 4;

// Periodic sweep: any photo that has been in analyzing/finalizing for longer
// than this is considered stuck and gets refunded + reset to error. Chosen
// well above the longest legitimate single-photo processing time (HD final
// renders peak around ~2 minutes).
const STUCK_PHOTO_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes
const SWEEP_INTERVAL_MS = 60 * 1000; // 1 minute

// Re-entry guard for the sweep tick. setInterval can fire again while a
// previous sweep is still running (e.g. DB slow), and overlapping sweeps
// could pick up the same photo before its CAS-flip commits and try to
// refund twice. The 23505 on idempotency_key would still catch it, but the
// guard avoids needless aborted transactions.
let sweepInFlight = false;

/**
 * Find photos stuck in analyzing/finalizing, refund the user, and flip them
 * to error. Used both at boot (mode='boot', no age filter — every in-flight
 * photo was interrupted by the restart) and on a recurring interval
 * (mode='sweep', only photos older than STUCK_PHOTO_MAX_AGE_MS).
 *
 * Per-photo CAS transaction: each candidate is flipped to 'error' AND
 * refunded inside one DB transaction, with WHERE status IN (analyzing,
 * finalizing) AND updated_at = <captured>. If the worker completed in the
 * gap between SELECT and UPDATE the CAS fails, we skip the refund, and the
 * photo's legitimate state (preview_ready / final_ready) is preserved.
 */
async function recoverStuckJobs(mode: "boot" | "sweep") {
  if (mode === "sweep") {
    if (sweepInFlight) return;
    sweepInFlight = true;
  }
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

    const stuck = await db
      .select({
        photoId: photos.id,
        status: photos.status,
        processingTier: photos.processingTier,
        updatedAt: photos.updatedAt,
        userId: jobs.userId,
      })
      .from(photos)
      .innerJoin(jobs, eq(jobs.id, photos.jobId))
      .where(photoWhere);

    if (stuck.length === 0) return;

    const reason = mode === "boot" ? "refund_boot_recovery" : "refund_stuck_sweep";
    const errorMessage =
      mode === "boot"
        ? "Processing interrupted by server restart"
        : "Processing timed out and was automatically reset";

    const recoveredPhotoIds: number[] = [];
    const affectedJobIdSet = new Set<number>();

    for (const p of stuck) {
      // Pick the refund amount from the tier we captured when this photo
      // entered 'finalizing'. Without processingTier we'd refund the wrong
      // amount for HD vs Ultra; with it, Ultra photos correctly get 4 back
      // and HD photos get 2 back. Preview-stage photos stay at 1.
      let amount = PREVIEW_CREDIT_COST;
      if (p.status === "finalizing") {
        if (p.processingTier === "ultra") amount = ULTRA_CREDIT_COST;
        else amount = HD_CREDIT_COST;
      } else if (p.processingTier === "preview_free") {
        // Free regeneration attempt — nothing was charged, so refund nothing.
        amount = 0;
      }
      // Attempt-scoped idempotency: tied to the captured updatedAt so retries
      // of the SAME stuck attempt dedupe, but a future independent attempt
      // on the same photo (different updatedAt) refunds correctly.
      const idempotencyKey = `${reason}:photo:${p.photoId}:attempt:${p.updatedAt.getTime()}`;
      try {
        const recovered = await db.transaction(async (tx) => {
          // CAS: flip only if status + updatedAt still match the snapshot.
          const flipped = await tx
            .update(photos)
            .set({
              status: "error",
              errorMessage,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(photos.id, p.photoId),
                inArray(photos.status, ["analyzing", "finalizing"]),
                eq(photos.updatedAt, p.updatedAt),
              ),
            )
            .returning({ id: photos.id, jobId: photos.jobId });
          if (flipped.length === 0) return null;
          // Refund in the same tx. If the same idempotency key already
          // exists (e.g. crash between commit and a previous run that
          // somehow lost the CAS), 23505 rolls back the whole tx — but
          // that's only possible if a previous run committed the refund,
          // in which case the photo would already be in 'error' and CAS
          // would have failed first. Belt-and-suspenders.
          await tx
            .insert(creditTransactions)
            .values({
              userId: p.userId,
              delta: amount,
              reason,
              idempotencyKey,
            });
          await tx
            .update(users)
            .set({
              credits: sql`${users.credits} + ${amount}`,
              updatedAt: new Date(),
            })
            .where(eq(users.id, p.userId));
          return flipped[0];
        });
        if (recovered) {
          recoveredPhotoIds.push(recovered.id);
          affectedJobIdSet.add(recovered.jobId);
        }
      } catch (err) {
        logger.error(
          { err, photoId: p.photoId, userId: p.userId, mode },
          "Failed to recover stuck photo",
        );
      }
    }

    if (recoveredPhotoIds.length === 0) return;

    // Flip owning jobs out of analyzing/finalizing too. On boot we flip
    // every still-processing job; during a sweep we only flip jobs that
    // owned a recovered photo, so jobs that are legitimately mid-pipeline
    // on other photos are not disturbed.
    const jobWhere =
      mode === "boot"
        ? inArray(jobs.status, ["analyzing", "finalizing"])
        : and(
            inArray(jobs.status, ["analyzing", "finalizing"]),
            inArray(jobs.id, Array.from(affectedJobIdSet)),
          );
    const stuckJobs = await db
      .update(jobs)
      .set({ status: "error", updatedAt: new Date() })
      .where(jobWhere)
      .returning({ id: jobs.id });

    logger.warn(
      {
        mode,
        candidatesSeen: stuck.length,
        photosRecovered: recoveredPhotoIds.length,
        jobsRecovered: stuckJobs.length,
      },
      "Recovered stuck jobs/photos",
    );
  } catch (err) {
    logger.error({ err, mode }, "Failed to recover stuck jobs");
  } finally {
    if (mode === "sweep") sweepInFlight = false;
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
