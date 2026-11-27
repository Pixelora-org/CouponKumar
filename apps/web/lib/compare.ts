import "server-only";

import {
  FUZZY_TITLE_THRESHOLD,
  normalizeGtin,
  normalizeMpn,
  rankOffers,
  type CashbackRate,
  type MatchType,
  type Offer,
} from "@gyc/core";
import { connection } from "next/server";
import { getPool } from "./db";

const FRESH_MS = 14 * 24 * 60 * 60 * 1000;
const CACHE_MS = 10 * 60 * 1000;

export interface CatalogProduct {
  id: string;
  brand: string;
  title: string;
  modelNumber: string | null;
  mpn: string | null;
  imageUrl: string | null;
  category: string | null;
}

export interface ProductHit {
  product: CatalogProduct;
  matchType: MatchType;
  confidence: number;
}

export interface ComparisonRow {
  offerId: string;
  storeName: string;
  priceCents: number;
  shippingCents: number;
  taxCents: number;
  couponCents: number;
  couponCode: string | null;
  membershipRequired: string | null;
  conditions: string[];
  portalId: string | null;
  portalName: string | null;
  rateLabel: string | null;
  verifiedAt: string | null;
  verifiedDaysAgo: number | null;
  unverified: boolean;
  stale: boolean;
  totalCents: number;
  cashbackCents: number;
  breakdown: {
    price: number;
    shipping: number;
    couponAmount: number;
    taxEstimate: number;
    cashback: number;
    total: number;
  };
}

export interface ProductComparison {
  product: CatalogProduct;
  taxIncluded: boolean;
  taxRate: number;
  state: string | null;
  rows: ComparisonRow[];
}

interface ProductRow {
  id: string;
  brand: string;
  title: string;
  model_number: string | null;
  mpn: string | null;
  image_url: string | null;
  category: string | null;
  similarity?: number | string;
}

interface OfferRow {
  id: string;
  store_id: string;
  price_cents: number;
  shipping_cents: number;
  membership_required: string | null;
  conditions: string[] | null;
  store_name: string;
}

interface RateRow {
  store_id: string;
  kind: "percent" | "flat";
  value: string;
  cap_cents: number | null;
  source_url: string;
  verified_at: Date;
  portal_id: string;
  portal_name: string;
}

interface CouponRow {
  store_id: string;
  code: string;
  amount_cents: number | null;
  percent: string | null;
  min_spend_cents: number | null;
}

const responseCache = new Map<string, { expires: number; body: string }>();

export function readResponseCache(key: string): string | null {
  const hit = responseCache.get(key);
  if (!hit) {
    return null;
  }
  if (hit.expires <= Date.now()) {
    responseCache.delete(key);
    return null;
  }
  return hit.body;
}

export function writeResponseCache(key: string, body: string): void {
  if (responseCache.size > 500) {
    const oldest = responseCache.keys().next().value;
    if (oldest) {
      responseCache.delete(oldest);
    }
  }
  responseCache.set(key, { expires: Date.now() + CACHE_MS, body });
}

const PRODUCT_COLUMNS = `p.id, p.brand, p.title, p.model_number, p.mpn, p.image_url, p.category`;

export async function resolveProducts(input: {
  gtin?: string;
  mpn?: string;
  brand?: string;
  q?: string;
}): Promise<ProductHit[]> {
  await connection();
  if (input.gtin) {
    const gtin = normalizeGtin(input.gtin);
    return gtin ? hits(await productsForGtin(gtin), "exact-gtin", 1) : [];
  }

  if (input.mpn && input.brand) {
    return hits(await productsForMpn(normalizeMpn(input.mpn), input.brand), "exact-mpn", 1);
  }

  const query = input.q?.trim();
  if (!query) {
    return [];
  }

  const gtin = normalizeGtin(query);
  if (gtin) {
    return hits(await productsForGtin(gtin), "exact-gtin", 1);
  }

  const mpn = normalizeMpn(query);
  if (mpn) {
    const exact = await productsForMpn(mpn, input.brand);
    if (exact.length > 0) {
      return hits(exact, "exact-mpn", 1);
    }
  }

  const fuzzy = await productsForTitle(query, input.brand);
  return fuzzy.flatMap((row) => {
    const similarity = Number(row.similarity);
    if (!Number.isFinite(similarity) || similarity < FUZZY_TITLE_THRESHOLD) {
      return [];
    }
    return [{ product: mapProduct(row), matchType: "fuzzy-title" as const, confidence: similarity }];
  });
}

export async function loadComparison(productId: string, state: string | null): Promise<ProductComparison | null> {
  await connection();
  const pool = getPool();
  const productResult = await pool.query<ProductRow>(
    `select ${PRODUCT_COLUMNS} from public.products p where p.id = $1`,
    [productId],
  );
  const productRow = productResult.rows[0];
  if (!productRow) {
    return null;
  }

  const offerResult = await pool.query<OfferRow>(
    `select distinct on (o.store_id)
       o.id, o.store_id, o.price_cents, o.shipping_cents, o.membership_required, o.conditions,
       s.name as store_name
     from public.offers o
     join public.stores s on s.id = o.store_id
     where o.product_id = $1
     order by o.store_id, o.fetched_at desc`,
    [productId],
  );

  const storeIds = offerResult.rows.map((row) => row.store_id);
  const rateResult = storeIds.length
    ? await pool.query<RateRow>(
        `select r.store_id, r.kind, r.value, r.cap_cents, r.source_url, r.verified_at,
                p.id as portal_id, p.name as portal_name
         from public.portal_rates r
         join public.portals p on p.id = r.portal_id
         where r.is_active = true and r.store_id = any($1::uuid[])`,
        [storeIds],
      )
    : { rows: [] };
  const couponResult = storeIds.length
    ? await pool.query<CouponRow>(
        `select store_id, code, amount_cents, percent, min_spend_cents
         from public.coupons
         where store_id = any($1::uuid[])
           and (expires_at is null or expires_at > now())`,
        [storeIds],
      )
    : { rows: [] };

  let taxRate = 0;
  let taxIncluded = false;
  if (state) {
    const taxResult = await pool.query<{ combined_rate: number }>(
      `select combined_rate::float8 as combined_rate from public.tax_rates where state = $1`,
      [state],
    );
    const rate = taxResult.rows[0]?.combined_rate;
    if (rate != null) {
      taxRate = rate;
      taxIncluded = true;
    }
  }

  const now = Date.now();
  const prepared = offerResult.rows.map((offer) => {
    const storeRates = rateResult.rows.filter((rate) => rate.store_id === offer.store_id);
    const fresh = storeRates.filter((rate) => now - rate.verified_at.getTime() <= FRESH_MS);
    const stale = storeRates.filter((rate) => now - rate.verified_at.getTime() > FRESH_MS);
    const coupon = bestCoupon(offer.price_cents, couponResult.rows.filter((row) => row.store_id === offer.store_id));
    const priced: Offer = {
      storeId: offer.store_id,
      price: offer.price_cents / 100,
      shipping: offer.shipping_cents / 100,
      couponAmount: (coupon?.cents ?? 0) / 100,
      taxRate,
      ...(offer.membership_required ? { membershipRequired: offer.membership_required } : {}),
      conditions: offer.conditions ?? [],
    };
    const rates: CashbackRate[] = fresh.map((rate) => ({
      portalId: rate.portal_id,
      kind: rate.kind,
      value: Number(rate.value),
      appliesToShipping: false,
      ...(rate.cap_cents != null ? { capAmount: rate.cap_cents / 100 } : {}),
      verifiedAt: rate.verified_at.toISOString(),
    }));
    return { offer, coupon, fresh, stale, priced, rates };
  });

  const ranked = rankOffers(prepared.map((item) => ({ offer: item.priced, rates: item.rates })));
  const byStore = new Map(prepared.map((item) => [item.offer.store_id, item]));

  return {
    product: mapProduct(productRow),
    taxIncluded,
    taxRate,
    state,
    rows: ranked.flatMap((item) => {
      const source = byStore.get(item.offer.storeId);
      if (!source) {
        return [];
      }
      const chosen = source.fresh.find((rate) => rate.portal_id === item.effective.bestRate?.portalId) ?? null;
      const shown = chosen ?? source.stale[0] ?? null;
      const verifiedDaysAgo = shown ? daysAgo(shown.verified_at, now) : null;
      return [
        {
          offerId: source.offer.id,
          storeName: source.offer.store_name,
          priceCents: source.offer.price_cents,
          shippingCents: source.offer.shipping_cents,
          taxCents: Math.round(item.effective.taxEstimate * 100),
          couponCents: source.coupon?.cents ?? 0,
          couponCode: source.coupon?.code ?? null,
          membershipRequired: source.offer.membership_required,
          conditions: source.offer.conditions ?? [],
          portalId: shown?.portal_id ?? null,
          portalName: shown?.portal_name ?? null,
          rateLabel: shown ? rateLabel(shown) : null,
          verifiedAt: shown ? shown.verified_at.toISOString() : null,
          verifiedDaysAgo,
          unverified: shown?.source_url === "TODO-verify",
          stale: chosen == null && source.stale.length > 0,
          totalCents: Math.round(item.effective.total * 100),
          cashbackCents: Math.round(item.effective.cashback * 100),
          breakdown: {
            price: item.effective.breakdown.price,
            shipping: item.effective.breakdown.shipping,
            couponAmount: item.effective.breakdown.couponAmount,
            taxEstimate: item.effective.breakdown.taxEstimate,
            cashback: item.effective.breakdown.cashback,
            total: item.effective.breakdown.total,
          },
        },
      ];
    }),
  };
}

async function productsForGtin(gtin14: string): Promise<ProductRow[]> {
  const result = await getPool().query<ProductRow>(
    `select distinct ${PRODUCT_COLUMNS}
     from public.products p
     join public.product_identifiers i on i.product_id = p.id
     where i.kind = any($1::text[])
       and lpad(regexp_replace(i.value, '\\D', '', 'g'), 14, '0') = $2`,
    [["gtin", "upc", "ean"], gtin14],
  );
  return result.rows;
}

async function productsForMpn(mpn: string, brand?: string): Promise<ProductRow[]> {
  if (!mpn) {
    return [];
  }
  const result = await getPool().query<ProductRow>(
    `select ${PRODUCT_COLUMNS}
     from public.products p
     where ($2::text is null or lower(p.brand) = lower($2))
       and (
         upper(regexp_replace(coalesce(p.model_number, ''), '[^A-Za-z0-9]', '', 'g')) = $1
         or upper(regexp_replace(coalesce(p.mpn, ''), '[^A-Za-z0-9]', '', 'g')) = $1
       )
     limit 20`,
    [mpn, brand ?? null],
  );
  return result.rows;
}

async function productsForTitle(title: string, brand?: string): Promise<ProductRow[]> {
  const result = await getPool().query<ProductRow>(
    `select ${PRODUCT_COLUMNS}, similarity(p.title, $1) as similarity
     from public.products p
     where similarity(p.title, $1) >= $2
       and ($3::text is null or lower(p.brand) = lower($3))
     order by similarity desc
     limit 20`,
    [title, FUZZY_TITLE_THRESHOLD, brand ?? null],
  );
  return result.rows;
}

function hits(rows: ProductRow[], matchType: MatchType, confidence: number): ProductHit[] {
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    if (seen.has(row.id)) {
      return [];
    }
    seen.add(row.id);
    return [{ product: mapProduct(row), matchType, confidence }];
  });
}

function mapProduct(row: ProductRow): CatalogProduct {
  return {
    id: row.id,
    brand: row.brand,
    title: row.title,
    modelNumber: row.model_number,
    mpn: row.mpn,
    imageUrl: row.image_url,
    category: row.category,
  };
}

function bestCoupon(priceCents: number, coupons: CouponRow[]): { code: string; cents: number } | null {
  let best: { code: string; cents: number } | null = null;
  for (const coupon of coupons) {
    if (coupon.min_spend_cents != null && priceCents < coupon.min_spend_cents) {
      continue;
    }
    const flat = coupon.amount_cents ?? 0;
    const percent = coupon.percent == null ? 0 : Math.round((priceCents * Number(coupon.percent)) / 100);
    const cents = Math.min(priceCents, Math.max(flat, percent));
    if (cents > 0 && (best == null || cents > best.cents)) {
      best = { code: coupon.code, cents };
    }
  }
  return best;
}

function rateLabel(rate: RateRow): string {
  const value = Number(rate.value);
  return rate.kind === "percent" ? `${rate.portal_name} ${value}%` : `${rate.portal_name} $${value.toFixed(2)}`;
}

function daysAgo(verifiedAt: Date, now: number): number {
  return Math.max(0, Math.floor((now - verifiedAt.getTime()) / 86_400_000));
}
