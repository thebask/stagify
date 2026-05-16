import app from "./app";
import { logger } from "./lib/logger";
import { db } from "@workspace/db";
import { jobs, photos } from "@workspace/db/schema";
import { inArray, eq } from "drizzle-orm";
import { refundCreditsIdempotent } from "./lib/credits";

// Cost of one HD final render in credits. Mirrors FINAL_CREDIT_COST in
// routes/jobs.ts; kept here to avoid a circular import on boot.
const FINAL_CREDIT_COST = 3;

async function recoverStuckJobs() {
  try {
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
      .where(inArray(photos.status, ["analyzing", "finalizing"]));

    // REFUND FIRST, FLIP STATUS SECOND. If the process crashes mid-recovery
    // the photos stay in analyzing/finalizing and the next boot retries the
    // refund — which is now safe thanks to the unique (user_id, idempotency_key)
    // index in credit_transactions (refundCredits dedupes on 23505).
    // 'analyzing' = preview (1 credit); 'finalizing' = HD final (FINAL_CREDIT_COST).
    for (const p of stuck) {
      const amount = p.status === "finalizing" ? FINAL_CREDIT_COST : 1;
      try {
        // Attempt-scoped idempotency: include the photo's updatedAt at the
        // moment of the stuck attempt (i.e. when it was last flipped into
        // analyzing/finalizing). This makes the key unique per paid attempt
        // — repeated boots for the same stuck event dedupe, but a future
        // independent attempt on the same photo refunds correctly.
        await refundCreditsIdempotent(
          p.userId,
          amount,
          "refund_boot_recovery",
          `refund_boot_recovery:photo:${p.photoId}:attempt:${p.updatedAt.getTime()}`,
        );
      } catch (err) {
        logger.error(
          { err, photoId: p.photoId, userId: p.userId },
          "Failed to refund credits for stuck photo during boot recovery",
        );
      }
    }

    const stuckPhotos = await db
      .update(photos)
      .set({
        status: "error",
        errorMessage: "Processing interrupted by server restart",
        updatedAt: new Date(),
      })
      .where(inArray(photos.status, ["analyzing", "finalizing"]))
      .returning({ id: photos.id });
    const stuckJobs = await db
      .update(jobs)
      .set({ status: "error", updatedAt: new Date() })
      .where(inArray(jobs.status, ["analyzing", "finalizing"]))
      .returning({ id: jobs.id });

    if (stuckJobs.length || stuckPhotos.length) {
      logger.warn(
        {
          jobs: stuckJobs.length,
          photos: stuckPhotos.length,
          refunded: stuck.length,
        },
        "Recovered stuck jobs/photos at startup",
      );
    }
  } catch (err) {
    logger.error({ err }, "Failed to recover stuck jobs at startup");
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
  await recoverStuckJobs();
  app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }
    logger.info({ port }, "Server listening");
  });
}

start().catch((err) => {
  logger.error({ err }, "Failed to start server");
  process.exit(1);
});
