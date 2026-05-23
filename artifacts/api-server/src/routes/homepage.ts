import {
  Router,
  type IRouter,
  type Request,
  type Response,
} from "express";
import { Readable } from "node:stream";
import { eq, or } from "drizzle-orm";
import { db, homepageSlots } from "@workspace/db";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";

const objectStorageService = new ObjectStorageService();
import { HOMEPAGE_SLOTS } from "./adminHomepage";

const router: IRouter = Router();

const TIERS = ["original", "preview", "final", "ultra"] as const;
type Tier = (typeof TIERS)[number];

// Public landing-page data. Returns one entry per known slot. Each entry
// carries a stable, unauthenticated image URL (`/api/homepage-image/...`)
// instead of the raw GCS object path, so the landing can render with plain
// `<img src>` and not require Clerk auth.
router.get("/homepage", async (_req: Request, res: Response) => {
  const rows = await db.select().from(homepageSlots);
  const byName = new Map(rows.map((r) => [r.slot, r]));
  res.json(
    HOMEPAGE_SLOTS.map((slot) => {
      const r = byName.get(slot);
      if (!r) return { slot, assigned: false as const };
      const best: Tier = r.ultraPath
        ? "ultra"
        : r.finalPath
          ? "final"
          : r.previewPath
            ? "preview"
            : "original";
      return {
        slot,
        assigned: true as const,
        name: r.name,
        caption: r.caption,
        hasPreview: r.previewPath != null,
        hasFinal: r.finalPath != null,
        hasUltra: r.ultraPath != null,
        beforeUrl: `/api/homepage-image/${slot}/original`,
        afterUrl: `/api/homepage-image/${slot}/${best}`,
      };
    }),
  );
});

// Public streaming endpoint for homepage images. The slot/tier pair is
// resolved to a path *server-side* — the client cannot ask for an arbitrary
// GCS path, only for paths the admin has explicitly published as a
// homepage slot.
router.get("/homepage-image/:slot/:tier", async (req: Request, res: Response) => {
  const rawSlot = req.params["slot"];
  const rawTier = req.params["tier"];
  const slot = typeof rawSlot === "string" ? rawSlot : "";
  const tier = (typeof rawTier === "string" ? rawTier : "") as Tier;
  if (!(HOMEPAGE_SLOTS as readonly string[]).includes(slot)) {
    res.status(404).json({ error: "Unknown slot" });
    return;
  }
  if (!TIERS.includes(tier)) {
    res.status(400).json({ error: "Invalid tier" });
    return;
  }
  const [row] = await db
    .select()
    .from(homepageSlots)
    .where(eq(homepageSlots.slot, slot))
    .limit(1);
  if (!row) {
    res.status(404).json({ error: "Slot is empty" });
    return;
  }
  const objectPath =
    tier === "original"
      ? row.originalPath
      : tier === "preview"
        ? row.previewPath
        : tier === "final"
          ? row.finalPath
          : row.ultraPath;
  if (!objectPath) {
    res.status(404).json({ error: "Tier not available for this slot" });
    return;
  }

  try {
    const file = await objectStorageService.getObjectEntityFile(objectPath);
    const response = await objectStorageService.downloadObject(file, 86400);
    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === "cache-control") {
        // Public so CDNs and shared caches can serve it; the content is
        // content-addressed so the bytes never change for a given path.
        res.setHeader(key, "public, max-age=86400, immutable");
      } else {
        res.setHeader(key, value);
      }
    });
    if (response.body) {
      const nodeStream = Readable.fromWeb(
        response.body as unknown as import("node:stream/web").ReadableStream<Uint8Array>,
      );
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    if (err instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Image not found" });
      return;
    }
    req.log?.error({ err }, "Failed to serve homepage image");
    res.status(500).json({ error: "Failed to serve image" });
  }
});

// keep imports usable / silence unused warnings
void or;

export default router;
