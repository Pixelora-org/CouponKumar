import { runIngest } from "@/lib/ingest";
import { timingSafeEqual } from "node:crypto";

export async function POST(request: Request) {
  if (!authorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return Response.json(await runIngest());
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ingest failed";
    console.error(`ingest failed: ${message.startsWith("Missing ") ? message : "request failed"}`);
    return Response.json({ error: message.startsWith("Missing ") ? message : "Ingest failed" }, { status: 500 });
  }
}

export function GET(request: Request) {
  return POST(request);
}

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  if (!secret || !header.startsWith("Bearer ")) {
    return false;
  }
  const presented = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}
