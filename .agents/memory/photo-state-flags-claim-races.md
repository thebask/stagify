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

## Don't add a coarse job-level guard to the flag-setting endpoint

The archive/unarchive endpoints originally also returned 409 when
`job.status IN ('analyzing','finalizing')`. This is WRONG: a job is in
`analyzing`/`finalizing` whenever a batch is processing *any* photo, so it
blocked archiving every already-finished photo in the job during normal
processing — users saw "Could not archive… the project might be processing"
for every photo. Removed it.

**Why:** the per-photo guard (reject if the photo ITSELF is analyzing/finalizing)
plus the atomic CAS already make archive and claim mutually exclusive at the row
level, so the job-level guard added nothing for safety and only broke UX.

**Residual accepted tradeoff:** archiving a not-yet-claimed batch target during
the sub-second claim loop makes that batch abort with a clean full refund (the
catch in the batch loops refunds all claimed photos). No data/credit corruption,
just a rare ret riable abort. If it ever becomes frequent, switch the batch loop
from abort-all to skip-only-the-raced-photo on PhotoClaimRaceError.
