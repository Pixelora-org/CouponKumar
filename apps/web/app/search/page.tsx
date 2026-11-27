import { resolveProducts, type ProductHit } from "@/lib/compare";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

export const metadata = {
  title: "Search · GetYourCashback",
};

export default function SearchPage(props: PageProps<"/search">) {
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-3xl flex-1 flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-3">
        <p className="text-sm font-semibold tracking-wide text-accent">
          <Link href="/">GetYourCashback</Link>
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Search</h1>
      </header>
      <Suspense fallback={<SearchForm query="" />}>
        <SearchResults searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

async function SearchResults({ searchParams }: { searchParams: PageProps<"/search">["searchParams"] }) {
  await connection();
  const params = await searchParams;
  const query = readQuery(params.q);
  const hits = query ? await resolveProducts({ q: query }) : [];

  return (
    <>
      <SearchForm query={query} />
      {query ? (
        <Results query={query} hits={hits} />
      ) : (
        <p className="text-sm text-muted">Search by keyword, UPC, or model number.</p>
      )}
    </>
  );
}

function SearchForm({ query }: { query: string }) {
  return (
    <form action="/search" method="get" role="search" className="flex flex-col gap-3">
      <label htmlFor="search-q" className="text-sm font-medium">
        Keyword, UPC, or model number
      </label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          id="search-q"
          name="q"
          type="search"
          defaultValue={query}
          placeholder="Try WH-1000XM5 or AirPods Pro"
          className="h-12 w-full rounded-full border border-line bg-card px-5 outline-none focus:ring-2 focus:ring-accent"
        />
        <button type="submit" className="h-12 rounded-full bg-accent px-6 font-medium text-accent-foreground">
          Search
        </button>
      </div>
    </form>
  );
}

function Results({ query, hits }: { query: string; hits: ProductHit[] }) {
  if (hits.length === 0) {
    return <p>No products matched “{query}”.</p>;
  }
  return (
    <ul className="flex flex-col gap-3">
      {hits.map((hit) => {
        const fuzzy = hit.matchType === "fuzzy-title" ? "?match=fuzzy-title" : "";
        return (
          <li key={hit.product.id} className="rounded-2xl border border-line bg-card px-4 py-3">
            <Link href={`/p/${hit.product.id}${fuzzy}`} className="block">
              <h2 className="font-medium">{hit.product.title}</h2>
              <p className="text-sm text-muted">
                {hit.product.brand}
                {hit.product.modelNumber ? ` · ${hit.product.modelNumber}` : ""}
              </p>
              <p className="mt-1 text-sm">{matchLabel(hit)}</p>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function matchLabel(hit: ProductHit): string {
  if (hit.matchType === "exact-gtin") {
    return "Exact UPC match";
  }
  if (hit.matchType === "exact-mpn") {
    return "Exact model match";
  }
  return "Possible match, check the model.";
}

function readQuery(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.trim().slice(0, 120) ?? "";
}
