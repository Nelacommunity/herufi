"use client";

import type { BagProblem } from "@/lib/wholesale";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/config";

/** Lists wholesale products in the bag that don't meet their minimum order yet. */
export function BagProblems({ problems, className }: { problems: BagProblem[]; className?: string }) {
  const { t } = useI18n();
  const w = t.wholesale;
  if (!problems.length) return null;
  return (
    <div className={className} role="alert">
      <p className="text-sm font-medium text-sale">{w.fixBag}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-sale">
        {problems.map((p) => (
          <li key={p.productId}>{fmt(p.kind === "moq" ? w.cartMoq : w.cartMultiple, { name: p.name, n: p.n.toLocaleString(), have: p.have.toLocaleString() })}</li>
        ))}
      </ul>
    </div>
  );
}
