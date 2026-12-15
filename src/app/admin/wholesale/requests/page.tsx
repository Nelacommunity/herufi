import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/page-header";
import { PriceRequestReply } from "@/components/admin/price-request-reply";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth";
import { cn, formatDate, formatPrice } from "@/lib/utils";

export const metadata = { title: "Price requests" };

const TABS = [["open", "Waiting"], ["answered", "Answered"], ["closed", "Closed"]] as const;

/** Wholesalers asking for a price above the product's price tiers. */
export default async function PriceRequestsPage({ searchParams }: PageProps<"/admin/wholesale/requests">) {
  await requirePermission("wholesale.manage");
  const sp = await searchParams;
  const tab = TABS.some(([v]) => v === sp.tab) ? (sp.tab as string) : "open";
  const supabase = await createClient();
  const { data, error } = await supabase.from("price_requests")
    .select("id, user_id, quantity, target_price, message, status, offered_price, reply, created_at, answered_at, product:products(id, name, slug, price, price_tiers)")
    .eq("status", tab).order("created_at", { ascending: false }).limit(100);
  const rows = (data ?? []) as unknown as {
    id: string; user_id: string; quantity: number; target_price: number | null; message: string | null; status: string; offered_price: number | null; reply: string | null;
    created_at: string; product: { id: string; name: string; slug: string; price: number; price_tiers: { min_qty: number; price: number }[] | null } | null;
  }[];
  const ids = [...new Set(rows.map((r) => r.user_id))];
  const { data: people } = ids.length ? await supabase.from("profiles").select("user_id, full_name, email, phone, business_name").in("user_id", ids) : { data: [] };
  const who = new Map((people ?? []).map((p) => [p.user_id, p]));

  return (
    <>
      <Link href="/admin/wholesale" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Wholesale</Link>
      <AdminPageHeader title="Price requests" description="Wholesalers asking for a price on quantities above your price tiers. Your reply is emailed to them and shown in their account." />
      {error ? (
        <p className="rounded-2xl bg-surface-2 p-6 text-sm text-muted">Price requests need the <code>0029_referrals_bags_costs.sql</code> migration. Run <code>pnpm db:migrate</code>, then reload this page.</p>
      ) : (
        <>
          <div className="mb-4 flex gap-2">
            {TABS.map(([v, label]) => (
              <Link key={v} href={`/admin/wholesale/requests?tab=${v}`} className={cn("rounded-full border px-3.5 py-1.5 text-sm", tab === v ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground")}>{label}</Link>
            ))}
          </div>
          <ul className="space-y-3">
            {rows.map((r) => {
              const p = who.get(r.user_id);
              const tiers = r.product?.price_tiers ?? [];
              const top = tiers.length ? tiers[tiers.length - 1] : null;
              return (
                <li key={r.id} className="rounded-2xl border border-border bg-surface p-5 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">{r.product ? <Link href={`/admin/products/${r.product.id}`} className="hover:underline">{r.product.name}</Link> : "Deleted product"}</p>
                      <p className="text-muted">{p?.business_name || p?.full_name || "Customer"} · {[p?.email, p?.phone].filter(Boolean).join(" · ")}</p>
                    </div>
                    <p className="text-muted">{formatDate(r.created_at)}</p>
                  </div>
                  <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-3">
                    <div><dt className="text-muted">Quantity</dt><dd className="font-medium tabular-nums">{r.quantity.toLocaleString()}</dd></div>
                    <div><dt className="text-muted">Their target</dt><dd className="font-medium tabular-nums">{r.target_price != null ? `${formatPrice(r.target_price)} / unit` : "—"}</dd></div>
                    <div><dt className="text-muted">Your best tier now</dt><dd className="font-medium tabular-nums">{r.product ? `${formatPrice(top?.price ?? r.product.price)}${top ? ` from ${top.min_qty.toLocaleString()}` : ""}` : "—"}</dd></div>
                  </dl>
                  {r.message && <p className="mt-3 whitespace-pre-line rounded-xl bg-surface-2 p-3">{r.message}</p>}
                  {r.status === "open"
                    ? <PriceRequestReply id={r.id} />
                    : <p className="mt-3 text-muted">{r.offered_price != null && <span className="font-medium text-foreground">Offered {formatPrice(r.offered_price)} / unit. </span>}{r.reply}</p>}
                </li>
              );
            })}
            {!rows.length && <li className="rounded-2xl border border-border p-10 text-center text-muted">No requests here.</li>}
          </ul>
        </>
      )}
    </>
  );
}
