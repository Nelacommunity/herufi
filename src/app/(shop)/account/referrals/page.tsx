import { redirect } from "next/navigation";
import { Gift, Users } from "lucide-react";
import { ReferralShare } from "@/components/referrals/referral-share";
import { getI18n } from "@/i18n/server";
import { fmt } from "@/i18n/config";
import { getUser } from "@/lib/auth";
import { SITE_URL } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import type { MyReferral } from "@/lib/referrals";
import { cn, formatDate, formatPrice } from "@/lib/utils";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.referrals.title };
}

export default async function ReferralsPage() {
  const user = await getUser();
  if (!user) redirect("/login?next=/account/referrals");
  const [{ t, locale }, supabase] = await Promise.all([getI18n(), createClient()]);
  const r = t.referrals;
  const { data, error } = await supabase.rpc("my_referral");
  if (error || !data) return <p className="text-muted">{t.errors.generic}</p>;
  const me = data as MyReferral;
  const amount = (type: string, value: number) => (type === "percentage" ? `${Number(value)}%` : formatPrice(value));
  const friend = amount(me.friend_type, me.friend_value);
  const link = `${SITE_URL}/?ref=${me.code}`;

  return (
    <div>
      <h2 className="text-2xl font-semibold tracking-tight">{r.title}</h2>
      {me.enabled ? (
        <>
          <p className="mt-2 text-muted">{fmt(r.intro, { friend, reward: amount(me.reward_type, me.reward_value) })}</p>
          <p className="mt-1 text-sm text-muted">{fmt(r.minOrder, { amount: formatPrice(me.min_subtotal), days: me.coupon_days })}</p>
        </>
      ) : <p className="mt-2 rounded-xl bg-surface-2 px-4 py-3 text-sm text-muted">{r.paused}</p>}

      <ReferralShare link={link} shareText={fmt(r.shareText, { friend })} className="mt-6" />

      <div className="mt-6 grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-surface-2 p-5"><Users className="h-5 w-5" /><p className="mt-3 text-2xl font-semibold tabular-nums">{me.joined}</p><p className="text-sm text-muted">{r.joined}</p></div>
        <div className="rounded-2xl bg-surface-2 p-5"><Gift className="h-5 w-5" /><p className="mt-3 text-2xl font-semibold tabular-nums">{me.rewarded}</p><p className="text-sm text-muted">{r.rewarded}</p></div>
      </div>

      <h3 className="mt-8 font-semibold">{r.yourRewards}</h3>
      {me.rewards.length ? (
        <ul className="mt-3 divide-y divide-border rounded-2xl border border-border">
          {me.rewards.map((c) => (
            <li key={c.code} className={cn("flex items-center justify-between gap-4 p-4", c.used && "opacity-60")}>
              <div>
                <p className="font-mono text-base font-semibold tracking-wider">{c.code}</p>
                <p className="text-sm text-muted">{fmt(r.off, { value: amount(c.type, c.value) })}{c.expires_at && !c.used ? ` · ${fmt(r.expires, { date: formatDate(c.expires_at, "short", locale) })}` : ""}</p>
              </div>
              {c.used && <span className="text-sm text-muted">{r.used}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-muted">{r.noRewards}</p>}
    </div>
  );
}
