import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CreditCard, FileText, MapPin, Truck } from "lucide-react";
import { DocumentActions } from "@/components/documents/document-actions";
import { BuyAgainButton } from "@/components/bags/saved-bag-actions";
import { buttonVariants } from "@/components/ui/button";
import { orderToken } from "@/lib/order-link";
import { balanceOpen } from "@/lib/deposits";
import { OrderStatusBadge, OrderTimeline } from "@/components/account/order-status";
import { createClient } from "@/lib/supabase/server";
import { getI18n } from "@/i18n/server";
import { fmt, INTL_LOCALE } from "@/i18n/config";
import { getShippingRates } from "@/lib/queries/catalog";
import { orderArrival } from "@/lib/shipping";
import type { Order } from "@/lib/types";
import { formatDate, formatPrice } from "@/lib/utils";

export async function generateMetadata({ params }: PageProps<"/account/orders/[number]">) {
  const { number } = await params;
  const { t } = await getI18n();
  return { title: fmt(t.account.order, { number }) };
}

export default async function OrderDetailPage({ params }: PageProps<"/account/orders/[number]">) {
  const { number } = await params;
  const [supabase, { t, locale }, rates] = await Promise.all([createClient(), getI18n(), getShippingRates()]);
  const a = t.account;
  const { data } = await supabase.from("orders").select("*, items:order_items(*)").eq("order_number", decodeURIComponent(number)).maybeSingle();
  if (!data) notFound();
  const order = data as Order;
  const delivery = t.checkout.deliveryMethods[order.delivery_method];
  const addr = order.shipping_address;
  const arrival = orderArrival(order, rates, INTL_LOCALE[locale]);
  const paid = order.payment_status === "paid" || order.payment_status === "refunded";
  // Scan history (0031); empty before that migration.
  const { data: trackingRows } = await supabase.from("order_tracking").select("event, created_at").eq("order_id", order.id).order("created_at", { ascending: false });
  const tracking = (trackingRows ?? []) as { event: string; created_at: string }[];

  return (
    <div className="space-y-8">
      <Link href="/account/orders" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground"><ArrowLeft className="h-4 w-4" /> {a.allOrders}</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{fmt(a.order, { number: order.order_number })}</h2>
          <p className="mt-1 text-muted">{fmt(a.placedOn, { date: formatDate(order.created_at, "long", locale) })}</p>
        </div>
        <div className="flex items-center gap-3">
          {order.payment_status !== "pending" && <BuyAgainButton orderNumber={order.order_number} />}
          <OrderStatusBadge status={order.status} className="text-sm" />
        </div>
      </div>
      <div className="rounded-2xl border border-border p-5 sm:p-6">
        <OrderTimeline status={order.status} shipDate={order.ship_date} />
        {tracking.length > 0 && (
          <div className="mt-6 border-t border-border pt-5">
            <p className="text-sm font-semibold">{t.tracking.title}</p>
            <ol className="mt-3 space-y-3">
              {tracking.map((e, i) => (
                <li key={i} className="flex gap-3 text-sm">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${i === 0 ? "bg-foreground" : "bg-border-strong"}`} />
                  <span className="flex-1"><span className={i === 0 ? "font-medium" : "text-muted"}>{t.tracking.events[e.event] ?? e.event}</span><span className="block text-xs text-muted">{new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: "Africa/Dar_es_Salaam", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(e.created_at))}</span></span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl bg-surface-2 p-5 text-sm"><MapPin className="h-5 w-5" /><p className="mt-3 font-medium">{a.shippingAddress}</p><p className="mt-1 text-muted">{addr.full_name}<br />{addr.line1}{addr.line2 ? `, ${addr.line2}` : ""}<br />{addr.city}{addr.region ? `, ${addr.region}` : ""} {addr.postal_code}{addr.phone && <><br />{addr.phone}</>}</p></div>
        <div className="rounded-2xl bg-surface-2 p-5 text-sm"><Truck className="h-5 w-5" /><p className="mt-3 font-medium">{delivery?.label ?? order.delivery_method}</p><p className="mt-1 text-muted">{delivery?.eta}</p>{arrival && <p className="mt-1 font-medium">{fmt(t.shipping.estimatedArrival, { range: arrival })}</p>}</div>
        <div className="rounded-2xl bg-surface-2 p-5 text-sm"><CreditCard className="h-5 w-5" /><p className="mt-3 font-medium">{a.payment}</p><p className="mt-1 text-muted">{order.payment_method?.last4 ? fmt(t.checkout.endingIn, { brand: order.payment_method.brand ?? "", last4: order.payment_method.last4 }) : (order.payment_method?.brand || t.checkout.card)}<br />{a.paymentStatus[order.payment_status] ?? order.payment_status}</p></div>
      </div>

      <div className="rounded-2xl border border-border">
        <ul className="divide-y divide-border">
          {order.items.map((i) => (
            <li key={i.id} className="flex items-center gap-4 p-4 sm:p-5">
              <span className="relative h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-surface-2">{i.image_url && <Image src={i.image_url} alt="" fill sizes="64px" className="object-cover" />}</span>
              <div className="min-w-0 flex-1">
                {i.product_slug ? <Link href={`/products/${i.product_slug}`} className="font-medium hover:underline">{i.product_name}</Link> : <p className="font-medium">{i.product_name}</p>}
                <p className="text-sm text-muted">{[i.variant, fmt(t.checkout.qty, { n: i.quantity }), fmt(a.eachPrice, { price: formatPrice(i.price) })].filter(Boolean).join(" · ")}</p>
              </div>
              <p className="font-medium tabular-nums">{formatPrice(i.price * i.quantity)}</p>
            </li>
          ))}
        </ul>
        <dl className="space-y-2 border-t border-border p-5 text-sm">
          <div className="flex justify-between"><dt className="text-muted">{t.summary.subtotal}</dt><dd className="tabular-nums">{formatPrice(order.subtotal)}</dd></div>
          {Number(order.discount) > 0 && <div className="flex justify-between text-success"><dt>{t.summary.discount} {order.coupon_code && `(${order.coupon_code})`}</dt><dd className="tabular-nums">−{formatPrice(order.discount)}</dd></div>}
          <div className="flex justify-between"><dt className="text-muted">{t.summary.shipping}</dt><dd className="tabular-nums">{Number(order.shipping) === 0 ? t.common.free : formatPrice(order.shipping)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted">{t.summary.tax}</dt><dd className="tabular-nums">{formatPrice(order.tax)}</dd></div>
          <div className="flex justify-between border-t border-border pt-3 text-base font-semibold"><dt>{t.summary.total}</dt><dd className="tabular-nums">{formatPrice(order.total)}</dd></div>
          {Number(order.shipping_saved ?? 0) > 0 && <p className="text-right font-medium text-success">{fmt(t.shipping.youSaved, { amount: formatPrice(order.shipping_saved) })}</p>}
        </dl>
      </div>
      {order.payment_plan === "deposit" && order.payment_status !== "pending" && (
        <div className={`flex flex-col gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between ${order.balance_status === "due" ? "border border-sale bg-sale-soft" : "bg-surface-2"}`}>
          <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
            <div><dt className="text-muted">{t.deposit.depositPaid}</dt><dd className="font-medium tabular-nums">{formatPrice(order.deposit_amount)}</dd></div>
            <div><dt className="text-muted">{order.balance_status === "paid" ? t.deposit.balancePaid : t.deposit.balanceDue}</dt><dd className="font-medium tabular-nums">{formatPrice(order.balance_amount)}</dd></div>
            <div className="col-span-2 sm:col-span-1">
              <dt className="sr-only">{t.deposit.balance}</dt>
              <dd className={order.balance_status === "due" ? "font-medium text-sale" : "text-muted"}>
                {order.balance_status === "due" && order.balance_due_at ? fmt(t.deposit.balanceDueBy, { date: formatDate(order.balance_due_at, "long", locale) })
                  : order.balance_status === "not_due" ? t.deposit.balanceNotDue
                  : order.balance_status === "forfeited" ? t.deposit.balanceForfeited
                  : order.balance_status === "paid" ? t.deposit.balancePaid : null}
              </dd>
            </div>
          </dl>
          {balanceOpen(order) && (
            <Link href={`/pay-balance?order=${encodeURIComponent(order.order_number)}&t=${orderToken(order.order_number)}`}
              className={buttonVariants({ size: "md", variant: order.balance_status === "due" ? "primary" : "secondary", className: "shrink-0" })}>
              {t.deposit.payBalance}
            </Link>
          )}
        </div>
      )}

      <div className="flex flex-col gap-4 rounded-2xl border border-border p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-3">
          <FileText className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-medium">{paid ? t.documents.invoice : t.documents.proformaInvoice}</p>
            <p className="mt-0.5 text-sm text-muted">{paid ? t.documents.invoiceHint : t.documents.proformaHint}</p>
          </div>
        </div>
        <DocumentActions kind="invoice" number={order.order_number} downloadLabel={t.documents.downloadPdf} className="shrink-0" />
      </div>
      <p className="text-sm text-muted">{a.needHelp} <Link href="/help/contact" className="font-medium text-foreground underline underline-offset-4">{a.contactSupport}</Link> {a.orReadOur} <Link href="/help/returns" className="font-medium text-foreground underline underline-offset-4">{a.readReturns}</Link>.</p>
    </div>
  );
}
