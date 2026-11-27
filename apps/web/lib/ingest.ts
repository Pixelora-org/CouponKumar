import "server-only";

import { createBestBuyClient, createEbayClient, type NormalizedListing } from "@gyc/core";
import { getPool, closePool } from "./db";

export interface IngestResult {
  products: number;
  offers: number;
  identifiers: number;
  errors: number;
}

interface CatalogProduct {
  id: string;
  brand: string;
  title: string;
  model_number: string | null;
  code: string | null;
  bestbuy_sku: string | null;
}

export async function runIngest(): Promise<IngestResult> {
  const bestBuyKey = required("BESTBUY_API_KEY");
  const ebayId = required("EBAY_CLIENT_ID");
  const ebaySecret = required("EBAY_CLIENT_SECRET");
  const bestbuy = createBestBuyClient({ apiKey: bestBuyKey });
  const ebay = createEbayClient({ clientId: ebayId, clientSecret: ebaySecret });
  const pool = getPool();

  const stores = await pool.query<{ id: string; slug: string }>(
    "select id, slug from public.stores where slug = any($1::text[])",
    [["bestbuy", "ebay"]],
  );
  const bestBuyStore = stores.rows.find((store) => store.slug === "bestbuy");
  const ebayStore = stores.rows.find((store) => store.slug === "ebay");
  if (!bestBuyStore || !ebayStore) {
    throw new Error("Missing bestbuy or ebay store. Run npm run db:seed.");
  }

  const products = await pool.query<CatalogProduct>(
    `select p.id, p.brand, p.title, p.model_number,
       (
         select i.value
         from public.product_identifiers i
         where i.product_id = p.id and i.kind = any($2::text[])
         order by case i.kind when 'gtin' then 0 when 'upc' then 1 else 2 end
         limit 1
       ) as code,
       (
         select i.value
         from public.product_identifiers i
         where i.product_id = p.id and i.kind = 'store_sku' and i.store_id = $1
         limit 1
       ) as bestbuy_sku
     from public.products p
     where p.model_number is not null
        or exists (
          select 1 from public.product_identifiers i
          where i.product_id = p.id and i.kind = any($2::text[])
        )`,
    [bestBuyStore.id, ["gtin", "upc", "ean"]],
  );

  const result: IngestResult = { products: products.rows.length, offers: 0, identifiers: 0, errors: 0 };
  const batched = new Map<string, NormalizedListing | null>();
  const withSku = products.rows.filter((product) => product.bestbuy_sku);
  for (const chunk of chunks(withSku, 10)) {
    try {
      const listings = await bestbuy.bySkus(chunk.map((product) => product.bestbuy_sku ?? ""));
      const bySku = new Map<string, NormalizedListing>();
      for (const listing of listings) {
        const sku = listing.identifiers.find((identifier) => identifier.kind === "store_sku")?.value;
        if (sku) {
          bySku.set(sku, listing);
        }
      }
      for (const product of chunk) {
        batched.set(product.id, product.bestbuy_sku ? (bySku.get(product.bestbuy_sku) ?? null) : null);
      }
    } catch (error) {
      result.errors += 1;
      console.error(`ingest bestbuy batch failed: ${safeError(error)}`);
    }
  }

  for (const product of products.rows) {
    try {
      const counts = await refreshProduct(product, {
        bestBuyStoreId: bestBuyStore.id,
        ebayStoreId: ebayStore.id,
        bestbuy,
        ebay,
        preset: batched.has(product.id) ? batched.get(product.id) ?? null : undefined,
      });
      result.offers += counts.offers;
      result.identifiers += counts.identifiers;
    } catch (error) {
      result.errors += 1;
      console.error(`ingest ${product.id} failed: ${safeError(error)}`);
    }
  }

  console.info(
    `ingest finished products=${result.products} offers=${result.offers} identifiers=${result.identifiers} errors=${result.errors}`,
  );
  return result;
}

export { closePool };

async function refreshProduct(
  product: CatalogProduct,
  tools: {
    bestBuyStoreId: string;
    ebayStoreId: string;
    bestbuy: ReturnType<typeof createBestBuyClient>;
    ebay: ReturnType<typeof createEbayClient>;
    preset: NormalizedListing | null | undefined;
  },
): Promise<{ offers: number; identifiers: number }> {
  let bestBuyListing = tools.preset;
  if (bestBuyListing === undefined) {
    bestBuyListing = await lookupBestBuy(product, tools.bestbuy);
  } else if (bestBuyListing === null && product.model_number) {
    bestBuyListing = await lookupBestBuy(product, tools.bestbuy);
  }

  let offers = 0;
  let identifiers = 0;
  if (bestBuyListing) {
    const saved = await saveListing(product.id, tools.bestBuyStoreId, bestBuyListing);
    offers += saved.offers;
    identifiers += saved.identifiers;
  }

  const gtin =
    bestBuyListing?.identifiers.find((identifier) => identifier.kind === "upc" || identifier.kind === "gtin" || identifier.kind === "ean")
      ?.value ?? product.code;
  if (!gtin) {
    console.info(`ingest ${product.id} ebay skipped: no gtin yet`);
    return { offers, identifiers };
  }

  const ebayListing = await tools.ebay.byGtin(gtin);
  if (ebayListing) {
    const saved = await saveListing(product.id, tools.ebayStoreId, ebayListing);
    offers += saved.offers;
    identifiers += saved.identifiers;
  }
  return { offers, identifiers };
}

async function lookupBestBuy(
  product: CatalogProduct,
  bestbuy: ReturnType<typeof createBestBuyClient>,
): Promise<NormalizedListing | null> {
  if (product.code) {
    const byCode = await bestbuy.byUpc(product.code);
    if (byCode) {
      return byCode;
    }
  }
  if (!product.model_number) {
    return null;
  }
  const byModel = await bestbuy.byModel(product.model_number);
  if (byModel) {
    return byModel;
  }
  return bestbuy.search(`${product.brand} ${product.title}`, {
    brand: product.brand,
    modelNumber: product.model_number,
  });
}

async function saveListing(productId: string, storeId: string, listing: NormalizedListing): Promise<{ offers: number; identifiers: number }> {
  const pool = getPool();
  const client = await pool.connect();
  let identifiers = 0;
  let offers = 0;
  try {
    await client.query("begin");
    for (const identifier of listing.identifiers) {
      const identifierStore = identifier.kind === "store_sku" ? storeId : null;
      const inserted = await client.query(
        `insert into public.product_identifiers (product_id, kind, value, store_id)
         values ($1, $2, $3, $4)
         on conflict (kind, value, store_id) do nothing`,
        [productId, identifier.kind, identifier.value, identifierStore],
      );
      identifiers += inserted.rowCount ?? 0;
    }
    if (listing.offer) {
      await client.query(
        `insert into public.offers (
           product_id, store_id, price_cents, shipping_cents, condition, seller, url, source, fetched_at
         )
         values ($1, $2, $3, $4, $5, $6, $7, $8, now())
         on conflict (product_id, store_id) do update set
           price_cents = excluded.price_cents,
           shipping_cents = excluded.shipping_cents,
           condition = excluded.condition,
           seller = excluded.seller,
           url = excluded.url,
           source = excluded.source,
           fetched_at = excluded.fetched_at`,
        [
          productId,
          storeId,
          listing.offer.priceCents,
          listing.offer.shippingCents,
          listing.offer.condition,
          listing.offer.seller,
          listing.offer.url,
          listing.offer.source,
        ],
      );
      offers += 1;
      if (listing.offer.imageUrl) {
        await client.query(
          "update public.products set image_url = $1 where id = $2 and image_url is null",
          [listing.offer.imageUrl, productId],
        );
      }
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
  return { offers, identifiers };
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name}`);
  }
  return value;
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "request failed";
  return message.replace(/apiKey=[^&\s]+/gi, "apiKey=redacted").replace(/Bearer\s+\S+/gi, "Bearer redacted").slice(0, 180);
}

function chunks<T>(values: readonly T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    groups.push(values.slice(index, index + size));
  }
  return groups;
}
