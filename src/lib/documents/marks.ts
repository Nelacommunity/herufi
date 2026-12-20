import "server-only";
import { PDFOperator, PDFOperatorNames, appendBezierCurve, closePath, concatTransformationMatrix, lineTo, moveTo, popGraphicsState, pushGraphicsState, rgb, setFillingColor, type PDFPage, type RGB } from "pdf-lib";
import QRCode from "qrcode";
import { code128B } from "@/lib/documents/code128";
import { LOGO_PATH, LOGO_VIEWBOX } from "@/components/layout/logo-path";

/** Shared drawing for Herufi PDFs (invoices, quotations, packing slips, labels): logo, QR code, barcode. */
const INK = rgb(0.07, 0.07, 0.07);

/**
 * The logo path (absolute M, L and C commands only) as PDF drawing operators, built with pdf-lib's public
 * operators. (pdf-lib's internal svgPathToOperators comes from a different copy of the library in the server
 * bundle, whose operators the page then rejects.)
 */
function pathOperators(d: string): PDFOperator[] {
  const ops: PDFOperator[] = [];
  const tokens = d.match(/[MLCZmlcz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) ?? [];
  let cmd = "";
  let started = false;
  for (let i = 0; i < tokens.length; ) {
    if (/^[A-Za-z]$/.test(tokens[i])) { cmd = tokens[i++].toUpperCase(); if (cmd === "Z") { ops.push(closePath()); started = false; } continue; }
    const n = (k: number) => Number(tokens[i + k]);
    if (cmd === "M") { if (started) ops.push(closePath()); ops.push(moveTo(n(0), n(1))); started = true; i += 2; cmd = "L"; }
    else if (cmd === "L") { ops.push(lineTo(n(0), n(1))); i += 2; }
    else if (cmd === "C") { ops.push(appendBezierCurve(n(0), n(1), n(2), n(3), n(4), n(5))); i += 6; }
    else throw new Error(`Unsupported path command ${cmd}`);
  }
  if (started) ops.push(closePath());
  return ops;
}
const LOGO_OPERATORS = pathOperators(LOGO_PATH);

/** The Herufi bag mark, `h` points tall, top-left corner at (x, top). Even-odd fill keeps its cut-outs open. */
export function drawLogo(page: PDFPage, x: number, top: number, h: number, color: RGB = INK) {
  const [vx, vy, , vh] = LOGO_VIEWBOX.split(" ").map(Number);
  const k = h / vh;
  page.pushOperators(
    pushGraphicsState(),
    // SVG units (y down) → PDF points (y up), placed at (x, top).
    concatTransformationMatrix(k, 0, 0, -k, x - vx * k, top + vy * k),
    setFillingColor(color),
    ...LOGO_OPERATORS,
    PDFOperator.of(PDFOperatorNames.FillEvenOdd),
    popGraphicsState(),
  );
  const [, , vw] = LOGO_VIEWBOX.split(" ").map(Number);
  return vw * k; // drawn width
}

/** A QR code `size` points square, bottom-left corner at (x, y). */
export function drawQr(page: PDFPage, text: string, x: number, y: number, size: number, color: RGB = INK) {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const quiet = 2;
  const cell = size / (n + quiet * 2);
  page.drawRectangle({ x, y, width: size, height: size, color: rgb(1, 1, 1) });
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (qr.modules.get(r, c)) page.drawRectangle({ x: x + (c + quiet) * cell, y: y + size - (r + quiet + 1) * cell, width: cell + 0.05, height: cell + 0.05, color });
  }
}

/** A Code 128 barcode `width` × `height` points, bottom-left at (x, y). */
export function drawBarcode(page: PDFPage, text: string, x: number, y: number, width: number, height: number, color: RGB = INK) {
  const widths = code128B(text);
  const modules = widths.reduce((a, b) => a + b, 0);
  const m = width / modules;
  let cx = x;
  widths.forEach((w, i) => {
    if (i % 2 === 0) page.drawRectangle({ x: cx, y, width: w * m, height, color });
    cx += w * m;
  });
}

/**
 * Warehouse packing slips: one page per order, no prices. Built to be ticked off by hand while packing
 * a shipment to Tanzania: big order number, delivery method, where it goes, every item with a tick box.
 */

