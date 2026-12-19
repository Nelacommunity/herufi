import { NextResponse, type NextRequest } from "next/server";
import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { SITE_URL, SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/env";
import { orderToken, quoteToken } from "@/lib/order-link";
import { sendInvoiceEmail, sendQuotationEmail } from "@/lib/documents/send";
import { rateLimit } from "@/lib/rate-limit";
import { translateOrderError } from "@/lib/order-errors";
import { dictionaries } from "@/i18n/dictionaries";

export const dynamic = "force-dynamic";

type Body = {
  action?: "invoice-link" | "quote-link" | "balance-link" | "email-invoice" | "email-quote" | "create-quote";
  number?: string;
  items?: { product_id: string; variant_id: string | null; quantity: number }[];
  delivery?: string;
  coupon?: string | null;
  locale?: string;
};

/**
 * Documents for the Herufi app, as the signed-in customer (their Supabase access token): private links to their
 * invoice / quotation PDFs and the pay-balance page (opened in the browser), emailing them, and creating a
 * quotation from the bag. Row-level security means a customer only ever reaches their own orders and quotes.
 */
export async function POST(request: NextRequest) {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401 });
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user } } = await db.auth.getUser(token);
  if (!user) return NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });
  if (!(await rateLimit("app-docs", 30, 600))) return NextResponse.json({ ok: false, error: "Too many requests. Try again in a few minutes." }, { status: 429 });

  const body = (await request.json().catch(() => null)) as Body | null;
  const number = body?.number?.trim().slice(0, 32) ?? "";
  const t = dictionaries[body?.locale === "en" ? "en" : "sw"];

  switch (body?.action) {
    case "invoice-link":
    case "balance-link":
    case "email-invoice": {
      const { data: order } = await db.from("orders").select("id, order_number, email, shipping_address").eq("order_number", number).maybeSingle();
      if (!order) return NextResponse.json({ ok: false, error: "Order not found." }, { status: 404 });
      if (body.action === "invoice-link") return NextResponse.json({ ok: true, url: `${SITE_URL}/api/documents/invoice/${encodeURIComponent(order.order_number)}?t=${orderToken(order.order_number)}` });
      if (body.action === "balance-link") return NextResponse.json({ ok: true, url: `${SITE_URL}/pay-balance?order=${encodeURIComponent(order.order_number)}&t=${orderToken(order.order_number)}` });
      const res = await sendInvoiceEmail(order.id, { orderNumber: order.order_number, name: (order.shipping_address as { full_name?: string } | null)?.full_name });
      return NextResponse.json(res.ok ? { ok: true, email: order.email } : { ok: false, error: t.documents.sendFailed });
    }
    case "quote-link":
    case "email-quote": {
      const { data: quote } = await db.from("quotes").select("id, quote_number, email, customer").eq("quote_number", number).maybeSingle();
      if (!quote) return NextResponse.json({ ok: false, error: "Quotation not found." }, { status: 404 });
      if (body.action === "quote-link") return NextResponse.json({ ok: true, url: `${SITE_URL}/api/documents/quotation/${encodeURIComponent(quote.quote_number)}?t=${quoteToken(quote.quote_number)}` });
      const res = await sendQuotationEmail(quote.id, { name: (quote.customer as { full_name?: string } | null)?.full_name });
      return NextResponse.json(res.ok ? { ok: true, email: quote.email } : { ok: false, error: t.documents.sendFailed });
    }
    case "create-quote": {
      const items = (body.items ?? []).slice(0, 50).filter((i) => /^[0-9a-f-]{36}$/i.test(i.product_id) && Number.isInteger(i.quantity) && i.quantity > 0 && i.quantity <= 100000);
      if (!items.length) return NextResponse.json({ ok: false, error: t.checkout.errors.emptyBag }, { status: 400 });
      const delivery = ["standard", "express", "sea"].includes(body.delivery ?? "") ? body.delivery : "sea";
      const { data, error } = await db.rpc("create_quotation", { items, delivery_method: delivery, coupon_code: body.coupon || null, p_locale: body.locale === "en" ? "en" : "sw" });
      if (error) {
        const msg = error.message.includes("TOO_MANY") ? t.documents.tooMany : translateOrderError(error.message, t);
        return NextResponse.json({ ok: false, error: msg }, { status: 400 });
      }
      const quote = data as { id: string; quote_number: string; customer?: { full_name?: string } };
      after(async () => { const r = await sendQuotationEmail(quote.id, { name: quote.customer?.full_name }); if (!r.ok) console.error("Email: quotation failed", quote.quote_number, r.error); });
      return NextResponse.json({ ok: true, quoteNumber: quote.quote_number });
    }
    default:
      return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
  }
}
