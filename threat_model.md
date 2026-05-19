# Threat Model

## Project Overview

Stagify is a public, production-deployed web application for AI virtual home staging. A React frontend talks to an Express API that authenticates users with Clerk, stores job/photo metadata in PostgreSQL via Drizzle, stores uploaded and generated images in Replit object storage / GCS, charges users through Stripe, and sends transactional emails through Resend. The primary production entry points are `artifacts/api-server/src/index.ts` / `src/app.ts` and the `artifacts/stagify` frontend. `artifacts/mockup-sandbox` is dev-only and out of scope unless production reachability is demonstrated.

Assumptions propagated from platform context:
- Production traffic is terminated with TLS by the platform.
- `NODE_ENV` is `production` in production.
- The deployment is public, so public routes are internet-reachable.
- The mockup sandbox is not deployed to production.

## Assets

- **User accounts and sessions** — Clerk identities, bearer tokens, and authenticated session cookies protect access to jobs, photos, and credits.
- **Private property photos and generated renders** — uploaded originals, previews, HD finals, and Ultra renders contain potentially sensitive interior images of homes and must remain tenant-isolated.
- **Credit balances and payment state** — user credit balances, purchase records, Stripe customer IDs, and webhook-driven grants represent stored monetary value.
- **Admin capabilities** — admin dashboard access, user management, banning/promoting, credit grants, and impersonation can affect any tenant and require strict server-side enforcement.
- **Application secrets and service credentials** — `SESSION_SECRET`, Clerk keys, Stripe keys, DB credentials, object storage credentials, and OpenAI keys would enable account takeover, payment abuse, or broad data exposure if compromised.
- **Prompt and analysis data** — photo-derived room analysis, user notes, and generation prompts influence downstream AI actions and can amplify abuse if untrusted content is processed unsafely.

## Trust Boundaries

- **Browser to API** — all frontend input is untrusted and must be authenticated, authorized, and validated server-side.
- **Public to authenticated routes** — `/api/healthz`, `/api/storage/public-objects/*`, and `/api/stripe/webhook` are public; most `/api/*` routes require authentication; `/api/admin/*` adds a stronger admin boundary.
- **Admin to user boundary** — impersonation intentionally crosses this boundary, so admin-only entry points must remain tightly scoped and must not weaken ordinary user isolation.
- **API to PostgreSQL** — the API has full database access; broken authorization or unsafe query construction would expose all tenant data.
- **API to object storage** — uploads and downloads cross from user-controlled content into backend-controlled storage and later back into backend processing.
- **API to third parties** — Stripe, Clerk, Resend, and OpenAI integrations are trusted only after signature validation, token validation, or explicit allowlisted configuration.
- **Production to dev-only surfaces** — `artifacts/mockup-sandbox` and similar development assets are out of scope unless proven reachable from the public deployment.

## Scan Anchors

- **Production API entry points:** `artifacts/api-server/src/app.ts`, `artifacts/api-server/src/routes/*.ts`, `artifacts/api-server/src/middlewares/*.ts`
- **Highest-risk areas:** `routes/jobs.ts`, `routes/storage.ts`, `routes/admin.ts`, `routes/credits.ts`, `lib/staging.ts`, `lib/objectStorage.ts`, `middlewares/requireAuth.ts`, `lib/impersonation.ts`
- **Public surfaces:** `/api/healthz`, `/api/storage/public-objects/*`, `/api/stripe/webhook`, Clerk proxy path in `middlewares/clerkProxyMiddleware.ts`
- **Authenticated surfaces:** jobs, account, credits, private storage object reads, upload-URL issuance
- **Admin surfaces:** all `/api/admin/*` routes plus impersonation cookie handling
- **Usually ignore unless proven reachable:** `artifacts/mockup-sandbox/**`, generated `dist/**` outputs

## Threat Categories

### Spoofing

The application relies on Clerk authentication plus a local user-resolution layer in `middlewares/requireAuth.ts`. Protected endpoints must require a valid Clerk-authenticated caller, webhook endpoints must verify Stripe signatures, and admin-only flows must not trust client-controlled email or cookie state without server-side validation. Impersonation cookies must only affect already-authenticated admins and must never let a normal user assume another identity.

### Tampering

Users can submit job names, notes, photo metadata, object paths, and payment selections. The server must validate all user-controlled metadata, ensure uploaded object paths stay bound to the owning user, and prevent clients from manipulating photo/job state transitions, credits, or admin operations. Payment, refund, and photo-processing state changes must remain atomic so partial failures cannot corrupt balances.

### Information Disclosure

Private originals and generated renders must only be retrievable by the owning user or an intentionally impersonating admin. Admin reports, account export endpoints, and storage object routes must not expose cross-tenant data. Logs, emails, and error paths must avoid leaking secrets, raw tokens, or internal stack traces. Public object routes must only serve explicitly public assets.

### Denial of Service

The service processes user-controlled image uploads, downloads objects to local temp files, and invokes OpenAI and Stripe-backed operations. Public or low-cost authenticated routes must not allow attackers to force excessive storage usage, excessive CPU / memory consumption, or high-cost third-party processing through oversized, malformed, or unbounded inputs. Background job recovery must avoid duplicate work or runaway retries.

### Elevation of Privilege

The biggest privilege-escalation risks are broken ownership checks on jobs/photos/storage objects, admin route exposure, and abuse of impersonation. Every operation that reads or mutates a job, photo, credit balance, or user account must derive authorization from server-side state rather than trusting client-supplied IDs, paths, or frontend gating. Any route that performs sensitive actions on behalf of another user must remain inaccessible to non-admin callers.
