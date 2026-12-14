"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertAdmin, getUser } from "@/lib/auth";
import { getI18n } from "@/i18n/server";
import { rateLimit } from "@/lib/rate-limit";
import type { ActionResult } from "@/lib/types";

const applySchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  businessType: z.string().trim().max(60).default(""),
  tin: z.string().trim().max(40).default(""),
  message: z.string().trim().max(1000).default(""),
});

/** A signed-in shopper applies for (or re-applies for) a wholesale account. Staff review it in /admin/wholesale. */
export async function applyWholesale(input: z.input<typeof applySchema>): Promise<ActionResult> {
  const { t } = await getI18n();
  const parsed = applySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.path[0] === "businessName" ? t.wholesale.nameRequired : t.errors.checkFields };
  if (!(await getUser())) return { ok: false, error: t.errors.checkFields };
  if (!(await rateLimit("wholesale-apply", 5, 3600))) return { ok: false, error: t.errors.tooMany };
  const { businessName, businessType, tin, message } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("apply_wholesale", { p_business_name: businessName, p_business_type: businessType, p_business_tin: tin, p_message: message });
  if (error) {
    console.error("[wholesale] apply", error);
    return { ok: false, error: t.errors.generic };
  }
  revalidatePath("/wholesale");
  return { ok: true, message: t.wholesale.submitted };
}

const reviewSchema = z.object({
  userId: z.uuid(),
  status: z.enum(["approved", "rejected", "none"]),
  note: z.string().trim().max(500).default(""),
});

/** Staff with wholesale.manage approve, reject or remove a wholesale account. */
export async function reviewWholesale(input: z.input<typeof reviewSchema>): Promise<ActionResult> {
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Please check the form." };
  try { await assertAdmin("wholesale.manage"); } catch { return { ok: false, error: "You do not have permission to do that." }; }
  const { userId, status, note } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_review_wholesale", { p_user_id: userId, p_status: status, p_note: note });
  if (error) return { ok: false, error: error.message.includes("FORBIDDEN") ? "You do not have permission to do that." : "We couldn't save that decision." };

  // The site sends approved wholesalers from the retail shop to /wholesale without a database call per page,
  // using this flag in their session token. The database stays the real check.
  try {
    const admin = createAdminClient();
    const { data } = await admin.auth.admin.getUserById(userId);
    await admin.auth.admin.updateUserById(userId, { app_metadata: { ...(data.user?.app_metadata ?? {}), wholesale: status === "approved" } });
  } catch (e) {
    console.error("[wholesale] session flag", e);
  }

  revalidatePath("/admin/wholesale");
  const verb = { approved: "approved", rejected: "rejected", none: "removed from wholesale" }[status];
  return { ok: true, message: `Account ${verb}` };
}

const grantSchema = z.object({ email: z.email("Enter a valid email address"), businessName: z.string().trim().min(2, "Enter the business name").max(120) });

/** Staff turn an existing account into an approved wholesale account directly (no application needed). */
export async function grantWholesaleByEmail(input: z.input<typeof grantSchema>): Promise<ActionResult> {
  const parsed = grantSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the form." };
  try { await assertAdmin("wholesale.manage"); } catch { return { ok: false, error: "You do not have permission to do that." }; }
  const { email, businessName } = parsed.data;
  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("user_id, wholesale_status").ilike("email", email.trim().replace(/[\\%_]/g, (c) => `\\${c}`)).maybeSingle();
  if (!profile) return { ok: false, error: "No account uses that email. Ask them to sign up at herufi.shop first." };
  if (profile.wholesale_status === "approved") return { ok: false, error: "That account is already a wholesaler." };
  const { error } = await admin.from("profiles").update({ business_name: businessName, wholesale_applied_at: new Date().toISOString() }).eq("user_id", profile.user_id);
  if (error) return { ok: false, error: "We couldn't save the business name." };
  return reviewWholesale({ userId: profile.user_id, status: "approved", note: "" });
}
