"use client";

import { useRef, useState } from "react";
import { Turnstile, TURNSTILE_SITE_KEY, type TurnstileHandle } from "@/components/auth/turnstile";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MailCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/config";
import { PHONE_AUTH_ENABLED } from "@/lib/env";
import { PhoneReset } from "@/components/auth/phone-auth";

export function ForgotPasswordForm({ by = "email" }: { by?: "email" | "phone" }) {
  const [method, setMethod] = useState<"email" | "phone">(PHONE_AUTH_ENABLED ? by : "email");
  const [captcha, setCaptcha] = useState<string | null>(null);
  const turnstile = useRef<TurnstileHandle>(null);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t } = useI18n();
  const a = t.auth;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const { error } = await createClient().auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
      captchaToken: captcha ?? undefined,
    });
    setLoading(false);
    turnstile.current?.reset();
    // Always show the same confirmation so the form can't be used to discover accounts.
    if (error && /rate limit/i.test(error.message)) setError(a.errors.rate);
    else setSent(true);
  }

  if (sent) {
    return (
      <div className="text-center">
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-accent-soft text-accent"><MailCheck className="h-7 w-7" /></div>
        <h1 className="mt-6 text-3xl font-semibold tracking-tight">{a.checkEmail}</h1>
        <p className="mt-3 text-muted">{fmt(a.ifExists, { email })}</p>
        <Link href="/login" className="mt-8 inline-block text-sm font-medium underline underline-offset-4">{a.backToSignIn}</Link>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-4xl font-semibold tracking-tight">{a.forgotTitle}</h1>
      <p className="mt-2 text-muted">{a.forgotDesc}</p>
      {PHONE_AUTH_ENABLED && (
        <div className="mt-8 grid grid-cols-2 rounded-full bg-surface-2 p-1 text-sm font-medium" role="tablist">
          {(["email", "phone"] as const).map((m) => (
            <button key={m} role="tab" aria-selected={method === m} onClick={() => { setMethod(m); setError(null); }} className={`rounded-full py-2 transition-all ${method === m ? "bg-surface shadow-sm" : "text-muted"}`}>
              {m === "email" ? a.email : a.resetByPhone}
            </button>
          ))}
        </div>
      )}
      {method === "phone" ? <div className="mt-6"><PhoneReset /></div> : (
      <form onSubmit={onSubmit} className={`${PHONE_AUTH_ENABLED ? "mt-6" : "mt-8"} space-y-4`}>
        <Field label={a.email} htmlFor="email"><Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Turnstile ref={turnstile} onToken={setCaptcha} />
        {error && <p className="rounded-xl bg-sale-soft px-4 py-3 text-sm text-sale">{error}</p>}
        <Button type="submit" size="lg" className="w-full" loading={loading} disabled={Boolean(TURNSTILE_SITE_KEY) && !captcha}>{a.sendLink}</Button>
      </form>
      )}
      <p className="mt-8 text-center text-sm text-muted">{a.remembered} <Link href="/login" className="font-medium text-foreground underline underline-offset-4">{a.signIn}</Link></p>
    </div>
  );
}

export function ResetPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t } = useI18n();
  const a = t.auth;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setError(a.errors.short);
    if (password !== confirm) return setError(a.errors.mismatch);
    setLoading(true);
    const { error } = await createClient().auth.updateUser({ password });
    setLoading(false);
    if (error) return setError(/session/i.test(error.message) ? a.errors.expired : error.message);
    router.push("/account?password=updated");
    router.refresh();
  }

  return (
    <div>
      <h1 className="text-4xl font-semibold tracking-tight">{a.resetTitle}</h1>
      <p className="mt-2 text-muted">{a.resetDesc}</p>
      <form onSubmit={onSubmit} className="mt-8 space-y-4">
        <Field label={a.newPassword} htmlFor="password"><Input id="password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Field label={a.confirmPassword} htmlFor="confirm"><Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
        {error && <p className="rounded-xl bg-sale-soft px-4 py-3 text-sm text-sale" role="alert">{error}</p>}
        <Button type="submit" size="lg" className="w-full" loading={loading}>{a.updatePassword}</Button>
      </form>
    </div>
  );
}
