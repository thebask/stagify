import { sql } from "drizzle-orm";
import { db, examplePhotos, jobs, photos, users } from "@workspace/db";
import { logger } from "./logger";

/**
 * Lazily create the user's personal copy of the admin-curated "Examples"
 * project. Idempotent and race-safe — concurrent first-load requests cannot
 * both insert an Examples job: the seeding is gated by a single
 * `UPDATE users SET examples_seeded_at = now() WHERE id = ? AND
 * examples_seeded_at IS NULL RETURNING ...`. Only the request that
 * successfully claims the row proceeds to insert the job + photos.
 *
 * Once seeded (timestamp set), this is a no-op forever — deleting the
 * Examples job does NOT cause it to be re-seeded, and changes the admin
 * makes to the gallery do NOT retroactively touch already-seeded users.
 */
export async function ensureUserHasExamplesJob(userId: string): Promise<void> {
  try {
    // Atomic claim: try to flip examplesSeededAt from NULL → now() in one
    // round-trip. If zero rows returned, someone else already seeded (or
    // the user row doesn't exist). The whole job+photos insert lives in
    // the same transaction so we either fully seed or roll back the claim.
    await db.transaction(async (tx) => {
      const claim = await tx.execute<{ id: string }>(sql`
        UPDATE users
        SET examples_seeded_at = now(), updated_at = now()
        WHERE id = ${userId} AND examples_seeded_at IS NULL
        RETURNING id
      `);
      if (claim.rows.length === 0) return; // already seeded (or no such user)

      const rows = await tx
        .select()
        .from(examplePhotos)
        .orderBy(examplePhotos.sortOrder, examplePhotos.id);

      // No curated entries: keep the timestamp set so we don't keep probing.
      if (rows.length === 0) return;

      // Job status reflects the highest tier actually present in the gallery
      // so the UI lands on a coherent state ("HD ready" vs "previews ready").
      const anyFinal = rows.some((r) => r.finalPath || r.ultraPath);
      const anyPreview = rows.some((r) => r.previewPath);
      const jobStatus = anyFinal
        ? "finals_ready"
        : anyPreview
          ? "previews_ready"
          : "draft";

      const [job] = await tx
        .insert(jobs)
        .values({
          userId,
          name: "Examples",
          status: jobStatus,
          photoCount: rows.length,
        })
        .returning();
      if (!job) throw new Error("Failed to create Examples job");

      await tx.insert(photos).values(
        rows.map((r) => ({
          jobId: job.id,
          originalPath: r.originalPath,
          originalName: r.name,
          previewPath: r.previewPath,
          finalPath: r.finalPath,
          ultraPath: r.ultraPath,
          userNotes: r.userNotes,
          // Already-approved end-state so the user lands on a fully-baked
          // workspace: previews are approved and HD/Ultra (when present)
          // are visible. Highest-tier available wins for per-photo status.
          status:
            r.finalPath || r.ultraPath
              ? "final_ready"
              : r.previewPath
                ? "preview_ready"
                : "uploaded",
          approved: r.previewPath ? 1 : 0,
          // Set the monotonic attempt counter to 5 (a full free-regen cycle)
          // so the user's first regeneration on a seeded photo costs 1 credit
          // — the user didn't pay for the initial preview, so they don't get
          // the usual 4 free regenerations on top of it. After that, the
          // normal 5-attempts-per-credit rule applies.
          previewAttemptCount: r.previewPath ? 5 : 0,
        })),
      );

      logger.info({ userId, count: rows.length }, "Seeded user's Examples job");
    });
  } catch (err) {
    // Never block the originating request on a seeding failure — the user
    // will just not see the gallery. Note: because the claim+insert run in
    // a single tx, a failure rolls back the claim too, so the next request
    // can retry cleanly.
    logger.warn({ err, userId }, "Failed to seed Examples job (will retry)");
  }
}
