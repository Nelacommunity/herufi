import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buildInvoice } from "@/lib/documents/build";
import { validOrderToken } from "@/lib/order-link";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";
import { pdfResponse } from "@/lib/documents/response";

export const dynamic = "force-dynamic";

/**
 * The invoice PDF for one order (a proforma invoice while it is unpaid). Open to the order's owner and to
 * staff who can view orders (row-level security decides), or to anyone holding the order's private link
 * token from the order emails (guest checkouts).
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/documents/invoice/[number]">) {
  const number = decodeURIComponent((await ctx.params).number).slice(0, 32);
  if (!(await rateLimit("doc-pdf", 60, 600))) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const token = request.nextUrl.searchParams.get("t");
  const db = token && validOrderToken(number, token) ? createAdminClient() : await createClient();
  const { data: order } = await db.from("orders").select("id").eq("order_number", number).maybeSingle();
  if (!order) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const doc = await buildInvoice(order.id);
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return pdfResponse(doc, request.nextUrl.searchParams.has("download"));
}
