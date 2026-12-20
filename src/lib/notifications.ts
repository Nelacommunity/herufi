import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailConfigured, sendEmail } from "@/lib/email";
import { buildOrderEmail, type EmailOrder, type OrderEvent } from "@/lib/order-emails";
import { getShippingRates } from "@/lib/queries/catalog";
import { formatShipDate, orderArrival } from "@/lib/shipping";
import { INTL_LOCALE, isLocale } from "@/i18n/config";
import { SITE_URL } from "@/lib/env";
import { orderToken } from "@/lib/order-link";
import { buildInvoice } from "@/lib/documents/build";
import { sendReferralRewardEmail } from "@/lib/referral-email";
import { notifyOrderSms } from "@/lib/order-sms";

/** The private link where a customer (signed in or guest) pays an order's balance. */
export function balancePayLink(orderNumber: string) {
  return `${SITE_URL}/pay-balance?order=${encodeURIComponent(orderNumber)}&t=${orderToken(orderNumber)}`;
}

/** Give up on an email after this many failed attempts. */
const MAX_ATTEMPTS = 5;

/**
 * Sends one order update email (at most once per order + event).
 *
 * The row in order_notifications is created first, so a second trigger for the same event
 * (e.g. the Snippe webhook and the status check both confirming a payment) is a no-op, and
 * failures stay visible to staff and are retried by /api/cron/notifications.
 * `force` re-sends even if it was already sent (staff "Send again").
 * Never throws: email problems must not break checkout or admin actions.
 */
export async function notifyOrder(orderId: string, event: OrderEvent, opts: { force?: boolean } = {}): Promise<void> {
  // The SMS goes out once, on its own record; staff "Send again" re-sends only the email.
  if (!opts.force) await notifyOrderSms(orderId, event);
  try {
    if (!emailConfigured()) {
      console.warn("Email: RESEND_API_KEY / EMAIL_FROM not set; skipping", event, orderId);
      return;
    }
    const db = createAdminClient();

    await db.from("order_notifications").upsert({ order_id: orderId, event, channel: "email" }, { onConflict: "order_id,event,channel", ignoreDuplicates: true });
    const { data: row } = await db.from("order_notifications").select("id, status, attempts").eq("order_id", orderId).eq("event", event).eq("channel", "email").maybeSingle();
    if (!row) return;
    if (!opts.force && (row.status === "sent" || row.attempts >= MAX_ATTEMPTS)) return;

    const { data: order } = await db.from("orders")
      .select("id, order_number, email, user_id, locale, status, ship_date, delivery_method, payment_status, payment_plan, deposit_amount, balance_amount, balance_due_at, total, subtotal, discount, shipping, tax, shipping_address, items:order_items(product_name, variant, quantity, price)")
      .eq("id", orderId).maybeSingle();
    if (!order?.email) return;

    const locale = isLocale(order.locale) ? order.locale : "sw";
    const intl = INTL_LOCALE[locale];
    const rates = await getShippingRates().catch(() => []);
    // An arrival estimate only makes sense while the order is still on its way.
    const arrival = event === "delivered" || event === "cancelled" || event.startsWith("balance_") ? null : orderArrival({ ...order, status: "shipped" }, rates, intl);
    const shipDate = order.ship_date ? formatShipDate(order.ship_date, intl, { weekday: "long", day: "numeric", month: "long" }) : null;
    // Guests can't open the account page; the order status page works for them.
    const link = event === "balance_due" || event === "balance_reminder"
      ? balancePayLink(order.order_number)
      : order.user_id
        ? `${SITE_URL}/account/orders/${encodeURIComponent(order.order_number)}`
        : `${SITE_URL}/checkout/success?order=${encodeURIComponent(order.order_number)}&t=${orderToken(order.order_number)}`;
    const dueBy = order.balance_due_at
      ? new Intl.DateTimeFormat(intl, { timeZone: "Africa/Dar_es_Salaam", weekday: "long", day: "numeric", month: "long" }).format(new Date(order.balance_due_at))
      : null;

    // The payment confirmation carries the invoice. A PDF problem must not hold back the email itself.
    const invoice = (event === "confirmed" || event === "balance_paid") && order.payment_status === "paid"
      ? await buildInvoice(order.id, locale).catch((err) => { console.error("Invoice PDF failed", order.order_number, err); return null; })
      : null;
    const email = buildOrderEmail(event, locale, order as unknown as EmailOrder, { shipDate, arrival, link, invoiceAttached: Boolean(invoice), dueBy });
    const result = await sendEmail({
      to: order.email,
      ...email,
      ...(invoice && { attachments: [{ filename: invoice.filename, content: invoice.pdf }] }),
      idempotencyKey: opts.force ? `${orderId}-${event}-${Date.now()}` : `${orderId}-${event}`,
    });

    await db.from("order_notifications").update(result.ok
      ? { status: "sent", sent_at: new Date().toISOString(), provider_id: result.id, last_error: null, attempts: row.attempts + 1 }
      : { status: "failed", last_error: result.error.slice(0, 500), attempts: result.retryable ? row.attempts + 1 : MAX_ATTEMPTS },
    ).eq("id", row.id);
    if (!result.ok) console.error("Email: order update failed", order.order_number, event, result.error);
    // The friend's first paid order may have earned their referrer a reward code (0029).
    if (event === "confirmed" && !opts.force) await sendReferralRewardEmail(order.id);
  } catch (err) {
    console.error("Email: notifyOrder crashed", orderId, event, err);
  }
}

/** Retries emails that failed or never went out (called by the daily Vercel cron). */
export async function retryPendingNotifications(limit = 50): Promise<{ retried: number }> {
  const db = createAdminClient();
  const { data } = await db.from("order_notifications")
    .select("order_id, event")
    .eq("channel", "email").neq("status", "sent").lt("attempts", MAX_ATTEMPTS)
    .lt("created_at", new Date(Date.now() - 5 * 60_000).toISOString())
    .order("created_at").limit(limit);
  for (const n of data ?? []) await notifyOrder(n.order_id, n.event as OrderEvent);
  return { retried: data?.length ?? 0 };
}
