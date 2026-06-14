---
name: Virtually Staged watermark / disclosure
description: Where the "Virtually staged" disclosure is rendered vs. burned into bytes
---

# "Virtually Staged" disclosure has TWO distinct mechanisms

1. **UI caption** — the AI prompt forbids rendering any text into the image, and
   the app shows a "Virtually staged photo" caption *below* finals in the UI.
   This is display-only; it is NOT part of the downloaded file bytes.

2. **Burned-in watermark (download only)** — the per-photo "With watermark"
   button on job-details downloads a copy with a translucent pill + white
   "Virtually Staged" text composited into the bottom-right corner. This is done
   **entirely client-side** in `auth-image.tsx` (`drawWatermark` +
   `encodeBlobAsJpeg(source, watermark)` on the canvas re-encode path, triggered
   via `downloadStorageObject(path, name, { watermark })`). The stored render
   bytes are never modified; the badge exists only on the downloaded JPEG.

**Why client-side:** avoids a DB migration / new object copies / API restart on
a live production app — lowest-risk way to deliver a watermarked file.

**Fail-closed rule:** when a watermark is requested, `encodeBlobAsJpeg` must
THROW on any decode/encode failure (never return the un-watermarked source).
Watermarking is an MLS/portal compliance feature, so silently downloading the
original would defeat its purpose. Normal (non-watermark) downloads stay
fail-open (return source) since some file beats none.
