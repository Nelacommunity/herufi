import { NextResponse, type NextRequest } from "next/server";
import { validOrderToken } from "@/lib/order-link";

export const dynamic = "force-dynamic";

/**
 * Short private invoice link for SMS (herufi.shop/i/HF-100337?t=…), sent to customers who ordered without an
 * email. Opens the invoice PDF (the receipt once paid); the token proves the link came from us.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/i/[number]">) {
  const number = decodeURIComponent((await ctx.params).number).toUpperCase().slice(0, 32);
  const token = request.nextUrl.searchParams.get("t");
  if (!validOrderToken(number, token)) return NextResponse.redirect(new URL("/account/orders", request.url));
  return NextResponse.redirect(new URL(`/api/documents/invoice/${encodeURIComponent(number)}?t=${encodeURIComponent(token!)}`, request.url));
}
