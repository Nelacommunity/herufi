/**
 * Wholesale rules shared by the browser and the server. The database (0026_wholesale.sql) is the real
 * enforcement: resolve_lines prices every line and place_order refuses orders below the MOQ.
 */

/** Unit price from `min_qty` units of the product (all colours and sizes together). */
export type PriceTier = { min_qty: number; price: number };

export type WholesaleTerms = {
  /** Minimum order quantity for the product, counting every colour and size together. */
  moq: number;
  /** Sold in multiples of this many (e.g. a carton of 12). 1 = any quantity. */
  multiple: number;
  /** Sorted by min_qty, ascending. */
  tiers: PriceTier[];
};

export type WholesaleStatus = "none" | "pending" | "approved" | "rejected";

/** Wholesale lines can be this big; retail lines stay at 99. */
export const WHOLESALE_MAX_QTY = 100_000;
export const RETAIL_MAX_QTY = 99;

export const WHOLESALE_COLUMNS = "is_wholesale, moq, order_multiple, price_tiers";

export function normalizeTiers(raw: unknown): PriceTier[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((t) => ({ min_qty: Math.floor(Number((t as PriceTier)?.min_qty)), price: Number((t as PriceTier)?.price) }))
    .filter((t) => Number.isFinite(t.min_qty) && t.min_qty > 0 && Number.isFinite(t.price) && t.price > 0)
    .sort((a, b) => a.min_qty - b.min_qty);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function toTerms(row: any): WholesaleTerms | null {
  if (!row?.is_wholesale) return null;
  return {
    moq: Math.max(1, Number(row.moq ?? 1)),
    multiple: Math.max(1, Number(row.order_multiple ?? 1)),
    tiers: normalizeTiers(row.price_tiers),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Same as wholesale_unit_price() in the database. */
export function unitPriceFor(basePrice: number, tiers: PriceTier[], totalQty: number) {
  let price = basePrice;
  for (const t of tiers) if (t.min_qty <= totalQty) price = t.price;
  return price;
}

/** Smallest valid quantity: the MOQ rounded up to the multiple. */
export function firstValidQty(terms: WholesaleTerms) {
  return Math.ceil(terms.moq / terms.multiple) * terms.multiple;
}

/** Rounds to the nearest valid order quantity (a multiple, at least the MOQ when the product total is that line). */
export function snapQty(qty: number, terms: Pick<WholesaleTerms, "multiple">) {
  const m = terms.multiple;
  return Math.max(m, Math.round(qty / m) * m);
}

/** Why a product total can't be ordered yet, or null when it can. */
export function moqProblem(total: number, terms: WholesaleTerms): "moq" | "multiple" | null {
  if (total < terms.moq) return "moq";
  if (total % terms.multiple !== 0) return "multiple";
  return null;
}

export type BagProblem = { productId: string; name: string; kind: "moq" | "multiple"; n: number; have: number };

/** Wholesale products in the bag that are below their MOQ or off their multiple (all colours/sizes counted together). */
export function bagProblems(lines: { productId: string; name: string; quantity: number; savedForLater: boolean; wholesale?: WholesaleTerms }[]): BagProblem[] {
  const totals = new Map<string, { name: string; terms: WholesaleTerms; have: number }>();
  for (const l of lines) {
    if (!l.wholesale || l.savedForLater) continue;
    const cur = totals.get(l.productId) ?? { name: l.name, terms: l.wholesale, have: 0 };
    cur.have += l.quantity;
    totals.set(l.productId, cur);
  }
  const out: BagProblem[] = [];
  for (const [productId, { name, terms, have }] of totals) {
    const kind = moqProblem(have, terms);
    if (kind) out.push({ productId, name, kind, n: kind === "moq" ? terms.moq : terms.multiple, have });
  }
  return out;
}
