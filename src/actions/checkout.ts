"use server";

import { updateTag } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth";
import { CATALOG_TAG } from "@/lib/supabase/public";
import { addressSchema } from "@/lib/validation";
import type { ActionResult } from "@/lib/types";
import { getI18n } from "@/i18n/server";
import { SITE_URL } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { createSnippePayment, normalizeTzPhone } from "@/lib/snippe";
import { checkOrderPayment, cleanUpFailedOrders, contactMatches, PENDING_ORDER_COOKIE, releaseUnpaidOrder } from "@/lib/payments";
import { after } from "next/server";
import { cookies } from "next/headers";
import { rateLimit } from "@/lib/rate-limit";
import { translateOrderError } from "@/lib/order-errors";
import { amountDue } from "@/lib/deposits";

const orderSchema = z.object({
  items: z.array(z.object({ product_id: z.uuid(), variant_id: z.uuid().nullable(), quantity: z.number().int().min(1).max(100000) })).min(1, "Your bag is empty").max(50),
  // Optional: without an email, the invoice and updates come by SMS to the address phone.
  email: z.email("Enter a valid email address").or(z.literal("")),
  address: addressSchema,
  delivery: z.enum(["standard", "express", "sea"]),
  payment: z.object({
    brand: z.string().max(20),
    // Mobile money: last 4 digits of the number. Card: empty (details are entered on Snippe's hosted page).
    last4: z.string().regex(/^(\d{4})?$/),
    exp_month: z.number().int().min(1).max(12),
    exp_year: z.number().int().min(2000).max(2100),
    name: z.string().trim().max(120),
  }),
  coupon: z.string().trim().max(32).optional(),
  saveAddress: z.boolean().optional(),
  plan: z.enum(["full", "deposit"]).optional(),
});

export type PlaceOrderInput = z.infer<typeof orderSchema>;

export async function placeOrder(input: PlaceOrderInput): Promise<ActionResult<{ orderNumber: string; amountDue: number }>> {
  const { t, locale } = await getI18n();
  const e = t.checkout.errors;
  const parsed = orderSchema.safeParse(input);
  if (!parsed.success) {
    const path = String(parsed.error.issues[0]?.path[0] ?? "");
    return { ok: false, error: path === "email" ? e.email : path === "address" ? e.address : path === "items" ? e.emptyBag : t.errors.checkFields };
  }
  const { items, email, address, delivery, payment, coupon, saveAddress, plan } = parsed.data;
  if (!(await rateLimit("order", 8, 600))) return { ok: false, error: t.errors.tooMany };

  const supabase = await createClient();
  const user = await getUser();

  // Orders are created unpaid and hold their stock. Give back stock held by checkouts that were abandoned
  // (best effort; it must never block a new order).
  try { await createAdminClient().rpc("expire_unpaid_orders"); } catch { /* not configured or failed: ignore */ }

  // Checking out again after a failed or cancelled payment: release this browser's previous unpaid
  // order first, so it doesn't keep holding the same stock.
  const cookieStore = await cookies();
  const previous = cookieStore.get(PENDING_ORDER_COOKIE)?.value;
  if (previous) await releaseUnpaidOrder(previous);

  // Prices, discounts, stock and totals are computed inside the database.
  const { data, error } = await supabase.rpc("place_order", {
    items,
    email,
    shipping_address: address,
    delivery_method: delivery,
    payment: { brand: payment.brand, last4: payment.last4 },
    coupon_code: coupon || null,
  });
  if (error) return { ok: false, error: translateOrderError(error.message, t) };

  if (user) {
    const tasks: PromiseLike<unknown>[] = [];
    if (saveAddress) {
      tasks.push(supabase.from("addresses").select("id", { count: "exact", head: true }).then(({ count }) =>
        supabase.from("addresses").insert({ ...address, user_id: user.id, label: "Home", is_default: !count })));
    }
    await Promise.allSettled(tasks);
  }

  const placed = data as { order_number: string; total: number };
  const orderNumber = placed.order_number;
  let dueNow = Number(placed.total);
  // Deposit: the database checks the settings and the minimum again and returns the deposit, or null
  // if this order can't use one (then it is simply paid in full).
  if (plan === "deposit") {
    try {
      const { data: deposit, error: depositError } = await createAdminClient().rpc("choose_deposit_plan", { p_order_number: orderNumber });
      if (depositError) console.error("Payments: choose_deposit_plan failed", orderNumber, depositError);
      else if (deposit != null) dueNow = Number(deposit);
    } catch (err) { console.error("Payments: choose_deposit_plan failed", orderNumber, err); }
  }
  // Order update emails are written in the language the shopper checked out in (0020).
  try { await createAdminClient().from("orders").update({ locale }).eq("order_number", orderNumber); } catch { /* emails fall back to Kiswahili */ }
  cookieStore.set(PENDING_ORDER_COOKIE, orderNumber, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 2 });
  updateTag(CATALOG_TAG); // stock and sales counts changed
  after(() => cleanUpFailedOrders()); // tidy up other shoppers' failed checkouts
  return { ok: true, data: { orderNumber, amountDue: dueNow } };
}

/** place_order raises language-neutral codes (see 0005_tanzania.sql); turn them into the shopper's language. */
const payInput = z.object({
  orderNumber: z.string().trim().min(1).max(32),
  // The email given at checkout, or the phone number when the order has no email.
  email: z.string().trim().min(5).max(254),
  kind: z.enum(["mobile", "card"]),
  phone: z.string().trim().min(7).max(20),
  attemptId: z.string().regex(/^[a-z0-9]{6,10}$/),
});

/**
 * Starts a Snippe payment for an order placed by placeOrder(). The amount comes from the order row, never the client.
 * The order is only marked paid later, by the signed webhook (/api/snippe/webhook).
 */
export async function startPayment(input: z.infer<typeof payInput>): Promise<ActionResult<{ reference: string; paymentUrl: string | null }>> {
  const { t } = await getI18n();
  const parsed = payInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: t.errors.checkFields };
  const { orderNumber, email, kind, phone, attemptId } = parsed.data;
  if (!(await rateLimit("pay", 10, 600))) return { ok: false, error: t.errors.tooMany };

  const phoneNumber = normalizeTzPhone(phone);
  if (!phoneNumber) return { ok: false, error: t.checkout.errors.mobile };

  let db: ReturnType<typeof createAdminClient>;
  try {
    db = createAdminClient();
  } catch (err) {
    console.error("Payments: SUPABASE_SERVICE_ROLE_KEY is not set", err);
    return { ok: false, error: t.checkout.errors.generic };
  }
  const { data: found } = await db.from("orders")
    .select("id, total, email, payment_status, payment_plan, deposit_amount, shipping_address, payment_attempts")
    .eq("order_number", orderNumber).maybeSingle();
  const order = found && contactMatches(found, email) ? found : null;
  if (!order) {
    console.error("Payments: order not found when starting payment (check SUPABASE_SERVICE_ROLE_KEY)", orderNumber);
    return { ok: false, error: t.checkout.errors.generic };
  }
  if (order.payment_status !== "pending") return { ok: false, error: t.checkout.payment.alreadySettled };
  // Each attempt sends a prompt to a phone; cap them so an order can't be used to spam prompts.
  const attempts = Number((order as { payment_attempts?: number }).payment_attempts ?? 0);
  if (attempts >= 6) return { ok: false, error: t.checkout.payment.tooManyAttempts };
  await db.from("orders").update({ payment_attempts: attempts + 1 }).eq("id", order.id);

  const addr = order.shipping_address as { full_name?: string; line1?: string; city?: string; region?: string; postal_code?: string };
  const [firstname, ...rest] = (addr.full_name ?? "Customer").trim().split(/\s+/);
  // Snippe wants an email; phone-only orders use a no-reply address of ours (Snippe's receipt then isn't sent anywhere).
  const customer = { firstname, lastname: rest.join(" ") || firstname, email: order.email || `no-email+${orderNumber.toLowerCase()}@herufi.shop` };
  // A deposit order collects only the deposit now (0028); the balance is paid later on /pay-balance.
  const amount = Math.round(amountDue({ ...order, payment_plan: (order as { payment_plan?: string }).payment_plan, deposit_amount: (order as { deposit_amount?: number }).deposit_amount }));
  // SNIPPE_WEBHOOK_URL lets local dev point at a public https tunnel; Snippe rejects non-https URLs.
  const webhook_url = process.env.SNIPPE_WEBHOOK_URL || `${SITE_URL}/api/snippe/webhook`;
  const metadata = { order_number: orderNumber };
  const done = `${SITE_URL}/checkout/success?order=${encodeURIComponent(orderNumber)}`;
  const cancelled = `${done}&cancelled=1`;

  const body = kind === "mobile"
    ? { payment_type: "mobile", details: { amount, currency: "TZS" }, phone_number: phoneNumber, customer, webhook_url, metadata }
    : {
        payment_type: "card",
        details: { amount, currency: "TZS", redirect_url: done, cancel_url: cancelled },
        phone_number: phoneNumber,
        customer: { ...customer, address: addr.line1 || "N/A", city: addr.city || "Dar es Salaam", state: addr.region || "DSM", postcode: addr.postal_code || "00000", country: "TZ" },
        webhook_url,
        metadata,
      };

  // ≤30 chars; stable per attempt so a retried request can't double-charge.
  const result = await createSnippePayment(body, `pay-${orderNumber}-${attemptId}`);
  if (!result.ok) {
    console.error("Payments: Snippe rejected the payment", orderNumber, kind, result.error);
    return { ok: false, error: result.error };
  }

  const { error } = await db.from("orders")
    .update({ payment_reference: result.payment.reference, payment_provider: "snippe" })
    .eq("id", order.id);
  if (error) return { ok: false, error: t.checkout.errors.generic };

  return { ok: true, data: { reference: result.payment.reference, paymentUrl: result.payment.payment_url ?? null } };
}

/** Status poll used while the customer confirms the mobile-money prompt. */
export async function getPaymentStatus(orderNumber: string, email: string): Promise<"pending" | "paid" | "failed"> {
  if (!(await rateLimit("status", 60, 60))) return "pending";
  const state = await checkOrderPayment(orderNumber, email);
  return state === "paid" ? "paid" : state === "failed" ? "failed" : "pending";
}
