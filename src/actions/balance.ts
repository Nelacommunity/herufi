"use server";

import { z } from "zod";
import { getI18n } from "@/i18n/server";
import { SITE_URL } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { createSnippePayment, normalizeTzPhone } from "@/lib/snippe";
import { validOrderToken } from "@/lib/order-link";
import { rateLimit } from "@/lib/rate-limit";
import { checkBalancePayment } from "@/lib/payments";
import { balanceOpen } from "@/lib/deposits";
import type { ActionResult } from "@/lib/types";

const input = z.object({
  orderNumber: z.string().trim().min(1).max(32),
  token: z.string().min(10).max(64),
  kind: z.enum(["mobile", "card"]),
  phone: z.string().trim().min(7).max(20),
  attemptId: z.string().regex(/^[a-z0-9]{6,10}$/),
});

/**
 * Starts a Snippe payment for an order's balance (deposit orders, 0028). Authorised by the order's private
 * link token, so guests can pay too. The amount always comes from the order row.
 */
export async function startBalancePayment(raw: z.infer<typeof input>): Promise<ActionResult<{ paymentUrl: string | null }>> {
  const { t } = await getI18n();
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: t.errors.checkFields };
  const { orderNumber, token, kind, phone, attemptId } = parsed.data;
  if (!validOrderToken(orderNumber, token)) return { ok: false, error: t.deposit.linkInvalid };
  if (!(await rateLimit("pay", 10, 600))) return { ok: false, error: t.errors.tooMany };
  const phoneNumber = normalizeTzPhone(phone);
  if (!phoneNumber) return { ok: false, error: t.checkout.errors.mobile };

  const db = createAdminClient();
  const { data: order } = await db.from("orders")
    .select("id, email, status, payment_status, balance_status, balance_amount, balance_reference, balance_attempts, shipping_address")
    .eq("order_number", orderNumber).maybeSingle();
  if (!order || !balanceOpen(order) || Number(order.balance_amount) <= 0) return { ok: false, error: t.deposit.nothingToPay };
  // A previous attempt may still be open, or may have been paid without the webhook reaching us.
  if (order.balance_reference) {
    const state = await checkBalancePayment(orderNumber);
    if (state === "paid") return { ok: false, error: t.checkout.payment.alreadySettled };
  }
  if (order.balance_attempts >= 8) return { ok: false, error: t.checkout.payment.tooManyAttempts };
  await db.from("orders").update({ balance_attempts: order.balance_attempts + 1 }).eq("id", order.id);

  const addr = order.shipping_address as { full_name?: string; line1?: string; city?: string; region?: string; postal_code?: string };
  const [firstname, ...rest] = (addr.full_name ?? "Customer").trim().split(/\s+/);
  const customer = { firstname, lastname: rest.join(" ") || firstname, email: order.email };
  const amount = Math.round(Number(order.balance_amount));
  const webhook_url = process.env.SNIPPE_WEBHOOK_URL || `${SITE_URL}/api/snippe/webhook`;
  const metadata = { order_number: orderNumber, kind: "balance" };
  const back = `${SITE_URL}/pay-balance?order=${encodeURIComponent(orderNumber)}&t=${encodeURIComponent(token)}`;

  const body = kind === "mobile"
    ? { payment_type: "mobile", details: { amount, currency: "TZS" }, phone_number: phoneNumber, customer, webhook_url, metadata }
    : {
        payment_type: "card",
        details: { amount, currency: "TZS", redirect_url: `${back}&done=1`, cancel_url: back },
        phone_number: phoneNumber,
        customer: { ...customer, address: addr.line1 || "N/A", city: addr.city || "Dar es Salaam", state: addr.region || "DSM", postcode: addr.postal_code || "00000", country: "TZ" },
        webhook_url,
        metadata,
      };

  // ≤30 characters (Snippe's limit): "bal-HF-100246-" + attempt id.
  const result = await createSnippePayment(body, `bal-${orderNumber}-${attemptId}`.slice(0, 30));
  if (!result.ok) {
    console.error("Payments: Snippe rejected the balance payment", orderNumber, kind, result.error);
    return { ok: false, error: result.error };
  }
  const { error } = await db.from("orders").update({ balance_reference: result.payment.reference }).eq("id", order.id);
  if (error) return { ok: false, error: t.checkout.errors.generic };
  return { ok: true, data: { paymentUrl: result.payment.payment_url ?? null } };
}

/** Polled while the customer confirms the mobile-money prompt for the balance. */
export async function getBalanceStatus(orderNumber: string, token: string): Promise<"paid" | "pending" | "failed"> {
  if (!validOrderToken(orderNumber, token)) return "failed";
  if (!(await rateLimit("status", 60, 60))) return "pending";
  const state = await checkBalancePayment(orderNumber);
  return state === "paid" ? "paid" : state === "failed" ? "failed" : "pending";
}
