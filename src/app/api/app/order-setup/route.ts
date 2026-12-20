import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";
import { contactMatches } from "@/lib/payments";

export const dynamic = "force-dynamic";

/**
 * Called by the Herufi app right after place_order, before it starts the payment (same as the website's
 * placeOrder action): saves the shopper's language for emails and, when they chose it, switches the order to
 * the deposit plan (the database re-checks the settings and minimum). Only for a fresh, unpaid order whose
 * email matches. Returns what the first payment must collect.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { orderNumber?: string; email?: string; plan?: string; locale?: string } | null;
  const orderNumber = body?.orderNumber?.trim().slice(0, 32);
  const email = body?.email?.trim().toLowerCase();
  if (!orderNumber || !email) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  if (!(await rateLimit("order-setup", 20, 600))) return NextResponse.json({ ok: false, error: "Too many requests" }, { status: 429 });

  const db = createAdminClient();
  const { data: found } = await db.from("orders").select("id, email, shipping_address, total, payment_status, payment_reference, created_at").eq("order_number", orderNumber).maybeSingle();
  // `email` is the email given at checkout, or the phone number when the order has no email.
  const order = found && contactMatches(found, email) ? found : null;
  if (!order || order.payment_status !== "pending" || order.payment_reference || Date.now() - Date.parse(order.created_at) > 30 * 60_000) {
    return NextResponse.json({ ok: false, error: "Order not found" }, { status: 404 });
  }
  if (body?.locale === "en" || body?.locale === "sw") await db.from("orders").update({ locale: body.locale }).eq("id", order.id);

  let amountDue = Number(order.total);
  let plan: "full" | "deposit" = "full";
  if (body?.plan === "deposit") {
    const { data: deposit, error } = await db.rpc("choose_deposit_plan", { p_order_number: orderNumber });
    if (error) console.error("App: choose_deposit_plan failed", orderNumber, error.message);
    else if (deposit != null) { amountDue = Number(deposit); plan = "deposit"; }
  }
  return NextResponse.json({ ok: true, amountDue, plan }, { headers: { "Cache-Control": "no-store" } });
}
