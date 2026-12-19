import "server-only";
import { drawBarcode, drawLogo, drawQr } from "@/lib/documents/marks";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";

/** One document (invoice, proforma invoice or quotation), already worded and formatted. */
export type PdfDocument = {
  title: string;
  /** Short label for the browser tab / PDF metadata, e.g. "Invoice INV-100329". */
  subject: string;
  stamp?: { text: string; tone: "success" | "warning" | "muted" };
  seller: string[];
  meta: [string, string][];
  billToLabel: string;
  billTo: string[];
  columns: { item: string; qty: string; unit: string; amount: string };
  lines: { name: string; detail?: string | null; qty: string; unit: string; amount: string }[];
  totals: { label: string; value: string; strong?: boolean }[];
  notes: string[];
  footer: string;
  pageLabel: (page: number, pages: number) => string;
  /** Scan codes beside the totals: a barcode of the document number and a QR link (e.g. to the order page). */
  codes?: { barcode: string; qr: string; caption: string };
};

const A4 = { w: 595.28, h: 841.89 };
const M = 48; // page margin
const INK = rgb(0.07, 0.07, 0.07);
const MUTED = rgb(0.42, 0.42, 0.4);
const LINE = rgb(0.92, 0.91, 0.89);
const SOFT = rgb(0.96, 0.95, 0.94);
const TONES: Record<NonNullable<PdfDocument["stamp"]>["tone"], RGB> = {
  success: rgb(0.09, 0.5, 0.27),
  warning: rgb(0.72, 0.4, 0.02),
  muted: rgb(0.42, 0.42, 0.4),
};

/** The standard PDF fonts only cover Latin-1 (WinAnsi); swap or drop anything else so drawing never throws. */
export function cleaner(font: PDFFont) {
  const ok = new Set(font.getCharacterSet());
  const swaps: Record<string, string> = { "−": "-", "–": "-", "—": "-", "’": "'", "‘": "'", "“": '"', "”": '"', "…": "...", " ": " ", " ": " " };
  return (s: string) =>
    Array.from(s.normalize("NFC"))
      .map((ch) => swaps[ch] ?? ch)
      .map((ch) => (ok.has(ch.codePointAt(0)!) ? ch : ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "")))
      .filter((ch) => ch.length === 1 && ok.has(ch.codePointAt(0)!))
      .join("")
      .replace(/\s+/g, " ")
      .trim();
}

export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = text.split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= width) { cur = next; continue; }
    if (cur) lines.push(cur);
    // A single word wider than the column (a long code or URL): hard-break it.
    let rest = w;
    while (font.widthOfTextAtSize(rest, size) > width) {
      let i = rest.length;
      while (i > 1 && font.widthOfTextAtSize(rest.slice(0, i), size) > width) i--;
      lines.push(rest.slice(0, i));
      rest = rest.slice(i);
    }
    cur = rest;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

export async function renderPdf(doc: PdfDocument): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(doc.subject);
  pdf.setAuthor("Herufi");
  pdf.setCreator("herufi.shop");
  pdf.setProducer("herufi.shop");
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const clean = cleaner(regular);

  const right = A4.w - M;
  const contentW = right - M;
  // Item table columns (x positions of right edges for numbers).
  const col = { qtyR: M + contentW * 0.6, unitR: M + contentW * 0.78, amountR: right, itemW: contentW * 0.6 - 90 };

  let page: PDFPage = pdf.addPage([A4.w, A4.h]);
  let y = A4.h - M;

  const text = (s: string, x: number, yy: number, o: { font?: PDFFont; size?: number; color?: RGB; align?: "left" | "right" } = {}) => {
    const font = o.font ?? regular;
    const size = o.size ?? 9.5;
    const str = clean(s);
    const dx = o.align === "right" ? font.widthOfTextAtSize(str, size) : 0;
    page.drawText(str, { x: x - dx, y: yy, size, font, color: o.color ?? INK });
  };

  // ---- Header: logo + seller on the left, title + meta on the right ----
  const markW = drawLogo(page, M, y + 2, 34);
  text("herufi", M + markW + 8, y - 24, { font: serif, size: 30 });
  let ly = y - 46;
  for (const s of doc.seller) { text(s, M, ly, { size: 8.5, color: MUTED }); ly -= 12; }

  text(doc.title.toUpperCase(), right, y - 18, { font: bold, size: 17, align: "right" });
  let ry = y - 40;
  for (const [k, v] of doc.meta) {
    text(v, right, ry, { font: bold, size: 9, align: "right" });
    text(k, right - 150, ry, { size: 9, color: MUTED, align: "right" });
    ry -= 13;
  }
  if (doc.stamp) {
    const tone = TONES[doc.stamp.tone];
    const label = clean(doc.stamp.text.toUpperCase());
    const w = bold.widthOfTextAtSize(label, 9) + 16;
    ry -= 6;
    page.drawRectangle({ x: right - w, y: ry - 5, width: w, height: 18, borderColor: tone, borderWidth: 1.2, color: rgb(1, 1, 1) });
    text(label, right - 8, ry + 0.5, { font: bold, size: 9, color: tone, align: "right" });
    ry -= 18;
  }
  y = Math.min(ly, ry) - 18;

  // ---- Bill to ----
  page.drawRectangle({ x: M, y: y - 16 - doc.billTo.length * 12.5, width: contentW, height: 24 + doc.billTo.length * 12.5, color: SOFT });
  text(doc.billToLabel.toUpperCase(), M + 12, y - 4, { font: bold, size: 7.5, color: MUTED });
  let by = y - 18;
  doc.billTo.forEach((s, i) => { text(s, M + 12, by, { font: i === 0 ? bold : regular, size: 9.5 }); by -= 12.5; });
  y = by - 22;

  // ---- Items table ----
  const header = () => {
    page.drawRectangle({ x: M, y: y - 7, width: contentW, height: 22, color: INK });
    const o = { font: bold, size: 8, color: rgb(1, 1, 1) };
    text("#", M + 10, y, o);
    text(doc.columns.item, M + 30, y, o);
    text(doc.columns.qty, col.qtyR, y, { ...o, align: "right" });
    text(doc.columns.unit, col.unitR, y, { ...o, align: "right" });
    text(doc.columns.amount, col.amountR - 10, y, { ...o, align: "right" });
    y -= 26;
  };
  const newPage = () => { page = pdf.addPage([A4.w, A4.h]); y = A4.h - M; };
  header();

  doc.lines.forEach((l, i) => {
    const nameLines = wrap(clean(l.name), regular, 9.5, col.itemW);
    const detailLines = l.detail ? wrap(clean(l.detail), regular, 8, col.itemW) : [];
    const h = nameLines.length * 12 + detailLines.length * 10.5 + 10;
    if (y - h < M + 40) { newPage(); header(); }
    let ty = y;
    text(String(i + 1), M + 10, ty, { size: 9, color: MUTED });
    nameLines.forEach((s) => { text(s, M + 30, ty, { size: 9.5 }); ty -= 12; });
    detailLines.forEach((s) => { text(s, M + 30, ty, { size: 8, color: MUTED }); ty -= 10.5; });
    text(l.qty, col.qtyR, y, { size: 9.5, align: "right" });
    text(l.unit, col.unitR, y, { size: 9.5, align: "right" });
    text(l.amount, col.amountR - 10, y, { size: 9.5, font: bold, align: "right" });
    y -= h;
    page.drawLine({ start: { x: M, y: y + 9 }, end: { x: right, y: y + 9 }, thickness: 0.6, color: LINE });
  });

  // ---- Totals ----
  const totalsH = Math.max(doc.totals.length * 16 + 12, doc.codes ? 96 : 0);
  if (y - totalsH < M + 30) newPage();
  y -= 6;
  if (doc.codes) {
    // Left of the totals: QR (e.g. opens the order) and a barcode of the document number.
    const top = y + 12;
    drawQr(page, doc.codes.qr, M, top - 78, 78);
    drawBarcode(page, doc.codes.barcode, M + 90, top - 38, 150, 32);
    text(doc.codes.barcode, M + 165 - regular.widthOfTextAtSize(clean(doc.codes.barcode), 8.5) / 2, top - 50, { size: 8.5 });
    const cap = wrap(clean(doc.codes.caption), regular, 7.5, 150);
    cap.forEach((line, i) => text(line, M + 90, top - 66 - i * 9.5, { size: 7.5, color: MUTED }));
  }
  const totalsTop = y;
  const labelX = M + contentW * 0.55;
  for (const t of doc.totals) {
    if (t.strong) {
      page.drawLine({ start: { x: labelX, y: y + 12 }, end: { x: right, y: y + 12 }, thickness: 1, color: INK });
      y -= 3;
    }
    text(t.label, labelX, y, { size: t.strong ? 11 : 9.5, font: t.strong ? bold : regular, color: t.strong ? INK : MUTED });
    text(t.value, col.amountR - 10, y, { size: t.strong ? 11 : 9.5, font: t.strong ? bold : regular, align: "right" });
    y -= t.strong ? 20 : 16;
  }
  if (doc.codes) y = Math.min(y, totalsTop - 92);

  // ---- Notes ----
  y -= 10;
  for (const n of doc.notes) {
    const lines = wrap(clean(n), regular, 8.5, contentW);
    if (y - lines.length * 11.5 < M + 20) newPage();
    lines.forEach((s) => { text(s, M, y, { size: 8.5, color: MUTED }); y -= 11.5; });
    y -= 5;
  }

  // ---- Footer on every page ----
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    page = p;
    p.drawLine({ start: { x: M, y: M - 6 }, end: { x: right, y: M - 6 }, thickness: 0.6, color: LINE });
    text(doc.footer, M, M - 20, { size: 7.5, color: MUTED });
    text(doc.pageLabel(i + 1, pages.length), right, M - 20, { size: 7.5, color: MUTED, align: "right" });
  });

  return pdf.save();
}
