"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CreditCard, Loader2, Lock, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { getBalanceStatus, startBalancePayment } from "@/actions/balance";
import { isTzMobile } from "@/lib/validation";
import { cn, formatPrice } from "@/lib/utils";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/config";

/** Mobile money or card payment for an order's balance (same flow as checkout's payment step). */
export function BalancePayForm({ orderNumber, token, amount, defaultPhone }: { orderNumber: string; token: string; amount: number; defaultPhone: string }) {
  const { t } = useI18n();
  const c = t.checkout;
  const router = useRouter();
  const [kind, setKind] = useState<"mobile" | "card">("mobile");
  const [phone, setPhone] = useState(defaultPhone);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [busy, start] = useTransition();
  const attempt = useRef(0);

  const pay = () => {
    if (!isTzMobile(phone)) { setError(c.errors.mobile); return; }
    setError(null);
    setTimedOut(false);
    start(async () => {
      attempt.current += 1;
      const attemptId = `${Date.now().toString(36)}${attempt.current}`.slice(-10);
      const res = await startBalancePayment({ orderNumber, token, kind, phone, attemptId }).catch(() => ({ ok: false as const, error: c.errors.generic }));
      if (!res.ok) { setError(res.error); return; }
      if (kind === "card") {
        if (res.data?.paymentUrl) window.location.assign(res.data.paymentUrl);
        else setError(c.errors.generic);
        return;
      }
      setWaiting(true);
    });
  };

  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const status = await getBalanceStatus(orderNumber, token).catch(() => "pending" as const);
      if (stopped) return;
      if (status === "paid") { router.refresh(); return; }
      if (status === "failed") { setWaiting(false); setError(c.payment.retry); return; }
      if (Date.now() - started > 120_000) { setWaiting(false); setTimedOut(true); return; }
      timer = setTimeout(tick, 3000);
    };
    timer = setTimeout(tick, 3000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [waiting, orderNumber, token, router, c.payment.retry]);

  return (
    <div className="mt-6">
      <div className="mb-5 grid grid-cols-2 rounded-full bg-surface-2 p-1 text-sm font-medium" role="tablist">
        {(["mobile", "card"] as const).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
            className={cn("flex items-center justify-center gap-2 rounded-full py-2.5 transition-all", kind === k ? "bg-surface shadow-sm" : "text-muted")}>
            {k === "mobile" ? <Smartphone className="h-4 w-4" /> : <CreditCard className="h-4 w-4" />}
            {k === "mobile" ? c.mobileMoney : c.card}
          </button>
        ))}
      </div>
      <Field label={kind === "mobile" ? c.mobileNumber : c.phone} htmlFor="balance-phone" hint={kind === "mobile" ? c.mobileHint : c.payment.cardNote}>
        <Input id="balance-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      {error && <p className="mt-4 rounded-xl bg-sale-soft px-4 py-3 text-sm text-sale" role="alert">{error}</p>}
      {waiting && (
        <div className="mt-4 flex items-start gap-3 rounded-xl bg-accent-soft px-4 py-4 text-sm text-accent" role="status">
          <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
          <div><p className="font-semibold">{c.payment.waitingTitle}</p><p className="mt-1">{fmt(c.payment.waitingBody, { phone })}</p></div>
        </div>
      )}
      {timedOut && <p className="mt-4 rounded-xl bg-surface-2 px-4 py-3 text-sm" role="status">{c.payment.timeout}</p>}
      <Button size="lg" className="mt-6 h-14 w-full text-base" onClick={pay} loading={busy || waiting} disabled={busy || waiting}>
        <Lock className="h-4 w-4" /> {fmt(t.deposit.payNow, { amount: formatPrice(amount) })}
      </Button>
    </div>
  );
}
