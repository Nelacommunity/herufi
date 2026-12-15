"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth";
import { getI18n } from "@/i18n/server";
import { rateLimit } from "@/lib/rate-limit";
import { REFERRAL_COOKIE } from "@/lib/referrals";
import { toTerms, WHOLESALE_COLUMNS } from "@/lib/wholesale";
import type { ActionResult, CartLine } from "@/lib/types";

// ---------------------------------------------------------------------------
// Referrals
// ---------------------------------------------------------------------------

export type ClaimResult = { status: "claimed"; code: string; type: "percentage" | "fixed"; value: number; min_subtotal: number } | { status: string };

/** Claims the share code this browser arrived with (cookie) for the signed-in account. Clears the cookie either way. */
export async function claimReferral(): Promise<ClaimResult | null> {
  const store = await cookies();
  const code = store.get(REFERRAL_COOKIE)?.value;
  if (!code) return null;
  if (!(await getUser())) return null; // keep the cookie until they sign up
  store.delete(REFERRAL_COOKIE);
  const { data, error } = await (await createClient()).rpc("claim_referral", { p_code: code });
  if (error) { if (error.code !== "PGRST202") console.error("Referral claim failed", error.message); return null; }
  const r = data as ClaimResult & { value?: number | string; min_subtotal?: number | string };
  return r.status === "claimed" ? { ...(r as Extract<ClaimResult, { status: "claimed" }>), value: Number(r.value), min_subtotal: Number(r.min_subtotal) } : { status: r.status };
}

// ---------------------------------------------------------------------------
// Turning stored items (a past order, a saved bag) back into bag lines
// ---------------------------------------------------------------------------

type ItemRef = { product_id: string; variant_id: string | null; quantity: number };
const itemsSchema = z.array(z.object({ product_id: z.uuid(), variant_id: z.uuid().nullable(), quantity: z.number().int().min(1).max(100000) })).min(1).max(50);

/**
 * Current bag lines for stored items, read with the shopper's own session, so wholesalers only get wholesale
 * products and others only retail ones (row-level security). Items no longer sold are left out; prices are
 * checked again by the bag's quote, as always.
 */
async function linesFor(items: ItemRef[]): Promise<CartLine[]> {
  const supabase = await createClient();
  const ids = [...new Set(items.map((i) => i.product_id))];
  const [{ data: products }, { data: variants }] = await Promise.all([
    supabase.from("products").select(`id, name, slug, brand, price, compare_at_price, stock_quantity, is_active, ${WHOLESALE_COLUMNS}, images:product_images(image_url, sort_order)`).in("id", ids),
    supabase.from("product_variants").select("id, product_id, name, value, stock_quantity, additional_price, image_url").in("product_id", ids),
  ]);
  const lines: CartLine[] = [];
  for (const item of items) {
    const p = products?.find((x) => x.id === item.product_id);
    if (!p || !p.is_active) continue;
    const v = item.variant_id ? variants?.find((x) => x.id === item.variant_id) : null;
    if (item.variant_id && !v) continue;
    const terms = toTerms(p);
    const extra = Number(v?.additional_price ?? 0);
    const stock = v ? v.stock_quantity : p.stock_quantity;
    const max = Math.min(terms ? 100000 : 99, stock);
    if (max <= 0) continue;
    const images = [...((p.images ?? []) as { image_url: string; sort_order: number }[])].sort((a, b) => a.sort_order - b.sort_order);
    lines.push({
      productId: p.id, variantId: v?.id ?? null, quantity: Math.min(max, item.quantity), savedForLater: false,
      name: p.name, slug: p.slug, brand: p.brand ?? "", image: v?.image_url || images[0]?.image_url || null,
      unitPrice: Number(p.price) + extra, compareAtPrice: terms || p.compare_at_price == null ? null : Number(p.compare_at_price) + extra,
      variantLabel: v ? `${v.name}: ${v.value}` : null, maxQuantity: max,
      ...(terms ? { wholesale: { ...terms, basePrice: Number(p.price) + extra } } : {}),
    });
  }
  return lines;
}

/** "Buy again": the lines of a past order, at today's prices and stock. */
export async function reorderLines(orderNumber: string): Promise<ActionResult<{ lines: CartLine[]; skipped: number }>> {
  const { t } = await getI18n();
  if (!(await getUser())) return { ok: false, error: t.documents.signInFirst };
  const supabase = await createClient();
  const { data: order } = await supabase.from("orders").select("user_id, items:order_items(product_id, variant, quantity)").eq("order_number", orderNumber.slice(0, 32)).maybeSingle();
  const user = await getUser();
  if (!order || order.user_id !== user!.id) return { ok: false, error: t.errors.checkFields };
  const rows = (order.items ?? []) as { product_id: string | null; variant: string | null; quantity: number }[];
  // Order lines keep the variant as its label ("Size: M"); find today's variant with that label.
  const ids = [...new Set(rows.map((r) => r.product_id).filter(Boolean))] as string[];
  const { data: variants } = ids.length ? await supabase.from("product_variants").select("id, product_id, name, value").in("product_id", ids) : { data: [] };
  const items: ItemRef[] = rows.flatMap((r) => {
    if (!r.product_id) return [];
    if (!r.variant) return [{ product_id: r.product_id, variant_id: null, quantity: r.quantity }];
    const v = variants?.find((x) => x.product_id === r.product_id && `${x.name}: ${x.value}` === r.variant);
    return v ? [{ product_id: r.product_id, variant_id: v.id, quantity: r.quantity }] : [];
  });
  const lines = items.length ? await linesFor(items) : [];
  return { ok: true, data: { lines, skipped: rows.length - lines.length } };
}

// ---------------------------------------------------------------------------
// Saved bags
// ---------------------------------------------------------------------------

export async function saveBag(name: string, items: ItemRef[]): Promise<ActionResult> {
  const { t } = await getI18n();
  if (!(await getUser())) return { ok: false, error: t.documents.signInFirst };
  const cleanName = name.trim().slice(0, 60);
  const parsed = itemsSchema.safeParse(items);
  if (!cleanName || !parsed.success) return { ok: false, error: t.errors.checkFields };
  if (!(await rateLimit("save-bag", 20, 600))) return { ok: false, error: t.errors.tooMany };
  const user = await getUser();
  const { error } = await (await createClient()).from("saved_carts").insert({ user_id: user!.id, name: cleanName, items: parsed.data });
  if (error?.message?.includes("TOO_MANY_SAVED_BAGS")) return { ok: false, error: t.savedBags.tooMany };
  if (error) return { ok: false, error: t.errors.generic };
  revalidatePath("/account/saved-bags");
  return { ok: true, message: t.savedBags.saved };
}

export async function deleteSavedBag(id: string): Promise<ActionResult> {
  const { t } = await getI18n();
  if (!z.uuid().safeParse(id).success) return { ok: false, error: t.errors.checkFields };
  const { error } = await (await createClient()).from("saved_carts").delete().eq("id", id);
  if (error) return { ok: false, error: t.errors.generic };
  revalidatePath("/account/saved-bags");
  return { ok: true };
}

export async function savedBagLines(id: string): Promise<ActionResult<{ lines: CartLine[]; skipped: number }>> {
  const { t } = await getI18n();
  if (!z.uuid().safeParse(id).success) return { ok: false, error: t.errors.checkFields };
  const { data: bag } = await (await createClient()).from("saved_carts").select("items").eq("id", id).maybeSingle();
  const parsed = itemsSchema.safeParse(bag?.items);
  if (!parsed.success) return { ok: false, error: t.errors.checkFields };
  const lines = await linesFor(parsed.data);
  return { ok: true, data: { lines, skipped: parsed.data.length - lines.length } };
}

// ---------------------------------------------------------------------------
// Wholesale price requests
// ---------------------------------------------------------------------------

const priceRequestSchema = z.object({
  productId: z.uuid(),
  quantity: z.number().int().min(1).max(10_000_000),
  targetPrice: z.number().positive().max(1_000_000_000).nullable(),
  message: z.string().trim().max(1000),
});

export async function requestWholesalePrice(input: z.infer<typeof priceRequestSchema>): Promise<ActionResult> {
  const { t } = await getI18n();
  const parsed = priceRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: t.errors.checkFields };
  if (!(await getUser())) return { ok: false, error: t.documents.signInFirst };
  if (!(await rateLimit("price-request", 10, 3600))) return { ok: false, error: t.errors.tooMany };
  const { productId, quantity, targetPrice, message } = parsed.data;
  const { error } = await (await createClient()).rpc("request_wholesale_price", { p_product_id: productId, p_quantity: quantity, p_target_price: targetPrice, p_message: message });
  if (error?.message?.includes("TOO_MANY")) return { ok: false, error: t.errors.tooMany };
  if (error) return { ok: false, error: t.errors.generic };
  revalidatePath("/account/quotations");
  return { ok: true, message: t.priceRequest.sent };
}
