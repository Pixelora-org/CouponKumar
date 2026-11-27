import { rankOffers, type CashbackRate, type Offer, type RankedOffer } from "@gyc/core";
import { Suspense } from "react";

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

const storeNames: Record<string, string> = {
  "best-buy": "Best Buy",
  amazon: "Amazon",
  walmart: "Walmart",
};

const portalNames: Record<string, string> = {
  topcashback: "TopCashback",
  rakuten: "Rakuten",
};

const verifiedAt = "2026-11-18T00:00:00.000Z";

function sampleOffer(storeId: string, price: number): Offer {
  return {
    storeId,
    price,
    shipping: 0,
    couponAmount: 0,
    taxRate: 0,
  };
}

function sampleRate(portalId: string, value: number): CashbackRate {
  return {
    portalId,
    kind: "percent",
    value,
    appliesToShipping: false,
    verifiedAt,
  };
}

const rankedSample = rankOffers([
  { offer: sampleOffer("walmart", 195), rates: [sampleRate("rakuten", 2)] },
  { offer: sampleOffer("amazon", 189), rates: [] },
  { offer: sampleOffer("best-buy", 199), rates: [sampleRate("topcashback", 6)] },
]);

function readQuery(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.trim().slice(0, 120) ?? "";
}

function portalLabel(ranked: RankedOffer): string {
  const rate = ranked.effective.bestRate;
  if (!rate) {
    return "No cashback";
  }
  const name = portalNames[rate.portalId] ?? rate.portalId;
  return rate.kind === "percent" ? `${name} ${rate.value}%` : `${name} ${money.format(rate.value)}`;
}

function SearchForm({ query }: { query: string }) {
  return (
    <form action="/search" method="get" role="search" className="flex flex-col gap-3">
      <label htmlFor="product-search" className="text-sm font-medium">
        Product
      </label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          id="product-search"
          name="q"
          type="search"
          defaultValue={query}
          placeholder="Name, UPC, or model number"
          className="h-12 w-full rounded-full border border-line bg-card px-5 text-base outline-none focus:ring-2 focus:ring-accent"
        />
        <button
          type="submit"
          className="h-12 rounded-full bg-accent px-6 font-medium text-accent-foreground"
        >
          Search
        </button>
      </div>
    </form>
  );
}

async function SearchPanel({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  const params = await searchParams;
  const query = readQuery(params.q);

  return (
    <div className="flex flex-col gap-4">
      <SearchForm query={query} />
      <p className="text-sm text-muted">Search by keyword, UPC, or model number.</p>
    </div>
  );
}

function ExampleComparison() {
  const winner = rankedSample[0];
  const nextBest = rankedSample[1];
  if (!winner || !nextBest) {
    return null;
  }
  const savingsCents =
    Math.round(nextBest.effective.total * 100) - Math.round(winner.effective.total * 100);

  return (
    <section className="min-w-0 rounded-3xl border border-line bg-card p-6">
      <h2 className="text-lg font-semibold">Priced with the shared core</h2>
      <p className="mt-2 text-sm text-muted">
        {storeNames[winner.offer.storeId] ?? winner.offer.storeId} is cheapest after cashback. You
        save {money.format(savingsCents / 100)} versus the next best offer.
      </p>
      <ol className="mt-5 flex flex-col gap-3">
        {rankedSample.map((ranked, index) => {
          const isWinner = ranked.offer.storeId === winner.offer.storeId;
          const storeName = storeNames[ranked.offer.storeId] ?? ranked.offer.storeId;
          return (
            <li key={ranked.offer.storeId} className="rounded-2xl border border-line px-4 py-3">
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="font-medium">
                  <span className="text-muted">{index + 1}. </span>
                  {storeName}
                  {isWinner ? (
                    <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
                      Cheapest
                    </span>
                  ) : null}
                </h3>
                <p className="text-lg font-semibold">{money.format(ranked.effective.total)}</p>
              </div>
              <p className="mt-1 text-sm text-muted">
                {money.format(ranked.offer.price)} shelf
                {" · "}
                {portalLabel(ranked)}
                {ranked.effective.cashback > 0 ? (
                  <>
                    {" · "}
                    <span className="whitespace-nowrap">
                      {money.format(ranked.effective.cashback)} back
                    </span>
                  </>
                ) : null}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export default function Home(props: PageProps<"/">) {
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-3xl flex-1 flex-col gap-10 px-6 py-16">
      <header className="flex flex-col gap-3">
        <p className="text-sm font-semibold tracking-wide text-accent">GetYourCashback</p>
        <h1 className="max-w-xl text-4xl font-semibold tracking-tight">
          Find the cheapest place to buy, after cashback.
        </h1>
      </header>
      <Suspense fallback={<SearchForm query="" />}>
        <SearchPanel searchParams={props.searchParams} />
      </Suspense>
      <ExampleComparison />
    </main>
  );
}
