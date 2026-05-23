# Stagify

English-language web app for AI virtual home staging targeted at the U.S. real
estate market. A real-estate agent uploads phone photos of empty or cluttered
rooms; Stagify analyzes each photo (GPT vision), builds a parametric prompt
(fixed editorial preamble + per-room dynamic block), generates low-res previews
(gpt-image-1), the user approves, and final high-res versions are then generated
with a "Virtually staged photo" disclosure watermark.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server
- `pnpm --filter @workspace/stagify run dev` — run the Stagify frontend
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL`, `SESSION_SECRET`, Clerk keys, Stripe keys (managed via Replit integrations)

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- Auth: Clerk (Google + email)
- Payments: Stripe (credit packs, USD)
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `lib/api-spec/openapi.yaml` — API contract (source of truth for Orval hooks + Zod)
- `lib/db/src/schema/{jobs,photos,users,creditTransactions}.ts` — DB schema (Drizzle)
- `artifacts/api-server/src/routes/jobs.ts` — job/photo routes
- `artifacts/api-server/src/routes/credits.ts` — Stripe checkout + credit pack routes (USD)
- `artifacts/api-server/src/lib/staging.ts` — AI pipeline (vision + prompt + image edit)
- `artifacts/api-server/src/lib/objectStorage.ts` — GCS upload/download via internal signer
- `artifacts/api-server/src/lib/credits.ts` — credit grant/refund helpers, signup bonus
- `artifacts/api-server/src/lib/impersonation.ts` — signed cookie helpers for admin "View as user"
- `artifacts/api-server/src/lib/examples.ts` — lazy per-user duplication of the admin Examples gallery
- `artifacts/api-server/src/routes/adminExamples.ts` — admin CRUD for the Examples gallery
- `lib/db/src/schema/examplePhotos.ts` — curated Examples gallery (source-of-truth rows)
- `artifacts/api-server/src/middlewares/requireAdmin.ts` — `ADMIN_EMAILS` env allowlist (comma-separated)
- `artifacts/stagify/src/pages/{landing,home,new-job,job-details}.tsx` — main UI
- `artifacts/stagify/src/components/{layout,buy-credits-modal}.tsx` — shell + Stripe checkout entry
- `artifacts/stagify/src/index.css` — editorial palette (cream + olive) and typography (Fraunces serif + Plus Jakarta Sans)

## Output quality target (canonical reference)

Reference brief from a Miami real-estate professional for what a "good" Stagify
output should look like. Both the AI prompt (`staging.ts:FIXED_PREAMBLE` →
"OUTPUT SPECIFICATION" + "MLS COMPLIANCE" sections) and the upload tips card on
`new-job.tsx` are derived from this. Keep them in sync if you update either.

- **Format**: JPG, landscape orientation, 3:2 or 4:3 aspect ratio
- **Resolution**: ≥ 2048&nbsp;px wide (ideal 2500–4000&nbsp;px on long side)
- **Lens**: 16–24&nbsp;mm equivalent wide-angle, clean verticals, no fisheye
- **Editing style**: natural, photorealistic, no AI tells; matches a typical
  Miami real-estate photographer's portfolio.

**MLS compliance (Miami)**:

- No people or pets in photos
- TV / monitor screens stay OFF (no brand or content replacements)
- Twilight edits allowed only if realistic
- AI sky replacement is OK if realistic (no fantasy skies)
- Community amenities only if they belong to the property/HOA

## Architecture decisions

- Per-job sequential photo pipeline (not parallel) to avoid saturating the AI
  integrations proxy rate limit.
- Job-level processing state (`analyzing|finalizing|previews_ready|finals_ready|error`);
  409 guard against double-starting the same pipeline.
- Content-type read from GCS object metadata and propagated all the way to
  `toFile`/data URLs — no hard-coded PNG assumption.
- Fixed editorial preamble + per-room dynamic block assembled in
  `staging.ts:buildPrompt`, modeled on the examples in
  `attached_assets/Pasted-Make-the-image-look-like-*`.
- Frontend uses only generated hooks from `@workspace/api-client-react`; no
  manual `fetch`.
- Credits are charged up-front per photo at preview generation; refunded
  per-photo on failure or cancel. Final renders are included.
- **Regeneration "5 attempts per credit" rule**: the initial preview costs
  1 credit. Regenerations 1–4 on the same photo are free; the 5th
  regeneration costs 1 credit again, then the next 4 are free, and so on
  every 5 attempts. Canonical billing basis is the monotonic
  `photos.previewAttemptCount` column (NOT `previousPreviews.length`,
  which is capped at 10 and editable by the user via
  `/photos/:id/delete-preview-version`). Every preview claim site
  (`/jobs/:id/generate-previews`, `/photos/:id/generate-preview`,
  `/photos/:id/regenerate-preview`) bumps the counter and sets
  `processingTier` explicitly in the same tx as the charge+claim.
  Regenerate computes `shouldCharge = prevAttemptCount % 5 === 0` and
  passes `amount: 0` to `chargeAndClaimPhoto` for free attempts. Free
  attempts are flagged with `processingTier = "preview_free"` so
  `processPhotoPreview` skips refunds on failure and `recoverStuckJobs`
  refunds 0 on boot/sweep. Paid claim sites always reset
  `processingTier = "preview"` to clear any stale free flag.
- New users get 5 free signup credits, granted lazily on first authenticated
  API call (`signupBonusGranted` flag).

## Product

- Public marketing landing page in English (hero, before/after, how it works,
  who it's for, USD pricing, testimonials, NAR/MLS-aligned FAQ, CTA, footer).
- Sign-up / sign-in via Clerk (Google + email).
- Project list with visual status, new-project flow with drag-and-drop (max 10 photos).
- Job workspace: photo grid with per-photo status, side-by-side before/after
  previews, approval/regeneration, final render, single download or "Download all".
- Entire UI in English; "Virtually staged photo" watermark below every final
  (real-estate disclosure).

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Admin

- Admins are identified by the `ADMIN_EMAILS` env var (comma-separated lowercase
  emails). When the caller's Clerk email is in that set, `/credits/me` returns
  `isAdmin: true`, which unlocks the Admin link in the user menu and the
  `/app/admin` dashboard (overview / users / usage / payments).
- **Impersonation ("View as user")**: in the Users tab the admin clicks
  "View as" on any row → `POST /admin/impersonate/:id` sets a signed HttpOnly
  cookie `stagify_impersonate` (HMAC-SHA256 over `SESSION_SECRET`, 8h TTL).
  On every subsequent request, `requireAuth` validates the cookie, overrides
  `req.userId` to the target user, but **keeps `req.userEmail` at the admin's
  real email** so `requireAdmin` keeps passing and the admin can stop the
  session. An amber banner at the top of every page shows "Impersonating
  <email> — Exit impersonation" (`POST /admin/impersonate/stop` clears the
  cookie). Moderation while impersonated reuses the existing per-user
  endpoints (delete photo/job, regenerate, etc.) — no separate admin routes
  needed.

## Examples gallery (admin-curated demo project)

- Admins curate a global "Examples" gallery in the Admin → Examples tab:
  pick photos from their own projects (must already have a preview), reorder,
  delete. Source-of-truth lives in the `example_photos` table — each row is
  a snapshot of the source photo's paths + name + notes, so deleting/editing
  the source photo later does not break the gallery.
- First time any user calls `GET /jobs`, `lib/examples.ts:ensureUserHasExamplesJob`
  atomically claims `users.examplesSeededAt` (single conditional UPDATE …
  RETURNING) and, in the same transaction, creates a personal "Examples"
  job that duplicates every gallery entry into the user's own `photos`
  rows. Object storage paths are shared verbatim (content-addressed; never
  overwritten), so no bytes are copied.
- Seeded photos start with `previewAttemptCount = 5`. Under the
  5-attempts-per-credit rule this means the user's first regeneration
  costs 1 credit (no free starter regenerations) since they never paid the
  initial preview; subsequent regenerations follow the normal cycle.
- Seeding is one-shot per user: deleting the Examples job does NOT
  recreate it, and changes the admin makes to the gallery do NOT
  retroactively touch users who already received their copy.
- The admin curation routes (`/admin/examples*`) are blocked while an
  admin is impersonating a user — otherwise "View as" would let the
  admin publish another user's private photos into the global gallery.

## Operations & monitoring

- **Errors**: structured pino logs only (no Sentry by design — keeps bundle
  lean and avoids extra signup). Add a hosted log/error service later if
  traffic grows.
- **PostHog analytics** (optional, consent-gated): set `VITE_POSTHOG_KEY` and
  optionally `VITE_POSTHOG_HOST` (default `https://us.i.posthog.com`). Events
  fire only after the user accepts the cookie banner.
  Tracked events: `signed_in`, `render_started`, `purchase_completed`.
- **Per-user rate limit**: `MAX_INFLIGHT_PER_USER = 6` enforced in
  `middlewares/rateLimit.ts` by counting `photos.status IN (analyzing,finalizing)`
  joined to `jobs.userId`. Returns HTTP 429 when exceeded.
- **Stripe ToS link**: checkout uses `consent_collection.terms_of_service: "required"`.
  This **requires** that you set a Terms of Service URL in the Stripe Dashboard
  (Settings → Public details → Terms of service). If unset, checkout creation
  returns a 400. Suggested URL: `https://<your-domain>/stagify/terms`.

## Gotchas

- **Prod DB index rollout**: `db push` creates indexes WITHOUT `CONCURRENTLY`,
  which briefly blocks writes on the indexed table. For releases that add
  indexes on hot tables (`jobs`, `photos`, `credit_transactions`), run
  `psql "$PROD_DATABASE_URL" -f scripts/src/prod-indexes.sql` against
  production BEFORE running `db push` there, so the indexes already exist
  and `db push` becomes a no-op for them. The script uses
  `CREATE INDEX CONCURRENTLY IF NOT EXISTS` and is safe to re-run.
- After editing `lib/api-spec/openapi.yaml`: run `pnpm --filter @workspace/api-spec run codegen`,
  then `pnpm run typecheck:libs` before typechecking the artifacts.
- After editing `lib/db/src/schema/*`: `pnpm --filter @workspace/db run push`.
- Server code changes require `restart_workflow "artifacts/api-server: API Server"`
  (no hot reload — it's an esbuild bundle).
- Default image model is `gpt-image-2` (GEN2); override with env `STAGIFY_IMAGE_MODEL` if needed. Do NOT downgrade to `gpt-image-1` — quality regression.
- `/jobs/:id/generate-{previews,finals}` and `DELETE /photos/:id` return 409 if
  the job is already processing — expected, not a bug. Use `POST /jobs/:id/cancel`
  to break out of a stuck state.
- AI pipelines run as background tasks in the Node process: if the server
  restarts mid-pipeline, jobs would be stuck in `analyzing`/`finalizing` forever.
  Automatic recovery in `index.ts:recoverStuckJobs()` resets them to `error` at boot.
- Orval regenerates `lib/api-zod/src/index.ts` on each codegen, re-emitting
  `export * from "./generated/types"` and breaking with TS2308. The `codegen`
  script overwrites the file with the safe version (only `./generated/api`)
  before typechecking.
- `lib/api-zod/src/index.ts` re-exports only `./generated/api` (zod values).
  Do not add `export * from "./generated/types"` — orval emits interfaces with
  the same names as the zod consts (e.g. `CreateJobBody`), causing TS2308.
- Stripe webhook uses strict signature verification + idempotency via a unique
  index on `stripe_session_id`. Do not weaken the signature check.
- Currency is USD across the app; pack prices are $9 / $29 / $99 for
  10 / 50 / 200 photos.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
