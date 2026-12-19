import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { notifyOrder } from "@/lib/notifications";
import type { OrderEvent } from "@/lib/order-emails";

/**
 * Warehouse and delivery scanning. A scan finds the order from anything printed on our documents (the order
 * barcode, an invoice/proforma number, or the QR codes on slips, labels and invoices), then staff apply one step.
 * Every call uses the staff member's own Supabase session, so row-level security decides what they may do.
 */
import { SCAN_LABEL, type ScanEvent } from "@/lib/scan-events";
export { SCAN_EVENTS, SCAN_LABEL, type ScanEvent } from "@/lib/scan-events";

/** Turns whatever was scanned into an order reference. */
export function parseScan(raw: string): { orderId?: string; orderNumber?: string } | null {
  const code = raw.trim();
  if (!code) return null;
  const uuid = code.match(/\/admin\/orders\/([0-9a-f-]{36})/i)?.[1];
  if (uuid) return { orderId: uuid };
  const fromUrl = code.match(/(?:\/account\/orders\/|[?&]order=)([A-Za-z]+-\d+)/)?.[1];
  const num = (fromUrl ?? code).toUpperCase().match(/^(?:HF|INV|PF)-(\d{4,})$/)?.[1];
  if (num) return { orderNumber: `HF-${num}` };
  return null;
}

export type ScanOrder = {
  id: string; order_number: string; status: string; payment_status: string; delivery_method: string; ship_date: string | null;
  payment_plan: string; balance_status: string; balance_amount: number;
  customer: string; phone: string | null; place: string; units: number; lines: number;
  items: { name: string; variant: string | null; quantity: number }[];
  tracking: { event: ScanEvent; note: string | null; created_at: string }[];
  /** The steps that make sense for this order now. */
  next: ScanEvent[];
};

const ORDER_COLUMNS = "id, order_number, status, payment_status, delivery_method, ship_date, shipping_address, items:order_items(product_name, variant, quantity)";

/** Which steps make sense from where the order is now. */
function nextSteps(o: { status: string; payment_status: string; payment_plan: string; balance_status: string }, done: Set<string>): ScanEvent[] {
  if (o.status === "cancelled" || o.status === "delivered" || o.payment_status !== "paid") return [];
  const balanceOk = o.payment_plan !== "deposit" || o.balance_status === "paid";
  switch (o.status) {
    case "confirmed": return ["packed", "loaded"];
    case "processing": return ["loaded"];
    case "shipped": {
      const steps: ScanEvent[] = done.has("arrived") ? ["out_for_delivery"] : ["arrived", "out_for_delivery"];
      return balanceOk ? [...steps, "delivered", "collected"] : steps;
    }
    default: return [];
  }
}

export async function lookupScan(db: SupabaseClient, raw: string): Promise<{ ok: true; order: ScanOrder } | { ok: false; error: string }> {
  const ref = parseScan(raw);
  if (!ref) return { ok: false, error: `“${raw.trim().slice(0, 60)}” isn't a Herufi order code.` };
  let q = db.from("orders").select(ORDER_COLUMNS);
  q = ref.orderId ? q.eq("id", ref.orderId) : q.eq("order_number", ref.orderNumber!);
  const { data, error } = await q.maybeSingle();
  if (error || !data) return { ok: false, error: "No order found for that code (or you can't view orders)." };
  const o = data as unknown as { id: string; order_number: string; status: string; payment_status: string; delivery_method: string; ship_date: string | null; shipping_address: { full_name?: string; phone?: string | null; city?: string; region?: string | null } | null; items: { product_name: string; variant: string | null; quantity: number }[] };
  // Deposit fields (0028) and tracking (0031) are read separately so a missing migration never blocks scanning.
  const [{ data: dep }, { data: tracking }] = await Promise.all([
    db.from("orders").select("payment_plan, balance_status, balance_amount").eq("id", o.id).maybeSingle(),
    db.from("order_tracking").select("event, note, created_at").eq("order_id", o.id).order("created_at"),
  ]);
  const plan = { payment_plan: dep?.payment_plan ?? "full", balance_status: dep?.balance_status ?? "none", balance_amount: Number(dep?.balance_amount ?? 0) };
  const events = (tracking ?? []) as ScanOrder["tracking"];
  const a = o.shipping_address ?? {};
  return {
    ok: true,
    order: {
      id: o.id, order_number: o.order_number, status: o.status, payment_status: o.payment_status, delivery_method: o.delivery_method, ship_date: o.ship_date,
      ...plan,
      customer: a.full_name ?? "", phone: a.phone ?? null, place: [a.city, a.region].filter(Boolean).join(", "),
      units: o.items.reduce((n, i) => n + i.quantity, 0), lines: o.items.length,
      items: o.items.map((i) => ({ name: i.product_name, variant: i.variant, quantity: i.quantity })),
      tracking: events,
      next: nextSteps({ ...o, ...plan }, new Set(events.map((e) => e.event))),
    },
  };
}

/**
 * Applies one scan step: changes the order status where the step implies one, logs the scan, and emails the
 * customer. Returns a message for the person scanning.
 */
export async function applyScan(db: SupabaseClient, userId: string, orderId: string, event: ScanEvent, note?: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const { data: o } = await db.from("orders").select("id, order_number, status, payment_status").eq("id", orderId).maybeSingle();
  if (!o) return { ok: false, error: "Order not found." };
  const { data: dep } = await db.from("orders").select("payment_plan, balance_status").eq("id", orderId).maybeSingle();
  const plan = { payment_plan: dep?.payment_plan ?? "full", balance_status: dep?.balance_status ?? "none" };
  const { data: tracked } = await db.from("order_tracking").select("event").eq("order_id", orderId);
  const allowed = nextSteps({ ...o, ...plan }, new Set((tracked ?? []).map((t) => t.event)));
  if (!allowed.includes(event)) {
    if (o.payment_status !== "paid") return { ok: false, error: `${o.order_number} isn't paid. Don't pack or hand it over.` };
    if (o.status === "cancelled") return { ok: false, error: `${o.order_number} is CANCELLED. Set it aside.` };
    if ((event === "delivered" || event === "collected") && plan.payment_plan === "deposit" && plan.balance_status !== "paid") {
      return { ok: false, error: `${o.order_number} has an UNPAID BALANCE. Don't hand it over until the customer pays.` };
    }
    return { ok: false, error: `${o.order_number} is ${o.status}: “${SCAN_LABEL[event]}” doesn't apply now.` };
  }

  const status: Record<ScanEvent, string | null> = { packed: "processing", loaded: "shipped", arrived: null, out_for_delivery: null, delivered: "delivered", collected: "delivered" };
  const next = status[event];
  const emails: OrderEvent[] = [];
  if (next && next !== o.status) {
    const { data: changed, error } = await db.from("orders").update({ status: next }).eq("id", orderId).select("id");
    if (error?.message?.includes("BALANCE_UNPAID")) return { ok: false, error: `${o.order_number} has an UNPAID BALANCE. Don't hand it over until the customer pays.` };
    if (error || !changed?.length) return { ok: false, error: "You don't have permission to update orders." };
    emails.push(next as OrderEvent);
  }
  let extra = "";
  if (event === "arrived" && plan.payment_plan === "deposit" && plan.balance_status === "not_due") {
    const { error } = await db.rpc("admin_request_balance", { p_order_id: orderId });
    if (!error) { emails.push("balance_due"); extra = " Balance requested: the customer was emailed a pay link."; }
  }
  if (event === "out_for_delivery") emails.push("out_for_delivery");

  const { error: logError } = await db.from("order_tracking").insert({ order_id: orderId, event, note: note?.trim().slice(0, 300) || null, scanned_by: userId });
  if (logError && logError.code !== "42P01" && logError.code !== "PGRST205") console.error("Scan log failed", o.order_number, logError.message);

  // Emails go out after the response, so the next scan isn't kept waiting.
  if (emails.length) after(async () => { for (const e of emails) await notifyOrder(orderId, e); });
  return { ok: true, message: `${o.order_number}: ${SCAN_LABEL[event]}.${extra}` };
}
