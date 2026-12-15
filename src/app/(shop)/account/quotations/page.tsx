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
    </div>
  );
}
