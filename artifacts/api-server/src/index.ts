import { initSentry, attachSentryErrorHandler } from "./lib/sentry";
import app from "./app";
import { logger } from "./lib/logger";
import { db } from "@workspace/db";
import { jobs, photos } from "@workspace/db/schema";
import { inArray } from "drizzle-orm";

async function recoverStuckJobs() {
  try {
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
        { jobs: stuckJobs.length, photos: stuckPhotos.length },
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
  await initSentry();
  attachSentryErrorHandler(app);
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
