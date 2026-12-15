"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { claimReferral } from "@/actions/growth";
import { useStore } from "@/providers/store-provider";
import { REFERRAL_COOKIE } from "@/lib/referrals";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/config";
import { formatPrice } from "@/lib/utils";

const hasCookie = () => typeof document !== "undefined" && document.cookie.split("; ").some((c) => c.startsWith(`${REFERRAL_COOKIE}=`));

/**
 * Visitors who arrived with a friend's link (?ref=CODE, remembered in a cookie by the proxy): invite them
 * to sign up, and once they're signed in, claim the code and show their welcome discount code.
 */
export function ReferralClaim() {
  const { user, authReady } = useStore();
  const { t } = useI18n();
  const r = t.referrals;
  const router = useRouter();
  const done = useRef(false);

  useEffect(() => {
    if (!authReady || done.current || !hasCookie()) return;
    if (!user) {
      if (sessionStorage.getItem("herufi:invited")) return;
      sessionStorage.setItem("herufi:invited", "1");
      toast(r.invitedTitle, { description: r.invitedBody, duration: 10000, action: { label: t.auth.createAccount, onClick: () => router.push("/signup") } });
      return;
    }
    done.current = true;
    claimReferral().then((res) => {
      if (res && res.status === "claimed" && "code" in res) {
        const value = res.type === "percentage" ? `${res.value}%` : formatPrice(res.value);
        toast.success(r.welcomeTitle, { description: fmt(r.welcomeBody, { code: res.code, value }), duration: 15000 });
      }
    }).catch(() => {});
  }, [authReady, user, r, t.auth.createAccount, router]);

  return null;
}
