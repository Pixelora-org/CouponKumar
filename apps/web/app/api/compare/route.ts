import { normalizeGtin } from "@gyc/core";
import { loadComparison, readResponseCache, resolveProducts, writeResponseCache } from "@/lib/compare";
import { allowRequest, clientIp } from "@/lib/rateLimit";
import { z } from "zod";

const querySchema = z
  .object({
    gtin: z.string().trim().min(8).max(32).optional(),
    mpn: z.string().trim().min(1).max(64).optional(),
    brand: z.string().trim().min(1).max(80).optional(),
    q: z.string().trim().min(1).max(120).optional(),
    state: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/)
      .optional(),
  })
  .refine((value) => Boolean(value.gtin || (value.mpn && value.brand) || value.q), {
    message: "Provide a gtin, an mpn with a brand, or q.",
  });

export async function GET(request: Request) {
  if (!allowRequest(clientIp(request))) {
    return Response.json(
      { error: "Too many requests. Try again in a minute." },
      { status: 429, headers: { "retry-after": "60" } },
    );
  }

  const params = new URL(request.url).searchParams;
  const parsed = querySchema.safeParse({
    gtin: blankToUndefined(params.get("gtin")),
    mpn: blankToUndefined(params.get("mpn")),
    brand: blankToUndefined(params.get("brand")),
    q: blankToUndefined(params.get("q")),
    state: blankToUndefined(params.get("state")),
  });
  if (!parsed.success) {
    return Response.json({ error: "Invalid query", issues: parsed.error.issues }, { status: 400 });
  }

  if (parsed.data.gtin && !normalizeGtin(parsed.data.gtin)) {
    return Response.json({ error: "Invalid GTIN check digit." }, { status: 400 });
  }

  const state = parsed.data.state?.toUpperCase() ?? null;
  const cacheKey = JSON.stringify({ ...parsed.data, state });
  const cached = readResponseCache(cacheKey);
  if (cached) {
    return json(cached);
  }

  try {
    const matches = await resolveProducts(parsed.data);
    if (matches.length === 0) {
      return Response.json({ error: "No matching product." }, { status: 404 });
    }
    const first = matches[0];
    const comparison = matches.length === 1 && first ? await loadComparison(first.product.id, state) : null;
    const body = JSON.stringify({ matches, comparison });
    writeResponseCache(cacheKey, body);
    return json(body);
  } catch (error) {
    console.error("compare failed", error);
    return Response.json({ error: "Could not compare prices." }, { status: 500 });
  }
}

function json(body: string): Response {
  return new Response(body, {
    headers: {
      "content-type": "application/json",
      "cache-control": "public, max-age=600",
    },
  });
}

function blankToUndefined(value: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
