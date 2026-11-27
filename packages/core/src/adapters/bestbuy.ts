import { dollarsToCents, type FetchLike, type NormalizedListing } from "./types";
import { createTokenBucket } from "./tokenBucket";

export const BEST_BUY_SHOW =
  "sku,name,upc,modelNumber,manufacturer,salePrice,regularPrice,url,image,onlineAvailability";

export const BEST_BUY_SKU_BATCH_SIZE = 10;

export interface BestBuyProduct {
  sku?: number | string;
  name?: string;
  upc?: string;
  modelNumber?: string;
  manufacturer?: string;
  salePrice?: number | null;
  regularPrice?: number | null;
  url?: string;
  image?: string;
  onlineAvailability?: boolean;
}

export interface BestBuyClientOptions {
  apiKey: string;
  fetch?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface BestBuyMatchHint {
  brand?: string;
  modelNumber?: string;
}

export function createBestBuyClient(options: BestBuyClientOptions) {
  const fetchImpl = options.fetch ?? defaultFetch;
  const bucket = createTokenBucket({
    ratePerSecond: 5,
    capacity: 5,
    ...(options.now ? { now: options.now } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });

  async function load(filter: string): Promise<BestBuyProduct[]> {
    await bucket.take();
    const url = bestBuyUrl(filter, options.apiKey);
    const response = await fetchImpl(url);
    if (!response.ok) {
      throw new Error(`Best Buy request failed (${response.status})`);
    }
    const body = (await response.json()) as { products?: BestBuyProduct[] };
    return body.products ?? [];
  }

  return {
    async byUpc(upc: string): Promise<NormalizedListing | null> {
      const digits = upc.replace(/\D/g, "");
      if (!digits) {
        return null;
      }
      const products = await load(`upc=${digits}`);
      const product = products[0];
      return product ? normalizeBestBuyProduct(product) : null;
    },

    async byModel(modelNumber: string): Promise<NormalizedListing | null> {
      const products = await load(`modelNumber=${encodeURIComponent(modelNumber)}`);
      return pickBestBuyProduct(products, { modelNumber });
    },

    async search(query: string, hint: BestBuyMatchHint = {}): Promise<NormalizedListing | null> {
      const cleaned = query.replace(/[()&=]/g, " ").replace(/\s+/g, " ").trim();
      if (!cleaned) {
        return null;
      }
      const products = await load(`(search=${encodeURIComponent(cleaned)})`);
      return pickBestBuyProduct(products, hint);
    },

    async bySkus(skus: readonly string[]): Promise<NormalizedListing[]> {
      const ids = skus.map((sku) => sku.replace(/\D/g, "")).filter((sku) => sku.length > 0);
      const listings: NormalizedListing[] = [];
      for (let index = 0; index < ids.length; index += BEST_BUY_SKU_BATCH_SIZE) {
        const batch = ids.slice(index, index + BEST_BUY_SKU_BATCH_SIZE);
        const products = await load(`sku in(${batch.join(",")})`);
        for (const product of products) {
          listings.push(normalizeBestBuyProduct(product));
        }
      }
      return listings;
    },
  };
}

export function bestBuyUrl(filter: string, apiKey: string): string {
  const params = new URLSearchParams({
    show: BEST_BUY_SHOW,
    format: "json",
    apiKey,
    pageSize: "20",
  });
  return `https://api.bestbuy.com/v1/products(${filter.replaceAll(" ", "%20")})?${params.toString()}`;
}

export function normalizeBestBuyProduct(product: BestBuyProduct): NormalizedListing {
  const identifiers: NormalizedListing["identifiers"] = [];
  const upc = product.upc?.replace(/\D/g, "") ?? "";
  if (upc.length === 12 || upc.length === 13 || upc.length === 14) {
    identifiers.push({ kind: upc.length === 13 ? "ean" : upc.length === 14 ? "gtin" : "upc", value: upc });
  }
  if (product.sku != null && String(product.sku).length > 0) {
    identifiers.push({ kind: "store_sku", value: String(product.sku) });
  }
  if (product.modelNumber?.trim()) {
    identifiers.push({ kind: "mpn", value: product.modelNumber.trim() });
  }

  const priceCents = dollarsToCents(product.salePrice) ?? dollarsToCents(product.regularPrice);
  const offer =
    product.onlineAvailability === false || priceCents == null || priceCents <= 0 || !product.url
      ? null
      : {
          priceCents,
          shippingCents: 0,
          condition: "new" as const,
          seller: "Best Buy",
          url: product.url,
          source: "bestbuy" as const,
          imageUrl: product.image ?? null,
        };

  return { identifiers, offer };
}

export function pickBestBuyProduct(products: readonly BestBuyProduct[], hint: BestBuyMatchHint): NormalizedListing | null {
  let best: { product: BestBuyProduct; score: number } | null = null;
  for (const product of products) {
    const score = scoreBestBuyProduct(product, hint);
    if (score < 0) {
      continue;
    }
    if (!best || score > best.score) {
      best = { product, score };
    }
  }
  return best ? normalizeBestBuyProduct(best.product) : null;
}

function scoreBestBuyProduct(product: BestBuyProduct, hint: BestBuyMatchHint): number {
  const wantedModel = compact(hint.modelNumber);
  const foundModel = compact(product.modelNumber);
  const brand = hint.brand?.trim().toLowerCase() ?? "";
  const manufacturer = product.manufacturer?.trim().toLowerCase() ?? "";
  let score = 0;
  if (wantedModel) {
    const modelMatches =
      foundModel === wantedModel ||
      (foundModel.length > 0 && (foundModel.includes(wantedModel) || wantedModel.includes(foundModel)));
    if (!modelMatches) {
      return -1;
    }
    score += 5;
  }
  if (brand && manufacturer && manufacturer !== brand) {
    return -1;
  }
  if (brand && manufacturer === brand) {
    score += 2;
  }
  if (!wantedModel && !brand) {
    score += 1;
  }
  if (score === 0) {
    return -1;
  }
  if (product.onlineAvailability !== false && (product.salePrice || product.regularPrice)) {
    score += 1;
  }
  return score;
}

function compact(value: string | undefined): string {
  return value?.toUpperCase().replace(/[^A-Z0-9]/g, "") ?? "";
}

const defaultFetch: FetchLike = (url, init) => globalFetch(url, init);

function globalFetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) {
  const fetchImpl = (globalThis as { fetch: FetchLike }).fetch;
  return fetchImpl(url, init);
}
