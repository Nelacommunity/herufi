import { NextResponse, type NextRequest } from "next/server";
import { getProfile } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { buildPackingSlips, buildShippingLabels } from "@/lib/documents/packing-slip";
import { validStaffLink } from "@/lib/order-link";

export const dynamic = "force-dynamic";

/**
 * Warehouse packing slips (staff who can view orders): ?order=<id> for one order, or ?batch=YYYY-MM-DD for
 * every paid order still to ship with that batch (confirmed or packed, ship date on or before it).
 * &format=label gives 100 × 150 mm shipping-label stickers instead of A4 packing slips.
 */
export async function GET(request: NextRequest) {
  const order = request.nextUrl.searchParams.get("order");
  const batch = request.nextUrl.searchParams.get("batch");
  const format = request.nextUrl.searchParams.get("format") === "label" ? "label" : "slip";
  // Staff signed in on the website, or a signed 10-minute link from the Herufi Admin app.
  const scope = order ? `order:${order}:${format}` : `batch:${batch}:${format}`;
  const signed = validStaffLink(scope, request.nextUrl.searchParams.get("exp"), request.nextUrl.searchParams.get("sig"));
  if (!signed) {
    const profile = await getProfile();
    if (!profile || !can(profile, "orders.view")) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  const filter = order && /^[0-9a-f-]{36}$/i.test(order) ? { orderId: order } : batch && /^\d{4}-\d{2}-\d{2}$/.test(batch) ? { batch } : null;
  if (!filter) return NextResponse.json({ error: "Give ?order=<id> or ?batch=YYYY-MM-DD" }, { status: 400 });
  const slips = await (format === "label" ? buildShippingLabels(filter) : buildPackingSlips(filter));
  if (!slips) return NextResponse.json({ error: "No orders to pack for that batch." }, { status: 404 });
  return new Response(Buffer.from(slips.pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${slips.filename}"`, "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" },
  });
}
