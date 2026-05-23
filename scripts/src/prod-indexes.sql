-- Production-safe rollout of the new performance indexes added in this round.
--
-- WHY THIS FILE EXISTS
-- `pnpm --filter @workspace/db run push` runs `CREATE INDEX` without
-- CONCURRENTLY, which takes a SHARE lock on the table and blocks INSERT /
-- UPDATE / DELETE while the index is built. On `jobs`, `photos`, and
-- `credit_transactions` (all hot tables) that means real users will see
-- requests stall or 5xx for the duration of the build.
--
-- Run this script against the production DB INSTEAD of `db push` for this
-- release. Each statement uses CONCURRENTLY (does not block writes) and
-- IF NOT EXISTS (safe to re-run).
--
-- HOW TO RUN (example)
--   psql "$PROD_DATABASE_URL" -f scripts/src/prod-indexes.sql
--
-- IMPORTANT
-- - CREATE INDEX CONCURRENTLY cannot run inside a transaction block, so do
--   NOT wrap this in BEGIN/COMMIT.
-- - If any statement fails mid-build, Postgres leaves an INVALID index
--   behind. Drop it (`DROP INDEX CONCURRENTLY IF EXISTS <name>;`) and re-run.

CREATE INDEX CONCURRENTLY IF NOT EXISTS jobs_user_id_created_at_idx
  ON jobs (user_id, created_at);

CREATE INDEX CONCURRENTLY IF NOT EXISTS jobs_user_id_updated_at_idx
  ON jobs (user_id, updated_at);

CREATE INDEX CONCURRENTLY IF NOT EXISTS jobs_status_idx
  ON jobs (status);

CREATE INDEX CONCURRENTLY IF NOT EXISTS photos_job_id_idx
  ON photos (job_id, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS photos_status_updated_at_idx
  ON photos (status, updated_at);

CREATE INDEX CONCURRENTLY IF NOT EXISTS credit_transactions_user_created_idx
  ON credit_transactions (user_id, created_at);

CREATE INDEX CONCURRENTLY IF NOT EXISTS credit_transactions_created_idx
  ON credit_transactions (created_at);
