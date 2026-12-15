"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FileText } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { createQuotation } from "@/actions/documents";
import { useStore } from "@/providers/store-provider";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/config";
import type { DeliveryMethod } from "@/lib/types";

/** Turns the bag into a priced quotation PDF (signed-in shoppers), saved under Account → Quotations. */
export function GetQuoteButton({ delivery, coupon, disabled }: { delivery: DeliveryMethod; coupon: string; disabled?: boolean }) {
  const { user, activeLines } = useStore();
  const { t } = useI18n();
  const d = t.documents;
  const router = useRouter();
  const [pending, start] = useTransition();

  if (!user) {
    return (
      <Link href="/login?next=/cart" className={buttonVariants({ variant: "secondary", size: "lg", className: "h-12 w-full" })}>
        <FileText className="h-4 w-4" /> {d.signInForQuote}
      </Link>
    );
  }

  const create = () => start(async () => {
    const res = await createQuotation({
      items: activeLines.map((l) => ({ product_id: l.productId, variant_id: l.variantId, quantity: l.quantity })),
      delivery,
      coupon: coupon || undefined,
    });
    if (!res.ok) { toast.error(res.error); return; }
    const number = res.data!.quoteNumber;
    toast.success(fmt(d.quoteCreated, { number }), { description: d.quoteCreatedDesc });
    router.push(`/account/quotations?new=${encodeURIComponent(number)}`);
  });

  return (
    <div>
      <Button variant="secondary" size="lg" className="h-12 w-full" onClick={create} loading={pending} disabled={disabled || pending}>
        <FileText className="h-4 w-4" /> {pending ? d.creating : d.getQuote}
      </Button>
      <p className="mt-2 text-center text-xs text-muted">{d.getQuoteHint}</p>
    </div>
  );
}
