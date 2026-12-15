"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { answerPriceRequest } from "@/actions/admin";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";

export function PriceRequestReply({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const submit = (form: HTMLFormElement, status: "answered" | "closed") => {
    const f = new FormData(form);
    const price = Number(String(f.get("price") ?? "").replace(/[,\s]/g, ""));
    start(async () => {
      const res = await answerPriceRequest({ id, offeredPrice: price > 0 ? price : null, reply: String(f.get("reply") ?? ""), status });
      if (res.ok) { toast.success(res.message ?? "Saved"); router.refresh(); } else toast.error(res.error);
    });
  };
  return (
    <form className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-[200px_1fr]" onSubmit={(e) => { e.preventDefault(); submit(e.currentTarget, "answered"); }}>
      <Field label="Your price per unit (TSh)" htmlFor={`price-${id}`} optional><Input id={`price-${id}`} name="price" inputMode="decimal" /></Field>
      <Field label="Reply" htmlFor={`reply-${id}`} optional><Textarea id={`reply-${id}`} name="reply" rows={2} maxLength={2000} placeholder="e.g. We can do this price for orders paid by the 20th; delivery in 5 weeks." /></Field>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" size="sm" loading={pending} disabled={pending}>Send reply</Button>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={(e) => submit(e.currentTarget.form!, "closed")}>Close without reply</Button>
      </div>
    </form>
  );
}
