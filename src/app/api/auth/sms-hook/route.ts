import { NextResponse, type NextRequest } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { sendSms, tzMsisdn } from "@/lib/sms";

export const dynamic = "force-dynamic";

/**
 * Supabase Auth "Send SMS" hook (https://supabase.com/docs/guides/auth/auth-hooks/send-sms-hook): Supabase makes
 * and checks the 6-digit code for phone sign-in; this endpoint only delivers it, through Acyrx Notify.
 * Calls are signed with the Standard Webhooks scheme using SUPABASE_SMS_HOOK_SECRET ("v1,whsec_…" from the
 * Supabase dashboard). Supabase allows 5 seconds for the whole call, and expects JSON for every response.
 */
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Content-Type": "application/json" } });
const fail = (message: string, http_code = 500) => json({ error: { http_code, message } }, http_code === 429 ? 429 : 500);

/** Standard Webhooks: HMAC-SHA256 of "id.timestamp.body" with the base64 secret; header lists "v1,<base64>" values. */
function verify(body: string, id: string | null, timestamp: string | null, signature: string | null): boolean {
  const raw = process.env.SUPABASE_SMS_HOOK_SECRET;
  if (!raw || !id || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const key = Buffer.from(raw.replace(/^v1,/, "").replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(" ").some((part) => {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) return false;
    const given = Buffer.from(sig, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

type HookUser = { phone?: string; new_phone?: string; phone_change_sent_at?: string | null; user_metadata?: { locale?: string } };

export async function POST(request: NextRequest) {
  const body = await request.text();
  if (!verify(body, request.headers.get("webhook-id"), request.headers.get("webhook-timestamp"), request.headers.get("webhook-signature"))) {
    console.error("SMS hook: signature check failed (is SUPABASE_SMS_HOOK_SECRET set and current?)");
    return fail("Invalid signature", 401);
  }
  let payload: { user?: HookUser; sms?: { otp?: string; phone?: string } };
  try { payload = JSON.parse(body); } catch { return fail("Bad payload"); }
  const otp = payload.sms?.otp;
  if (!otp || !/^\d{6}$/.test(otp)) return fail("Missing code");

  // A phone change sends the code to the new number; sign-in and sign-up to the account's phone.
  const u = payload.user ?? {};
  const changing = u.new_phone && (!u.phone || (u.phone_change_sent_at && Date.now() - Date.parse(u.phone_change_sent_at) < 10 * 60_000));
  const to = tzMsisdn(payload.sms?.phone ?? (changing ? u.new_phone : u.phone));
  if (!to) return fail("Herufi can only send codes to Tanzanian mobile numbers.", 400);

  const sw = u.user_metadata?.locale !== "en";
  const text = sw
    ? `Herufi: Msimbo wako wa kuingia ni ${otp}. Usimpe mtu yeyote. Unaisha baada ya dakika 10.`
    : `Herufi: Your login code is ${otp}. Don't share it with anyone. It expires in 10 minutes.`;
  // Supabase gives the whole hook 5 seconds.
  const res = await sendSms([to], text, { timeoutMs: 4000 });
  if (!res.ok) {
    console.error("SMS hook: Notify failed", res.error);
    return fail("We couldn't send the code. Please try again in a minute.");
  }
  return json({});
}
