import {
  Router,
  type IRouter,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { eq, and } from "drizzle-orm";
import { db, homepageSlots, photos, jobs } from "@workspace/db";

const router: IRouter = Router();

export const HOMEPAGE_SLOTS = [
  "hero_before",
  "hero_after",
  "tour_1",
  "tour_2",
  "tour_3",
  "tour_4",
  "tour_5",
] as const;
export type HomepageSlotName = (typeof HOMEPAGE_SLOTS)[number];

function isValidSlot(s: string): s is HomepageSlotName {
  return (HOMEPAGE_SLOTS as readonly string[]).includes(s);
}

// Block during impersonation for the same reason as adminExamples: an
// admin in "View as user" mode would otherwise be able to publish another
// user's private photos as the public landing-page hero.
router.use((req: Request, res: Response, next: NextFunction) => {
  if (req.impersonating) {
    res.status(403).json({
      error:
        "Stop impersonation to manage homepage slots (curation must run as your real admin account).",
    });
    return;
  }
  next();
});

// List every slot, with the current assignment (or null when unassigned).
router.get("/homepage-slots", async (_req: Request, res: Response) => {
  const rows = await db.select().from(homepageSlots);
  const byName = new Map(rows.map((r) => [r.slot, r]));
  res.json(
    HOMEPAGE_SLOTS.map((slot) => {
      const r = byName.get(slot);
      return r
        ? {
            slot,
            assigned: true as const,
            name: r.name,
            originalPath: r.originalPath,
            previewPath: r.previewPath,
            finalPath: r.finalPath,
            ultraPath: r.ultraPath,
            caption: r.caption,
            sourcePhotoId: r.sourcePhotoId,
            updatedAt: r.updatedAt.toISOString(),
          }
        : { slot, assigned: false as const };
    }),
  );
});

router.put("/homepage-slots/:slot", async (req: Request, res: Response) => {
  const rawSlot = req.params["slot"];
  const slot = typeof rawSlot === "string" ? rawSlot : "";
  if (!isValidSlot(slot)) {
    res.status(400).json({ error: `Unknown slot. Valid: ${HOMEPAGE_SLOTS.join(", ")}` });
    return;
  }
  const body = req.body as { photoId?: unknown; caption?: unknown };
  const photoId = Number(body.photoId);
  if (!Number.isInteger(photoId) || photoId <= 0) {
    res.status(400).json({ error: "photoId must be a positive integer" });
    return;
  }
  const adminId = req.userId;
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

  const caption =
    typeof body.caption === "string" && body.caption.trim().length > 0
      ? body.caption.trim().slice(0, 240)
      : null;

  await db
    .insert(homepageSlots)
    .values({
      slot,
      name: row.photo.originalName,
      originalPath: row.photo.originalPath,
      previewPath: row.photo.previewPath,
      finalPath: row.photo.finalPath,
      ultraPath: row.photo.ultraPath,
      caption,
      sourcePhotoId: row.photo.id,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: homepageSlots.slot,
      set: {
        name: row.photo.originalName,
        originalPath: row.photo.originalPath,
        previewPath: row.photo.previewPath,
        finalPath: row.photo.finalPath,
        ultraPath: row.photo.ultraPath,
        caption,
        sourcePhotoId: row.photo.id,
        updatedAt: new Date(),
      },
    });

  res.json({ ok: true });
});

router.delete("/homepage-slots/:slot", async (req: Request, res: Response) => {
  const rawSlot = req.params["slot"];
  const slot = typeof rawSlot === "string" ? rawSlot : "";
  if (!isValidSlot(slot)) {
    res.status(400).json({ error: "Unknown slot" });
    return;
  }
  await db.delete(homepageSlots).where(eq(homepageSlots.slot, slot));
  res.status(204).end();
});

export default router;
