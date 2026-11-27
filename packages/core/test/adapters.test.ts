import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bestBuyUrl, createBestBuyClient, normalizeBestBuyProduct, type BestBuyProduct } from "../src/adapters/bestbuy";
import { createEbayClient, normalizeEbaySearch } from "../src/adapters/ebay";
import { createTokenBucket } from "../src/adapters/tokenBucket";
import type { FetchLike } from "../src/adapters/types";

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as unknown;
}

describe("token bucket", () => {
  it("allows five calls immediately and waits for the sixth", async () => {
    let time = 0;
    const bucket = createTokenBucket({
      ratePerSecond: 5,
      capacity: 5,
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
    });
    for (let count = 0; count < 5; count += 1) {
      await bucket.take();
    }
    expect(time).toBe(0);
    await bucket.take();
    expect(time).toBeGreaterThanOrEqual(200);
  });
});

describe("Best Buy adapter", () => {
  const recorded = fixture("bestbuy-product.json") as { products: BestBuyProduct[] };

  it("maps a product to integer cents and identifiers", () => {
    const product = recorded.products[0];
    expect(product).toBeDefined();
    const listing = normalizeBestBuyProduct(product as BestBuyProduct);
    expect(listing.offer).toEqual({
      priceCents: 32800,
      shippingCents: 0,
      condition: "new",
      seller: "Best Buy",
      url: "https://api.bestbuy.com/click/-/1111111",
      source: "bestbuy",
      imageUrl: "https://example.com/headphones.jpg",
    });
    expect(listing.identifiers).toEqual([
      { kind: "upc", value: "000123456789" },
      { kind: "store_sku", value: "1111111" },
      { kind: "mpn", value: "WH1000XM5/B" },
    ]);
  });

  it("keeps identifiers and drops the offer when the item is unavailable", () => {
    const batch = fixture("bestbuy-batch.json") as { products: BestBuyProduct[] };
    const mouse = batch.products[1];
    const listing = normalizeBestBuyProduct(mouse as BestBuyProduct);
    expect(listing.offer).toBeNull();
    expect(listing.identifiers.map((identifier) => identifier.kind)).toContain("upc");
  });

  it("requests upc, modelNumber, and a sku batch through one token each", async () => {
    const urls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      urls.push(url);
      const body = url.includes("sku%20in(") ? fixture("bestbuy-batch.json") : fixture("bestbuy-product.json");
      return { ok: true, status: 200, json: async () => body };
    };
    const client = createBestBuyClient({ apiKey: "test-key", fetch: fetchImpl, sleep: async () => undefined });
    await client.byUpc("000123456789");
    await client.byModel("WH1000XM5/B");
    const batch = await client.bySkus(["1111111", "2222222"]);

    expect(urls).toHaveLength(3);
    expect(urls[0]).toContain("products(upc=000123456789)");
    expect(urls[0]).toContain("show=sku%2Cname%2Cupc%2CmodelNumber%2Cmanufacturer%2CsalePrice%2CregularPrice%2Curl%2Cimage%2ConlineAvailability");
    expect(urls[0]).toContain("format=json");
    expect(urls[0]).toContain("apiKey=test-key");
    expect(urls[1]).toContain("products(modelNumber=WH1000XM5%2FB)");
    expect(urls[2]).toContain("products(sku%20in(1111111,2222222))");
    expect(batch).toHaveLength(2);
    expect(batch[1]?.offer).toBeNull();
  });

  it("builds the documented product URL", () => {
    expect(bestBuyUrl("upc=000123456789", "test-key")).toBe(
      "https://api.bestbuy.com/v1/products(upc=000123456789)?show=sku%2Cname%2Cupc%2CmodelNumber%2Cmanufacturer%2CsalePrice%2CregularPrice%2Curl%2Cimage%2ConlineAvailability&format=json&apiKey=test-key&pageSize=20",
    );
  });
});

describe("eBay adapter", () => {
  it("picks the cheapest new fixed-price listing, including shipping", () => {
    const body = fixture("ebay-search.json") as { itemSummaries: Parameters<typeof normalizeEbaySearch>[0] };
    const listing = normalizeEbaySearch(body.itemSummaries);
    expect(listing?.offer).toMatchObject({
      priceCents: 19910,
      shippingCents: 495,
      seller: "ship-seller",
      source: "ebay",
      url: "https://www.ebay.com/itm/300",
    });
    expect(listing?.identifiers).toEqual([{ kind: "store_sku", value: "v1|300|0" }]);
  });

  it("caches the client-credentials token until it expires", async () => {
    let time = 1_000;
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      calls.push(url);
      if (url.includes("/oauth2/token")) {
        return { ok: true, status: 200, json: async () => ({ access_token: "token-1", expires_in: 7200 }) };
      }
      return { ok: true, status: 200, json: async () => fixture("ebay-search.json") };
    };
    const client = createEbayClient({
      clientId: "client",
      clientSecret: "secret",
      fetch: fetchImpl,
      now: () => time,
    });
    await client.byGtin("000123456789");
    await client.byGtin("000123456789");
    time += 7200 * 1000;
    await client.byGtin("000123456789");

    const tokenCalls = calls.filter((url) => url.includes("/oauth2/token"));
    const searches = calls.filter((url) => url.includes("gtin=000123456789"));
    expect(tokenCalls).toHaveLength(2);
    expect(searches).toHaveLength(3);
    expect(searches[0]).toContain("filter=buyingOptions%3A%7BFIXED_PRICE%7D%2Cconditions%3A%7BNEW%7D");
  });
});
