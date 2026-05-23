import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

const POOL_MAX = Number(process.env["DB_POOL_MAX"] ?? 20);
const STATEMENT_TIMEOUT_MS = Number(
  process.env["DB_STATEMENT_TIMEOUT_MS"] ?? 30_000,
);
const IDLE_IN_TX_TIMEOUT_MS = Number(
  process.env["DB_IDLE_IN_TX_TIMEOUT_MS"] ?? 30_000,
);
const IDLE_TIMEOUT_MS = Number(process.env["DB_IDLE_TIMEOUT_MS"] ?? 30_000);
const CONNECTION_TIMEOUT_MS = Number(
  process.env["DB_CONNECTION_TIMEOUT_MS"] ?? 10_000,
);

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: POOL_MAX,
  idleTimeoutMillis: IDLE_TIMEOUT_MS,
  connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
  application_name: "stagify-api",
  statement_timeout: STATEMENT_TIMEOUT_MS,
  idle_in_transaction_session_timeout: IDLE_IN_TX_TIMEOUT_MS,
});

// Surface idle client errors (network blips, server restarts) so they show up
// in logs instead of crashing the process. pg auto-reaps the broken client.
pool.on("error", (err) => {
  // eslint-disable-next-line no-console
  console.error("[db] idle pg client error", err);
});

export const db = drizzle(pool, { schema });

export * from "./schema";
