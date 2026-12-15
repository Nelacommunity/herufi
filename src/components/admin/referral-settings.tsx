"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { saveReferralSettings } from "@/actions/admin";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";

export type ReferralSettings = {
  referral_enabled: boolean; referral_friend_type: "percentage" | "fixed"; referral_friend_value: number;
  referral_reward_type: "percentage" | "fixed"; referral_reward_value: number; referral_min_subtotal: number; referral_coupon_days: number;
};

/** Invite-a-friend programme (engagement_settings, 0029). */
export function ReferralSettingsForm({ settings, canEdit }: { settings: ReferralSettings; canEdit: boolean }) {
  const [state, action, pending] = useActionState(saveReferralSettings, null);
  useEffect(() => {
    if (state?.ok) toast.success(state.message);
    else if (state && !state.ok) toast.error(state.error);
  }, [state]);
  const s = settings;
  return (
    <form action={action} className="mt-8 rounded-2xl border border-border bg-surface p-5 sm:p-6">
      <h2 className="font-semibold">Invite friends</h2>
      <p className="mt-1 text-sm text-muted">
        Every customer gets a share link (Account → Invite friends). A new customer who signs up through it gets a personal welcome code;
        when their first order is paid, the person who invited them gets a personal reward code by email. Each code works once.
      </p>
      <fieldset disabled={!canEdit || pending} className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Checkbox name="referral_enabled" defaultChecked={s.referral_enabled} label="Invite programme on" className="sm:col-span-2 lg:col-span-4" />
        <Field label="Friend gets" htmlFor="referral_friend_type">
          <Select id="referral_friend_type" name="referral_friend_type" defaultValue={s.referral_friend_type}>
            <option value="percentage">Percent off</option>
            <option value="fixed">Amount off (TSh)</option>
          </Select>
        </Field>
        <Field label="Friend's discount" htmlFor="referral_friend_value"><Input id="referral_friend_value" name="referral_friend_value" inputMode="decimal" defaultValue={s.referral_friend_value} /></Field>
        <Field label="Inviter gets" htmlFor="referral_reward_type">
          <Select id="referral_reward_type" name="referral_reward_type" defaultValue={s.referral_reward_type}>
            <option value="fixed">Amount off (TSh)</option>
            <option value="percentage">Percent off</option>
          </Select>
        </Field>
        <Field label="Inviter's reward" htmlFor="referral_reward_value"><Input id="referral_reward_value" name="referral_reward_value" inputMode="decimal" defaultValue={s.referral_reward_value} /></Field>
        <Field label="Minimum order (TSh)" htmlFor="referral_min_subtotal"><Input id="referral_min_subtotal" name="referral_min_subtotal" inputMode="decimal" defaultValue={s.referral_min_subtotal} /></Field>
        <Field label="Codes valid for (days)" htmlFor="referral_coupon_days"><Input id="referral_coupon_days" name="referral_coupon_days" inputMode="numeric" defaultValue={s.referral_coupon_days} /></Field>
      </fieldset>
      {canEdit && <Button type="submit" className="mt-5" disabled={pending}>{pending ? "Saving…" : "Save invite programme"}</Button>}
    </form>
  );
}
