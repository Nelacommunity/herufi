import "server-only";

/**
 * SMS through Acyrx Notify (https://notify.jodaki.com/docs). The "herufi" app's key and secret authenticate
 * with HTTP Basic; messages go out from an approved sender ID (NOTIFY_SENDER, "Jodaki" until a Herufi sender
 * is registered with TegaSMS). Notify queues each recipient separately and normalizes 06/07 numbers to 255….
 * Env: NOTIFY_KEY, NOTIFY_SECRET, NOTIFY_SENDER, optional NOTIFY_URL.
 */
const base = () => (process.env.NOTIFY_URL || "https://notify.jodaki.com").replace(/\/$/, "");

export const smsConfigured = () => Boolean(process.env.NOTIFY_KEY && process.env.NOTIFY_SECRET && process.env.NOTIFY_SENDER);

export type SmsResult = { ok: true; ids: string[] } | { ok: false; error: string; retryable: boolean };

/** 0754 123 456 / +255 754 123 456 / 255754123456 → 255754123456; null if it isn't a Tanzanian mobile. */
export function tzMsisdn(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/\D/g, "");
  const local = d.startsWith("255") ? d.slice(3) : d.startsWith("0") ? d.slice(1) : d;
  return /^[67]\d{8}$/.test(local) ? `255${local}` : null;
}

/** Queues one message to up to 100 numbers (Notify's limit per request). */
export async function sendSms(to: string[], message: string, opts: { timeoutMs?: number } = {}): Promise<SmsResult> {
  if (!smsConfigured()) return { ok: false, error: "NOTIFY_KEY, NOTIFY_SECRET or NOTIFY_SENDER is not set", retryable: false };
  const numbers = to.slice(0, 100);
  if (!numbers.length) return { ok: false, error: "No recipients", retryable: false };
  try {
    const res = await fetch(`${base()}/api/sms`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${process.env.NOTIFY_KEY}:${process.env.NOTIFY_SECRET}`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ sender: process.env.NOTIFY_SENDER, to: numbers, message: message.slice(0, 5000) }),
      cache: "no-store",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
    });
    const json = (await res.json().catch(() => null)) as { success?: boolean; code?: string; message?: string; data?: { messages?: { id: string }[] } } | null;
    if (res.status === 202 && json?.success) return { ok: true, ids: (json.data?.messages ?? []).map((m) => m.id) };
    // 401/422 won't fix themselves. 5xx might, but Notify has no idempotency key, so a retry could double-send:
    // only retry when we know nothing was queued (no JSON envelope at all is ambiguous, so don't).
    return { ok: false, error: `Notify ${res.status}: ${json?.code ?? ""} ${json?.message ?? "unexpected response"}`.trim(), retryable: false };
  } catch (err) {
    // A timeout may still have queued the message (Notify docs): never retry automatically.
    return { ok: false, error: `Notify unreachable: ${err instanceof Error ? err.message : String(err)}`, retryable: false };
  }
}

/** Sends one message to any number of recipients, 100 per request. Returns how many were queued. */
export async function sendSmsToMany(to: string[], message: string): Promise<{ queued: number; errors: string[] }> {
  let queued = 0;
  const errors: string[] = [];
  for (let i = 0; i < to.length; i += 100) {
    const res = await sendSms(to.slice(i, i + 100), message);
    if (res.ok) queued += res.ids.length;
    else errors.push(res.error);
  }
  return { queued, errors };
}
