"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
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

function useCountdown() {
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);
  return [wait, setWait] as const;
}

function PasswordInput({ id, value, onChange, autoComplete }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string }) {
  const { t } = useI18n();
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? "text" : "password"} autoComplete={autoComplete} required value={value} onChange={(e) => onChange(e.target.value)} className="pr-12" />
      <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-surface-2" aria-label={show ? t.auth.hidePassword : t.auth.showPassword}>
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

function CodeStep({ phone, onVerify, onResend, onBack, loading, error, wait, submitLabel }: {
  phone: string; onVerify: (code: string) => void; onResend: () => void; onBack: () => void; loading: boolean; error: string | null; wait: number; submitLabel: string;
}) {
  const { t } = useI18n();
  const a = t.auth;
  const [code, setCode] = useState("");
  return (
    <form onSubmit={(e) => { e.preventDefault(); onVerify(code.trim()); }} className="space-y-4">
      <p className="text-sm text-muted">{fmt(a.codeSent, { phone })}</p>
      <Field label={a.code} htmlFor="auth-code">
        <Input id="auth-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="text-center text-2xl tracking-[0.5em]" />
      </Field>
      {error && <p className="rounded-xl bg-sale-soft px-4 py-3 text-sm text-sale" role="alert">{error}</p>}
      <Button type="submit" size="lg" className="w-full" loading={loading} disabled={code.length !== 6}>{submitLabel}</Button>
      <div className="flex justify-between text-sm">
        <button type="button" className="text-muted underline-offset-4 hover:underline" onClick={onBack}>{a.changeNumber}</button>
        {wait > 0 ? <span className="text-subtle">{fmt(a.resendIn, { s: wait })}</span>
          : <button type="button" className="font-medium underline underline-offset-4" onClick={onResend}>{a.resend}</button>}
      </div>
    </form>
  );
}

/**
 * Phone accounts: sign up with phone + password and confirm the number with an SMS code; sign in with phone +
 * password (no SMS). Codes are sent by Supabase through our Send SMS hook (Acyrx Notify).
 */
export function PhoneAuth({ mode, next, name }: { mode: "login" | "signup"; next: string; name?: string }) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const a = t.auth;
  const supabase = createClient();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"form" | "code">("form");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [wait, setWait] = useCountdown();
  const turnstile = useRef<TurnstileHandle>(null);
  const done = () => { router.push(next); router.refresh(); };

  async function submit() {
    if (!isTzMobile(phone)) { setError(a.phoneErrors.phone); return; }
    if (mode === "signup" && password.length < 8) { setError(a.errors.short); return; }
    setError(null);
    setLoading(true);
    try {
      if (mode === "login") {
        const { error: e } = await supabase.auth.signInWithPassword({ phone: toE164(phone), password, options: { captchaToken: captcha ?? undefined } });
        if (e) { setError(/invalid login/i.test(e.message) ? a.noPasswordYet : /rate|too many/i.test(e.message) ? a.errors.rate : /captcha/i.test(e.message) ? a.errors.captcha : e.message); return; }
        done();
      } else {
        const { data, error: e } = await supabase.auth.signUp({ phone: toE164(phone), password, options: { captchaToken: captcha ?? undefined, data: { ...(name?.trim() ? { full_name: name.trim() } : {}), locale } } });
        if (e) { setError(/already registered|already exists/i.test(e.message) ? a.phoneExists : /rate|too many|seconds/i.test(e.message) ? a.errors.rate : /captcha/i.test(e.message) ? a.errors.captcha : a.phoneErrors.send); return; }
        // Phone confirmation on (Supabase setting): a code was texted. Off: signed in already.
        if (data.session) { done(); return; }
        setStep("code");
        setWait(45);
      }
    } finally {
      setLoading(false);
      turnstile.current?.reset();
    }
  }

  async function verify(code: string) {
    setLoading(true);
    setError(null);
    const { error: e } = await supabase.auth.verifyOtp({ phone: toE164(phone), token: code, type: "sms" });
    setLoading(false);
    if (e) { setError(a.phoneErrors.code); return; }
    done();
  }

  async function resend() {
    const { error: e } = await supabase.auth.resend({ type: "sms", phone: toE164(phone) });
    if (e) setError(/rate|too many|seconds/i.test(e.message) ? a.errors.rate : a.phoneErrors.send);
    else setWait(45);
  }

  if (step === "code") {
    return (
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">{a.confirmPhoneTitle}</h2>
        <CodeStep phone={phone} onVerify={verify} onResend={resend} onBack={() => { setStep("form"); setError(null); }} loading={loading} error={error} wait={wait} submitLabel={a.verify} />
      </div>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-4">
      <Field label={a.phoneNumber} htmlFor="auth-phone" hint={mode === "signup" ? a.phoneHint : undefined}>
        <Input id="auth-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" required value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      <Field label={a.password} htmlFor="auth-phone-password" hint={mode === "signup" ? a.passwordHint : undefined}>
        <PasswordInput id="auth-phone-password" value={password} onChange={setPassword} autoComplete={mode === "login" ? "current-password" : "new-password"} />
      </Field>
      {mode === "login" && <div className="text-right"><Link href="/forgot-password?by=phone" className="text-sm text-muted underline-offset-4 hover:text-foreground hover:underline">{a.forgot}</Link></div>}
      <Turnstile ref={turnstile} onToken={setCaptcha} />
      {error && <p className="rounded-xl bg-sale-soft px-4 py-3 text-sm text-sale" role="alert">{error}</p>}
      <Button type="submit" size="lg" className="w-full" loading={loading} disabled={Boolean(TURNSTILE_SITE_KEY) && !captcha}>{mode === "login" ? a.signIn : a.createAccount}</Button>
    </form>
  );
}

/** Forgot password for phone accounts: SMS code (sign-in code for an existing account only), then a new password. */
export function PhoneReset() {
  const router = useRouter();
  const { t } = useI18n();
  const a = t.auth;
  const supabase = createClient();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"phone" | "code" | "password">("phone");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [wait, setWait] = useCountdown();
  const turnstile = useRef<TurnstileHandle>(null);

  async function send() {
    if (!isTzMobile(phone)) { setError(a.phoneErrors.phone); return; }
    setError(null);
    setLoading(true);
    // shouldCreateUser: false — only existing accounts get a code. The answer is the same either way.
    const { error: e } = await supabase.auth.signInWithOtp({ phone: toE164(phone), options: { shouldCreateUser: false, captchaToken: captcha ?? undefined } });
    setLoading(false);
    turnstile.current?.reset();
    if (e && /rate|too many|seconds/i.test(e.message)) { setError(a.errors.rate); return; }
    if (e && /captcha/i.test(e.message)) { setError(a.errors.captcha); return; }
    setStep("code");
    setWait(45);
  }

  async function verify(code: string) {
    setLoading(true);
    setError(null);
    const { error: e } = await supabase.auth.verifyOtp({ phone: toE164(phone), token: code, type: "sms" });
    setLoading(false);
    if (e) { setError(a.phoneErrors.code); return; }
    setStep("password");
  }

  async function save() {
    if (password.length < 8) { setError(a.errors.short); return; }
    setLoading(true);
    setError(null);
    const { error: e } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (e) { setError(e.message); return; }
    router.push("/account");
    router.refresh();
  }

  if (step === "code") {
    return <CodeStep phone={phone} onVerify={verify} onResend={() => { setStep("phone"); }} onBack={() => { setStep("phone"); setError(null); }} loading={loading} error={error} wait={wait} submitLabel={a.verify} />;
  }
  if (step === "password") {
    return (
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-4">
        <Field label={a.newPassword} htmlFor="new-password" hint={a.passwordHint}>
          <PasswordInput id="new-password" value={password} onChange={setPassword} autoComplete="new-password" />
        </Field>
        {error && <p className="rounded-xl bg-sale-soft px-4 py-3 text-sm text-sale" role="alert">{error}</p>}
        <Button type="submit" size="lg" className="w-full" loading={loading}>{a.savePassword}</Button>
      </form>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="space-y-4">
      <Field label={a.phoneNumber} htmlFor="reset-phone">
        <Input id="reset-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" required value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      <Turnstile ref={turnstile} onToken={setCaptcha} />
      {error && <p className="rounded-xl bg-sale-soft px-4 py-3 text-sm text-sale" role="alert">{error}</p>}
      <Button type="submit" size="lg" className="w-full" loading={loading} disabled={Boolean(TURNSTILE_SITE_KEY) && !captcha}>{a.sendCode}</Button>
    </form>
  );
}
