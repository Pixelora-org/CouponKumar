export type IdentifierKind = "gtin" | "upc" | "ean" | "mpn" | "store_sku";

export interface NormalizedIdentifier {
  kind: IdentifierKind;
  value: string;
}

export interface NormalizedOffer {
  priceCents: number;
  shippingCents: number;
  condition: "new";
  seller: string;
  url: string;
  source: "bestbuy" | "ebay";
  imageUrl: string | null;
}

/** One merchant listing. `offer` is null when the product was found but is not buyable. */
export interface NormalizedListing {
  identifiers: NormalizedIdentifier[];
  offer: NormalizedOffer | null;
}

export interface FetchLike {
  (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
  }>;
}

export function dollarsToCents(value: unknown): number | null {
  const amount = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(amount) || amount < 0) {
    return null;
  }
  return Math.round(amount * 100);
}
