"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { applyWholesale } from "@/actions/wholesale";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { useI18n } from "@/i18n/client";

export function WholesaleApplyForm({ initial }: { initial: { businessName: string; businessType: string; tin: string; message: string } }) {
  const { t } = useI18n();
  const w = t.wholesale;
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [pending, start] = useTransition();
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.businessName.trim().length < 2) return void toast.error(w.nameRequired);
    start(async () => {
      const res = await applyWholesale(form);
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.message);
      router.push("/wholesale");
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <Field label={w.businessName} htmlFor="business-name">
        <Input id="business-name" required maxLength={120} autoComplete="organization" value={form.businessName} onChange={set("businessName")} />
      </Field>
      <Field label={w.businessType} htmlFor="business-type" hint={w.businessTypeHint} optional>
        <Input id="business-type" maxLength={60} value={form.businessType} onChange={set("businessType")} />
      </Field>
      <Field label={w.tin} htmlFor="tin" hint={w.tinHint} optional>
        <Input id="tin" maxLength={40} inputMode="numeric" value={form.tin} onChange={set("tin")} />
      </Field>
      <Field label={w.message} htmlFor="message" hint={w.messageHint} optional>
        <Textarea id="message" rows={4} maxLength={1000} value={form.message} onChange={set("message")} />
      </Field>
      <Button type="submit" size="lg" loading={pending}>{w.submit}</Button>
    </form>
  );
}
