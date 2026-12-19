import "server-only";
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { createAdminClient } from "@/lib/supabase/admin";
import { cleaner, wrap } from "@/lib/documents/pdf";
import { drawBarcode, drawLogo, drawQr } from "@/lib/documents/marks";
import { SITE_URL } from "@/lib/env";
import { BUSINESS } from "@/lib/business";

const SITE_HOST = SITE_URL.replace(/^https?:\/\//, "").replace(/\/$/, "");

const A4 = { w: 595.28, h: 841.89 };
const M = 40;
const INK = rgb(0.07, 0.07, 0.07);
const MUTED = rgb(0.4, 0.4, 0.38);
const LINE = rgb(0.85, 0.84, 0.82);
const SOFT = rgb(0.95, 0.94, 0.93);
const WARN = rgb(0.72, 0.4, 0.02);

const METHOD: Record<string, string> = { sea: "SEA FREIGHT", standard: "AIR (STANDARD)", express: "AIR (EXPRESS)" };

type SlipOrder = {
  id: string; order_number: string; created_at: string; ship_date: string | null; delivery_method: string; status: string;
  email: string; is_wholesale?: boolean | null; payment_plan?: string | null; balance_status?: string | null;
  shipping_address: { full_name?: string; phone?: string | null; line1?: string; line2?: string | null; city?: string; region?: string | null; postal_code?: string | null; latitude?: number | null; longitude?: number | null };
  items: { product_id: string | null; product_name: string; variant: string | null; quantity: number }[];
};

const day = (iso: string | null) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");

async function loadOrders(filter: { orderId?: string; batch?: string }): Promise<{ orders: SlipOrder[]; products: Map<string, { sku: string | null; weight_kg: number; volume_cbm: number | null }> }> {
  const db = createAdminClient();
  let q = db.from("orders").select("*, items:order_items(product_id, product_name, variant, quantity)");
  if (filter.orderId) q = q.eq("id", filter.orderId);
  else q = q.eq("payment_status", "paid").in("status", ["confirmed", "processing"]).lte("ship_date", filter.batch!).order("delivery_method").order("order_number");
  const { data } = await q;
  const orders = (data ?? []) as unknown as SlipOrder[];
  const ids = [...new Set(orders.flatMap((o) => o.items.map((i) => i.product_id)).filter(Boolean))] as string[];
  const { data: rows } = ids.length ? await db.from("products").select("id, sku, weight_kg, volume_cbm").in("id", ids) : { data: [] };
  const products = new Map((rows ?? []).map((p) => [p.id, { sku: p.sku, weight_kg: Number(p.weight_kg ?? 0), volume_cbm: p.volume_cbm == null ? null : Number(p.volume_cbm) }]));
  return { orders, products };
}

function drawOrder(pdf: PDFDocument, o: SlipOrder, products: Awaited<ReturnType<typeof loadOrders>>["products"], fonts: { regular: PDFFont; bold: PDFFont }, index: string) {
  const clean = cleaner(fonts.regular);
  let page: PDFPage = pdf.addPage([A4.w, A4.h]);
  const right = A4.w - M;
  const W = right - M;
  const text = (s: string, x: number, y: number, o2: { bold?: boolean; size?: number; color?: ReturnType<typeof rgb>; align?: "right" } = {}) => {
    const font = o2.bold ? fonts.bold : fonts.regular;
    const size = o2.size ?? 10;
    const str = clean(s);
    page.drawText(str, { x: o2.align === "right" ? x - font.widthOfTextAtSize(str, size) : x, y, size, font, color: o2.color ?? INK });
  };

  // ---- Header ----
  let y = A4.h - M;
  const markW = drawLogo(page, M, y, 34);
  text("herufi", M + markW + 8, y - 22, { bold: true, size: 20 });
  text(`PACKING SLIP  ·  ${SITE_HOST}`, M + markW + 8, y - 34, { size: 8.5, color: MUTED });
  // Scan codes: QR opens the order in admin (staff sign-in), the barcode is the order number for scanners.
  drawQr(page, `${SITE_URL}/admin/orders/${o.id}`, right - 64, y - 64, 64);
  drawBarcode(page, o.order_number, right - 64 - 12 - 150, y - 42, 150, 34);
  text(o.order_number, right - 64 - 12 - 75 - fonts.regular.widthOfTextAtSize(o.order_number, 8) / 2, y - 54, { size: 8 });
  if (index) text(index, right - 64 - 12 - 150, y - 6, { size: 8.5, color: MUTED });
  y -= 76;
  page.drawRectangle({ x: M, y: y - 70, width: W, height: 70, color: INK });
  text(o.order_number, M + 16, y - 46, { bold: true, size: 34, color: rgb(1, 1, 1) });
  const method = METHOD[o.delivery_method] ?? o.delivery_method.toUpperCase();
  text(method, right - 16, y - 28, { bold: true, size: 16, color: rgb(1, 1, 1), align: "right" });
  text(`Batch ${day(o.ship_date)}`, right - 16, y - 50, { size: 11, color: rgb(1, 1, 1), align: "right" });
  y -= 84;

  const flags = [
    o.is_wholesale ? "WHOLESALE ORDER" : null,
    o.payment_plan === "deposit" && o.balance_status !== "paid" ? "DEPOSIT ORDER: do not hand over in Tanzania until the balance is paid" : null,
  ].filter(Boolean) as string[];
  for (const f of flags) {
    page.drawRectangle({ x: M, y: y - 20, width: W, height: 22, borderColor: WARN, borderWidth: 1.2 });
    text(f, M + 10, y - 13, { bold: true, size: 10, color: WARN });
    y -= 28;
  }

  // ---- Ship to + order facts ----
  const a = o.shipping_address ?? {};
  const shipTo = [
    a.full_name ?? "",
    a.phone ?? "",
    [a.line1, a.line2].filter(Boolean).join(", "),
    [a.city, a.region, a.postal_code].filter(Boolean).join(", "),
    a.latitude != null && a.longitude != null ? `GPS ${Number(a.latitude).toFixed(5)}, ${Number(a.longitude).toFixed(5)}` : "",
  ].filter(Boolean);
  const boxH = 22 + shipTo.length * 15;
  page.drawRectangle({ x: M, y: y - boxH, width: W * 0.62, height: boxH, color: SOFT });
  text("SHIP TO (TANZANIA)", M + 12, y - 16, { bold: true, size: 8, color: MUTED });
  shipTo.forEach((s, i) => text(s, M + 12, y - 32 - i * 15, { bold: i === 0, size: i === 0 ? 13 : 10.5 }));
  const fx = M + W * 0.62 + 16;
  const units = o.items.reduce((n, i) => n + i.quantity, 0);
  const kg = o.items.reduce((n, i) => n + (products.get(i.product_id ?? "")?.weight_kg ?? 0) * i.quantity, 0);
  const cbm = o.items.reduce((n, i) => n + (products.get(i.product_id ?? "")?.volume_cbm ?? 0) * i.quantity, 0);
  const facts: [string, string][] = [["Ordered", day(o.created_at)], ["Lines", String(o.items.length)], ["Units", units.toLocaleString("en-US")], ["Est. weight", `${kg.toFixed(1)} kg`], ...(cbm > 0 ? [["Est. volume", `${cbm.toFixed(3)} m3`] as [string, string]] : [])];
  facts.forEach(([k, v], i) => { text(k, fx, y - 16 - i * 15, { size: 9, color: MUTED }); text(v, right, y - 16 - i * 15, { bold: true, size: 10, align: "right" }); });
  y -= Math.max(boxH, facts.length * 15 + 8) + 34;

  // ---- Items ----
  const col = { box: M + 8, no: M + 30, item: M + 52, sku: M + W * 0.66, qty: right - 10 };
  const itemW = col.sku - col.item - 10;
  const header = () => {
    page.drawRectangle({ x: M, y: y - 6, width: W, height: 22, color: INK });
    const h = { bold: true, size: 8.5, color: rgb(1, 1, 1) };
    text("OK", col.box - 2, y + 1, h); text("#", col.no, y + 1, h); text("ITEM / OPTIONS", col.item, y + 1, h); text("SKU", col.sku, y + 1, h); text("QTY", col.qty, y + 1, { ...h, align: "right" });
    y -= 26;
  };
  header();
  o.items.forEach((it, i) => {
    const name = wrap(clean(it.product_name), fonts.bold, 10.5, itemW);
    const opt = it.variant ? wrap(clean(it.variant), fonts.regular, 10, itemW) : [];
    const h = name.length * 13 + opt.length * 12 + 12;
    if (y - h < M + 90) { page = pdf.addPage([A4.w, A4.h]); y = A4.h - M; text(`${o.order_number} (continued)`, M, y - 10, { bold: true, size: 14 }); y -= 34; header(); }
    page.drawRectangle({ x: col.box - 4, y: y - 4, width: 13, height: 13, borderColor: INK, borderWidth: 1 });
    text(String(i + 1), col.no, y, { size: 10, color: MUTED });
    let ty = y;
    name.forEach((s) => { text(s, col.item, ty, { bold: true, size: 10.5 }); ty -= 13; });
    opt.forEach((s) => { text(s, col.item, ty, { size: 10, color: MUTED }); ty -= 12; });
    text(products.get(it.product_id ?? "")?.sku ?? "—", col.sku, y, { size: 9, color: MUTED });
    text(`x ${it.quantity.toLocaleString("en-US")}`, col.qty, y - 1, { bold: true, size: 14, align: "right" });
    y -= h;
    page.drawLine({ start: { x: M, y: y + 6 }, end: { x: right, y: y + 6 }, thickness: 0.6, color: LINE });
  });
  text(`TOTAL UNITS: ${units.toLocaleString("en-US")}`, right - 10, y - 10, { bold: true, size: 12, align: "right" });
  y -= 34;

  // ---- Sign-off ----
  if (y < M + 70) { page = pdf.addPage([A4.w, A4.h]); y = A4.h - M - 20; }
  const sign = ["Packed by", "Checked by", "Date", "Boxes / packages"];
  const sw = W / sign.length;
  sign.forEach((label, i) => {
    page.drawLine({ start: { x: M + i * sw + 6, y: y - 24 }, end: { x: M + (i + 1) * sw - 10, y: y - 24 }, thickness: 0.8, color: INK });
    text(label, M + i * sw + 6, y - 36, { size: 8.5, color: MUTED });
  });
  text(`Customer contact: ${o.email}`, M, M - 6, { size: 8, color: MUTED });
  text(`Herufi · ${SITE_HOST} · ${BUSINESS.phone}`, right, M - 6, { size: 8, color: MUTED, align: "right" });
}

/** Packing slip PDF for one order, or for every paid order still to ship by a batch date (one page each). */
export async function buildPackingSlips(filter: { orderId?: string; batch?: string }): Promise<{ pdf: Uint8Array; filename: string; count: number } | null> {
  const { orders, products } = await loadOrders(filter);
  if (!orders.length) return null;
  const pdf = await PDFDocument.create();
  pdf.setTitle(filter.batch ? `Packing slips, batch ${filter.batch}` : `Packing slip ${orders[0].order_number}`);
  pdf.setProducer("herufi.shop");
  const fonts = { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  orders.forEach((o, i) => drawOrder(pdf, o, products, fonts, orders.length > 1 ? `Order ${i + 1} of ${orders.length}` : ""));
  return {
    pdf: await pdf.save(),
    filename: filter.batch ? `Herufi-packing-slips-${filter.batch}.pdf` : `Herufi-packing-slip-${orders[0].order_number}.pdf`,
    count: orders.length,
  };
}

// ---------------------------------------------------------------------------
// Shipping label: 100 × 150 mm (4 × 6 in) thermal sticker, pure black on white
// ---------------------------------------------------------------------------
const LABEL = { w: 283.46, h: 425.2 };
const BLACK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);
const SHORT_METHOD: Record<string, string> = { sea: "SEA", standard: "AIR", express: "EXPRESS" };

function drawLabel(pdf: PDFDocument, o: SlipOrder, fonts: { regular: PDFFont; bold: PDFFont }, seq: { n: number; of: number } | null, printedAt: string) {
  const clean = cleaner(fonts.regular);
  const page = pdf.addPage([LABEL.w, LABEL.h]);
  const L = 16, R = LABEL.w - 8, W = R - L;
  const text = (s: string, x: number, y: number, o2: { bold?: boolean; size?: number; color?: ReturnType<typeof rgb>; align?: "right" | "center"; maxW?: number } = {}) => {
    const font = o2.bold ? fonts.bold : fonts.regular;
    let size = o2.size ?? 9;
    const str = clean(s);
    // Shrink long lines to fit rather than overflow the sticker.
    if (o2.maxW) while (size > 6 && font.widthOfTextAtSize(str, size) > o2.maxW) size -= 0.5;
    const w = font.widthOfTextAtSize(str, size);
    page.drawText(str, { x: o2.align === "right" ? x - w : o2.align === "center" ? x - w / 2 : x, y, size, font, color: o2.color ?? BLACK });
  };
  const rule = (y: number, thick = 1) => page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: thick, color: BLACK });
  const a = o.shipping_address ?? {};
  let y = LABEL.h - 8;

  // Order number up the left edge, like a courier label.
  page.drawText(clean(o.order_number), { x: 11, y: 120, size: 7, font: fonts.regular, color: BLACK, rotate: degrees(90) });
  page.drawText(clean(o.order_number), { x: 11, y: 290, size: 7, font: fonts.regular, color: BLACK, rotate: degrees(90) });

  // ---- Header: logo, brand, printed time | delivery method ----
  const mw = drawLogo(page, L, y, 24, BLACK);
  text("herufi", L + mw + 5, y - 13, { bold: true, size: 14 });
  text(SITE_HOST, L + mw + 5, y - 22, { size: 7 });
  const method = SHORT_METHOD[o.delivery_method] ?? o.delivery_method.toUpperCase();
  const boxW = Math.max(66, fonts.bold.widthOfTextAtSize(method, 18) + 14);
  page.drawRectangle({ x: R - boxW, y: y - 30, width: boxW, height: 30, color: BLACK });
  text(method, R - boxW / 2, y - 21, { bold: true, size: 18, color: WHITE, align: "center" });
  y -= 34;
  text(`${printedAt}${seq ? `   Order ${seq.n}/${seq.of}` : ""}   Batch ${day(o.ship_date)}`, L, y - 8, { size: 7.5, maxW: W });
  y -= 12;

  // ---- Main barcode ----
  drawBarcode(page, o.order_number, L + 6, y - 58, W - 12, 54, BLACK);
  text(o.order_number, L + W / 2, y - 70, { size: 11, align: "center" });
  y -= 76;
  rule(y);

  // ---- Route line: region and city, big ----
  const parts = [a.region, a.city].map((x) => (x ?? "").trim().toUpperCase()).filter(Boolean);
  const route = [...new Set(parts)].join(" - ") || "TANZANIA";
  text(route, L + W / 2, y - 24, { bold: true, size: 22, align: "center", maxW: W - 4 });
  y -= 32;
  rule(y);

  // ---- Flags (like the boxed character on courier labels) ----
  const flags = [o.is_wholesale ? "WHOLESALE" : null, o.payment_plan === "deposit" && o.balance_status !== "paid" ? "BALANCE DUE - DO NOT HAND OVER UNPAID" : null].filter(Boolean) as string[];
  if (flags.length) {
    let fx = L;
    for (const f of flags) {
      const fw = fonts.bold.widthOfTextAtSize(f, 8.5) + 10;
      page.drawRectangle({ x: fx, y: y - 17, width: Math.min(fw, R - fx), height: 14, borderColor: BLACK, borderWidth: 1.2 });
      text(f, fx + 5, y - 13, { bold: true, size: 8.5, maxW: R - fx - 10 });
      fx += fw + 6;
    }
    y -= 21;
  }

  // ---- Phone ----
  page.drawRectangle({ x: L, y: y - 19, width: 52, height: 16, color: BLACK });
  text("PHONE", L + 26, y - 14.5, { bold: true, size: 9, color: WHITE, align: "center" });
  text(a.phone ?? "-", L + 60, y - 15, { bold: true, size: 13, maxW: W - 62 });
  y -= 25;

  // ---- To ----
  page.drawCircle({ x: L + 12, y: y - 22, size: 12, color: BLACK });
  text("TO", L + 12, y - 25.5, { bold: true, size: 9, color: WHITE, align: "center" });
  const tx = L + 30, tw = R - tx;
  text(a.full_name ?? "", tx, y - 9, { bold: true, size: 11.5, maxW: tw });
  let ty = y - 21;
  const addr = [[a.line1, a.line2].filter(Boolean).join(", "), [a.city, a.region, a.postal_code].filter(Boolean).join(", "), "Tanzania"]
    .concat(a.latitude != null && a.longitude != null ? [`GPS ${Number(a.latitude).toFixed(5)}, ${Number(a.longitude).toFixed(5)}`] : []);
  for (const line of addr.filter(Boolean)) {
    for (const part of wrap(clean(line), fonts.bold, 9.5, tw).slice(0, 2)) { text(part, tx, ty, { bold: true, size: 9.5 }); ty -= 11; }
  }
  y = Math.min(ty, y - 38) - 2;
  rule(y, 0.6);

  // ---- From ----
  text("FROM", L, y - 9, { bold: true, size: 8 });
  text(`Herufi  ${BUSINESS.phone}`, L + 30, y - 9, { size: 8, maxW: W - 30 });
  text(BUSINESS.address, L + 30, y - 18, { size: 7.5, maxW: W - 30 });
  y -= 23;
  rule(y);

  // ---- Batch box | small barcode ----
  const split = L + W * 0.36;
  page.drawLine({ start: { x: split, y }, end: { x: split, y: y - 44 }, thickness: 1, color: BLACK });
  const batchCode = o.ship_date ? new Date(`${o.ship_date.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }).toUpperCase() : "-";
  text("BATCH", L + (split - L) / 2, y - 11, { size: 7, align: "center" });
  text(batchCode, L + (split - L) / 2, y - 33, { bold: true, size: 20, align: "center", maxW: split - L - 6 });
  drawBarcode(page, o.order_number, split + 8, y - 34, R - split - 14, 28, BLACK);
  text(o.order_number, split + (R - split) / 2, y - 42, { size: 7, align: "center" });
  y -= 44;
  rule(y);

  // ---- Contents ----
  const units = o.items.reduce((n, i) => n + i.quantity, 0);
  const contents = o.items.map((i) => `${i.product_name}${i.variant ? ` (${i.variant})` : ""} x${i.quantity}`).join("; ");
  const lines = wrap(clean(contents), fonts.regular, 8.5, W);
  const shown = lines.slice(0, 4);
  if (lines.length > 4) shown[3] = `${shown[3].slice(0, Math.max(0, shown[3].length - 14))}... (see slip)`;
  let cy = y - 10;
  for (const line of shown) { text(line, L, cy, { size: 8.5 }); cy -= 10; }
  text(`Total: ${units.toLocaleString("en-US")} item${units === 1 ? "" : "s"}`, R, cy - 4, { bold: true, size: 9.5, align: "right" });
  text("Parcel ____ of ____", L, cy - 4, { size: 9 });
  text("Checked", R, cy - 18, { size: 8.5, align: "right" });

  // ---- Footer: brand + QR ----
  const qr = 62;
  const fy = 8;
  drawQr(page, `${SITE_URL}/account/orders/${encodeURIComponent(o.order_number)}`, R - qr, fy + 6, qr, BLACK);
  const lw = drawLogo(page, L, fy + 50, 34, BLACK);
  text("Original brands from China", L + lw + 6, fy + 36, { bold: true, size: 9, maxW: R - qr - L - lw - 12 });
  text("Delivered to your door in Tanzania", L + lw + 6, fy + 26, { bold: true, size: 9, maxW: R - qr - L - lw - 12 });
  text(`Scan to track · ${SITE_HOST}`, L, fy + 4, { size: 7 });
}

/** Shipping labels (100 × 150 mm stickers) for one order, or for every paid order still to ship with a batch. */
export async function buildShippingLabels(filter: { orderId?: string; batch?: string }): Promise<{ pdf: Uint8Array; filename: string; count: number } | null> {
  const { orders } = await loadOrders(filter);
  if (!orders.length) return null;
  const pdf = await PDFDocument.create();
  pdf.setTitle(filter.batch ? `Shipping labels, batch ${filter.batch}` : `Shipping label ${orders[0].order_number}`);
  pdf.setProducer("herufi.shop");
  const fonts = { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  const printedAt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()).replace(",", "").replaceAll("-", "/");
  orders.forEach((o, i) => drawLabel(pdf, o, fonts, orders.length > 1 ? { n: i + 1, of: orders.length } : null, printedAt));
  return {
    pdf: await pdf.save(),
    filename: filter.batch ? `Herufi-labels-${filter.batch}.pdf` : `Herufi-label-${orders[0].order_number}.pdf`,
    count: orders.length,
  };
}
