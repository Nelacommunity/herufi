import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { BUSINESS } from "@/lib/business";
import { SITE_URL } from "@/lib/env";
import { sendEmailBatch } from "@/lib/email";
import { unsubscribeToken } from "@/lib/order-link";
import { sendSmsToMany, tzMsisdn } from "@/lib/sms";

/** Appended to every promotional SMS (customers stop promotions at herufi.shop/stop). */
export const SMS_FOOTER = `\nSTOP: ${SITE_URL.replace(/^https?:\/\/(www\.)?/, "")}/stop`;

export type Audience = { phones: string[]; emails: string[] };

/**
 * Who may get promotions: active customers who turned marketing on (SMS needs a Tanzanian mobile number), plus
 * newsletter subscribers for email. Each phone and email appears once.
 */
export async function campaignAudience(): Promise<Audience> {
  const db = createAdminClient();
  const [{ data: people }, { data: subs }] = await Promise.all([
    db.from("profiles").select("email, phone").eq("marketing_opt_in", true).eq("status", "active").limit(50000),
    db.from("newsletter_subscribers").select("email").limit(50000),
  ]);
  const phones = new Set<string>();
  const emails = new Set<string>();
  for (const p of people ?? []) {
    const m = tzMsisdn(p.phone);
    if (m) phones.add(m);
    if (p.email) emails.add(p.email.trim().toLowerCase());
  }
  for (const s of subs ?? []) if (s.email) emails.add(s.email.trim().toLowerCase());
  return { phones: [...phones], emails: [...emails] };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A promotional email for one recipient: the staff's text, an optional button, and a one-click unsubscribe link. */
export function campaignEmail(o: { subject: string; body: string; ctaLabel?: string; ctaUrl?: string; to: string }) {
  const unsub = `${SITE_URL}/stop?e=${encodeURIComponent(o.to)}&t=${unsubscribeToken(o.to)}`;
  const paragraphs = o.body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const cta = o.ctaLabel && o.ctaUrl ? `<tr><td style="padding:12px 0 8px"><a href="${esc(o.ctaUrl)}" style="display:inline-block;background:#121212;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;border-radius:999px">${esc(o.ctaLabel)}</a></td></tr>` : "";
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f3ef;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3ef;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:32px 28px">
<tr><td style="font-family:Georgia,serif;font-size:26px;color:#121212;padding-bottom:24px">herufi</td></tr>
<tr><td style="font-size:24px;font-weight:600;color:#121212;line-height:1.25;padding-bottom:16px">${esc(o.subject)}</td></tr>
<tr><td style="font-size:15px;line-height:1.6;color:#121212">${paragraphs.map((p) => `<p style="margin:0 0 12px;white-space:pre-line">${esc(p)}</p>`).join("")}</td></tr>
${cta}
<tr><td style="padding-top:24px;border-top:1px solid #ebe9e4;font-size:12px;line-height:1.5;color:#6b6a66">Herufi · ${esc(BUSINESS.address)} · ${esc(BUSINESS.email)}<br>
You're getting this because you agreed to Herufi offers. <a href="${esc(unsub)}" style="color:#6b6a66">Unsubscribe</a> · Unaipokea kwa sababu ulikubali matangazo ya Herufi. <a href="${esc(unsub)}" style="color:#6b6a66">Jiondoe</a></td></tr>
</table></td></tr></table></body></html>`;
  const text = [o.subject, "", ...paragraphs, ...(o.ctaLabel && o.ctaUrl ? ["", `${o.ctaLabel}: ${o.ctaUrl}`] : []), "", `Unsubscribe / Jiondoe: ${unsub}`].join("\n");
  return { subject: o.subject, html, text, headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
}

/** Sends a campaign and records it (marketing_campaigns, 0032; skipped if that table doesn't exist yet). */
export async function runCampaign(input: { sms?: string; email?: { subject: string; body: string; ctaLabel?: string; ctaUrl?: string }; staffId: string; audience: Audience }) {
  const db = createAdminClient();
  const channels = [input.sms ? "sms" : null, input.email ? "email" : null].filter(Boolean) as string[];
  const { data: rec } = await db.from("marketing_campaigns").insert({
    channels, subject: input.email?.subject ?? null, sms_text: input.sms ?? null, email_text: input.email?.body ?? null,
    sms_recipients: input.sms ? input.audience.phones.length : 0, email_recipients: input.email ? input.audience.emails.length : 0, sent_by: input.staffId,
  }).select("id").maybeSingle();
  const errors: string[] = [];
  let smsQueued = 0;
  let emailsSent = 0;
  if (input.sms) {
    const r = await sendSmsToMany(input.audience.phones, input.sms + SMS_FOOTER);
    smsQueued = r.queued;
    errors.push(...r.errors);
  }
  if (input.email) {
    const list = input.audience.emails;
    for (let i = 0; i < list.length; i += 100) {
      const r = await sendEmailBatch(list.slice(i, i + 100).map((to) => ({ to, ...campaignEmail({ ...input.email!, to }) })));
      if (r.ok) emailsSent += r.sent; else errors.push(r.error);
      if (i + 100 < list.length) await new Promise((res) => setTimeout(res, 600)); // stay under Resend's rate limit
    }
  }
  if (rec?.id) await db.from("marketing_campaigns").update({ sms_queued: smsQueued, emails_sent: emailsSent, errors: errors.join("\n").slice(0, 2000) || null, finished_at: new Date().toISOString() }).eq("id", rec.id);
  if (errors.length) console.error("Campaign errors", errors);
  return { smsQueued, emailsSent, errors };
}
