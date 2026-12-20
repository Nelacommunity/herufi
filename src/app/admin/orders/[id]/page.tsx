import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CreditCard, FileText, Mail, Printer, Tag, MapPin, Truck, User } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/page-header";
import { OrderStatusSelect } from "@/components/admin/order-status-select";
import { ShipDateSelect } from "@/components/admin/ship-batch";
import { OrderEmails, type OrderEmailRow } from "@/components/admin/order-emails";
import { DocumentActions } from "@/components/documents/document-actions";
import { DepositControls } from "@/components/admin/deposit-controls";

const BALANCE_LABEL: Record<string, string> = { none: "Waiting for the deposit", not_due: "Not due yet (in transit)", due: "Requested, unpaid", paid: "Paid", forfeited: "Not paid: deposit kept" };
import { OrderTimeline } from "@/components/account/order-status";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { batchDatesAfter, currentBatchDate, formatShipDate } from "@/lib/shipping";
import en from "@/i18n/dictionaries/en";
import type { Order } from "@/lib/types";
import { formatDate, formatPrice } from "@/lib/utils";

export const metadata = { title: "Order" };

export default async function AdminOrderDetail({ params }: PageProps<"/admin/orders/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { profile } = await requirePermission("orders.view");
  const supabase = await createClient();
  const { data } = await supabase.from("orders").select("*, items:order_items(*)").eq("id", id).maybeSingle();
  if (!data) notFound();
  const order = data as Order;
  const customer = order.user_id ? (await supabase.from("profiles").select("user_id, full_name, email, status").eq("user_id", order.user_id).maybeSingle()).data : null;
  // Supplier links for buying the items in China (staff only, 0019_product_sources.sql).
  const productIds = order.items.map((i) => i.product_id).filter((x): x is string => Boolean(x));
  const { data: sources } = productIds.length
    ? await supabase.from("product_sources").select("product_id, source_url").in("product_id", productIds)
    : { data: [] as { product_id: string; source_url: string }[] };
  // Order update emails (0020_order_notifications.sql); a missing table just shows none.
  const { data: notes } = await supabase.from("order_notifications").select("event, channel, status, attempts, last_error, sent_at, created_at").eq("order_id", order.id).order("created_at");
  const emails = (notes ?? []).filter((n) => (n as { channel?: string }).channel !== "sms");
  // SMS updates (0032): shown as a compact list under the emails.
  const sms = (notes ?? []).filter((n) => (n as { channel?: string }).channel === "sms") as { event: string; status: string; last_error: string | null; sent_at: string | null }[];
  const sourceOf = new Map((sources ?? []).map((s) => [s.product_id, s.source_url]));
  const a = order.shipping_address;
  const card = "rounded-2xl border border-border bg-surface p-5";

  return (
    <>
      <Link href="/admin/orders" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Orders</Link>
      <AdminPageHeader title={`Order ${order.order_number}`} description={`Placed ${formatDate(order.created_at, "long")} · Updated ${formatDate(order.updated_at)}`} actions={can(profile, "orders.update") ? <OrderStatusSelect id={order.id} status={order.status} /> : undefined} />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <div className={card}><OrderTimeline status={order.status} shipDate={order.ship_date} /></div>
          <div className="overflow-hidden rounded-2xl border border-border bg-surface">
            <ul className="divide-y divide-border">
              {order.items.map((i) => (
                <li key={i.id} className="flex items-center gap-4 p-4">
                  <span className="relative h-16 w-14 shrink-0 overflow-hidden rounded-lg bg-surface-2">{i.image_url && <Image src={i.image_url} alt="" fill sizes="56px" className="object-cover" />}</span>
                  <div className="min-w-0 flex-1 text-sm">
                    {i.product_id ? <Link href={`/admin/products/${i.product_id}`} className="font-medium hover:underline">{i.product_name}</Link> : <p className="font-medium">{i.product_name}</p>}
                    <p className="text-muted">{[i.variant, `${formatPrice(i.price)} × ${i.quantity}`].filter(Boolean).join(" · ")}</p>
                    {i.product_id && sourceOf.get(i.product_id) && <a href={sourceOf.get(i.product_id)} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4">Supplier link ↗</a>}
                  </div>
                  <p className="text-sm font-medium tabular-nums">{formatPrice(i.price * i.quantity)}</p>
                </li>
              ))}
            </ul>
            <dl className="space-y-2 border-t border-border p-5 text-sm">
              <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd className="tabular-nums">{formatPrice(order.subtotal)}</dd></div>
              {Number(order.discount) > 0 && <div className="flex justify-between"><dt className="text-muted">Discount ({order.coupon_code})</dt><dd className="tabular-nums text-success">−{formatPrice(order.discount)}</dd></div>}
              <div className="flex justify-between"><dt className="text-muted">Shipping</dt><dd className="tabular-nums">{formatPrice(order.shipping)}{Number(order.shipping_saved ?? 0) > 0 && <span className="ml-2 text-xs text-success">(free, worth {formatPrice(order.shipping_saved)})</span>}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Tax</dt><dd className="tabular-nums">{formatPrice(order.tax)}</dd></div>
              <div className="flex justify-between border-t border-border pt-3 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{formatPrice(order.total)}</dd></div>
            </dl>
          </div>
        </div>
        <div className="space-y-4">
          <section className={card}>
            <h2 className="flex items-center gap-2 text-sm font-semibold"><User className="h-4 w-4" /> Customer</h2>
            {customer ? (
              can(profile, "customers.view") ? <Link href={`/admin/customers/${customer.user_id}`} className="mt-3 block text-sm hover:underline">{customer.full_name ?? customer.email}</Link> : <p className="mt-3 text-sm">{customer.full_name ?? customer.email}</p>
            ) : <p className="mt-3 text-sm text-muted">Guest checkout</p>}
            <p className="mt-1 flex items-center gap-2 text-sm text-muted"><Mail className="h-3.5 w-3.5" /> {order.email}</p>
          </section>
          <section className={card}>
            <h2 className="flex items-center gap-2 text-sm font-semibold"><MapPin className="h-4 w-4" /> Shipping address</h2>
            <p className="mt-3 text-sm leading-relaxed text-muted">{a.full_name}<br />{a.line1}{a.line2 ? `, ${a.line2}` : ""}<br />{a.city}{a.region ? `, ${a.region}` : ""} {a.postal_code}<br />{a.country}{a.phone && <><br />{a.phone}</>}</p>
            {a.latitude != null && a.longitude != null && <a href={`https://www.google.com/maps?q=${a.latitude},${a.longitude}`} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm font-medium underline underline-offset-4">Open delivery location in Google Maps</a>}
          </section>
          <section className={card}>
            <h2 className="flex items-center gap-2 text-sm font-semibold"><Truck className="h-4 w-4" /> Delivery</h2>
            <p className="mt-3 text-sm text-muted">{en.checkout.deliveryMethods[order.delivery_method]?.label ?? order.delivery_method} · {formatPrice(order.shipping)}</p>
            <p className="mt-3 text-sm">{order.status === "shipped" || order.status === "delivered" ? "Left China with the" : "Ships with the"} <span className="font-medium">{formatShipDate(order.ship_date, "en-GB", { day: "numeric", month: "long", year: "numeric" })}</span> batch</p>
            {can(profile, "orders.update") && ["pending", "confirmed", "processing"].includes(order.status) && (
              <ShipDateSelect id={order.id} value={order.ship_date} options={batchDatesAfter(currentBatchDate(), 4)} />
            )}
          </section>
          <section className={card}>
            <h2 className="flex items-center gap-2 text-sm font-semibold"><CreditCard className="h-4 w-4" /> Payment</h2>
            <p className="mt-3 text-sm text-muted">{order.payment_method?.brand ?? "Card"} ending in {order.payment_method?.last4 ?? "••••"}</p>
            <p className="mt-1 text-sm">Status: <span className="font-medium capitalize">{order.payment_status}</span></p>
            {order.payment_plan === "deposit" && (
              <div className="mt-4 border-t border-border pt-4 text-sm">
                <p className="font-medium">Deposit order</p>
                <dl className="mt-2 space-y-1">
                  <div className="flex justify-between"><dt className="text-muted">Deposit{order.payment_status === "pending" ? " (due now)" : " paid"}</dt><dd className="tabular-nums">{formatPrice(order.deposit_amount)}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted">Balance</dt><dd className="tabular-nums">{formatPrice(order.balance_amount)}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted">Balance status</dt><dd className={order.balance_status === "due" ? "font-medium text-sale" : "font-medium"}>{BALANCE_LABEL[order.balance_status ?? "none"]}</dd></div>
                  {order.balance_status === "due" && order.balance_due_at && <div className="flex justify-between"><dt className="text-muted">Pay by</dt><dd>{formatDate(order.balance_due_at, "long")}</dd></div>}
                  {order.balance_paid_at && <div className="flex justify-between"><dt className="text-muted">Paid on</dt><dd>{formatDate(order.balance_paid_at, "long")}</dd></div>}
                </dl>
                {can(profile, "orders.update") && order.status !== "cancelled" && <DepositControls orderId={order.id} balanceStatus={order.balance_status ?? "none"} />}
              </div>
            )}
          </section>
          <section className={card}>
            <h2 className="flex items-center gap-2 text-sm font-semibold"><FileText className="h-4 w-4" /> {order.payment_status === "paid" || order.payment_status === "refunded" ? "Invoice" : "Proforma invoice"}</h2>
            <p className="mt-1 text-sm text-muted">{order.payment_status === "paid" || order.payment_status === "refunded" ? "Sent automatically with the payment confirmation." : "Becomes the invoice once the order is paid."}</p>
            <DocumentActions kind="invoice" number={order.order_number} downloadLabel="PDF" emailLabel="Email to customer" size="xs" className="mt-3" />
            <a href={`/api/admin/packing-slips?order=${order.id}`} target="_blank" rel="noopener" className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium underline underline-offset-4"><Printer className="h-4 w-4" /> Warehouse packing slip</a>
            <a href={`/api/admin/packing-slips?order=${order.id}&format=label`} target="_blank" rel="noopener" className="ml-4 mt-3 inline-flex items-center gap-1.5 text-sm font-medium underline underline-offset-4"><Tag className="h-4 w-4" /> Shipping label (100×150 mm)</a>
          </section>
          <section className={card}>
            <OrderEmails orderId={order.id} rows={(emails ?? []) as OrderEmailRow[]} canResend={can(profile, "orders.update")} />
            {sms.length > 0 && (
              <div className="mt-4 border-t border-border pt-3">
                <p className="text-sm font-semibold">Customer SMS</p>
                <ul className="mt-2 space-y-1 text-sm">
                  {sms.map((m) => (
                    <li key={m.event} className="flex justify-between gap-3">
                      <span>{m.event.replaceAll("_", " ")}</span>
                      <span className={m.status === "sent" ? "text-success" : m.status === "failed" ? "text-sale" : "text-muted"} title={m.last_error ?? undefined}>{m.status === "sent" ? "Sent" : m.status === "failed" ? "Not sent" : "Pending"}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
