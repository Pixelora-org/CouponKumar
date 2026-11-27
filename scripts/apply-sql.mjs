import fs from "node:fs";
import pg from "pg";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/apply-sql.mjs <file.sql>");
  process.exit(1);
}

const connectionString = process.env.DATABASE_URL_UNPOOLED;
if (!connectionString) {
  console.error(
    "DATABASE_URL_UNPOOLED is missing. Run: neon env pull --file apps/web/.env.local -s postgres",
  );
  process.exit(1);
}

if (connectionString.includes("-pooler.")) {
  console.error("Migrations need the direct DATABASE_URL_UNPOOLED connection, not the pooler.");
  process.exit(1);
}

const sql = fs.readFileSync(file, "utf8");
const client = new pg.Client({ connectionString });

await client.connect();
try {
  await client.query(sql);
  console.log(`Applied ${file}`);
} finally {
  await client.end();
}
