"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Mail, MessageSquare, Send } from "lucide-react";
import { sendCampaign, sendCampaignTest } from "@/actions/marketing";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Textarea } from "@/components/ui/input";

const SMS_FOOTER_LEN = 26; // "\nSTOP: herufi.shop/stop"

/** SMS segments: 160 characters (153 per part when longer); non-Latin text uses 70/67. */
function segments(text: string) {
  const unicode = /[^\x00-\x7F]/.test(text);
  const len = text.length;
  if (!len) return 0;
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return len <= single ? 1 : Math.ceil(len / multi);
}

export function CampaignComposer({ reach, smsReady, emailReady }: { reach: { phones: number; emails: number }; smsReady: boolean; emailReady: boolean }) {
  const router = useRouter();
  const [useSms, setUseSms] = useState(smsReady);
  const [useEmail, setUseEmail] = useState(emailReady);
  const [sms, setSms] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [ctaLabel, setCtaLabel] = useState("Shop now");
  const [ctaUrl, setCtaUrl] = useState("https://www.herufi.shop/products?deals=1");
  const [testing, startTest] = useTransition();
  const [sending, startSend] = useTransition();
  const input = { sms: useSms ? sms : undefined, subject: useEmail ? subject : undefined, body: useEmail ? body : undefined, ctaLabel: useEmail ? ctaLabel : undefined, ctaUrl: useEmail ? ctaUrl : undefined };
  const smsLen = sms.length + SMS_FOOTER_LEN;
  const parts = segments(sms + "x".repeat(SMS_FOOTER_LEN));
  const ready = (useSms && sms.trim()) || (useEmail && subject.trim() && body.trim());

  const send = () => {
    const who = [useSms && sms.trim() ? `${reach.phones} phones by SMS (${parts} SMS each)` : null, useEmail && subject.trim() ? `${reach.emails} email addresses` : null].filter(Boolean).join(" and ");
    if (!window.confirm(`Send this campaign to ${who}? This can't be undone.`)) return;
    startSend(async () => {
      const res = await sendCampaign(input);
      if (!res.ok) { toast.error(res.error); return; }
      toast.success("Campaign is sending", { description: `${res.data!.phones} SMS · ${res.data!.emails} emails. Results appear below in a minute.` });
      setSms(""); setSubject(""); setBody("");
      setTimeout(() => router.refresh(), 4000);
    });
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="rounded-2xl border border-border bg-surface p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 font-semibold"><MessageSquare className="h-4 w-4" /> SMS</h2>
          <span className="text-sm text-muted">{reach.phones.toLocaleString()} phones</span>
        </div>
        {!smsReady && <p className="mt-2 rounded-xl bg-sale-soft p-3 text-sm text-sale">SMS isn&apos;t set up: add NOTIFY_KEY, NOTIFY_SECRET and NOTIFY_SENDER (the &quot;herufi&quot; app in notify.jodaki.com) to the website&apos;s environment.</p>}
        <Checkbox className="mt-3" checked={useSms} disabled={!smsReady} onChange={(e) => setUseSms(e.target.checked)} label="Send by SMS" />
        <Field className="mt-3" label="Message" htmlFor="sms" hint={`${smsLen} characters · ${parts} SMS per person (“STOP: herufi.shop/stop” is added)`}>
          <Textarea id="sms" rows={5} maxLength={900} value={sms} onChange={(e) => setSms(e.target.value)} disabled={!useSms} placeholder="Herufi: 20% off sneakers this weekend only! Shop at herufi.shop" />
        </Field>
      </section>

      <section className="rounded-2xl border border-border bg-surface p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 font-semibold"><Mail className="h-4 w-4" /> Email</h2>
          <span className="text-sm text-muted">{reach.emails.toLocaleString()} addresses</span>
        </div>
        {!emailReady && <p className="mt-2 rounded-xl bg-sale-soft p-3 text-sm text-sale">Email isn&apos;t set up: RESEND_API_KEY and EMAIL_FROM are missing.</p>}
        <Checkbox className="mt-3" checked={useEmail} disabled={!emailReady} onChange={(e) => setUseEmail(e.target.checked)} label="Send by email" />
        <div className="mt-3 grid gap-3">
          <Field label="Subject" htmlFor="subject"><Input id="subject" maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} disabled={!useEmail} placeholder="This weekend: 20% off sneakers" /></Field>
          <Field label="Message" htmlFor="body" hint="Blank line = new paragraph. An unsubscribe link is added."><Textarea id="body" rows={6} maxLength={8000} value={body} onChange={(e) => setBody(e.target.value)} disabled={!useEmail} /></Field>
          <div className="grid gap-3 sm:grid-cols-[150px_1fr]">
            <Field label="Button text" htmlFor="cta" optional><Input id="cta" maxLength={40} value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} disabled={!useEmail} /></Field>
            <Field label="Button link" htmlFor="ctaUrl" optional><Input id="ctaUrl" value={ctaUrl} onChange={(e) => setCtaUrl(e.target.value)} disabled={!useEmail} /></Field>
          </div>
        </div>
      </section>

      <div className="flex flex-wrap gap-3 lg:col-span-2">
        <Button variant="secondary" disabled={!ready || testing} loading={testing}
          onClick={() => startTest(async () => { const r = await sendCampaignTest(input); if (r.ok) toast.success(r.message ?? "Test sent"); else toast.error(r.error); })}>
          Send a test to me
        </Button>
        <Button disabled={!ready || sending} loading={sending} onClick={send}><Send className="h-4 w-4" /> Send campaign</Button>
      </div>
    </div>
  );
}
