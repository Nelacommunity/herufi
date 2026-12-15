"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { MessageSquareQuote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { requestWholesalePrice } from "@/actions/growth";
import { useI18n } from "@/i18n/client";

/** Wholesalers ask for a price on quantities above the product's price tiers. */
export function PriceRequestForm({ productId, suggestedQty }: { productId: string; suggestedQty: number }) {
  const { t } = useI18n();
  const r = t.priceRequest;
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <div className="mt-6 rounded-2xl bg-surface-2 p-5">
        <p className="font-medium">{r.title}</p>
        <p className="mt-1 text-sm text-muted">{r.intro}</p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => setOpen(true)}><MessageSquareQuote className="h-4 w-4" /> {r.send}</Button>
      </div>
    );
  }
  return (
    <form className="mt-6 space-y-4 rounded-2xl bg-surface-2 p-5" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const quantity = Math.floor(Number(String(f.get("quantity")).replace(/[,\s]/g, "")));
      const target = Number(String(f.get("target") ?? "").replace(/[,\s]/g, ""));
      if (!Number.isFinite(quantity) || quantity < 1) { toast.error(t.errors.checkFields); return; }
      start(async () => {
        const res = await requestWholesalePrice({ productId, quantity, targetPrice: target > 0 ? target : null, message: String(f.get("message") ?? "") });
        if (res.ok) { toast.success(res.message ?? r.sent); setOpen(false); } else toast.error(res.error);
      });
    }}>
      <p className="font-medium">{r.title}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={r.quantity} htmlFor="pr-qty"><Input id="pr-qty" name="quantity" inputMode="numeric" required defaultValue={suggestedQty} /></Field>
        <Field label={r.targetPrice} htmlFor="pr-target" optional><Input id="pr-target" name="target" inputMode="decimal" /></Field>
      </div>
      <Field label={r.message} htmlFor="pr-msg" optional><Textarea id="pr-msg" name="message" maxLength={1000} rows={3} /></Field>
      <Button type="submit" size="sm" loading={pending} disabled={pending}>{r.send}</Button>
    </form>
  );
}
