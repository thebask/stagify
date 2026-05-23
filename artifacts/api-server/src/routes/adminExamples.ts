import {
  Router,
  type IRouter,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { eq, desc, and, isNotNull, sql } from "drizzle-orm";
import { db, examplePhotos, photos, jobs, users } from "@workspace/db";

const router: IRouter = Router();

// Examples curation runs as the real admin: ownership checks against the
// admin's own photos rely on `req.userId`. Under impersonation `req.userId`
// is the impersonated user, which would let an admin in "View as" mode
// publish another user's private photos into the global Examples gallery
// (then auto-copied into every new user). Block these routes during
// impersonation; the admin can stop impersonation, curate, and resume.
router.use((req: Request, res: Response, next: NextFunction) => {
  if (req.impersonating) {
    res.status(403).json({
      error:
        "Stop impersonation to manage the Examples gallery (curation must run as your real admin account).",
    });
    return;
  }
  next();
});

// Resolve the real admin's user id. With impersonation already blocked
// above, `req.userId` is the admin's canonical DB id.
async function getAdminUserId(req: Request): Promise<string | null> {
  return req.userId ?? null;
}
// Keep the unused-import linter happy: `users` is exported in case we later
// want to gate on banned-admin state from here.
void users;

// List the curated Examples gallery (the source-of-truth rows the admin
// manages). Returns rows in display order.
router.get("/examples", async (_req: Request, res: Response) => {
  const rows = await db
    .select()
    .from(examplePhotos)
    .orderBy(examplePhotos.sortOrder, examplePhotos.id);
  res.json(
    rows.map((r) => ({
      id: r.id,
      sortOrder: r.sortOrder,
      name: r.name,
      originalPath: r.originalPath,
      previewPath: r.previewPath,
      finalPath: r.finalPath,
      ultraPath: r.ultraPath,
      userNotes: r.userNotes,
      sourcePhotoId: r.sourcePhotoId,
      createdAt: r.createdAt.toISOString(),
    })),
  );
});

// Photo picker source: the calling admin's own photos that have at least
// a preview generated. Returned with job context so the admin can locate
// the source.
router.get("/examples/source-photos", async (req: Request, res: Response) => {
  const adminId = await getAdminUserId(req);
  if (!adminId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const rows = await db
    .select({ photo: photos, jobName: jobs.name, jobId: jobs.id })
    .from(photos)
    .innerJoin(jobs, eq(jobs.id, photos.jobId))
    .where(and(eq(jobs.userId, adminId), isNotNull(photos.previewPath)))
    .orderBy(desc(photos.updatedAt))
    .limit(200);
  res.json(
    rows.map((r) => ({
      id: r.photo.id,
      jobId: r.jobId,
      jobName: r.jobName,
      originalName: r.photo.originalName,
      originalPath: r.photo.originalPath,
      previewPath: r.photo.previewPath,
      finalPath: r.photo.finalPath,
      ultraPath: r.photo.ultraPath,
      userNotes: r.photo.userNotes,
    })),
  );
});

router.post("/examples", async (req: Request, res: Response) => {
  const body = req.body as {
    photoId?: unknown;
    name?: unknown;
  };
  const photoId = Number(body.photoId);
  if (!Number.isInteger(photoId) || photoId <= 0) {
    res.status(400).json({ error: "photoId must be a positive integer" });
    return;
  }
  const adminId = await getAdminUserId(req);
  if (!adminId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const [row] = await db
    .select({ photo: photos })
    .from(photos)
    .innerJoin(jobs, eq(jobs.id, photos.jobId))
    .where(and(eq(photos.id, photoId), eq(jobs.userId, adminId)))
    .limit(1);
  if (!row) {
    res.status(404).json({ error: "Source photo not found (must be one of your own)" });
    return;
  }
  if (!row.photo.previewPath) {
    res.status(400).json({ error: "Photo has no preview yet — generate one first" });
    return;
  }
  const name =
    typeof body.name === "string" && body.name.trim().length > 0
      ? body.name.trim().slice(0, 120)
      : row.photo.originalName;

  const [[{ maxOrder }]] = await Promise.all([
    db
      .execute<{ maxOrder: number | null }>(
        sql`SELECT COALESCE(MAX(sort_order), -1) AS "maxOrder" FROM example_photos`,
      )
      .then((r) => [r.rows[0] ?? { maxOrder: -1 }]),
  ]);

  const [created] = await db
    .insert(examplePhotos)
    .values({
      sortOrder: (maxOrder ?? -1) + 1,
      name,
      originalPath: row.photo.originalPath,
      previewPath: row.photo.previewPath,
      finalPath: row.photo.finalPath,
      ultraPath: row.photo.ultraPath,
      userNotes: row.photo.userNotes,
      sourcePhotoId: row.photo.id,
    })
    .returning();
  res.status(201).json({
    id: created!.id,
    sortOrder: created!.sortOrder,
    name: created!.name,
    originalPath: created!.originalPath,
    previewPath: created!.previewPath,
    finalPath: created!.finalPath,
    ultraPath: created!.ultraPath,
    userNotes: created!.userNotes,
    sourcePhotoId: created!.sourcePhotoId,
    createdAt: created!.createdAt.toISOString(),
  });
});

router.delete("/examples/:id", async (req: Request, res: Response) => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  await db.delete(examplePhotos).where(eq(examplePhotos.id, id));
  res.status(204).end();
});

router.patch("/examples/reorder", async (req: Request, res: Response) => {
  const body = req.body as { orderedIds?: unknown };
  const ids = Array.isArray(body.orderedIds) ? body.orderedIds : null;
  if (!ids || ids.some((v) => !Number.isInteger(v))) {
    res.status(400).json({ error: "orderedIds must be an array of integers" });
    return;
  }
  await db.transaction(async (tx) => {
    for (let i = 0; i < ids.length; i++) {
      await tx
        .update(examplePhotos)
        .set({ sortOrder: i })
        .where(eq(examplePhotos.id, ids[i] as number));
    }
  });
  res.json({ ok: true });
});

export default router;
