import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendSms, smsConfigured, tzMsisdn } from "@/lib/sms";
import { formatPrice } from "@/lib/utils";
import { isLocale, type Locale } from "@/i18n/config";
import type { OrderEvent } from "@/lib/order-emails";
import { balancePayLink } from "@/lib/notifications";
import { SITE_URL } from "@/lib/env";
import { orderToken } from "@/lib/order-link";

type Ctx = { n: string; amount: string; balance: string; dueBy: string; payLink: string; refunded: boolean; invoiceLink: string | null };

/** Short texts (aim for one or two SMS segments). */
const TEXT: Record<Locale, Record<OrderEvent, (c: Ctx) => string>> = {
  en: {
    confirmed: (c) => `Herufi: Payment of ${c.amount} received for order ${c.n}. We're buying your items now and will text you at every step.${c.invoiceLink ? ` Invoice: ${c.invoiceLink}` : ""}`,
    processing: (c) => `Herufi: Order ${c.n} is packed at our China warehouse and leaves with the next shipment.`,
    shipped: (c) => `Herufi: Order ${c.n} has left China and is on its way to Tanzania.`,
    out_for_delivery: (c) => `Herufi: Order ${c.n} is out for delivery today. Please keep your phone on; the courier will call you.`,
    delivered: (c) => `Herufi: Order ${c.n} has been delivered. Thank you for shopping with Herufi!`,
    cancelled: (c) => `Herufi: Order ${c.n} has been cancelled.${c.refunded ? " Your payment will be refunded within 5 business days." : ""}`,
    balance_due: (c) => `Herufi: Order ${c.n} has arrived in Tanzania. Pay the balance of ${c.balance} by ${c.dueBy}: ${c.payLink}`,
    balance_reminder: (c) => `Herufi: Reminder: pay the balance of ${c.balance} for order ${c.n} by ${c.dueBy}, or the order is cancelled. ${c.payLink}`,
    balance_paid: (c) => `Herufi: Balance of ${c.balance} received for order ${c.n}. We'll deliver it soon.`,
    balance_forfeited: (c) => `Herufi: Order ${c.n} was cancelled because the balance wasn't paid in time. The deposit is not refunded.`,
  },
  sw: {
    confirmed: (c) => `Herufi: Malipo ya ${c.amount} ya oda ${c.n} yamepokelewa. Tunanunua bidhaa zako sasa na tutakujulisha kila hatua.${c.invoiceLink ? ` Ankara: ${c.invoiceLink}` : ""}`,
    processing: (c) => `Herufi: Oda ${c.n} imefungwa kwenye ghala letu la China na itaondoka na mzigo unaofuata.`,
    shipped: (c) => `Herufi: Oda ${c.n} imeondoka China na iko njiani kuja Tanzania.`,
    out_for_delivery: (c) => `Herufi: Oda ${c.n} iko njiani kukufikia leo. Tafadhali washa simu; msafirishaji atakupigia.`,
    delivered: (c) => `Herufi: Oda ${c.n} imefikishwa. Asante kwa kununua Herufi!`,
    cancelled: (c) => `Herufi: Oda ${c.n} imeghairiwa.${c.refunded ? " Pesa yako itarudishwa ndani ya siku 5 za kazi." : ""}`,
    balance_due: (c) => `Herufi: Oda ${c.n} imefika Tanzania. Lipa salio la ${c.balance} kabla ya ${c.dueBy}: ${c.payLink}`,
    balance_reminder: (c) => `Herufi: Kumbusho: lipa salio la ${c.balance} la oda ${c.n} kabla ya ${c.dueBy}, la sivyo oda itaghairiwa. ${c.payLink}`,
    balance_paid: (c) => `Herufi: Salio la ${c.balance} la oda ${c.n} limepokelewa. Tutakuletea hivi karibuni.`,
    balance_forfeited: (c) => `Herufi: Oda ${c.n} imeghairiwa kwa sababu salio halikulipwa kwa wakati. Kianzio hakirudishwi.`,
  },
};

/**
 * Texts the customer about an order update (the same events as the order emails), at most once per order and
 * event: an "sms" row in order_notifications (0032) is claimed first. Before that migration the row can't be
 * created and nothing is sent, so a double trigger can never text twice. Never throws.
 */
export async function notifyOrderSms(orderId: string, event: OrderEvent): Promise<void> {
  try {
    if (!smsConfigured()) return;
    const db = createAdminClient();
    const { error: claimError } = await db.from("order_notifications").upsert({ order_id: orderId, event, channel: "sms" }, { onConflict: "order_id,event,channel", ignoreDuplicates: true });
    if (claimError) { if (claimError.code !== "23514") console.error("SMS: could not record", orderId, event, claimError.message); return; }
    const { data: row } = await db.from("order_notifications").select("id, status, attempts").eq("order_id", orderId).eq("event", event).eq("channel", "sms").maybeSingle();
    // Notify has no idempotency key, so an attempted SMS is never retried automatically.
    if (!row || row.status === "sent" || row.attempts > 0) return;
    await db.from("order_notifications").update({ attempts: 1 }).eq("id", row.id);

    const { data: o } = await db.from("orders").select("order_number, email, locale, total, payment_status, payment_plan, deposit_amount, balance_amount, balance_due_at, shipping_address").eq("id", orderId).maybeSingle();
    const phone = tzMsisdn((o?.shipping_address as { phone?: string } | null)?.phone);
    if (!o || !phone) {
      await db.from("order_notifications").update({ status: "failed", last_error: "No Tanzanian mobile number on the order" }).eq("id", row.id);
      return;
    }
    const locale: Locale = isLocale(o.locale) ? o.locale : "sw";
    const paidNow = o.payment_plan === "deposit" && o.deposit_amount != null ? o.deposit_amount : o.total;
    const text = TEXT[locale][event]({
      n: o.order_number,
      amount: formatPrice(paidNow),
      balance: formatPrice(o.balance_amount ?? 0),
      dueBy: o.balance_due_at ? new Intl.DateTimeFormat(locale === "sw" ? "sw-TZ" : "en-GB", { timeZone: "Africa/Dar_es_Salaam", day: "numeric", month: "short" }).format(new Date(o.balance_due_at)) : "",
      payLink: balancePayLink(o.order_number),
      refunded: o.payment_status === "refunded",
      // Customers with an email get the invoice PDF by email; the rest get a private link in the SMS.
      invoiceLink: o.email ? null : `${SITE_URL.replace(/^https?:\/\/(www\.)?/, "")}/i/${o.order_number}?t=${orderToken(o.order_number)}`,
    });
    const res = await sendSms([phone], text);
    await db.from("order_notifications").update(res.ok
      ? { status: "sent", sent_at: new Date().toISOString(), provider_id: res.ids[0] ?? null, last_error: null }
      : { status: "failed", last_error: res.error.slice(0, 500) }).eq("id", row.id);
    if (!res.ok) console.error("SMS: order update failed", o.order_number, event, res.error);
  } catch (err) {
    console.error("SMS: notifyOrderSms crashed", orderId, event, err);
  }
}
