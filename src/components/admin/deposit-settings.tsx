"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { saveDepositSettings } from "@/actions/admin";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input } from "@/components/ui/input";
import type { DepositSettings } from "@/lib/deposits";

/** Deposit payments (payment_settings, one row). */
export function DepositSettingsForm({ settings, canEdit }: { settings: DepositSettings; canEdit: boolean }) {
  const [state, action, pending] = useActionState(saveDepositSettings, null);
  useEffect(() => {
    if (state?.ok) toast.success(state.message);
    else if (state && !state.ok) toast.error(state.error);
  }, [state]);
  const s = settings;
  return (
    <form action={action} className="mt-8 rounded-2xl border border-border bg-surface p-5 sm:p-6">
      <h2 className="font-semibold">Deposit payments</h2>
      <p className="mt-1 text-sm text-muted">
        On orders above the minimum, shoppers can pay a deposit at checkout and the balance when the order reaches Tanzania.
        When an order arrives, open it and click <strong>Request balance</strong>: the customer is emailed a pay link and has the
        grace period to pay. An order can&apos;t be marked delivered until the balance is paid. Unpaid balances get a reminder
        3 days before the deadline; after it, the order is cancelled and the deposit kept.
      </p>
      <fieldset disabled={!canEdit || pending} className="mt-5 grid gap-4 sm:grid-cols-3">
        <Checkbox name="deposit_enabled" defaultChecked={s.deposit_enabled} label="Offer deposit payments at checkout" className="sm:col-span-3" />
        <Field label="Deposit (% of order total)" htmlFor="deposit_percent" hint="10 to 90"><Input id="deposit_percent" name="deposit_percent" inputMode="numeric" defaultValue={s.deposit_percent} /></Field>
        <Field label="Minimum order total (TSh)" htmlFor="deposit_min_total" hint="Smaller orders are paid in full"><Input id="deposit_min_total" name="deposit_min_total" inputMode="decimal" defaultValue={s.deposit_min_total} /></Field>
        <Field label="Days to pay the balance" htmlFor="balance_grace_days" hint="After you request it (3 to 60)"><Input id="balance_grace_days" name="balance_grace_days" inputMode="numeric" defaultValue={s.balance_grace_days} /></Field>
      </fieldset>
      {canEdit && <Button type="submit" className="mt-5" disabled={pending}>{pending ? "Saving…" : "Save deposit settings"}</Button>}
    </form>
  );
}
