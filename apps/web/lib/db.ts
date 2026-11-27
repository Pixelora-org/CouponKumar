import "server-only";

import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";

let pool: Pool | undefined;

/** Server-only pooled connection to Lakebase Postgres. */
export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "Missing DATABASE_URL. From the repo root, run: neon env pull --file apps/web/.env.local -s postgres",
    );
  }

  if (!pool) {
    pool = new Pool({ connectionString });
    attachDatabasePool(pool);
  }

  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}
