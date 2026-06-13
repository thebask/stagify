---
name: Photo state flags & claim-time races
description: How to safely add a "remove from working set" flag (like archivedAt) to photos without billing/processing races
---

# Adding a per-photo "exclude from processing" flag (e.g. archivedAt)

Stagify charges credits by atomically claiming a photo in `chargeAndClaimPhoto`
(credits.ts) via a conditional UPDATE. Per-photo generation flows
(`/photos/:id/generate-preview|regenerate-preview|generate-final|generate-ultra`)
**do NOT flip `jobs.status`** to analyzing/finalizing — only batch routes do.

So a job-level processing guard is NOT enough to protect a new exclusion flag.
To guarantee an excluded photo can never be processed or billed:

1. Filter the flag (`isNull(...)`) in EVERY operational read of a job's photos:
   `loadJobWithPhotos`, all batch target selects, cancel, every post-op
   status recompute (batch AND single-photo finalizers), ready-email count,
   add-photo count, delete remaining count. Missing one lets a stray excluded
   photo (e.g. status 'uploaded') block job-status transitions.
2. Enforce the flag at claim time at ALL `chargeAndClaimPhoto` call sites via
   `extraWhereSql: sql\`${photos.flag} IS NULL\`` (combine with any existing
   condition like finalPath/ultraPath IS NULL). There were 7 call sites.
3. The mutating endpoint that SETS the flag must (a) reject when `photo.status`
   is analyzing/finalizing, and (b) do an atomic CAS:
   `UPDATE ... WHERE flag IS NULL AND status NOT IN ('analyzing','finalizing')
   RETURNING`, 409 if zero rows. This makes set-flag vs claim mutually
   exclusive at the row level (whichever atomic UPDATE wins, the other fails).

**Why:** code review caught three successive race windows here — per-photo
routes missing the up-front guard, batch finals/ultras missing claim-time
enforcement, and a TOCTOU window where a concurrent per-photo claim flips
status between the endpoint's read and its write. Steps 1–3 close all of them.
