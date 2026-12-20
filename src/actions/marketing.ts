"use server";

import { after } from "next/server";
import { z } from "zod";
import { assertAdmin, getUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { rateLimit } from "@/lib/rate-limit";
import { stopMarketing } from "@/lib/marketing";
import { campaignAudience, campaignEmail, runCampaign, SMS_FOOTER } from "@/lib/campaigns";
import { sendEmail } from "@/lib/email";
import { sendSms, tzMsisdn } from "@/lib/sms";
import type { ActionResult } from "@/lib/types";

/** Public: stop promotions for a phone number or email (the link in every promotional SMS). */
export async function stopPromotions(_: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const contact = String(formData.get("contact") ?? "").trim().slice(0, 254);
  if (!(await rateLimit("stop", 10, 600))) return { ok: false, error: "Too many tries. Please wait a few minutes." };
  const isEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact);
  if (!isEmail && !tzMsisdn(contact)) return { ok: false, error: "Enter a Tanzanian mobile number or an email address." };
  await stopMarketing(isEmail ? { email: contact } : { phone: contact });
  // Same answer whether or not the contact was on a list, so this can't be used to check who's a customer.
  return { ok: true };
}

const campaignSchema = z.object({
  sms: z.string().trim().max(900).optional(),
  subject: z.string().trim().max(150).optional(),
  body: z.string().trim().max(8000).optional(),
  ctaLabel: z.string().trim().max(40).optional(),
  ctaUrl: z.string().trim().max(500).refine((v) => !v || /^https:\/\/\S+$/i.test(v), "The button link must start with https://").optional(),
}).refine((c) => Boolean(c.sms) || Boolean(c.subject && c.body), "Write an SMS, or an email subject and message.");

type CampaignInput = z.input<typeof campaignSchema>;

/** How many people each channel would reach. */
export async function campaignReach(): Promise<ActionResult<{ phones: number; emails: number }>> {
  try { await assertAdmin("discounts.manage"); } catch { return { ok: false, error: "You do not have permission to do that." }; }
  const a = await campaignAudience();
  return { ok: true, data: { phones: a.phones.length, emails: a.emails.length } };
}

/** Sends the campaign to the staff member themselves first (their profile phone and email). */
export async function sendCampaignTest(input: CampaignInput): Promise<ActionResult> {
  const parsed = campaignSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try { await assertAdmin("discounts.manage"); } catch { return { ok: false, error: "You do not have permission to do that." }; }
  const user = await getUser();
  const { data: me } = await (await createClient()).from("profiles").select("phone, email").eq("user_id", user!.id).maybeSingle();
  const c = parsed.data;
  const done: string[] = [];
  if (c.sms) {
    const phone = tzMsisdn(me?.phone);
    if (!phone) return { ok: false, error: "Add your phone number to your account to test SMS." };
    const r = await sendSms([phone], c.sms + SMS_FOOTER);
    if (!r.ok) return { ok: false, error: `SMS: ${r.error}` };
    done.push("SMS");
  }
  if (c.subject && c.body) {
    const to = me?.email ?? user!.email!;
    const r = await sendEmail({ to, ...campaignEmail({ subject: `[Test] ${c.subject}`, body: c.body, ctaLabel: c.ctaLabel, ctaUrl: c.ctaUrl, to }) });
    if (!r.ok) return { ok: false, error: `Email: ${r.error}` };
    done.push("email");
  }
  return { ok: true, message: `Test ${done.join(" and ")} sent to you` };
}

/** Sends the campaign to everyone who agreed to promotions. Runs after the response; the result is recorded. */
export async function sendCampaign(input: CampaignInput): Promise<ActionResult<{ phones: number; emails: number }>> {
  const parsed = campaignSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try { await assertAdmin("discounts.manage"); } catch { return { ok: false, error: "You do not have permission to do that." }; }
  if (!(await rateLimit("campaign", 5, 3600))) return { ok: false, error: "That's a lot of campaigns in an hour. Wait before sending another." };
  const user = await getUser();
  const c = parsed.data;
  const audience = await campaignAudience();
  const email = c.subject && c.body ? { subject: c.subject, body: c.body, ctaLabel: c.ctaLabel, ctaUrl: c.ctaUrl } : undefined;
  after(() => runCampaign({ sms: c.sms || undefined, email, staffId: user!.id, audience }));
  return { ok: true, data: { phones: c.sms ? audience.phones.length : 0, emails: email ? audience.emails.length : 0 } };
}
