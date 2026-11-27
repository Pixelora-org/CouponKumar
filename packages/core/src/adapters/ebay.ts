import { dollarsToCents, type FetchLike, type NormalizedListing } from "./types";

const EBAY_SCOPE = "https://api.ebay.com/oauth/api_scope";
const TOKEN_URL = "https://api.ebay.com/identity/v1/oauth2/token";
const SEARCH_URL = "https://api.ebay.com/buy/browse/v1/item_summary/search";

export interface EbayClientOptions {
  clientId: string;
  clientSecret: string;
  fetch?: FetchLike;
  now?: () => number;
}

interface EbayAmount {
  value?: string;
  currency?: string;
}

interface EbayShippingOption {
  shippingCost?: EbayAmount;
  shippingCostType?: string;
}

interface EbayItemSummary {
  itemId?: string;
  title?: string;
  itemWebUrl?: string;
  condition?: string;
  conditionId?: string;
  buyingOptions?: string[];
  price?: EbayAmount;
  seller?: { username?: string };
  shippingOptions?: EbayShippingOption[];
  image?: { imageUrl?: string };
}

export function createEbayClient(options: EbayClientOptions) {
  const fetchImpl = options.fetch ?? ((url, init) => (globalThis as { fetch: FetchLike }).fetch(url, init));
  const now = options.now ?? (() => Date.now());
  let cached: { token: string; expiresAt: number } | null = null;

  async function token(): Promise<string> {
    if (cached && cached.expiresAt > now()) {
      return cached.token;
    }
    const response = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: {
        authorization: `Basic ${basicAuth(options.clientId, options.clientSecret)}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: `grant_type=client_credentials&scope=${encodeURIComponent(EBAY_SCOPE)}`,
    });
    if (!response.ok) {
      throw new Error(`eBay token request failed (${response.status})`);
    }
    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token || !body.expires_in) {
      throw new Error("eBay token request failed");
    }
    cached = { token: body.access_token, expiresAt: now() + body.expires_in * 1000 - 60_000 };
    return body.access_token;
  }

  return {
    async byGtin(gtin: string): Promise<NormalizedListing | null> {
      const digits = gtin.replace(/\D/g, "");
      if (!digits) {
        return null;
      }
      const accessToken = await token();
      const url = new URL(SEARCH_URL);
      url.searchParams.set("gtin", digits);
      url.searchParams.set("filter", "buyingOptions:{FIXED_PRICE},conditions:{NEW}");
      url.searchParams.set("limit", "50");
      const response = await fetchImpl(url.toString(), {
        headers: {
          authorization: `Bearer ${accessToken}`,
          "x-ebay-c-marketplace-id": "EBAY_US",
          accept: "application/json",
        },
      });
      if (!response.ok) {
        throw new Error(`eBay search failed (${response.status})`);
      }
      const body = (await response.json()) as { itemSummaries?: EbayItemSummary[] };
      return normalizeEbaySearch(body.itemSummaries ?? []);
    },
  };
}

export function normalizeEbaySearch(items: readonly EbayItemSummary[]): NormalizedListing | null {
  let cheapest: { item: EbayItemSummary; totalCents: number; shippingCents: number; priceCents: number } | null = null;
  for (const item of items) {
    if (!isNewFixedPrice(item) || !item.itemWebUrl || !item.seller?.username) {
      continue;
    }
    const priceCents = item.price?.currency === "USD" ? dollarsToCents(item.price.value) : null;
    const shippingCents = cheapestShippingCents(item.shippingOptions ?? []);
    if (priceCents == null || priceCents <= 0 || shippingCents == null) {
      continue;
    }
    const totalCents = priceCents + shippingCents;
    if (!cheapest || totalCents < cheapest.totalCents) {
      cheapest = { item, totalCents, shippingCents, priceCents };
    }
  }
  if (!cheapest) {
    return null;
  }
  const identifiers: NormalizedListing["identifiers"] = [];
  if (cheapest.item.itemId) {
    identifiers.push({ kind: "store_sku", value: cheapest.item.itemId });
  }
  return {
    identifiers,
    offer: {
      priceCents: cheapest.priceCents,
      shippingCents: cheapest.shippingCents,
      condition: "new",
      seller: cheapest.item.seller?.username ?? "eBay seller",
      url: cheapest.item.itemWebUrl ?? "",
      source: "ebay",
      imageUrl: cheapest.item.image?.imageUrl ?? null,
    },
  };
}

function isNewFixedPrice(item: EbayItemSummary): boolean {
  const condition = item.condition?.toLowerCase() ?? "";
  const isNew = item.conditionId === "1000" || condition === "new";
  const fixed = item.buyingOptions?.includes("FIXED_PRICE") ?? false;
  return isNew && fixed;
}

function cheapestShippingCents(options: readonly EbayShippingOption[]): number | null {
  let cheapest: number | null = null;
  for (const option of options) {
    if (option.shippingCostType === "CALCULATED") {
      continue;
    }
    const cents =
      option.shippingCostType === "FREE" ? 0 : option.shippingCost?.currency === "USD" ? dollarsToCents(option.shippingCost.value) : null;
    if (cents == null) {
      continue;
    }
    if (cheapest == null || cents < cheapest) {
      cheapest = cents;
    }
  }
  return cheapest;
}

function basicAuth(clientId: string, clientSecret: string): string {
  const bytes = new TextEncoder().encode(`${clientId}:${clientSecret}`);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let encoded = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    const triple = (first << 16) | ((second ?? 0) << 8) | (third ?? 0);
    encoded += alphabet[(triple >> 18) & 63];
    encoded += alphabet[(triple >> 12) & 63];
    encoded += second === undefined ? "=" : alphabet[(triple >> 6) & 63];
    encoded += third === undefined ? "=" : alphabet[triple & 63];
  }
  return encoded;
}
