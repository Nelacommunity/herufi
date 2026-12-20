import { AdminPageHeader } from "@/components/admin/page-header";
import { CampaignComposer } from "@/components/admin/campaign-composer";
import { requirePermission } from "@/lib/auth";
import { campaignAudience } from "@/lib/campaigns";
import { smsConfigured } from "@/lib/sms";
import { emailConfigured } from "@/lib/email";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Campaigns" };
export const dynamic = "force-dynamic";

type Campaign = { id: string; channels: string[]; subject: string | null; sms_text: string | null; sms_recipients: number; sms_queued: number; email_recipients: number; emails_sent: number; errors: string | null; created_at: string; finished_at: string | null };

/** Promotional SMS (Acyrx Notify) and email (Resend) to customers who agreed to offers. */
export default async function CampaignsPage() {
  await requirePermission("discounts.manage");
  const [audience, { data: history }] = await Promise.all([
    campaignAudience(),
    (await createClient()).from("marketing_campaigns").select("*").order("created_at", { ascending: false }).limit(20),
  ]);
  const past = (history ?? []) as Campaign[];
  return (
    <>
      <AdminPageHeader title="Campaigns" description="Send offers by SMS and email to customers who agreed to promotions (their account's marketing setting, plus newsletter subscribers for email). Every message includes a way to stop." />
      <CampaignComposer reach={{ phones: audience.phones.length, emails: audience.emails.length }} smsReady={smsConfigured()} emailReady={emailConfigured()} />
      <section className="mt-10">
        <h2 className="font-semibold">Sent campaigns</h2>
        {past.length ? (
          <ul className="mt-3 divide-y divide-border rounded-2xl border border-border bg-surface text-sm">
            {past.map((c) => (
              <li key={c.id} className="p-4">
                <div className="flex flex-wrap justify-between gap-2">
                  <p className="font-medium">{c.subject || c.sms_text?.slice(0, 60) || "Campaign"}</p>
                  <p className="text-muted">{formatDate(c.created_at)}</p>
                </div>
                <p className="mt-1 text-muted">
                  {c.channels.includes("sms") && <>SMS {c.finished_at ? `${c.sms_queued}/${c.sms_recipients} queued` : `sending to ${c.sms_recipients}…`}</>}
                  {c.channels.length > 1 && " · "}
                  {c.channels.includes("email") && <>Email {c.finished_at ? `${c.emails_sent}/${c.email_recipients} sent` : `sending to ${c.email_recipients}…`}</>}
                </p>
                {c.errors && <p className="mt-1 whitespace-pre-line text-xs text-sale">{c.errors}</p>}
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-sm text-muted">No campaigns yet. (History needs the 0032_sms_and_campaigns.sql migration.)</p>}
      </section>
    </>
  );
}
