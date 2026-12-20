import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Private links to an order's status page. Order numbers are sequential (HF-100329, HF-100330…),
 * so the page can't be open to anyone who guesses one. Emails carry `?order=…&t=<token>`, where the
 * token is an HMAC of the order number that only the server can produce.
 */
function secret() {
  return process.env.ORDER_LINK_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
}

export function orderToken(orderNumber: string) {
  return createHmac("sha256", secret()).update(`order-status:${orderNumber}`).digest("base64url").slice(0, 22);
}

export function validOrderToken(orderNumber: string, token: string | null | undefined) {
  if (!token || !secret()) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(orderToken(orderNumber));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Private link token for a quotation PDF (the Herufi app opens it in the browser, where there's no website session). */
export function quoteToken(quoteNumber: string) {
  return createHmac("sha256", secret()).update(`quote:${quoteNumber}`).digest("base64url").slice(0, 22);
}

export function validQuoteToken(quoteNumber: string, token: string | null | undefined) {
  if (!token || !secret()) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(quoteToken(quoteNumber));
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Short-lived signed link for staff documents (packing slips, labels) opened from the Herufi Admin app's
 * browser, which has no website session. `scope` names exactly what may be opened, e.g. "order:<id>:label".
 */
export function staffLinkSig(scope: string, expires: number) {
  return createHmac("sha256", secret()).update(`staff:${scope}:${expires}`).digest("base64url").slice(0, 32);
}

export function validStaffLink(scope: string, expires: string | null, sig: string | null) {
  const exp = Number(expires);
  if (!sig || !Number.isFinite(exp) || exp < Date.now() || !secret()) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(staffLinkSig(scope, exp));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** One-click unsubscribe token for promotional emails (an HMAC of the address, so links can't be forged). */
export function unsubscribeToken(email: string) {
  return createHmac("sha256", secret()).update(`unsub:${email.trim().toLowerCase()}`).digest("base64url").slice(0, 22);
}

export function validUnsubscribeToken(email: string, token: string | null | undefined) {
  if (!token || !secret()) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(unsubscribeToken(email));
  return a.length === b.length && timingSafeEqual(a, b);
}
