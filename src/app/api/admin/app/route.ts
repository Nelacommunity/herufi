import { NextResponse, type NextRequest } from "next/server";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import { SITE_URL, SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { setOrderStatus } from "@/lib/admin-orders";
import { notifyOrder } from "@/lib/notifications";
import { emailPriceAnswer } from "@/lib/price-request-email";
import { orderToken, quoteToken, staffLinkSig } from "@/lib/order-link";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

type Body = { action?: string; [k: string]: unknown };
const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const ok = (data: Record<string, unknown> = {}) => NextResponse.json({ ok: true, ...data });
const no = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

/**
 * Staff actions for the Herufi Admin app that need the website's server: customer emails, service-role steps and
 * signed document links. Every call runs as the staff member (their Supabase access token), so the database's
 * permissions decide; nothing here widens what they can do.
 */
export async function POST(request: NextRequest) {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return no("Sign in again.", 401);
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user } } = await db.auth.getUser(token);
  if (!user) return no("Sign in again.", 401);
  if (!(await rateLimit("admin-app", 240, 60))) return no("Too many requests; wait a moment.", 429);
  const can = async (p: string) => Boolean((await db.rpc("has_permission", { p })).data);
  const b = ((await request.json().catch(() => null)) ?? {}) as Body;

  switch (b.action) {
    case "order-status": {
      if (!uuid(b.orderId) || typeof b.status !== "string") return no("Unknown order.");
      const res = await setOrderStatus(db, b.orderId, b.status);
      if (res.ok) revalidatePath("/admin/orders", "layout");
      return NextResponse.json(res, { status: res.ok ? 200 : 400 });
    }
    case "dispatch": {
      const date = String(b.date ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return no("Unknown batch.");
      const { data: leaving } = await db.from("orders").select("id").eq("status", "processing").lte("ship_date", date);
      const { data, error } = await db.rpc("admin_dispatch_batch", { p_date: date }).single<{ shipped: number; rolled: number }>();
      if (error) return no(error.message.includes("FORBIDDEN") ? "You do not have permission to do that." : "We couldn't dispatch this batch.");
      if (leaving?.length) after(async () => { for (const o of leaving) await notifyOrder(o.id, "shipped"); });
      return ok({ shipped: data.shipped, rolled: data.rolled });
    }
    case "request-balance": {
      if (!uuid(b.orderId)) return no("Unknown order.");
      const { error } = await db.rpc("admin_request_balance", { p_order_id: b.orderId });
      if (error) return no(error.message.includes("BALANCE_ALREADY") ? "The balance was already requested or paid." : error.message.includes("NOT_A_DEPOSIT") ? "Only paid, active deposit orders have a balance to request." : "We couldn't request the balance.");
      after(() => notifyOrder(b.orderId as string, "balance_due"));
      return ok({ message: "Balance requested; the customer was emailed a pay link." });
    }
    case "extend-balance": {
      const days = Number(b.days);
      if (!uuid(b.orderId) || !Number.isInteger(days) || days < 1 || days > 60) return no("Choose 1 to 60 days.");
      const { error } = await db.rpc("admin_extend_balance", { p_order_id: b.orderId, p_days: days });
      return error ? no("Only a requested, unpaid balance can be extended.") : ok({ message: `Deadline moved ${days} days later.` });
    }
    case "review-wholesale": {
      const status = String(b.status);
      if (!uuid(b.userId) || !["approved", "rejected", "none"].includes(status)) return no("Unknown account.");
      const { error } = await db.rpc("admin_review_wholesale", { p_user_id: b.userId, p_status: status, p_note: String(b.note ?? "").slice(0, 500) });
      if (error) return no(error.message.includes("FORBIDDEN") ? "You do not have permission to do that." : "We couldn't save that decision.");
      try {
        const admin = createAdminClient();
        const { data } = await admin.auth.admin.getUserById(b.userId);
        await admin.auth.admin.updateUserById(b.userId, { app_metadata: { ...(data.user?.app_metadata ?? {}), wholesale: status === "approved" } });
      } catch (e) { console.error("[wholesale] session flag", e); }
      revalidatePath("/admin/wholesale");
      return ok({ message: status === "approved" ? "Account approved" : status === "rejected" ? "Application rejected" : "Removed from wholesale" });
    }
    case "answer-price": {
      const status = String(b.status);
      const price = b.offeredPrice == null || b.offeredPrice === "" ? null : Number(b.offeredPrice);
      if (!uuid(b.id) || !["answered", "closed"].includes(status) || (price != null && !(price > 0))) return no("Check the price.");
      const { error } = await db.rpc("admin_answer_price_request", { p_id: b.id, p_offered_price: price, p_reply: String(b.reply ?? "").slice(0, 2000), p_status: status });
      if (error) return no(error.message.includes("FORBIDDEN") ? "You do not have permission to do that." : "We couldn't save the reply.");
      if (status === "answered") after(() => emailPriceAnswer(b.id as string));
      return ok({ message: status === "answered" ? "Reply sent to the customer" : "Request closed" });
    }
    case "link": {
      // Signed 10-minute links to open documents in the app's browser.
      if (!(await can("orders.view"))) return no("You do not have permission to do that.", 403);
      const exp = Date.now() + 10 * 60_000;
      const kind = String(b.kind);
      if (kind === "slip" || kind === "label") {
        const scope = uuid(b.orderId) ? `order:${b.orderId}:${kind}` : /^\d{4}-\d{2}-\d{2}$/.test(String(b.date)) ? `batch:${b.date}:${kind}` : null;
        if (!scope) return no("Unknown order or batch.");
        const [, id] = scope.split(":");
        const params = new URLSearchParams({ [scope.startsWith("order") ? "order" : "batch"]: id, exp: String(exp), sig: staffLinkSig(scope, exp), ...(kind === "label" ? { format: "label" } : {}) });
        return ok({ url: `${SITE_URL}/api/admin/packing-slips?${params}` });
      }
      if (kind === "invoice" && typeof b.orderNumber === "string") return ok({ url: `${SITE_URL}/api/documents/invoice/${encodeURIComponent(b.orderNumber)}?t=${orderToken(b.orderNumber)}` });
      if (kind === "quote" && typeof b.quoteNumber === "string") return ok({ url: `${SITE_URL}/api/documents/quotation/${encodeURIComponent(b.quoteNumber)}?t=${quoteToken(b.quoteNumber)}` });
      return no("Unknown document.");
    }
    default:
      return no("Unknown action.");
  }
}
