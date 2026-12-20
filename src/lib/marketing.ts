import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { tzMsisdn } from "@/lib/sms";

/**
 * Stops promotional SMS and emails for an email address and/or phone number: turns off marketing on any
 * matching account and removes the email from the newsletter. Order updates still go out.
 */
export async function stopMarketing({ email, phone }: { email?: string | null; phone?: string | null }): Promise<number> {
  const db = createAdminClient();
  let changed = 0;
  const e = email?.trim().toLowerCase();
  if (e) {
    const { data } = await db.from("profiles").update({ marketing_opt_in: false }).ilike("email", e.replace(/[\\%_]/g, (c) => `\\${c}`)).select("user_id");
    changed += data?.length ?? 0;
    const { data: removed } = await db.from("newsletter_subscribers").delete().eq("email", e).select("id");
    changed += removed?.length ?? 0;
  }
  const msisdn = tzMsisdn(phone);
  if (msisdn) {
    // Phones are stored as typed (e.g. "+255 754 123 456"): compare digits only.
    const { data: people } = await db.from("profiles").select("user_id, phone").eq("marketing_opt_in", true).not("phone", "is", null);
    const ids = (people ?? []).filter((p) => tzMsisdn(p.phone) === msisdn).map((p) => p.user_id);
    if (ids.length) {
      await db.from("profiles").update({ marketing_opt_in: false }).in("user_id", ids);
      changed += ids.length;
    }
  }
  return changed;
}
