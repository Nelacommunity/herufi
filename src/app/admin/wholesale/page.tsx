import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/page-header";
import { GrantWholesaleForm, WholesaleReview } from "@/components/admin/wholesale-actions";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { cn, formatDate } from "@/lib/utils";

export const metadata = { title: "Wholesale" };

const TABS = [["pending", "Applications"], ["approved", "Wholesalers"], ["rejected", "Rejected"]] as const;
type Tab = (typeof TABS)[number][0];

export default async function AdminWholesale({ searchParams }: PageProps<"/admin/wholesale">) {
  const { profile } = await requirePermission("wholesale.manage");
  const sp = await searchParams;
  const tab: Tab = TABS.some(([v]) => v === sp.tab) ? (sp.tab as Tab) : "pending";
  const supabase = await createClient();
  const [{ data, error }, counts] = await Promise.all([
    supabase.from("profiles")
      .select("user_id, full_name, email, phone, business_name, business_type, business_tin, wholesale_message, wholesale_review_note, wholesale_applied_at, wholesale_reviewed_at")
      .eq("wholesale_status", tab).order("wholesale_applied_at", { ascending: false, nullsFirst: false }).limit(200),
    supabase.from("profiles").select("wholesale_status").in("wholesale_status", ["pending", "approved", "rejected"]),
  ]);
  const count = (s: Tab) => (counts.data ?? []).filter((r) => r.wholesale_status === s).length;

  if (error) {
    return (
      <>
        <AdminPageHeader title="Wholesale" />
        <p className="rounded-2xl bg-surface-2 p-6 text-sm text-muted">Wholesale needs the <code>0026_wholesale.sql</code> migration. Run <code>pnpm db:migrate</code>, then reload this page.</p>
      </>
    );
  }

  return (
    <>
      <AdminPageHeader title="Wholesale" description="Approve wholesale accounts. Wholesalers only see wholesale products; everyone else only sees retail products."
        actions={<div className="flex gap-4"><Link href="/admin/wholesale/requests" className="text-sm font-medium underline underline-offset-4">Price requests</Link><Link href="/admin/products?filter=wholesale" className="text-sm font-medium underline underline-offset-4">Wholesale products</Link></div>} />

      <section className="mb-6 rounded-2xl border border-border bg-surface p-5">
        <h2 className="font-semibold">Add a wholesaler</h2>
        <p className="mb-3 mt-1 text-sm text-muted">For a business you already know. They need a Herufi account first (they sign up with this email).</p>
        <GrantWholesaleForm />
      </section>

      <div className="mb-5 flex gap-1.5 overflow-x-auto no-scrollbar">
        {TABS.map(([v, label]) => (
          <Link key={v} href={v === "pending" ? "/admin/wholesale" : `/admin/wholesale?tab=${v}`}
            className={cn("shrink-0 rounded-full border px-3.5 py-1.5 text-sm", tab === v ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground")}>
            {label} <span className="tabular-nums opacity-70">{count(v)}</span>
          </Link>
        ))}
      </div>

      <ul className="space-y-3">
        {(data ?? []).map((a) => (
          <li key={a.user_id} className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1 text-sm">
              <p className="text-base font-semibold">{a.business_name ?? "—"}{a.business_type && <span className="ml-2 text-sm font-normal text-muted">{a.business_type}</span>}</p>
              <p>
                {can(profile, "customers.view") ? <Link href={`/admin/customers/${a.user_id}`} className="font-medium hover:underline">{a.full_name ?? a.email}</Link> : <span className="font-medium">{a.full_name ?? a.email}</span>}
                <span className="text-muted"> · {a.email}{a.phone ? ` · ${a.phone}` : ""}</span>
              </p>
              {a.business_tin && <p className="text-muted">TIN: <span className="font-mono">{a.business_tin}</span></p>}
              {a.wholesale_message && <p className="whitespace-pre-line rounded-lg bg-surface-2 p-3">{a.wholesale_message}</p>}
              <p className="text-xs text-muted">
                {a.wholesale_applied_at && `Applied ${formatDate(a.wholesale_applied_at)}`}
                {a.wholesale_reviewed_at && tab !== "pending" && ` · Reviewed ${formatDate(a.wholesale_reviewed_at)}`}
                {a.wholesale_review_note && ` · Note: ${a.wholesale_review_note}`}
              </p>
            </div>
            <WholesaleReview userId={a.user_id} status={tab} />
          </li>
        ))}
        {!data?.length && <li className="rounded-2xl border border-border bg-surface px-5 py-16 text-center text-sm text-muted">{tab === "pending" ? "No applications waiting." : "Nobody here yet."}</li>}
      </ul>
    </>
  );
}
