"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ShoppingBag, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteSavedBag, reorderLines, saveBag, savedBagLines } from "@/actions/growth";
import { useStore } from "@/providers/store-provider";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/config";
import type { ActionResult, CartLine } from "@/lib/types";

/** Puts server-resolved lines in the bag and reports anything left out. */
function useAddResolved() {
  const { addLines } = useStore();
  const { t } = useI18n();
  return (res: ActionResult<{ lines: CartLine[]; skipped: number }>) => {
    if (!res.ok) { toast.error(res.error); return; }
    const { lines, skipped } = res.data!;
    if (!lines.length) { toast.error(t.reorder.nothing); return; }
    addLines(lines);
    toast.success(t.savedBags.added, skipped ? { description: fmt(t.savedBags.skipped, { n: skipped }) } : undefined);
  };
}

export function SavedBagActions({ id }: { id: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const add = useAddResolved();
  const [pending, start] = useTransition();
  return (
    <div className="flex gap-2">
      <Button size="sm" onClick={() => start(async () => add(await savedBagLines(id)))} loading={pending} disabled={pending}>
        <ShoppingBag className="h-4 w-4" /> {t.savedBags.addToBag}
      </Button>
      <Button size="sm" variant="ghost" aria-label={t.savedBags.delete} disabled={pending}
        onClick={() => start(async () => { const res = await deleteSavedBag(id); if (res.ok) router.refresh(); else toast.error(res.error); })}>
        <Trash2 className="h-4 w-4" />
      </Button>
    </div>
  );
}

/** "Buy again" on a past order. */
export function BuyAgainButton({ orderNumber, className }: { orderNumber: string; className?: string }) {
  const { t } = useI18n();
  const add = useAddResolved();
  const [pending, start] = useTransition();
  return (
    <Button variant="secondary" size="sm" className={className} onClick={() => start(async () => add(await reorderLines(orderNumber)))} loading={pending} disabled={pending}>
      <ShoppingBag className="h-4 w-4" /> {t.reorder.buyAgain}
    </Button>
  );
}

/** "Save this bag" on the bag page (signed-in shoppers). */
export function SaveBagForm() {
  const { user, activeLines } = useStore();
  const { t } = useI18n();
  const b = t.savedBags;
  const [pending, start] = useTransition();
  if (!user || !activeLines.length) return null;
  return (
    <form className="mt-3 flex gap-2" onSubmit={(e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const name = String(new FormData(form).get("name") ?? "");
      start(async () => {
        const res = await saveBag(name, activeLines.map((l) => ({ product_id: l.productId, variant_id: l.variantId, quantity: l.quantity })));
        if (res.ok) { toast.success(res.message ?? b.saved); form.reset(); } else toast.error(res.error);
      });
    }}>
      <input name="name" required maxLength={60} placeholder={b.namePlaceholder} aria-label={b.namePlaceholder}
        className="h-10 min-w-0 flex-1 rounded-full border border-border-strong bg-surface px-4 text-sm outline-none focus:border-foreground" />
      <Button type="submit" variant="soft" size="sm" className="h-10" loading={pending} disabled={pending}>{b.save}</Button>
    </form>
  );
}
