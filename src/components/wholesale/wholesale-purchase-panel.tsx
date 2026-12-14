"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { QuantitySelector } from "@/components/product/quantity-selector";
import { useStore } from "@/providers/store-provider";
import type { Product, ProductVariant } from "@/lib/types";
import { cn, formatPrice } from "@/lib/utils";
import { WHOLESALE_MAX_QTY, firstValidQty, moqProblem, unitPriceFor, type WholesaleTerms } from "@/lib/wholesale";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/config";

const BASE = "base";

/**
 * Wholesale buying: one quantity per colour/size (or one for the product), with the MOQ, multiple and
 * tier price worked out on the product total, including what's already in the bag.
 */
export function WholesalePurchasePanel({ product, terms }: { product: Product; terms: WholesaleTerms }) {
  const { addToCart, activeLines } = useStore();
  const { t } = useI18n();
  const w = t.wholesale;
  const router = useRouter();
  const rows: (ProductVariant | null)[] = product.variants.length ? product.variants : [null];
  const [qty, setQty] = useState<Record<string, number>>(() => (product.variants.length ? {} : { [BASE]: firstValidQty(terms) }) as Record<string, number>);
  const [added, setAdded] = useState(false);

  const inBag = activeLines.filter((l) => l.productId === product.id).reduce((n, l) => n + l.quantity, 0);
  const chosen = Object.values(qty).reduce((n, q) => n + q, 0);
  const combined = chosen + inBag;
  const unit = unitPriceFor(product.price, terms.tiers, combined);
  const problem = chosen > 0 ? moqProblem(combined, terms) : null;
  const subtotal = rows.reduce((n, v) => n + (qty[v?.id ?? BASE] ?? 0) * (unit + (v?.additional_price ?? 0)), 0);

  const ladder = useMemo(
    () => [{ min_qty: firstValidQty(terms), price: product.price }, ...terms.tiers.filter((x) => x.price < product.price && x.min_qty > firstValidQty(terms))],
    [terms, product.price],
  );
  const activeTier = ladder.reduce((best, x, i) => (x.min_qty <= Math.max(combined, ladder[0].min_qty) ? i : best), 0);

  function add(checkout: boolean) {
    if (!chosen || problem) return;
    for (const v of rows) {
      const q = qty[v?.id ?? BASE] ?? 0;
      if (q > 0) addToCart(product, v, q, { wholesale: terms, openDrawer: !checkout });
    }
    setQty(product.variants.length ? {} : { [BASE]: terms.multiple } as Record<string, number>);
    if (checkout) router.push("/checkout");
    setAdded(true);
    setTimeout(() => setAdded(false), 1800);
  }

  return (
    <div>
      <p className="text-sm font-medium uppercase tracking-[0.1em] text-muted">{product.brand}</p>
      <h1 className="mt-2 text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{product.name}</h1>

      <p className="mt-5 text-2xl font-semibold tabular-nums sm:text-3xl">
        {formatPrice(unit)} <span className="text-base font-normal text-muted">{w.perPiece}</span>
      </p>
      <div className="mt-3 flex flex-wrap gap-2 text-sm">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1.5 font-medium"><Package className="h-4 w-4" /> {fmt(w.moqLong, { n: terms.moq.toLocaleString() })}</span>
        {terms.multiple > 1 && <span className="rounded-full bg-surface-2 px-3 py-1.5 font-medium">{fmt(w.multiple, { n: terms.multiple })}</span>}
      </div>

      {ladder.length > 1 && (
        <section className="mt-6" aria-labelledby="tiers">
          <h2 id="tiers" className="mb-2 text-sm font-semibold">{w.tiersTitle}</h2>
          <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {ladder.map((x, i) => (
              <li key={x.min_qty} className={cn("rounded-xl border px-3 py-2.5 transition-colors", i === activeTier ? "border-foreground bg-foreground text-background" : "border-border")}>
                <p className={cn("text-xs", i === activeTier ? "text-background/70" : "text-muted")}>{fmt(w.tierRow, { n: x.min_qty.toLocaleString() })}</p>
                <p className="font-semibold tabular-nums">{formatPrice(x.price)}</p>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="mt-8">
        <h2 className="mb-2 text-sm font-semibold">{w.qtyLabel}</h2>
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {rows.map((v) => {
            const key = v?.id ?? BASE;
            const stock = v ? v.stock_quantity : product.stock_quantity;
            const max = Math.min(WHOLESALE_MAX_QTY, stock);
            const value = qty[key] ?? 0;
            return (
              <li key={key} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{v ? v.value : product.name}</p>
                  <p className="text-xs text-muted">
                    {stock > 0 ? `${stock.toLocaleString()} ${t.product.inStock.toLowerCase()}` : t.product.soldOut}
                    {v && v.additional_price > 0 ? ` · +${formatPrice(v.additional_price)}` : ""}
                  </p>
                </div>
                <QuantitySelector size="sm" editable value={value} min={0} max={Math.max(0, max)} step={terms.multiple} label={`${w.qtyLabel}: ${v?.value ?? product.name}`}
                  onChange={(n) => setQty((q) => ({ ...q, [key]: n }))} />
              </li>
            );
          })}
        </ul>
        {inBag > 0 && <p className="mt-2 text-sm text-muted">{fmt(w.inBag, { n: inBag.toLocaleString() })}</p>}
        {problem && (
          <p className="mt-2 text-sm font-medium text-sale" role="alert">
            {problem === "moq" ? fmt(w.belowMoq, { n: terms.moq.toLocaleString() }) : fmt(w.offMultiple, { n: terms.multiple })}
          </p>
        )}
      </section>

      <div className="mt-6 rounded-2xl bg-surface-2 p-4">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-muted">{fmt(w.total, { n: chosen.toLocaleString(), price: formatPrice(unit) })}</span>
          <span className="text-xl font-semibold tabular-nums">{formatPrice(subtotal)}</span>
        </div>
        <div className="mt-4 flex flex-col gap-2">
          <Button size="lg" disabled={!chosen || Boolean(problem)} onClick={() => add(false)}>
            {added ? <><Check className="h-4 w-4" /> {t.product.added}</> : t.product.addToBag}
          </Button>
          <Button size="lg" variant="secondary" disabled={!chosen || Boolean(problem)} onClick={() => add(true)}>{t.product.buyNow}</Button>
        </div>
        <p className="mt-3 text-xs text-muted">{t.product.taxNote}</p>
      </div>
    </div>
  );
}
