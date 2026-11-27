import { closePool, runIngest } from "../apps/web/lib/ingest";

async function main(): Promise<void> {
  try {
    const result = await runIngest();
    console.log(JSON.stringify(result));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ingest failed";
    console.error(message.startsWith("Missing ") ? message : "Ingest failed");
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}

void main();
