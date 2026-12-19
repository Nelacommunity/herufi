import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailConfigured, sendEmail } from "@/lib/email";
import { simpleEmail } from "@/lib/simple-email";
import { SITE_URL } from "@/lib/env";
import { formatPrice } from "@/lib/utils";

/** Emails a wholesaler staff's answer to their price request (0029). Never throws. */
export async function emailPriceAnswer(id: string) {
  try {
    if (!emailConfigured()) return;
    const db = createAdminClient();
    const { data: r } = await db.from("price_requests").select("user_id, quantity, offered_price, reply, product:products(name, slug)").eq("id", id).maybeSingle();
    if (!r) return;
    const [{ data: profile }, { data: last }] = await Promise.all([
      db.from("profiles").select("email, full_name").eq("user_id", r.user_id).maybeSingle(),
      db.from("orders").select("locale").eq("user_id", r.user_id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (!profile?.email) return;
    const lang = last?.locale === "en" ? "en" : "sw";
    const product = (r.product as unknown as { name: string; slug: string } | null);
    const qty = Number(r.quantity).toLocaleString("en-US");
    const price = r.offered_price != null ? formatPrice(r.offered_price) : null;
    const msg = lang === "sw"
      ? simpleEmail({ lang, name: profile.full_name, subject: `Bei ya ${product?.name ?? "ombi lako"}`, title: "Tumejibu ombi lako la bei",
          paragraphs: [`Ombi: vipande ${qty} vya ${product?.name ?? ""}.`, ...(price ? [`Bei yetu: ${price} kwa kimoja.`] : []), ...(r.reply ? [r.reply] : [])],
          cta: "Tazama ombi", link: `${SITE_URL}/account/quotations` })
      : simpleEmail({ lang, name: profile.full_name, subject: `Your price for ${product?.name ?? "your request"}`, title: "We've answered your price request",
          paragraphs: [`Request: ${qty} units of ${product?.name ?? ""}.`, ...(price ? [`Our price: ${price} per unit.`] : []), ...(r.reply ? [r.reply] : [])],
          cta: "View your request", link: `${SITE_URL}/account/quotations` });
    const res = await sendEmail({ to: profile.email, ...msg });
    if (!res.ok) console.error("Email: price request reply failed", id, res.error);
  } catch (err) {
    console.error("Email: price request reply crashed", id, err);
  }
}
