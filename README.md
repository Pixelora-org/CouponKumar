# GetYourCashback

Compare the real price of a product after coupons, tax, shipping, and cashback. The website and the Chrome extension share one TypeScript core, `@gyc/core`.

## Workspace

```text
apps/web          Next.js website (App Router)
apps/extension    Chrome extension placeholder (week 3)
packages/core     @gyc/core pricing math, tested with Vitest
```

npm workspaces only. Install and test from the repository root:

```bash
nvm use
npm install
npm test
npm run dev
```

| Script | What it runs |
| --- | --- |
| `npm run dev` | Next.js dev server for `apps/web` |
| `npm run build` | Build every workspace that defines `build` |
| `npm test` | Test every workspace that defines `test` |
| `npm run lint` | Lint every workspace that defines `lint` |
| `npm run typecheck` | Typecheck every workspace that defines `typecheck` |
| `npm run db:push` | Apply `db/migrations` to the linked Neon branch over the direct connection |
| `npm run db:seed` | Load `db/seed.sql` into that branch |
| `npm run ingest` | Refresh Best Buy and eBay offers locally |

Node.js 26 is the current LTS (`.nvmrc`).

## Database

The database is Lakebase Postgres on Neon, linked in `.neon` to the CouponKumar project. Schema lives in `db/migrations`. `db/seed.sql` loads stores, portals, unverified portal rates, and about 20 electronics identified by Best Buy model number. It does not include UPCs. The first ingest stores the UPC returned by the Best Buy API.

`neon env pull --file apps/web/.env.local -s postgres` writes `DATABASE_URL` and `DATABASE_URL_UNPOOLED`. The Next.js server is the only database client. Do not put either URL in the browser or the Chrome extension.

```bash
npm run db:push
npm run db:seed
```

## Architecture

The extension and the website both call Next.js API routes, which read and write Lakebase Postgres. A daily ingest pulls offers from the Best Buy API and the eBay Browse API into that database. The admin rate editor writes `portal_rates`.

## Ingest

Add these to `apps/web/.env.local`. They stay on the server. Do not import them from a client component or the extension.

| Variable | Use |
| --- | --- |
| `BESTBUY_API_KEY` | Best Buy Products API |
| `EBAY_CLIENT_ID` | eBay Browse API client id |
| `EBAY_CLIENT_SECRET` | eBay Browse API client secret |
| `CRON_SECRET` | Bearer token for `POST /api/cron/ingest` |

```bash
npm run db:push
npm run db:seed
npm run ingest
```

`npm run ingest` runs the same refresh as the cron route, locally, and writes offers through `DATABASE_URL`. `.github/workflows/ingest.yml` calls the deployed route daily at 11:00 UTC. That job is disabled until the site is deployed. It uses the `INGEST_URL` and `CRON_SECRET` repository secrets.

```mermaid
flowchart TD
  extension[Chrome extension]
  website[Website]
  api[Next.js API routes]
  db[(Lakebase Postgres)]
  ingest[Daily ingest]
  bestBuy[Best Buy API]
  ebay[eBay Browse API]
  admin[Admin rate editor]
  portalRates[portal_rates]

  extension --> api
  website --> api
  api --> db
  ingest --> bestBuy
  ingest --> ebay
  ingest --> db
  admin --> portalRates
  portalRates --> db
```

## Pricing rules

`@gyc/core` prices an offer in integer cents and rounds once, when it returns dollars.

- A percent cashback rate applies to `price - couponAmount` only. It does not apply to tax or shipping.
- A flat rate returns its value.
- `capAmount` limits the cashback. The result is never negative.
- Tax is `taxRate * max(price - couponAmount, 0)`.
- `total = price + shipping + taxEstimate - couponAmount - bestCashback`.
- `rankOffers` sorts by total ascending, then by fewer conditions.

Worked example, with no tax and no shipping:

| Store | Shelf price | Portal | Cashback | Total |
| --- | ---: | --- | ---: | ---: |
| Best Buy | 199.00 | TopCashback 6% | 11.94 | 187.06 |
| Amazon | 189.00 | none | 0.00 | 189.00 |
| Walmart | 195.00 | Rakuten 2% | 3.90 | 191.10 |

Best Buy ranks first. The savings versus the next best offer is 1.94.
