import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const connectionString = process.env.DATABASE_URL_UNPOOLED;
if (!connectionString) {
  console.error("DATABASE_URL_UNPOOLED is missing. Run: neon env pull --file apps/web/.env.local -s postgres");
  process.exit(1);
}
if (connectionString.includes("-pooler.")) {
  console.error("Migrations need the direct DATABASE_URL_UNPOOLED connection, not the pooler.");
  process.exit(1);
}

const directory = path.join(process.cwd(), "db/migrations");
const files = fs.readdirSync(directory).filter((name) => name.endsWith(".sql")).sort();
const client = new pg.Client({ connectionString });
await client.connect();

try {
  await client.query(`
    create table if not exists public.schema_migrations (
      filename text primary key,
      applied_at timestamptz not null default now()
    )
  `);
  const stores = await client.query("select to_regclass('public.stores') as name");
  if (stores.rows[0]?.name) {
    await client.query(
      "insert into public.schema_migrations (filename) values ('0001_init.sql') on conflict (filename) do nothing",
    );
  }

  for (const filename of files) {
    const seen = await client.query("select 1 from public.schema_migrations where filename = $1", [filename]);
    if (seen.rowCount) {
      continue;
    }
    const sql = fs.readFileSync(path.join(directory, filename), "utf8");
    await client.query("begin");
    try {
      await client.query(sql);
      await client.query("insert into public.schema_migrations (filename) values ($1)", [filename]);
      await client.query("commit");
      console.log(`Applied ${filename}`);
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }
} finally {
  await client.end();
}
