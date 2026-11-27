import { describe, expect, it } from "vitest";
import {
  cashbackAmount,
  effectivePrice,
  rankOffers,
  type CashbackRate,
  type Offer,
} from "../src/effectivePrice";

const verifiedAt = "2026-11-18T00:00:00.000Z";

function offer(partial: Partial<Offer> & Pick<Offer, "storeId" | "price">): Offer {
  return {
    shipping: 0,
    couponAmount: 0,
    taxRate: 0,
    ...partial,
  };
}

function rate(
  partial: Partial<CashbackRate> & Pick<CashbackRate, "portalId" | "kind" | "value">,
): CashbackRate {
  return {
    appliesToShipping: false,
    verifiedAt,
    ...partial,
  };
}

describe("cashbackAmount", () => {
  it("applies a percent rate to price minus coupon, excluding shipping and tax", () => {
    const priced = offer({
      storeId: "best-buy",
      price: 199,
      shipping: 12,
      couponAmount: 0,
      taxRate: 0.08,
    });

    expect(cashbackAmount(priced, rate({ portalId: "topcashback", kind: "percent", value: 6 }))).toBe(
      11.94,
    );
  });

  it("reduces the cashback base by the coupon", () => {
    const priced = offer({ storeId: "demo", price: 100, couponAmount: 20 });

    expect(cashbackAmount(priced, rate({ portalId: "rakuten", kind: "percent", value: 10 }))).toBe(8);
  });

  it("respects capAmount", () => {
    const priced = offer({ storeId: "best-buy", price: 199 });

    expect(
      cashbackAmount(
        priced,
        rate({ portalId: "topcashback", kind: "percent", value: 6, capAmount: 5 }),
      ),
    ).toBe(5);
  });

  it("returns a flat rate and still honors the cap", () => {
    const priced = offer({ storeId: "demo", price: 40, shipping: 9 });

    expect(cashbackAmount(priced, rate({ portalId: "rakuten", kind: "flat", value: 7.5 }))).toBe(7.5);
    expect(
      cashbackAmount(priced, rate({ portalId: "rakuten", kind: "flat", value: 7.5, capAmount: 4 })),
    ).toBe(4);
  });

  it("never returns a negative cashback", () => {
    const priced = offer({ storeId: "demo", price: 10, couponAmount: 25 });

    expect(cashbackAmount(priced, rate({ portalId: "rakuten", kind: "percent", value: 10 }))).toBe(0);
    expect(cashbackAmount(priced, rate({ portalId: "rakuten", kind: "flat", value: -3 }))).toBe(0);
  });
});

describe("effectivePrice", () => {
  it("returns zero cashback and the shelf total when rates is empty", () => {
    const result = effectivePrice(offer({ storeId: "amazon", price: 189 }), []);

    expect(result.bestRate).toBeNull();
    expect(result.cashback).toBe(0);
    expect(result.taxEstimate).toBe(0);
    expect(result.total).toBe(189);
    expect(result.breakdown.total).toBe(189);
  });

  it("estimates tax on price minus coupon and subtracts the best cashback", () => {
    const priced = offer({
      storeId: "demo",
      price: 100,
      shipping: 5,
      couponAmount: 20,
      taxRate: 0.1,
    });
    const low = rate({ portalId: "rakuten", kind: "percent", value: 2 });
    const high = rate({ portalId: "topcashback", kind: "percent", value: 10 });
    const result = effectivePrice(priced, [low, high]);

    expect(result.bestRate).toBe(high);
    expect(result.cashback).toBe(8);
    expect(result.taxEstimate).toBe(8);
    expect(result.total).toBe(85);
    expect(result.breakdown).toEqual({
      price: 100,
      shipping: 5,
      couponAmount: 20,
      taxableBase: 80,
      taxEstimate: 8,
      cashback: 8,
      total: 85,
    });
  });
});

describe("rankOffers", () => {
  const bestBuy = offer({ storeId: "best-buy", price: 199 });
  const amazon = offer({ storeId: "amazon", price: 189 });
  const walmart = offer({ storeId: "walmart", price: 195 });
  const topCashback = rate({ portalId: "topcashback", kind: "percent", value: 6 });
  const rakuten = rate({ portalId: "rakuten", kind: "percent", value: 2 });

  it("ranks Best Buy first and saves 1.94 versus the next best offer", () => {
    const ranked = rankOffers([
      { offer: walmart, rates: [rakuten] },
      { offer: amazon, rates: [] },
      { offer: bestBuy, rates: [topCashback] },
    ]);

    expect(ranked.map((item) => item.offer.storeId)).toEqual(["best-buy", "amazon", "walmart"]);
    expect(ranked[0]?.effective.cashback).toBe(11.94);
    expect(ranked[0]?.effective.total).toBe(187.06);
    expect(ranked[1]?.effective.total).toBe(189);
    expect(ranked[1]?.effective.cashback).toBe(0);
    expect(ranked[2]?.effective.cashback).toBe(3.9);
    expect(ranked[2]?.effective.total).toBe(191.1);

    const nextBest = ranked[1];
    const winner = ranked[0];
    expect(nextBest).toBeDefined();
    expect(winner).toBeDefined();
    if (!nextBest || !winner) {
      return;
    }
    const savingsCents = Math.round(nextBest.effective.total * 100) - Math.round(winner.effective.total * 100);
    expect(savingsCents).toBe(194);
    expect(savingsCents / 100).toBe(1.94);
  });

  it("breaks total ties by fewer conditions", () => {
    const restricted = offer({
      storeId: "restricted",
      price: 50,
      conditions: ["membership", "in-store pickup"],
    });
    const open = offer({ storeId: "open", price: 50, conditions: [] });

    const ranked = rankOffers([
      { offer: restricted, rates: [] },
      { offer: open, rates: [] },
    ]);

    expect(ranked.map((item) => item.offer.storeId)).toEqual(["open", "restricted"]);
    expect(ranked[0]?.effective.total).toBe(ranked[1]?.effective.total);
  });
});
