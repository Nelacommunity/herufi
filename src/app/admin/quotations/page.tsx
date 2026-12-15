import { AdminPageHeader } from "@/components/admin/page-header";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth";
import type { QuoteRow } from "@/lib/documents/build";
import { cn, formatDate, formatPrice } from "@/lib/utils";

export const metadata = { title: "Quotations" };

const todayTz = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam" }).format(new Date());

/** Quotations customers made from their bags: useful leads to follow up, especially wholesale ones. */
export default async function AdminQuotations({ searchParams }: PageProps<"/admin/quotations">) {
  await requirePermission("orders.view");
  const { filter } = await searchParams;
  const supabase = await createClient();
  let query = supabase.from("quotes")
    .select("id, quote_number, email, customer, items, total, is_wholesale, valid_until, created_at")
    .order("created_at", { ascending: false }).limit(200);
  if (filter === "wholesale") query = query.eq("is_wholesale", true);
  const { data, error } = await query;
  const quotes = (data ?? []) as QuoteRow[];
  const today = todayTz();

  if (error) {
    return (
      <>
        <AdminPageHeader title="Quotations" />
        <p className="rounded-2xl bg-surface-2 p-6 text-sm text-muted">Quotations need the <code>0027_quotations.sql</code> migration. Run <code>pnpm db:migrate</code>, then reload this page.</p>
      </>
    );
  }

  return (
    <>
      <AdminPageHeader title="Quotations" description="Priced quotations customers made from their bags. Each is valid for 14 days; prices are checked again at checkout." />
      <div className="mb-4 flex gap-2">
        {[["", "All"], ["wholesale", "Wholesale"]].map(([v, label]) => (
          <a key={v} href={v ? `/admin/quotations?filter=${v}` : "/admin/quotations"}
            className={cn("rounded-full border px-3.5 py-1.5 text-sm", (filter ?? "") === v ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground")}>{label}</a>
        ))}
      </div>
      <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-border text-left text-xs uppercase tracking-wider text-muted">
            <tr><th className="px-5 py-3 font-medium">Quotation</th><th className="py-3 font-medium">Date</th><th className="py-3 font-medium">Customer</th><th className="py-3 font-medium">Units</th><th className="py-3 font-medium">Valid until</th><th className="py-3 text-right font-medium">Total</th><th className="px-5 py-3 text-right font-medium">PDF</th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {quotes.map((q) => (
              <tr key={q.id}>
                <td className="px-5 py-3 font-medium">{q.quote_number}{q.is_wholesale && <span className="ml-2 rounded-full bg-foreground px-2 py-0.5 text-[10px] font-semibold uppercase text-background">Wholesale</span>}</td>
                <td className="py-3 text-muted">{formatDate(q.created_at)}</td>
                <td className="py-3"><p>{q.customer?.business_name || q.customer?.full_name || "—"}</p><p className="text-xs text-muted">{[q.email, q.customer?.phone].filter(Boolean).join(" · ")}</p></td>
                <td className="py-3 tabular-nums">{q.items.reduce((n, i) => n + Number(i.quantity), 0).toLocaleString()}</td>
                <td className={cn("py-3", q.valid_until < today ? "text-muted" : "")}>{q.valid_until < today ? "Expired" : formatDate(`${q.valid_until}T12:00:00`)}</td>
                <td className="py-3 text-right font-medium tabular-nums">{formatPrice(q.total)}</td>
                <td className="px-5 py-3 text-right"><a href={`/api/documents/quotation/${encodeURIComponent(q.quote_number)}`} target="_blank" rel="noopener" className="font-medium underline underline-offset-4">Open</a></td>
              </tr>
            ))}
            {!quotes.length && <tr><td colSpan={7} className="px-5 py-10 text-center text-muted">No quotations yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
