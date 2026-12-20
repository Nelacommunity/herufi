"use client";

import { useState } from "react";
import { Smartphone } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toE164 } from "@/components/auth/phone-auth";
import { isTzMobile } from "@/lib/validation";
import { useI18n } from "@/i18n/client";

/**
 * Lets a customer who signed up with email also sign in with their phone: Supabase texts a code to the number
 * (phone change), and once confirmed the number belongs to this same account, so no second account is made.
 */
export function PhoneLoginLink({ current }: { current: string | null }) {
  const { locale } = useI18n();
  const sw = locale === "sw";
  const supabase = createClient();
  const [linked, setLinked] = useState(current);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"idle" | "code">("idle");
  const [busy, setBusy] = useState(false);
  const L = sw
    ? { title: "Ingia kwa namba ya simu", desc: "Unganisha namba yako ili uingie kwa msimbo wa SMS kwenye akaunti hii hii.", linked: "Imeunganishwa:", send: "Tuma msimbo", code: "Msimbo wa tarakimu 6", verify: "Thibitisha", done: "Namba imeunganishwa. Sasa unaweza kuingia kwa simu.", badPhone: "Weka namba ya simu ya Tanzania.", badCode: "Msimbo si sahihi au umeisha muda.", failed: "Hatukuweza kutuma msimbo. Namba hii inaweza kuwa tayari ina akaunti.", change: "Badilisha namba" }
    : { title: "Sign in with your phone", desc: "Link your number to sign in with an SMS code to this same account.", linked: "Linked:", send: "Send code", code: "6-digit code", verify: "Verify", done: "Number linked. You can now sign in with your phone.", badPhone: "Enter a Tanzanian mobile number.", badCode: "That code is wrong or has expired.", failed: "We couldn't send the code. This number may already have its own account.", change: "Change number" };

  const send = async () => {
    if (!isTzMobile(phone)) { toast.error(L.badPhone); return; }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ phone: toE164(phone) });
    setBusy(false);
    if (error) { toast.error(L.failed); return; }
    setStep("code");
  };
  const verify = async () => {
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ phone: toE164(phone), token: code.trim(), type: "phone_change" });
    setBusy(false);
    if (error) { toast.error(L.badCode); return; }
    setLinked(toE164(phone));
    setStep("idle"); setPhone(""); setCode("");
    toast.success(L.done);
  };

  return (
    <section className="rounded-2xl border border-border p-5">
      <h3 className="flex items-center gap-2 font-semibold"><Smartphone className="h-4 w-4" /> {L.title}</h3>
      <p className="mt-1 text-sm text-muted">{L.desc}</p>
      {linked && step === "idle" && <p className="mt-3 text-sm"><span className="text-muted">{L.linked}</span> <span className="font-medium">{linked.replace(/^\+?255/, "0")}</span></p>}
      {step === "idle" ? (
        <div className="mt-3 flex gap-2">
          <Input type="tel" inputMode="tel" placeholder="07XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Phone" />
          <Button onClick={send} loading={busy}>{linked ? L.change : L.send}</Button>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <Input inputMode="numeric" maxLength={6} placeholder={L.code} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label={L.code} />
          <Button onClick={verify} loading={busy} disabled={code.length !== 6}>{L.verify}</Button>
        </div>
      )}
    </section>
  );
}
