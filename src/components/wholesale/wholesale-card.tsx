"use client";

import Image from "next/image";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { isInStock } from "@/lib/queries/shared";
import type { ProductSummary } from "@/lib/types";
import { formatPrice } from "@/lib/utils";
import { firstValidQty, type WholesaleTerms } from "@/lib/wholesale";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/config";

export function WholesaleCard({ product, terms, priority }: { product: ProductSummary; terms: WholesaleTerms; priority?: boolean }) {
  const { t } = useI18n();
  const w = t.wholesale;
  const href = `/wholesale/products/${product.slug}`;
  const image = product.images[0];
  const inStock = isInStock(product);
  const lowest = terms.tiers.length ? Math.min(product.price, ...terms.tiers.map((x) => x.price)) : product.price;

  return (
    <article className="group">
      <Link href={href} className="block" aria-label={product.name}>
        <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-surface-2">
          {image ? (
            <Image src={image.image_url} alt={image.alt_text || product.name} fill loading={priority ? "eager" : undefined} fetchPriority={priority ? "high" : undefined}
              sizes="(min-width: 1280px) 22vw, (min-width: 768px) 30vw, 46vw"
              className="object-cover transition-transform duration-700 ease-[var(--ease-out-expo)] group-hover:scale-[1.04]" />
          ) : (
            <div className="grid h-full place-items-center text-sm text-subtle">{t.product.noImage}</div>
          )}
          <div className="absolute left-3 top-3 flex flex-col items-start gap-1.5">
            {!inStock ? <Badge tone="glass">{t.product.soldOut}</Badge> : <Badge tone="glass">{fmt(w.moq, { n: firstValidQty(terms).toLocaleString() })}</Badge>}
          </div>
        </div>
      </Link>
      <div className="mt-3.5 space-y-1 px-0.5">
        <p className="truncate text-xs font-medium uppercase tracking-[0.08em] text-muted">{product.brand}</p>
        <h3 className="line-clamp-2 text-[15px] font-medium leading-snug">
          <Link href={href} className="hover:underline hover:underline-offset-4" tabIndex={-1}>{product.name}</Link>
        </h3>
        <p className="pt-1 text-[15px] font-semibold tabular-nums">
          {lowest < product.price ? fmt(w.from, { price: formatPrice(lowest) }) : formatPrice(product.price)}
          <span className="ml-1 text-xs font-normal text-muted">{w.perPiece}</span>
        </p>
      </div>
    </article>
  );
}
