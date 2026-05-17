import {
  type ImgHTMLAttributes,
  useEffect,
  useState,
} from "react";
import { customFetch } from "@workspace/api-client-react";

/**
 * Stored object paths in our DB look like `/objects/uploads/<uuid>`. The
 * matching API URL is `${BASE_URL}api/storage/objects/<uuid>`. This helper
 * builds that URL from a DB path.
 */
function buildStorageUrl(path: string): string {
  return `${import.meta.env.BASE_URL}api/storage${path}`;
}

/**
 * LRU cache of object-path → blob URL. Bytes at a given path are immutable
 * in our storage layer (content-addressed UUIDs) so caching by path is
 * safe. Each blob URL pins its underlying Blob in memory, so we cap the
 * cache and revoke evicted URLs to keep memory bounded across long
 * sessions with many high-res photos.
 */
const MAX_CACHE_ENTRIES = 120;
const blobUrlCache = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

function touchCacheEntry(path: string, url: string): void {
  // Map preserves insertion order — re-inserting moves the key to the end
  // (most recently used). Then trim from the front (least recently used).
  blobUrlCache.delete(path);
  blobUrlCache.set(path, url);
  while (blobUrlCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = blobUrlCache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    const oldestUrl = blobUrlCache.get(oldestKey);
    blobUrlCache.delete(oldestKey);
    if (oldestUrl) URL.revokeObjectURL(oldestUrl);
  }
}

async function fetchAsObjectUrl(path: string): Promise<string> {
  const cached = blobUrlCache.get(path);
  if (cached) {
    touchCacheEntry(path, cached);
    return cached;
  }
  const pending = inflight.get(path);
  if (pending) return pending;
  const promise = (async () => {
    const url = buildStorageUrl(path);
    const blob = await customFetch<Blob>(url, { responseType: "blob" });
    const objectUrl = URL.createObjectURL(blob);
    touchCacheEntry(path, objectUrl);
    return objectUrl;
  })();
  inflight.set(path, promise);
  try {
    return await promise;
  } finally {
    inflight.delete(path);
  }
}

/**
 * Fetch an authenticated storage object and return a stable object URL.
 * Returns `null` while the fetch is pending or if `path` is falsy.
 */
export function useObjectUrl(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() =>
    path ? (blobUrlCache.get(path) ?? null) : null,
  );
  useEffect(() => {
    if (!path) {
      setUrl(null);
      return;
    }
    const cached = blobUrlCache.get(path);
    if (cached) {
      setUrl(cached);
      return;
    }
    // Clear any previous blob URL so the <img> doesn't keep showing the
    // wrong photo while the new one is fetched.
    setUrl(null);
    let cancelled = false;
    fetchAsObjectUrl(path)
      .then((resolved) => {
        if (!cancelled) setUrl(resolved);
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
 * Drop-in replacement for `<img src={...}>` for objects served behind
 * `/api/storage/*`. We can't put a Bearer token on a plain <img> tag, so
 * we fetch the bytes via the authenticated API client and render a blob
 * URL. While the fetch is in flight the <img> renders with no src (so
 * the browser shows the parent's background — usually a muted skeleton).
 */
export function AuthImage({ path, ...rest }: AuthImageProps) {
  const url = useObjectUrl(path ?? null);
  if (!url) {
    // Render a transparent placeholder so layout stays stable.
    return <img {...rest} src={undefined} alt={rest.alt ?? ""} />;
  }
  return <img {...rest} src={url} alt={rest.alt ?? ""} />;
}

/**
 * Fetch a storage object and trigger a browser download. Uses the same
 * authenticated fetch path as `AuthImage`.
 */
export async function downloadStorageObject(
  path: string,
  filename: string,
): Promise<void> {
  const url = buildStorageUrl(path);
  const blob = await customFetch<Blob>(url, { responseType: "blob" });
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
