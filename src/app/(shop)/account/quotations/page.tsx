import Link from "next/link";
import { redirect } from "next/navigation";
import { FileText } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { DocumentActions } from "@/components/documents/document-actions";
import { getI18n } from "@/i18n/server";
import { fmt } from "@/i18n/config";
import { getUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { QuoteRow } from "@/lib/documents/build";
import { cn, formatDate, formatPrice } from "@/lib/utils";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.documents.quotations };
}

/** Today in Tanzania, as YYYY-MM-DD, to compare with a quotation's valid_until date. */
const todayTz = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam" }).format(new Date());

export default async function QuotationsPage({ searchParams }: PageProps<"/account/quotations">) {
  const { new: fresh } = await searchParams;
  const user = await getUser();
  if (!user) redirect("/login?next=/account/quotations");
  const [supabase, { t, locale }] = await Promise.all([createClient(), getI18n()]);
  const d = t.documents;
  const { data } = await supabase.from("quotes")
    .select("id, quote_number, items, total, is_wholesale, valid_until, created_at")
    .eq("user_id", user.id).order("created_at", { ascending: false }).limit(50);
  const quotes = (data ?? []) as Pick<QuoteRow, "id" | "quote_number" | "items" | "total" | "is_wholesale" | "valid_until" | "created_at">[];
  const today = todayTz();
  const { data: requestRows } = await supabase.from("price_requests")
    .select("id, quantity, target_price, message, status, offered_price, reply, created_at, product:products(name, slug)")
    .eq("user_id", user.id).order("created_at", { ascending: false }).limit(30);
  const requests = (requestRows ?? []) as unknown as { id: string; quantity: number; status: "open" | "answered" | "closed"; offered_price: number | null; reply: string | null; created_at: string; product: { name: string; slug: string } | null }[];
  const pr = t.priceRequest;

  return (
    <div>
      <h2 className="text-2xl font-semibold tracking-tight">{d.quotations}</h2>
      <p className="mt-1 text-muted">{d.quotationsDesc}</p>
      {quotes.length ? (
        <ul className="mt-6 space-y-3">
          {quotes.map((q) => {
            const expired = q.valid_until < today;
            const units = q.items.reduce((n, i) => n + Number(i.quantity), 0);
            return (
              <li key={q.id} className={cn("rounded-2xl border p-5", q.quote_number === fresh ? "border-foreground" : "border-border")}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">{fmt(d.quote, { number: q.quote_number })}</p>
                    <p className="mt-0.5 text-sm text-muted">
                      {fmt(d.createdOn, { date: formatDate(q.created_at, "short", locale) })} · {fmt(d.lines, { n: units.toLocaleString() })}
                      {q.is_wholesale && <> · {t.account.nav.wholesale}</>}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold tabular-nums">{formatPrice(q.total)}</p>
                    <p className={cn("mt-0.5 text-sm", expired ? "text-muted" : "text-success")}>
                      {expired ? d.expired : fmt(d.validUntil, { date: formatDate(`${q.valid_until}T12:00:00`, "short", locale) })}
                    </p>
                  </div>
                </div>
                <p className="mt-3 line-clamp-2 text-sm text-muted">
                  {q.items.map((i) => `${i.product_name}${i.variant_label ? ` (${i.variant_label})` : ""} × ${Number(i.quantity).toLocaleString()}`).join(", ")}
                </p>
                <DocumentActions kind="quotation" number={q.quote_number} className="mt-4" />
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState icon={<FileText />} title={d.noQuotes} description={d.noQuotesDesc}
          action={<Link href="/cart" className={buttonVariants({ size: "lg" })}>{d.goToBag}</Link>} />
      )}
      {requests.length > 0 && (
        <section className="mt-10">
          <h3 className="text-lg font-semibold">{pr.yourRequests}</h3>
          <ul className="mt-3 space-y-3">
            {requests.map((r) => (
              <li key={r.id} className="rounded-2xl border border-border p-5 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    {r.product ? <Link href={`/wholesale/products/${r.product.slug}`} className="font-semibold hover:underline">{r.product.name}</Link> : <p className="font-semibold">—</p>}
                    <p className="text-muted">{fmt(pr.units, { n: r.quantity.toLocaleString() })} · {formatDate(r.created_at, "short", locale)}</p>
                  </div>
                  <span className={cn("rounded-full px-2.5 py-1 text-xs font-medium", r.status === "answered" ? "bg-success/10 text-success" : "bg-surface-2 text-muted")}>{pr[r.status]}</span>
                </div>
                {r.offered_price != null && <p className="mt-3 font-medium">{fmt(pr.offered, { price: formatPrice(r.offered_price) })}</p>}
                {r.reply && <p className="mt-1 whitespace-pre-line text-muted">{r.reply}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
