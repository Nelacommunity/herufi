"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Turnstile, TURNSTILE_SITE_KEY, type TurnstileHandle } from "@/components/auth/turnstile";
import { isTzMobile } from "@/lib/validation";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/config";

/** 0754 123 456 → +255754123456 (Supabase stores phones in E.164). */
export function toE164(raw: string) {
  const d = raw.replace(/\D/g, "");
  const local = d.startsWith("255") ? d.slice(3) : d.replace(/^0/, "");
  return `+255${local}`;
}

/**
 * Sign in or sign up with a phone number: Supabase sends a 6-digit code by SMS (delivered by our Send SMS hook
 * through Acyrx Notify), the customer types it, and they're signed in. New numbers create an account.
 */
export function PhoneAuth({ next, name }: { next: string; name?: string }) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const a = t.auth;
  const supabase = createClient();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const turnstile = useRef<TurnstileHandle>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  async function send() {
    if (!isTzMobile(phone)) { setError(a.phoneErrors.phone); return; }
    setError(null);
    setLoading(true);
    const { error: e } = await supabase.auth.signInWithOtp({
      phone: toE164(phone),
      options: { shouldCreateUser: true, captchaToken: captcha ?? undefined, data: { ...(name?.trim() ? { full_name: name.trim() } : {}), locale } },
    });
    setLoading(false);
    turnstile.current?.reset();
    if (e) { setError(/rate|too many|seconds/i.test(e.message) ? a.errors.rate : /captcha/i.test(e.message) ? a.errors.captcha : a.phoneErrors.send); return; }
    setStep("code");
    setWait(45);
  }

  async function verify() {
    if (!/^\d{6}$/.test(code.trim())) { setError(a.phoneErrors.code); return; }
    setError(null);
    setLoading(true);
    const { error: e } = await supabase.auth.verifyOtp({ phone: toE164(phone), token: code.trim(), type: "sms" });
    setLoading(false);
    if (e) { setError(a.phoneErrors.code); return; }
    router.push(next);
    router.refresh();
  }

  return step === "phone" ? (
    <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="space-y-4">
      <Field label={a.phoneNumber} htmlFor="auth-phone" hint={a.phoneHint}>
        <Input id="auth-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" required value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      <Turnstile ref={turnstile} onToken={setCaptcha} />
      {error && <p className="rounded-xl bg-sale-soft px-4 py-3 text-sm text-sale" role="alert">{error}</p>}
      <Button type="submit" size="lg" className="w-full" loading={loading} disabled={Boolean(TURNSTILE_SITE_KEY) && !captcha}>{a.sendCode}</Button>
    </form>
  ) : (
    <form onSubmit={(e) => { e.preventDefault(); void verify(); }} className="space-y-4">
      <p className="text-sm text-muted">{fmt(a.codeSent, { phone })}</p>
      <Field label={a.code} htmlFor="auth-code">
        <Input id="auth-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="text-center text-2xl tracking-[0.5em]" />
      </Field>
      {error && <p className="rounded-xl bg-sale-soft px-4 py-3 text-sm text-sale" role="alert">{error}</p>}
      <Button type="submit" size="lg" className="w-full" loading={loading}>{a.verify}</Button>
      <div className="flex justify-between text-sm">
        <button type="button" className="text-muted underline-offset-4 hover:underline" onClick={() => { setStep("phone"); setCode(""); setError(null); }}>{a.changeNumber}</button>
        {wait > 0 ? <span className="text-subtle">{fmt(a.resendIn, { s: wait })}</span>
          : <button type="button" className="font-medium underline underline-offset-4" onClick={() => { setStep("phone"); setCode(""); }}>{a.resend}</button>}
      </div>
    </form>
  );
}
