import { Router, type IRouter, type Request, type Response } from "express";
import { Readable } from "stream";
import { and, eq, or, sql } from "drizzle-orm";
import { db, photos, jobs } from "@workspace/db";
import {
  RequestUploadUrlBody,
  RequestUploadUrlResponse,
} from "@workspace/api-zod";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

/**
 * POST /storage/uploads/request-url
 *
 * Request a presigned URL for file upload.
 * The client sends JSON metadata (name, size, contentType) — NOT the file.
 * Then uploads the file directly to the returned presigned URL.
 */
router.post("/storage/uploads/request-url", requireAuth, async (req: Request, res: Response) => {
  // requireAuth has populated req.userId (and respected impersonation, so an
  // admin viewing-as another user uploads into that user's namespace).
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const parsed = RequestUploadUrlBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Missing or invalid required fields" });
    return;
  }

  // Server-side guards on the declared metadata. These mirror the client-side
  // checks in new-job.tsx; enforcing them here means an attacker bypassing the
  // UI cannot obtain a signed upload URL for an oversized or non-image file.
  const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
  const ALLOWED_UPLOAD_TYPES = new Set([
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
    "image/tiff",
  ]);

  try {
    const { name, size, contentType } = parsed.data;

    if (size > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: "File too large (max 25 MB)" });
      return;
    }
    if (!ALLOWED_UPLOAD_TYPES.has(contentType.toLowerCase())) {
      res.status(400).json({ error: "Unsupported file type; only image uploads are accepted" });
      return;
    }

    const uploadURL = await objectStorageService.getObjectEntityUploadURL(userId);
    const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);

    res.json(
      RequestUploadUrlResponse.parse({
        uploadURL,
        objectPath,
        metadata: { name, size, contentType },
      }),
    );
  } catch (error) {
    req.log.error({ err: error }, "Error generating upload URL");
    res.status(500).json({ error: "Failed to generate upload URL" });
  }
});

/**
 * GET /storage/public-objects/*
 *
 * Serve public assets from PUBLIC_OBJECT_SEARCH_PATHS.
 * These are unconditionally public — no authentication or ACL checks.
 */
router.get("/storage/public-objects/*filePath", async (req: Request, res: Response) => {
  try {
    const raw = req.params.filePath;
    const filePath = Array.isArray(raw) ? raw.join("/") : raw;
    const file = await objectStorageService.searchPublicObject(filePath);
    if (!file) {
      res.status(404).json({ error: "File not found" });
      return;
    }

    const response = await objectStorageService.downloadObject(file);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    req.log.error({ err: error }, "Error serving public object");
    res.status(500).json({ error: "Failed to serve public object" });
  }
});

/**
 * GET /storage/objects/*
 *
 * Serve private object entities from PRIVATE_OBJECT_DIR.
 *
 * Auth + ownership check:
 *  - The request must come from a signed-in user (Clerk session).
 *  - The requested object path must be referenced by a photo whose parent
 *    job is owned by the same user, OR be in that photo's previous-previews
 *    history. Otherwise we 403.
 *
 * This is what prevents anyone with a guessed UUID from downloading
 * another agent's listing photos.
 */
/**
 * GET /storage/sign?path=/objects/<entityId>
 *
 * Return a short-lived signed GCS URL so the browser can load the image
 * natively via <img src>, instead of proxying the bytes through this API
 * server. Authentication + ownership check are identical to
 * /storage/objects/*; the only difference is what we return.
 *
 * Why this exists: streaming every photo through Node was slow (double
 * hop GCS→server→browser, no progressive rendering, no browser HTTP cache,
 * no lazy loading). Now the heavy bytes flow directly from GCS to the
 * browser; the API server only does the cheap auth + sign call.
 */
router.get("/storage/sign", requireAuth, async (req: Request, res: Response) => {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const rawPath = req.query.path;
  const objectPath = typeof rawPath === "string" ? rawPath : "";
  if (!objectPath.startsWith("/objects/")) {
    res.status(400).json({ error: "Invalid object path" });
    return;
  }
  try {
    const [owned] = await db
      .select({ photoId: photos.id })
      .from(photos)
      .innerJoin(jobs, eq(jobs.id, photos.jobId))
      .where(
        and(
          eq(jobs.userId, userId),
          or(
            eq(photos.originalPath, objectPath),
            eq(photos.previewPath, objectPath),
            eq(photos.finalPath, objectPath),
            eq(photos.ultraPath, objectPath),
            sql`${photos.previousPreviews}::jsonb @> ${JSON.stringify([objectPath])}::jsonb`,
          ),
        ),
      )
      .limit(1);
    if (!owned) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const ttlSec = 3600;
    const url = await objectStorageService.getObjectEntityDownloadURL(objectPath, ttlSec);
    // Tell intermediaries this response is per-user; the signed URL inside
    // is short-lived but still sensitive.
    res.setHeader("Cache-Control", "private, max-age=0, must-revalidate");
    res.json({
      url,
      expiresAt: new Date(Date.now() + ttlSec * 1000).toISOString(),
    });
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Object not found" });
      return;
    }
    req.log.error({ err: error }, "Error signing object URL");
    res.status(500).json({ error: "Failed to sign object URL" });
  }
});

router.get("/storage/objects/*path", requireAuth, async (req: Request, res: Response) => {
  // Use req.userId (not getAuth(req).userId) so that admin impersonation is
  // respected: when an admin is viewing-as another user, ownership is checked
  // against that user's jobs, not the admin's. Without this, every photo
  // request during an impersonation session returned 403.
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : raw;
    const objectPath = `/objects/${wildcardPath}`;

    // Ownership check: is this object referenced by any photo whose parent
    // job belongs to this user? Includes current preview, original upload,
    // final render, and the version history JSON array.
    const [owned] = await db
      .select({ photoId: photos.id })
      .from(photos)
      .innerJoin(jobs, eq(jobs.id, photos.jobId))
      .where(
        and(
          eq(jobs.userId, userId),
          or(
            eq(photos.originalPath, objectPath),
            eq(photos.previewPath, objectPath),
            eq(photos.finalPath, objectPath),
            eq(photos.ultraPath, objectPath),
            sql`${photos.previousPreviews}::jsonb @> ${JSON.stringify([objectPath])}::jsonb`,
          ),
        ),
      )
      .limit(1);
    if (!owned) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);

    // Uploads are content-addressed by UUID, so the bytes at a given path
    // never change. Cache aggressively in the browser so reopening a project
    // doesn't re-stream every photo through the API server.
    const response = await objectStorageService.downloadObject(objectFile, 31536000);

    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === "cache-control") {
        res.setHeader(key, "private, max-age=31536000, immutable");
      } else {
        res.setHeader(key, value);
      }
    });

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, "Object not found");
      res.status(404).json({ error: "Object not found" });
      return;
    }
    req.log.error({ err: error }, "Error serving object");
    res.status(500).json({ error: "Failed to serve object" });
  }
});

export default router;
