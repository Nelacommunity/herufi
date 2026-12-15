import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailConfigured, sendEmail } from "@/lib/email";
import { BUSINESS } from "@/lib/business";
import { SITE_URL } from "@/lib/env";
import { formatDate, formatPrice } from "@/lib/utils";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Emails the referrer their reward code when this order was the friend's first paid order (0029 creates the
 * code in the database). Resend's idempotency key keeps a repeat call from sending twice. Never throws.
 */
export async function sendReferralRewardEmail(orderId: string): Promise<void> {
  try {
    if (!emailConfigured()) return;
    const db = createAdminClient();
    const { data: ref } = await db.from("referrals").select("id, referrer_id, referrer_coupon").eq("order_id", orderId).not("referrer_coupon", "is", null).maybeSingle();
    if (!ref) return;
    const [{ data: coupon }, { data: profile }, { data: lastOrder }] = await Promise.all([
      db.from("coupons").select("code, type, value, min_subtotal, expires_at").eq("code", ref.referrer_coupon).maybeSingle(),
      db.from("profiles").select("email, full_name").eq("user_id", ref.referrer_id).maybeSingle(),
      // Write in the language the referrer last shopped in (Kiswahili by default).
      db.from("orders").select("locale").eq("user_id", ref.referrer_id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (!coupon || !profile?.email) return;
    const sw = lastOrder?.locale !== "en";
    const value = coupon.type === "percentage" ? `${Number(coupon.value)}%` : formatPrice(coupon.value);
    const until = coupon.expires_at ? formatDate(coupon.expires_at, "long", sw ? "sw" : "en") : "";
    const first = (profile.full_name ?? "").trim().split(/\s+/)[0];
    const c = sw
      ? { subject: `Zawadi yako: punguzo la ${value}`, title: "Rafiki yako ameagiza!", body: `Asante kwa kumwalika rafiki yako Herufi. Oda yake ya kwanza imelipwa, kwa hiyo hii hapa zawadi yako: punguzo la ${value} kwa msimbo ${coupon.code}.`, terms: `Inatumika kwa oda kuanzia ${formatPrice(coupon.min_subtotal)}${until ? ` hadi ${until}` : ""}.`, cta: "Alika marafiki zaidi", hi: "Habari" }
      : { subject: `Your reward: ${value} off`, title: "Your friend ordered!", body: `Thanks for inviting a friend to Herufi. Their first order is paid, so here's your reward: ${value} off with code ${coupon.code}.`, terms: `Valid on orders from ${formatPrice(coupon.min_subtotal)}${until ? ` until ${until}` : ""}.`, cta: "Invite more friends", hi: "Hi" };
    const link = `${SITE_URL}/account/referrals`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f3ef;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3ef;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:32px 28px">
<tr><td style="font-family:Georgia,serif;font-size:26px;color:#121212;padding-bottom:24px">herufi</td></tr>
<tr><td style="font-size:24px;font-weight:600;color:#121212;line-height:1.25;padding-bottom:16px">${esc(c.title)}</td></tr>
<tr><td style="font-size:15px;line-height:1.6;color:#121212">${first ? `<p style="margin:0 0 12px">${c.hi} ${esc(first)},</p>` : ""}<p style="margin:0 0 12px">${esc(c.body)}</p>
<p style="margin:16px 0;font-size:22px;font-weight:700;letter-spacing:.08em">${esc(coupon.code)}</p><p style="margin:0 0 12px;color:#6b6a66;font-size:14px">${esc(c.terms)}</p></td></tr>
<tr><td style="padding:12px 0 8px"><a href="${esc(link)}" style="display:inline-block;background:#121212;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;border-radius:999px">${c.cta}</a></td></tr>
<tr><td style="padding-top:24px;border-top:1px solid #ebe9e4;font-size:13px;line-height:1.5;color:#6b6a66">${esc(BUSINESS.phone)} · ${esc(BUSINESS.email)}<br>Herufi · ${esc(BUSINESS.address)}</td></tr>
</table></td></tr></table></body></html>`;
    const text = [c.title, "", c.body, coupon.code, c.terms, "", `${c.cta}: ${link}`].join("\n");
    const res = await sendEmail({ to: profile.email, subject: c.subject, html, text, idempotencyKey: `referral-${ref.id}` });
    if (!res.ok) console.error("Email: referral reward failed", ref.id, res.error);
  } catch (err) {
    console.error("Email: referral reward crashed", orderId, err);
  }
}
