import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, SearchX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { BalancePayForm } from "@/components/deposits/balance-pay-form";
import { getI18n } from "@/i18n/server";
import { fmt } from "@/i18n/config";
import { validOrderToken } from "@/lib/order-link";
import { checkBalancePayment } from "@/lib/payments";
import { createAdminClient } from "@/lib/supabase/admin";
import { balanceOpen } from "@/lib/deposits";
import { formatDate, formatPrice } from "@/lib/utils";

export const metadata: Metadata = { robots: { index: false } };
export const dynamic = "force-dynamic";

/** Pay the balance of a deposit order. Opened from the order page or the balance emails (private link token). */
export default async function PayBalancePage({ searchParams }: PageProps<"/pay-balance">) {
  const sp = await searchParams;
  const orderNumber = typeof sp.order === "string" ? sp.order.slice(0, 32) : "";
  const token = typeof sp.t === "string" ? sp.t : "";
  const { t, locale } = await getI18n();
  const d = t.deposit;

  if (!orderNumber || !validOrderToken(orderNumber, token)) {
    return (
      <div className="container-page max-w-xl py-16 text-center">
        <SearchX className="mx-auto h-10 w-10 text-muted" />
        <p className="mt-4 text-lg font-medium">{d.linkInvalid}</p>
        <Link href="/account/orders" className={buttonVariants({ size: "lg", className: "mt-8" })}>{t.checkout.success.myOrders}</Link>
      </div>
    );
  }

  // Coming back from a card payment (or reloading): settle from Snippe if the webhook hasn't arrived yet.
  await checkBalancePayment(orderNumber);
  const { data: order } = await createAdminClient().from("orders")
    .select("order_number, status, payment_status, payment_plan, total, deposit_amount, balance_amount, balance_status, balance_due_at, shipping_address")
    .eq("order_number", orderNumber).maybeSingle();
  if (!order) return null;

  const paid = order.balance_status === "paid";
  const open = balanceOpen(order) && Number(order.balance_amount) > 0;
  const due = order.balance_due_at ? formatDate(order.balance_due_at, "long", locale) : null;
  const phone = (order.shipping_address as { phone?: string } | null)?.phone ?? "";

  return (
    <div className="container-page max-w-xl py-10 sm:py-16">
      {paid ? (
        <div className="text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
          <h1 className="mt-4 text-2xl font-semibold tracking-tight">{d.balancePaidTitle}</h1>
          <p className="mt-2 text-muted">{fmt(d.balancePaidBody, { number: order.order_number })}</p>
          <Link href="/account/orders" className={buttonVariants({ size: "lg", className: "mt-8" })}>{t.checkout.success.myOrders}</Link>
        </div>
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{fmt(d.payBalanceTitle, { number: order.order_number })}</h1>
          <p className="mt-2 text-muted">
            {order.balance_status === "forfeited" ? d.balanceForfeited
              : !open ? d.nothingToPay
              : order.balance_status === "due" && due ? fmt(d.payBalanceDue, { date: due })
              : d.payBalanceEarly}
          </p>
          <dl className="mt-6 space-y-2 rounded-2xl border border-border p-5 text-sm">
            <div className="flex justify-between"><dt className="text-muted">{d.orderTotal}</dt><dd className="tabular-nums">{formatPrice(order.total)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">{d.depositPaid}</dt><dd className="tabular-nums text-success">−{formatPrice(order.deposit_amount)}</dd></div>
            <div className="flex justify-between border-t border-border pt-3 text-base font-semibold"><dt>{d.balanceDue}</dt><dd className="tabular-nums">{formatPrice(order.balance_amount)}</dd></div>
            {order.balance_status === "due" && due && <p className="text-right text-sale">{fmt(d.balanceDueBy, { date: due })}</p>}
          </dl>
          {open && <BalancePayForm orderNumber={order.order_number} token={token} amount={Number(order.balance_amount)} defaultPhone={phone} />}
        </>
      )}
    </div>
  );
}
