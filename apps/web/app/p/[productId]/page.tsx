import { loadComparison, type ComparisonRow } from "@/lib/compare";
import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export default function ProductPage(props: PageProps<"/p/[productId]">) {
  return (
    <Suspense fallback={<p className="mx-auto max-w-5xl px-6 py-16 text-muted">Loading prices…</p>}>
      <ProductComparison params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function ProductComparison({
  params,
  searchParams,
}: {
  params: PageProps<"/p/[productId]">["params"];
  searchParams: PageProps<"/p/[productId]">["searchParams"];
}) {
  await connection();
  const { productId } = await params;
  const query = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(productId)) {
    notFound();
  }
  const state = readState(query.state);
  const fuzzy = query.match === "fuzzy-title";
  const comparison = await loadComparison(productId, state);
  if (!comparison) {
    notFound();
  }

  return (
    <main className="mx-auto flex w-full min-w-0 max-w-5xl flex-1 flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <p className="text-sm font-semibold tracking-wide text-accent">
          <Link href="/">GetYourCashback</Link>
        </p>
        <p className="text-sm text-muted">{comparison.product.brand}</p>
        <h1 className="text-3xl font-semibold tracking-tight">{comparison.product.title}</h1>
        {comparison.product.modelNumber ? (
          <p className="text-sm text-muted">Model {comparison.product.modelNumber}</p>
        ) : null}
        {fuzzy ? (
          <p className="w-fit rounded-full border border-line px-3 py-1 text-sm">
            Possible match, check the model.
          </p>
        ) : null}
      </header>

      <form action={`/p/${productId}`} method="get" className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="state" className="text-sm font-medium">
            State for tax estimate
          </label>
          <input
            id="state"
            name="state"
            defaultValue={state ?? ""}
            maxLength={2}
            className="h-10 w-24 rounded-full border border-line bg-card px-4 uppercase outline-none focus:ring-2 focus:ring-accent"
          />
        </div>
        {fuzzy ? <input type="hidden" name="match" value="fuzzy-title" /> : null}
        <button type="submit" className="h-10 rounded-full border border-line px-4 text-sm font-medium">
          Update tax
        </button>
        <p className="text-sm text-muted">
          {comparison.taxIncluded
            ? `Tax estimate uses ${comparison.state} at ${comparison.taxRate}.`
            : "Tax not included."}
        </p>
      </form>

      {comparison.rows.length === 0 ? (
        <p>No store offers for this product yet.</p>
      ) : (
        <section className="min-w-0 rounded-3xl border border-line bg-card p-4 sm:p-6">
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <h2 className="text-lg font-semibold">Ranked by price after cashback</h2>
            <p id="commission-note" className="max-w-sm text-sm text-muted">
              We may earn a commission when you buy through these links. It does not change your price.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-left text-sm">
              <caption className="sr-only">Offers ranked by effective price</caption>
              <thead className="text-muted">
                <tr className="border-b border-line">
                  <th scope="col" className="py-2 pr-3 font-medium">Store</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Price</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Shipping</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Tax est.</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Coupon</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Best cashback</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Effective price</th>
                  <th scope="col" className="py-2 font-medium">Buy</th>
                </tr>
              </thead>
              <tbody>
                {comparison.rows.map((row, index) => (
                  <OfferRow key={row.offerId} row={row} cheapest={index === 0} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}

function OfferRow({ row, cheapest }: { row: ComparisonRow; cheapest: boolean }) {
  const portalQuery = row.portalId ? `&portal=${row.portalId}` : "";
  return (
    <tr className="border-b border-line align-top last:border-0">
      <th scope="row" className="py-3 pr-3 font-medium">
        {row.storeName}
        {cheapest ? <Badge>Cheapest</Badge> : null}
        {row.membershipRequired ? <Badge>{`${row.membershipRequired} required`}</Badge> : null}
        {row.conditions.map((condition) => (
          <Badge key={condition}>{condition}</Badge>
        ))}
      </th>
      <td className="py-3 pr-3">{money.format(row.priceCents / 100)}</td>
      <td className="py-3 pr-3">{money.format(row.shippingCents / 100)}</td>
      <td className="py-3 pr-3">{money.format(row.taxCents / 100)}</td>
      <td className="py-3 pr-3">
        {row.couponCents > 0 ? `${money.format(row.couponCents / 100)} ${row.couponCode ?? ""}` : "—"}
      </td>
      <td className="py-3 pr-3">
        {row.rateLabel ? (
          <>
            <span>{row.rateLabel}</span>
            {row.verifiedDaysAgo != null ? (
              <span className="mt-1 block whitespace-nowrap text-muted">{verifiedText(row.verifiedDaysAgo)}</span>
            ) : null}
          </>
        ) : (
          "No cashback"
        )}
        {row.unverified ? <Badge>Unverified rate</Badge> : null}
        {row.stale ? <Badge>Stale rate</Badge> : null}
      </td>
      <td className="py-3 pr-3 font-semibold">{money.format(row.totalCents / 100)}</td>
      <td className="py-3">
        <a
          href={`/go?offer=${row.offerId}${portalQuery}`}
          aria-describedby="commission-note"
          className="inline-flex h-10 items-center rounded-full bg-accent px-4 font-medium text-accent-foreground"
        >
          Activate and buy
        </a>
      </td>
    </tr>
  );
}

function Badge({ children }: { children: string }) {
  return (
    <span className="ml-2 inline-flex rounded-full border border-line px-2 py-0.5 text-xs font-medium text-foreground">
      {children}
    </span>
  );
}

function verifiedText(days: number): string {
  if (days === 0) {
    return "verified today";
  }
  return `verified ${days} ${days === 1 ? "day" : "days"} ago`;
}

function readState(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw && /^[A-Za-z]{2}$/.test(raw) ? raw.toUpperCase() : null;
}
