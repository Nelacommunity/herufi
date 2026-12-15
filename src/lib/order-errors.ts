import "server-only";
import type { Dictionary } from "@/i18n/dictionaries/en";
import { fmt } from "@/i18n/config";
import { formatPrice } from "@/lib/utils";

/** Turns a place_order / create_quotation database error into a message for the shopper. */
export function translateOrderError(message: string, t: Dictionary) {
  const e = t.checkout.errors;
  const stock = message.match(/OUT_OF_STOCK:(\d+):(.+)$/);
  if (stock) return fmt(e.outOfStock, { n: stock[1], name: stock[2] });
  const moq = message.match(/BELOW_MOQ:(\d+):(\d+):(.+)$/);
  if (moq) return fmt(e.belowMoq, { moq: Number(moq[1]).toLocaleString(), multiple: moq[2], name: moq[3] });
  const coupon = message.match(/COUPON:(\S+)/);
  if (coupon) {
    const code = coupon[1];
    if (code.startsWith("min:")) return fmt(t.summary.coupon.min, { amount: formatPrice(Number(code.slice(4))) });
    return t.summary.coupon[code as keyof typeof t.summary.coupon] ?? t.summary.coupon.invalid;
  }
  if (message.includes("DELIVERY_UNAVAILABLE")) return e.deliveryUnavailable;
  if (message.includes("EMPTY_BAG")) return e.emptyBag;
  if (message.includes("INVALID_EMAIL")) return e.email;
  if (message.includes("INVALID_ADDRESS")) return e.address;
  if (message.includes("SUSPENDED")) return e.suspended;
  if (message.includes("TOO_MANY_PENDING")) return e.tooManyPending;
  if (message.includes("BUSY")) return e.busy;
  return e.generic;
}
