"use server";

import { after } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth";
import { getI18n } from "@/i18n/server";
import { rateLimit } from "@/lib/rate-limit";
import { translateOrderError } from "@/lib/order-errors";
import { sendInvoiceEmail, sendQuotationEmail } from "@/lib/documents/send";
import type { ActionResult } from "@/lib/types";

const quoteSchema = z.object({
  items: z.array(z.object({ product_id: z.uuid(), variant_id: z.uuid().nullable(), quantity: z.number().int().min(1).max(100000) })).min(1).max(50),
  delivery: z.enum(["standard", "express", "sea"]),
  coupon: z.string().trim().max(32).optional(),
});

/** Turns the shopper's bag into a saved quotation, priced by the database exactly like checkout, and emails the PDF. */
export async function createQuotation(input: z.infer<typeof quoteSchema>): Promise<ActionResult<{ quoteNumber: string }>> {
  const { t, locale } = await getI18n();
  const user = await getUser();
  if (!user) return { ok: false, error: t.documents.signInFirst };
  const parsed = quoteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: t.checkout.errors.emptyBag };
  if (!(await rateLimit("quote", 10, 600))) return { ok: false, error: t.errors.tooMany };

  const { items, delivery, coupon } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_quotation", { items, delivery_method: delivery, coupon_code: coupon || null, p_locale: locale });
  if (error) {
    if (error.message.includes("TOO_MANY")) return { ok: false, error: t.documents.tooMany };
    if (error.message.includes("AUTH_REQUIRED")) return { ok: false, error: t.documents.signInFirst };
    return { ok: false, error: translateOrderError(error.message, t) };
  }
  const quote = data as { id: string; quote_number: string; customer?: { full_name?: string } };
  after(async () => {
    const res = await sendQuotationEmail(quote.id, { name: quote.customer?.full_name });
    if (!res.ok) console.error("Email: quotation failed", quote.quote_number, res.error);
  });
  return { ok: true, data: { quoteNumber: quote.quote_number } };
}

const numberSchema = z.string().trim().min(3).max(32);

/** Emails an order's invoice to the order's email address. Customers can send their own; staff with orders.view any. */
export async function emailInvoice(orderNumber: string): Promise<ActionResult<{ email: string }>> {
  const { t } = await getI18n();
  if (!numberSchema.safeParse(orderNumber).success) return { ok: false, error: t.errors.checkFields };
  if (!(await getUser())) return { ok: false, error: t.documents.signInFirst };
  if (!(await rateLimit("doc-email", 6, 600))) return { ok: false, error: t.errors.tooMany };

  // Row-level security decides access: the order's owner, or staff who can view orders.
  const supabase = await createClient();
  const { data: order } = await supabase.from("orders").select("id, order_number, email, shipping_address").eq("order_number", orderNumber).maybeSingle();
  if (!order) return { ok: false, error: t.errors.checkFields };
  const res = await sendInvoiceEmail(order.id, { orderNumber: order.order_number, name: (order.shipping_address as { full_name?: string } | null)?.full_name });
  if (!res.ok) { console.error("Email: invoice failed", order.order_number, res.error); return { ok: false, error: t.documents.sendFailed }; }
  return { ok: true, data: { email: order.email } };
}

/** Emails a quotation again to the customer it was made for. */
export async function emailQuotation(quoteNumber: string): Promise<ActionResult<{ email: string }>> {
  const { t } = await getI18n();
  if (!numberSchema.safeParse(quoteNumber).success) return { ok: false, error: t.errors.checkFields };
  if (!(await getUser())) return { ok: false, error: t.documents.signInFirst };
  if (!(await rateLimit("doc-email", 6, 600))) return { ok: false, error: t.errors.tooMany };

  const supabase = await createClient();
  const { data: quote } = await supabase.from("quotes").select("id, email, customer").eq("quote_number", quoteNumber).maybeSingle();
  if (!quote) return { ok: false, error: t.errors.checkFields };
  const res = await sendQuotationEmail(quote.id, { name: (quote.customer as { full_name?: string } | null)?.full_name });
  if (!res.ok) { console.error("Email: quotation failed", quoteNumber, res.error); return { ok: false, error: t.documents.sendFailed }; }
  return { ok: true, data: { email: quote.email } };
}
