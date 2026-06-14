import {
  type ImgHTMLAttributes,
  useEffect,
  useState,
} from "react";
import { customFetch } from "@workspace/api-client-react";

/**
 * Stored object paths in our DB look like `/objects/uploads/<uuid>`. The
 * matching API URLs are:
 *  - `${BASE_URL}api/storage/sign?path=...` → returns `{ url, expiresAt }`
 *    where `url` is a short-lived signed GCS URL the <img> tag can load
 *    directly (used by `AuthImage` for fast native rendering).
 *  - `${BASE_URL}api/storage/objects/<uuid>` → streams the bytes through
 *    our API server (used by `downloadStorageObject` to trigger a
 *    browser download with our chosen filename via Bearer auth).
 */
function buildSignUrl(path: string): string {
  return `${import.meta.env.BASE_URL}api/storage/sign?path=${encodeURIComponent(path)}`;
}

function buildStorageStreamUrl(path: string): string {
  return `${import.meta.env.BASE_URL}api/storage${path}`;
}

type SignedEntry = { url: string; expiresAtMs: number };

/**
 * LRU cache of object-path → signed GCS URL. The signed URL is valid for
 * ~1h; we treat it as expired ~5 minutes early so a slow render doesn't
 * land just after it lapses. Bytes at a given path are immutable
 * (content-addressed UUIDs) so caching by path is safe.
 */
const MAX_CACHE_ENTRIES = 200;
const EARLY_EXPIRY_MS = 5 * 60 * 1000;
const signedUrlCache = new Map<string, SignedEntry>();
const inflight = new Map<string, Promise<SignedEntry>>();

function isFresh(entry: SignedEntry | undefined): entry is SignedEntry {
  return !!entry && entry.expiresAtMs - EARLY_EXPIRY_MS > Date.now();
}

function touchCacheEntry(path: string, entry: SignedEntry): void {
  // Map preserves insertion order — re-inserting moves the key to the end
  // (most recently used). Then trim from the front (least recently used).
  signedUrlCache.delete(path);
  signedUrlCache.set(path, entry);
  while (signedUrlCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = signedUrlCache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    signedUrlCache.delete(oldestKey);
  }
}

async function fetchSignedUrl(path: string): Promise<SignedEntry> {
  const cached = signedUrlCache.get(path);
  if (isFresh(cached)) {
    touchCacheEntry(path, cached);
    return cached;
  }
  const pending = inflight.get(path);
  if (pending) return pending;
  const promise = (async () => {
    const data = await customFetch<{ url: string; expiresAt: string }>(
      buildSignUrl(path),
    );
    const entry: SignedEntry = {
      url: data.url,
      expiresAtMs: new Date(data.expiresAt).getTime(),
    };
    touchCacheEntry(path, entry);
    return entry;
  })();
  inflight.set(path, promise);
  try {
    return await promise;
  } finally {
    inflight.delete(path);
  }
}

/**
 * Fetch a signed GCS URL for an authenticated storage object. Returns
 * `null` while the fetch is pending or if `path` is falsy. Once it
 * returns a string, that URL can be dropped straight into <img src> and
 * the browser will stream the bytes directly from GCS.
 */
export function useObjectUrl(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() => {
    if (!path) return null;
    const cached = signedUrlCache.get(path);
    return isFresh(cached) ? cached.url : null;
  });
  useEffect(() => {
    if (!path) {
      setUrl(null);
      return;
    }
    const cached = signedUrlCache.get(path);
    if (isFresh(cached)) {
      setUrl(cached.url);
      return;
    }
    // Clear any previous URL so the <img> doesn't keep showing the
    // wrong photo while the new one is fetched.
    setUrl(null);
    let cancelled = false;
    fetchSignedUrl(path)
      .then((entry) => {
        if (!cancelled) setUrl(entry.url);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);
  return url;
}

type AuthImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  path: string | null | undefined;
};

/**
 * Drop-in replacement for `<img src={...}>` for private storage objects.
 * Resolves the path to a short-lived signed GCS URL and loads the bytes
 * natively via the browser's image pipeline (progressive decode, HTTP
 * cache, lazy load).
 *
 * Important: while the signed URL is being fetched, we render NOTHING
 * (not an empty <img>). An <img> with no src triggers the browser's
 * broken-image placeholder icon, which looks like a load error to the
 * user. The parent container provides its own skeleton/background.
 */
export function AuthImage({ path, loading, ...rest }: AuthImageProps) {
  const url = useObjectUrl(path ?? null);
  if (!url) {
    return null;
  }
  return (
    <img
      {...rest}
      src={url}
      alt={rest.alt ?? ""}
      loading={loading ?? "lazy"}
      decoding="async"
    />
  );
}

/** Draw a rounded rectangle path on the canvas context. */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Burn a "Virtually Staged" style disclosure label into the bottom-right
 * corner of the canvas. Sizes everything relative to the image width so
 * the badge looks consistent across preview / HD / Ultra resolutions. A
 * translucent dark pill keeps the white text legible over any image.
 */
function drawWatermark(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  text: string,
): void {
  const fontSize = Math.max(16, Math.round(w * 0.022));
  ctx.font = `600 ${fontSize}px -apple-system, system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const padX = Math.round(fontSize * 0.9);
  const padY = Math.round(fontSize * 0.55);
  const textW = ctx.measureText(text).width;
  const rectW = Math.round(textW + padX * 2);
  const rectH = Math.round(fontSize + padY * 2);
  const margin = Math.round(w * 0.018);
  const rectX = w - rectW - margin;
  const rectY = h - rectH - margin;
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  roundRectPath(ctx, rectX, rectY, rectW, rectH, Math.round(rectH * 0.28));
  ctx.fill();
  // Subtle shadow so the text reads even if the pill sits over a bright area.
  ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
  ctx.shadowBlur = Math.round(fontSize * 0.25);
  ctx.fillStyle = "rgba(255, 255, 255, 0.97)";
  ctx.fillText(text, rectX + rectW / 2, rectY + rectH / 2 + 1);
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
}

/**
 * Render the given image blob into a JPEG blob via an offscreen canvas.
 * Falls back to the original blob if the source can't be decoded or the
 * JPEG re-encode fails — better to download something than nothing.
 *
 * When `watermark` text is supplied, the disclosure label is burned into
 * the bottom-right corner before encoding (this forces a re-encode even
 * for JPEG sources).
 *
 * Quality 0.95 keeps the result visually indistinguishable from the
 * source PNG while shrinking file size dramatically (typical 3–5× for
 * photographic content).
 */
async function encodeBlobAsJpeg(source: Blob, watermark?: string): Promise<Blob> {
  // Watermark mode is a compliance feature (MLS / portal disclosure): it must
  // NEVER silently hand back the un-watermarked original. So when `watermark`
  // is set we fail CLOSED — any decode/encode error propagates and the caller
  // surfaces a "Download failed" toast. Normal downloads stay fail-open
  // (return the source) because getting *some* file beats getting none.
  try {
    if (!watermark && source.type === "image/jpeg") return source;
    const bitmap = await createImageBitmap(source);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        if (watermark) throw new Error("Canvas 2D context unavailable");
        return source;
      }
      // JPEG has no alpha channel — paint a white background first so
      // any transparent pixels in the source render as white, not black.
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0);
      if (watermark) {
        drawWatermark(ctx, canvas.width, canvas.height, watermark);
      }
      const jpeg = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), "image/jpeg", 0.95);
      });
      if (!jpeg) {
        if (watermark) throw new Error("Canvas toBlob returned null");
        return source;
      }
      return jpeg;
    } finally {
      bitmap.close();
    }
  } catch (err) {
    if (watermark) throw err;
    return source;
  }
}

/** Force a `.jpg` extension on a filename, replacing any existing one. */
function withJpegExtension(filename: string): string {
  return filename.replace(/\.[a-zA-Z0-9]{1,5}$/, "") + ".jpg";
}

/**
 * Try to "share" the file via the Web Share API (iOS Safari surfaces the
 * native share sheet, where the user can pick "Save Image" / "Save to
 * Files"). Returns `true` if the share was initiated, `false` otherwise.
 *
 * We must check `canShare({ files })` BEFORE calling `share` because
 * many desktop browsers expose `navigator.share` but cannot share files
 * — calling without the check throws.
 *
 * A user-cancelled share (AbortError) is treated as success so we do NOT
 * fall through to a second download attempt that would re-open the file.
 */
async function tryShareFile(jpeg: Blob, filename: string): Promise<boolean> {
  try {
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
      share?: (data: ShareData) => Promise<void>;
    };
    if (typeof nav.share !== "function" || typeof nav.canShare !== "function") {
      return false;
    }
    const file = new File([jpeg], filename, { type: "image/jpeg" });
    const data: ShareData = { files: [file] };
    if (!nav.canShare(data)) return false;
    try {
      await nav.share(data);
    } catch (err) {
      // User dismissed the share sheet → don't fall back to a download.
      if (err instanceof Error && err.name === "AbortError") return true;
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Detect iOS Safari (incl. iPadOS Safari masquerading as Mac). On these
 * browsers `<a download>` of a blob URL silently opens the blob in the
 * current tab instead of saving — the only reliable save paths are the
 * Web Share sheet or opening in a new tab so the user can long-press →
 * "Save to Photos".
 */
function isIosSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const isIDevice = /iPad|iPhone|iPod/.test(ua);
  const isIpadOs =
    navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return isIDevice || isIpadOs;
}

/**
 * Fetch a storage object, re-encode it as JPEG, and surface it to the
 * user as a download. We re-encode (instead of downloading the raw PNG
 * bytes) because real-estate listing portals and MLS uploaders expect
 * JPEG.
 *
 * Save strategies, in order:
 *   1. Web Share API with files (iOS Safari → share sheet → Save Image).
 *   2. `<a download>` blob URL (desktop Chrome / Firefox / Edge / Safari).
 *   3. Open the blob URL in a new tab as a last resort (iOS Safari
 *      without share API → user long-presses → "Save to Photos").
 */
export async function downloadStorageObject(
  path: string,
  filename: string,
  options?: { watermark?: string },
): Promise<void> {
  // Prefer the short-lived signed GCS URL over the API stream. The same
  // bytes were already pulled by the on-screen <img> through `AuthImage`,
  // so the browser's HTTP cache short-circuits this fetch and the
  // download feels instant. The signed URL is itself memoized in
  // `signedUrlCache`, so we don't even hit `/api/storage/sign` again on
  // repeated clicks.
  const finalName = withJpegExtension(filename);
  let raw: Blob;
  try {
    const signed = await fetchSignedUrl(path);
    const resp = await fetch(signed.url);
    if (!resp.ok) throw new Error(`status ${resp.status}`);
    raw = await resp.blob();
  } catch {
    // Fall back to the authenticated streaming endpoint if the signed
    // URL pathway fails for any reason (CORS, signed-URL expiry, etc).
    const url = buildStorageStreamUrl(path);
    raw = await customFetch<Blob>(url, { responseType: "blob" });
  }
  // Re-encoding PNG → JPEG can take 1–2s for HD/Ultra renders on a
  // mid-range laptop, so skip it whenever the source is already JPEG
  // (the function does this internally, but the early return makes the
  // hot path obvious here too). A watermark always forces a re-encode.
  const watermark = options?.watermark;
  const jpeg = watermark
    ? await encodeBlobAsJpeg(raw, watermark)
    : raw.type === "image/jpeg"
      ? raw
      : await encodeBlobAsJpeg(raw);

  // On iOS Safari, try the share sheet first — it's the only way the
  // user can actually save the image into Photos / Files.
  if (isIosSafari()) {
    const shared = await tryShareFile(jpeg, finalName);
    if (shared) return;
  }

  const objectUrl = URL.createObjectURL(jpeg);
  try {
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = finalName;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    // iOS Safari ignores the `download` attribute on blob URLs and just
    // navigates away (or does nothing). Detect that case and open the
    // blob in a new tab so the user can long-press to save.
    if (isIosSafari()) {
      const win = window.open(objectUrl, "_blank");
      if (!win) {
        // Popup blocked — last-ditch: navigate this tab to the blob so
        // the image is at least visible and saveable via long-press.
        window.location.href = objectUrl;
      }
    }
  } finally {
    // Give the new tab / download time to grab the URL before revoking.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }
}
