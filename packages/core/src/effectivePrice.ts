/**
 * Cashback pricing. Inputs and outputs are decimal dollars.
 * Every calculation runs in integer cents and is rounded once, at the end.
 */

const MONEY_SCALE = 100;
const RATE_SCALE = 1_000_000;

export interface Offer {
  storeId: string;
  price: number;
  shipping: number;
  couponAmount: number;
  taxRate: number;
  membershipRequired?: string;
  conditions?: string[];
}

export interface CashbackRate {
  portalId: string;
  kind: "percent" | "flat";
  value: number;
  appliesToShipping: false;
  capAmount?: number;
  verifiedAt: string;
}

export interface PriceBreakdown {
  price: number;
  shipping: number;
  couponAmount: number;
  taxableBase: number;
  taxEstimate: number;
  cashback: number;
  total: number;
}

export interface EffectivePrice {
  total: number;
  bestRate: CashbackRate | null;
  cashback: number;
  taxEstimate: number;
  breakdown: PriceBreakdown;
}

export interface RatedOffer {
  offer: Offer;
  rates: readonly CashbackRate[];
}

export interface RankedOffer extends RatedOffer {
  effective: EffectivePrice;
}

interface CentsQuote {
  priceCents: number;
  shippingCents: number;
  couponCents: number;
  taxableBaseCents: number;
  taxCents: number;
  cashbackCents: number;
  totalCents: number;
  bestRate: CashbackRate | null;
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number.`);
  }
}

/** Half-up conversion from decimal dollars into integer cents. */
function toCents(dollars: number): number {
  assertFinite(dollars, "Amount");
  return Math.round(dollars * MONEY_SCALE);
}

function fromCents(cents: number): number {
  return cents / MONEY_SCALE;
}

/**
 * Fixed-point scaling for a rate so the only rounding is the final cent.
 * Percent `6` means 6 percent. Tax rate `0.08` means 8 percent of the base.
 */
function scaleRate(value: number, label: string): number {
  assertFinite(value, label);
  return Math.round(value * RATE_SCALE);
}

function cashbackCents(offer: Offer, rate: CashbackRate): number {
  const taxableBaseCents = Math.max(0, toCents(offer.price) - toCents(offer.couponAmount));
  let amountCents = 0;

  if (rate.kind === "percent") {
    const percentScaled = Math.max(0, scaleRate(rate.value, "Cashback percent"));
    amountCents = Math.round((taxableBaseCents * percentScaled) / (100 * RATE_SCALE));
  } else {
    amountCents = Math.max(0, toCents(rate.value));
  }

  if (rate.capAmount !== undefined) {
    amountCents = Math.min(amountCents, Math.max(0, toCents(rate.capAmount)));
  }

  return Math.max(0, amountCents);
}

function quoteOffer(offer: Offer, rates: readonly CashbackRate[]): CentsQuote {
  const priceCents = toCents(offer.price);
  const shippingCents = toCents(offer.shipping);
  const couponCents = toCents(offer.couponAmount);
  const taxableBaseCents = Math.max(0, priceCents - couponCents);
  const taxScaled = Math.max(0, scaleRate(offer.taxRate, "Tax rate"));
  const taxCents = Math.round((taxableBaseCents * taxScaled) / RATE_SCALE);

  let bestRate: CashbackRate | null = null;
  let bestCashbackCents = 0;

  for (const rate of rates) {
    const amountCents = cashbackCents(offer, rate);
    if (bestRate === null || amountCents > bestCashbackCents) {
      bestRate = rate;
      bestCashbackCents = amountCents;
    }
  }

  return {
    priceCents,
    shippingCents,
    couponCents,
    taxableBaseCents,
    taxCents,
    cashbackCents: bestCashbackCents,
    totalCents: priceCents + shippingCents + taxCents - couponCents - bestCashbackCents,
    bestRate,
  };
}

function toEffectivePrice(quote: CentsQuote): EffectivePrice {
  const breakdown: PriceBreakdown = {
    price: fromCents(quote.priceCents),
    shipping: fromCents(quote.shippingCents),
    couponAmount: fromCents(quote.couponCents),
    taxableBase: fromCents(quote.taxableBaseCents),
    taxEstimate: fromCents(quote.taxCents),
    cashback: fromCents(quote.cashbackCents),
    total: fromCents(quote.totalCents),
  };

  return {
    total: breakdown.total,
    bestRate: quote.bestRate,
    cashback: breakdown.cashback,
    taxEstimate: breakdown.taxEstimate,
    breakdown,
  };
}

/** Percent rates apply to price minus coupon only. Flat rates return their value. */
export function cashbackAmount(offer: Offer, rate: CashbackRate): number {
  return fromCents(cashbackCents(offer, rate));
}

/** Lowest out-of-pocket price for one offer, using the rate with the largest cashback. */
export function effectivePrice(offer: Offer, rates: readonly CashbackRate[]): EffectivePrice {
  return toEffectivePrice(quoteOffer(offer, rates));
}

/** Ascending out-of-pocket total. Equal totals prefer the offer with fewer conditions. */
export function rankOffers(offers: readonly RatedOffer[]): RankedOffer[] {
  return offers
    .map((item, index) => {
      const quote = quoteOffer(item.offer, item.rates);
      return { item, quote, index };
    })
    .sort((a, b) => {
      if (a.quote.totalCents !== b.quote.totalCents) {
        return a.quote.totalCents - b.quote.totalCents;
      }
      const conditionsA = a.item.offer.conditions?.length ?? 0;
      const conditionsB = b.item.offer.conditions?.length ?? 0;
      if (conditionsA !== conditionsB) {
        return conditionsA - conditionsB;
      }
      return a.index - b.index;
    })
    .map(({ item, quote }) => ({
      offer: item.offer,
      rates: item.rates,
      effective: toEffectivePrice(quote),
    }));
}
