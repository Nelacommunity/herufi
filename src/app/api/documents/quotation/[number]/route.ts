import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buildQuotation } from "@/lib/documents/build";
import { rateLimit } from "@/lib/rate-limit";
import { pdfResponse } from "@/lib/documents/response";
import { validQuoteToken } from "@/lib/order-link";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** A quotation PDF, for the customer it was made for or staff who can view orders (row-level security decides). */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/documents/quotation/[number]">) {
  const number = decodeURIComponent((await ctx.params).number).slice(0, 32);
  if (!(await rateLimit("doc-pdf", 60, 600))) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  // The quote's owner or staff (row-level security), or anyone holding the private link from the app.
  const token = request.nextUrl.searchParams.get("t");
  const supabase = token && validQuoteToken(number, token) ? createAdminClient() : await createClient();
  const { data: quote } = await supabase.from("quotes").select("id").eq("quote_number", number).maybeSingle();
  if (!quote) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const doc = await buildQuotation(quote.id);
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return pdfResponse(doc, request.nextUrl.searchParams.has("download"));
}
