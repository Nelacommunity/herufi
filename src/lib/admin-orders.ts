import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ORDER_STATUSES, ORDER_STATUS_LABEL } from "@/lib/constants";
import { notifyOrder } from "@/lib/notifications";
import { ORDER_EVENTS, type OrderEvent } from "@/lib/order-emails";
import { releaseUnpaidOrder } from "@/lib/payments";
import type { ActionResult, OrderStatus } from "@/lib/types";

/**
 * Changes an order's status as staff, with the side effects the shop relies on: unpaid orders give their stock
 * back, cancelling a paid order marks it refunded, the customer is emailed, and a deposit order can't be
 * delivered with its balance unpaid. Used by the web admin and the Herufi Admin app (through /api/admin/app).
 * `db` is the staff member's own Supabase client, so row-level security checks the permission.
 */
export async function setOrderStatus(db: SupabaseClient, id: string, status: string): Promise<ActionResult> {
  if (!ORDER_STATUSES.includes(status as never)) return { ok: false, error: "Unknown status" };
  const supabase = db;
  const update: Record<string, string> = { status };
  const { data: cur } = await supabase.from("orders").select("order_number, status, payment_status").eq("id", id).maybeSingle();
  if (!cur) return { ok: false, error: "Order not found." };
  // Cancelling an unpaid order: give its stock and coupon back (after checking Snippe it wasn't paid).
  if (status === "cancelled" && cur.payment_status === "pending") {
    const result = await releaseUnpaidOrder(cur.order_number);
    if (result === "paid") return { ok: false, error: "Snippe shows this order as paid, so it was marked paid instead of cancelled." };
    if (result === "error") return { ok: false, error: "We couldn't cancel this order. Check Admin → Payments." };
    return { ok: true, message: "Unpaid order cancelled and its stock returned" };
  }
  if (status === "cancelled") {
    // Only money that was actually received is refunded; an unpaid order is just closed.
    update.payment_status = cur.payment_status === "paid" ? "refunded" : "failed";
  }
  const { data: changedRows, error } = await supabase.from("orders").update(update).eq("id", id).select("id");
  if (error?.message?.includes("BALANCE_UNPAID")) return { ok: false, error: "This is a deposit order and the balance isn't paid yet. Request the balance first; it can be delivered once it's paid." };
  if (error) return { ok: false, error: error.message.length < 160 ? error.message : "We couldn't update this order." };
  if (!changedRows?.length) return { ok: false, error: "You do not have permission to do that." };
  // Email the customer when the order actually moves (a cancelled order only if it had been paid).
  const changed = cur.status !== status;
  const emailable = ORDER_EVENTS.includes(status as OrderEvent) && (status !== "cancelled" || cur.payment_status === "paid");
  if (changed && emailable) after(() => notifyOrder(id, status as OrderEvent));
  return { ok: true, message: `Order marked as ${ORDER_STATUS_LABEL[status as OrderStatus].toLowerCase()}` };
}
