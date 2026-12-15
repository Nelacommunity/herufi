import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/page-header";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth";
import { cn, formatPrice } from "@/lib/utils";

export const metadata = { title: "Profit" };
export const dynamic = "force-dynamic";

type Row = { product_id: string | null; product_name: string; units: number; revenue: number; cost: number; missing_cost_units: number };
type Month = { month: string; revenue: number; cost: number; orders: number };

/** Today's date in Tanzania as YYYY-MM-DD. */
const tzToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam" }).format(new Date());
const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

function range(preset: string): { from: string; to: string; label: string } {
  const today = tzToday();
  const [y, m] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  switch (preset) {
    case "last-month": {
      const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
      return { from: `${py}-${pad(pm)}-01`, to: shift(`${y}-${pad(m)}-01`, -1), label: "Last month" };
    }
    case "90d": return { from: shift(today, -89), to: today, label: "Last 90 days" };
    case "year": return { from: `${y}-01-01`, to: today, label: "This year" };
    default: return { from: `${y}-${pad(m)}-01`, to: today, label: "This month" };
  }
}
const PRESETS = [["month", "This month"], ["last-month", "Last month"], ["90d", "Last 90 days"], ["year", "This year"]] as const;
const pct = (profit: number, revenue: number) => (revenue > 0 ? `${Math.round((profit / revenue) * 100)}%` : "—");

/**
 * Gross profit on goods: what customers paid for items (after discounts, before VAT and shipping) minus the
 * cost per unit staff entered on each product (as it was when the order was placed).
 */
export default async function ProfitPage({ searchParams }: PageProps<"/admin/profit">) {
  await requirePermission("analytics.view");
  const { period = "month" } = await searchParams;
  const preset = typeof period === "string" ? period : "month";
  const { from, to, label } = range(preset);
  const supabase = await createClient();
  const [{ data: rows, error }, { data: months }] = await Promise.all([
    supabase.rpc("admin_profit_report", { p_from: from, p_to: to }),
    supabase.rpc("admin_profit_by_month"),
  ]);

  if (error) {
    return (
      <>
        <AdminPageHeader title="Profit" />
        <p className="rounded-2xl bg-surface-2 p-6 text-sm text-muted">The profit report needs the <code>0029_referrals_bags_costs.sql</code> migration. Run <code>pnpm db:migrate</code>, then reload this page.</p>
      </>
    );
  }

  const products = ((rows ?? []) as Row[]).map((r) => ({ ...r, revenue: Number(r.revenue), cost: Number(r.cost), units: Number(r.units), missing: Number(r.missing_cost_units) }))
    .sort((a, b) => (b.revenue - b.cost) - (a.revenue - a.cost));
  const revenue = products.reduce((n, r) => n + r.revenue, 0);
  const cost = products.reduce((n, r) => n + r.cost, 0);
  const missing = products.filter((r) => r.missing > 0);
  const monthly = ((months ?? []) as Month[]).map((m) => ({ ...m, revenue: Number(m.revenue), cost: Number(m.cost), orders: Number(m.orders) }));
  const maxRevenue = Math.max(1, ...monthly.map((m) => m.revenue));

  return (
    <>
      <AdminPageHeader title="Profit" description="Gross profit on goods from paid orders: item sales after discounts (VAT and shipping left out) minus your cost per unit. Set costs on each product under Inventory." />

      <div className="mb-6 flex flex-wrap gap-2">
        {PRESETS.map(([v, l]) => (
          <Link key={v} href={`/admin/profit?period=${v}`} className={cn("rounded-full border px-3.5 py-1.5 text-sm", preset === v ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground")}>{l}</Link>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        {[["Sales (goods)", formatPrice(revenue)], ["Cost of goods", formatPrice(cost)], ["Gross profit", formatPrice(revenue - cost)], ["Margin", pct(revenue - cost, revenue)]].map(([k, v]) => (
          <div key={k} className="rounded-2xl border border-border bg-surface p-5"><p className="text-sm text-muted">{k}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{v}</p></div>
        ))}
      </div>
      <p className="mt-2 text-sm text-muted">{label}: {from} to {to}</p>

      {missing.length > 0 && (
        <div className="mt-6 flex gap-3 rounded-2xl border border-sale/40 bg-sale-soft p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-sale" />
          <div>
            <p className="font-medium">{missing.length} product{missing.length === 1 ? " has" : "s have"} no cost, so their profit shows as the full sale price.</p>
            <p className="mt-1 text-muted">
              {missing.slice(0, 8).map((r, i) => <span key={r.product_id ?? i}>{i > 0 && ", "}{r.product_id ? <Link href={`/admin/products/${r.product_id}`} className="underline underline-offset-2">{r.product_name}</Link> : r.product_name}</span>)}
              {missing.length > 8 && ` and ${missing.length - 8} more`}
            </p>
          </div>
        </div>
      )}

      <section className="mt-8">
        <h2 className="font-semibold">Last 12 months</h2>
        <div className="mt-3 overflow-x-auto rounded-2xl border border-border bg-surface">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-border text-left text-xs uppercase tracking-wider text-muted">
              <tr><th className="px-5 py-3 font-medium">Month</th><th className="py-3 font-medium">Orders</th><th className="py-3 font-medium">Sales</th><th className="py-3 font-medium">Cost</th><th className="py-3 font-medium">Profit</th><th className="px-5 py-3 text-right font-medium">Margin</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {monthly.map((m) => (
                <tr key={m.month}>
                  <td className="px-5 py-3 font-medium">{new Date(`${m.month}T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}</td>
                  <td className="py-3 tabular-nums">{m.orders}</td>
                  <td className="py-3"><div className="flex items-center gap-2"><span className="h-2 rounded-full bg-foreground/80" style={{ width: `${Math.max(2, (m.revenue / maxRevenue) * 120)}px` }} /><span className="tabular-nums">{formatPrice(m.revenue)}</span></div></td>
                  <td className="py-3 tabular-nums text-muted">{formatPrice(m.cost)}</td>
                  <td className="py-3 font-medium tabular-nums">{formatPrice(m.revenue - m.cost)}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{pct(m.revenue - m.cost, m.revenue)}</td>
                </tr>
              ))}
              {!monthly.length && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted">No paid orders yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="font-semibold">By product · {label.toLowerCase()}</h2>
        <div className="mt-3 overflow-x-auto rounded-2xl border border-border bg-surface">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-border text-left text-xs uppercase tracking-wider text-muted">
              <tr><th className="px-5 py-3 font-medium">Product</th><th className="py-3 font-medium">Units</th><th className="py-3 font-medium">Sales</th><th className="py-3 font-medium">Cost</th><th className="py-3 font-medium">Profit</th><th className="px-5 py-3 text-right font-medium">Margin</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {products.map((r, i) => (
                <tr key={r.product_id ?? i}>
                  <td className="px-5 py-3">{r.product_id ? <Link href={`/admin/products/${r.product_id}`} className="font-medium hover:underline">{r.product_name}</Link> : <span className="font-medium">{r.product_name}</span>}{r.missing > 0 && <span className="ml-2 rounded-full bg-sale-soft px-2 py-0.5 text-[10px] font-semibold uppercase text-sale">No cost</span>}</td>
                  <td className="py-3 tabular-nums">{r.units.toLocaleString()}</td>
                  <td className="py-3 tabular-nums">{formatPrice(r.revenue)}</td>
                  <td className="py-3 tabular-nums text-muted">{formatPrice(r.cost)}</td>
                  <td className={cn("py-3 font-medium tabular-nums", r.revenue - r.cost < 0 && "text-sale")}>{formatPrice(r.revenue - r.cost)}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{pct(r.revenue - r.cost, r.revenue)}</td>
                </tr>
              ))}
              {!products.length && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted">No paid orders in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
