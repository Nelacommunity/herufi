"use server";

import { after } from "next/server";
import { revalidatePath, updateTag } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { assertAdmin, assertSuperAdmin } from "@/lib/auth";
import { PERMISSIONS, type Permission } from "@/lib/permissions";
import { CATALOG_TAG } from "@/lib/supabase/public";
import { ORDER_STATUSES, ORDER_STATUS_LABEL } from "@/lib/constants";
import { SHIP_DAYS } from "@/lib/shipping";
import type { ActionResult, OrderStatus } from "@/lib/types";
import { formatPrice, slugify } from "@/lib/utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailConfigured, sendEmail } from "@/lib/email";
import { simpleEmail } from "@/lib/simple-email";
import { SITE_URL } from "@/lib/env";
import { sendPendingPushes } from "@/lib/push";
import { consistentOptions } from "@/lib/variant-options";
import { toReport, USED_GRADES, usedProblems } from "@/lib/used";
import { notifyOrder } from "@/lib/notifications";
import { releaseUnpaidOrder } from "@/lib/payments";
import { ORDER_EVENTS, type OrderEvent } from "@/lib/order-emails";

/**
 * Every admin action re-checks the caller's permission server-side; Row Level Security (has_permission())
 * enforces the same permission again in the database.
 */
async function admin(...anyOf: Permission[]) {
  await assertAdmin(...anyOf);
  return createClient();
}

async function guarded<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch (e) {
    return fail(e, "You do not have permission to do that.");
  }
}

function fail(error: unknown, fallback: string): ActionResult<never> {
  const e = error as { code?: string; message?: string };
  if (e?.code === "23505") return { ok: false, error: "That slug, SKU or code is already in use." };
  if (e?.code === "42501") return { ok: false, error: "You do not have permission to do that." };
  return { ok: false, error: e?.message && e.message.length < 160 ? e.message : fallback };
}

function refreshCatalog() {
  updateTag(CATALOG_TAG);
  revalidatePath("/", "layout");
}

// Products -------------------------------------------------------------------

const imageSchema = z.object({ id: z.string().optional(), image_url: z.url(), alt_text: z.string().max(200).default("") });
/** Highest product price staff can enter (TSh). The database allows far more since 0025. */
const MAX_PRICE = 1_000_000_000;
const tooHigh = `Prices can be at most TSh ${MAX_PRICE.toLocaleString("en-US")}.`;

const variantSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(40),
  value: z.string().trim().min(1).max(60),
  additional_price: z.coerce.number().min(-MAX_PRICE, tooHigh).max(MAX_PRICE, tooHigh),
  stock_quantity: z.coerce.number().int().min(0).max(1000000),
  /** One of the product's images, shown when this variant is chosen. */
  image_url: z.url().nullable().optional(),
});

const productSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(2, "Name is required").max(160),
  slug: z.string().trim().max(120).optional(),
  brand: z.string().trim().max(80).default(""),
  category_id: z.uuid().nullable(),
  description: z.string().trim().max(10000).default(""),
  details: z.array(z.string().trim().min(1).max(300)).max(20),
  specifications: z.record(z.string(), z.string()),
  price: z.coerce.number().min(0, "Price must be positive").max(MAX_PRICE, tooHigh),
  compare_at_price: z.coerce.number().min(0).max(MAX_PRICE, tooHigh).nullable(),
  sku: z.string().trim().max(64).nullable(),
  stock_quantity: z.coerce.number().int().min(0).max(1000000),
  is_featured: z.boolean(),
  is_active: z.boolean(),
  weight_kg: z.coerce.number().positive("Weight must be greater than 0").max(5000),
  length_cm: z.coerce.number().positive("Length must be greater than 0").max(1000),
  width_cm: z.coerce.number().positive("Width must be greater than 0").max(1000),
  height_cm: z.coerce.number().positive("Height must be greater than 0").max(1000),
  shipping_methods: z.array(z.enum(["standard", "express", "sea"])).min(1, "Allow at least one shipping method"),
  // Group buying (0013): price when `group_size` people buy together. null = no group deal.
  group_price: z.coerce.number().positive("Group price must be greater than 0").max(MAX_PRICE, tooHigh).nullable().optional(),
  group_size: z.coerce.number().int().min(2).max(5).optional(),
  // Wholesale (0026). Undefined = the form didn't send it (database without wholesale).
  is_wholesale: z.boolean().optional(),
  moq: z.coerce.number().int().min(1, "MOQ must be at least 1").max(100000).optional(),
  order_multiple: z.coerce.number().int().min(1, "The multiple must be at least 1").max(10000).optional(),
  price_tiers: z.array(z.object({
    min_qty: z.coerce.number().int().min(1, "Each tier needs a quantity").max(100000),
    price: z.coerce.number().positive("Each tier needs a price").max(MAX_PRICE, tooHigh),
  })).max(10).optional(),
  images: z.array(imageSchema).max(12),
  variants: z.array(variantSchema).max(50),
  // Supplier page (1688, Taobao, Alibaba…). Staff only: stored in product_sources, never on products.
  source_url: z.string().trim().max(2000).refine((v) => v === "" || /^https?:\/\/\S+$/i.test(v), "Enter a full supplier link starting with http:// or https://").optional(),
  // Staff-only landed cost per unit, for the profit report (0029). Null = not set.
  unit_cost: z.number().min(0, "Cost can't be negative").max(MAX_PRICE, tooHigh).nullable().optional(),
  // Used goods (0030): the condition grade and report. Undefined = the form didn't send it.
  is_used: z.boolean().optional(),
  used_condition: z.enum(USED_GRADES).nullable().optional(),
  used_report: z.object({
    age_months: z.number().int().min(0).max(600).nullable(),
    usage: z.string().trim().max(2000),
    has_defects: z.boolean().nullable(),
    defects: z.string().trim().max(3000),
    tested: z.boolean(),
    test_notes: z.string().trim().max(2000),
    all_functions_work: z.boolean().nullable(),
    included: z.string().trim().max(500),
    original_box: z.boolean(),
    has_battery: z.boolean().nullable(),
    battery_health: z.number().int().min(1).max(100).nullable(),
    warranty_days: z.number().int().min(0).max(365).nullable(),
    inspected: z.boolean(),
  }).nullable().optional(),
});
export type ProductPayload = z.input<typeof productSchema>;

export async function saveProduct(payload: ProductPayload): Promise<ActionResult<{ id: string }>> {
  const parsed = productSchema.safeParse(payload);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the form." };
  const { id, images, variants, group_price, group_size, source_url, unit_cost, is_wholesale, moq, order_multiple, price_tiers, is_used, used_condition, used_report, ...p } = parsed.data;
  // Used goods: never publish with an incomplete condition report (the database checks again).
  if (is_used && p.is_active) {
    const problems = usedProblems(used_condition ?? null, toReport(used_report), { description: p.description, photos: images.length, variants: variants.length, wholesale: Boolean(is_wholesale), groupDeal: group_price != null });
    if (problems.length) return { ok: false, error: `Can't publish this used item yet: ${problems.map((x) => x.message.toLowerCase()).join("; ")}. Untick Active to save it as a draft.` };
  }
  // A used item is saved unpublished first and published last, once its photos and report are in place.
  const publishUsed = Boolean(is_used && p.is_active);
  const tiers = [...(price_tiers ?? [])].sort((a, b) => a.min_qty - b.min_qty);
  if (is_wholesale) {
    const m = moq ?? 1;
    const step = order_multiple ?? 1;
    if (new Set(tiers.map((x) => x.min_qty)).size !== tiers.length) return { ok: false, error: "Two price tiers start at the same quantity." };
    if (tiers.some((x) => x.min_qty <= m)) return { ok: false, error: `Price tiers must start above the MOQ (${m}). The price above already applies from the MOQ.` };
    if (tiers.some((x, i) => x.price >= (i ? tiers[i - 1].price : p.price))) return { ok: false, error: "Each price tier must be cheaper than the price before it." };
    if (tiers.some((x) => x.min_qty % step !== 0)) return { ok: false, error: `Tier quantities must be multiples of ${step}.` };
  }
  if (p.compare_at_price != null && p.compare_at_price <= p.price) p.compare_at_price = null;
  if (group_price != null && group_price >= p.price) return { ok: false, error: "The group price must be lower than the normal price." };
  // Rows like "800k: standard" + "398000K: ultimate" would show as separate options shoppers can't combine.
  if (!consistentOptions(variants)) return { ok: false, error: 'Every option row needs the same option name. Put the shared name (e.g. "Model") in Option and the choice (e.g. "800k Standard") in Value.' };
  let supabase;
  try { supabase = await admin(id ? "products.edit" : "products.create"); } catch (e) { return fail(e, "You do not have permission to do that."); }

  const row = {
    ...p,
    ...(publishUsed ? { is_active: false } : {}),
    slug: slugify(p.slug || p.name),
    sku: p.sku || null,
    // With variants, product stock is the sum of variant stock.
    stock_quantity: variants.length ? variants.reduce((n, v) => n + v.stock_quantity, 0) : p.stock_quantity,
  };

  try {
    let productId = id;
    if (id) {
      const { error } = await supabase.from("products").update(row).eq("id", id);
      if (error) throw error;
    } else {
      const { data, error } = await supabase.from("products").insert(row).select("id").single();
      if (error) throw error;
      productId = data.id;
    }

    // Images: replace the set, keeping order.
    const { error: delImg } = await supabase.from("product_images").delete().eq("product_id", productId!);
    if (delImg) throw delImg;
    if (images.length) {
      const { error } = await supabase.from("product_images").insert(images.map((img, i) => ({ product_id: productId, image_url: img.image_url, alt_text: img.alt_text, sort_order: i })));
      if (error) throw error;
    }

    // Variants: update existing ids in place (cart lines reference them), insert new, delete removed.
    const keep = variants.filter((v) => v.id).map((v) => v.id!);
    let del = supabase.from("product_variants").delete().eq("product_id", productId!);
    if (keep.length) del = del.not("id", "in", `(${keep.join(",")})`);
    const { error: delVar } = await del;
    if (delVar) throw delVar;
    // A variant photo must be one of this product's images; drop links to photos that were removed.
    const imageUrls = new Set(images.map((img) => img.image_url));
    let photos = true; // false once we learn the database predates 0011_variant_images.sql
    for (const [i, v] of variants.entries()) {
      const base = { product_id: productId, name: v.name, value: v.value, additional_price: v.additional_price, stock_quantity: v.stock_quantity, sort_order: i };
      const write = (data: typeof base & { image_url?: string | null }) =>
        v.id ? supabase.from("product_variants").update(data).eq("id", v.id) : supabase.from("product_variants").insert(data);
      let { error } = await write(photos ? { ...base, image_url: v.image_url && imageUrls.has(v.image_url) ? v.image_url : null } : base);
      if (error?.code === "42703" && photos) { photos = false; ({ error } = await write(base)); }
      if (error) throw error;
    }

    // Group deal, saved separately so databases without 0013_engagement.sql can still save products.
    if (group_price !== undefined) {
      const { error } = await supabase.from("products").update({ group_price, group_size: group_size ?? 2 }).eq("id", productId!);
      if (error?.code === "42703") {
        if (group_price != null) throw new Error("Group buying needs the 0013_engagement.sql migration. Run it in Supabase first.");
      } else if (error) throw error;
    }

    // Wholesale (0026), saved separately so databases without that migration can still save products.
    if (is_wholesale !== undefined) {
      const { error } = await supabase.from("products").update({
        is_wholesale, moq: moq ?? 1, order_multiple: order_multiple ?? 1, price_tiers: is_wholesale ? tiers : [],
      }).eq("id", productId!);
      if (error?.code === "42703" || error?.code === "PGRST204") {
        if (is_wholesale) throw new Error("Wholesale needs the 0026_wholesale.sql migration. Run pnpm db:migrate first.");
      } else if (error) throw error;
    }

    // Supplier link (0019) and unit cost (0029). Undefined = form didn't send it (leave as is); "" / null = remove it.
    if (source_url !== undefined) {
      const { data: { user } } = await supabase.auth.getUser();
      const row: Record<string, unknown> = { product_id: productId!, source_url: source_url || null, updated_by: user?.id ?? null, updated_at: new Date().toISOString() };
      let { error } = source_url || unit_cost != null
        ? await supabase.from("product_sources").upsert(unit_cost !== undefined ? { ...row, unit_cost } : row)
        : await supabase.from("product_sources").delete().eq("product_id", productId!);
      // Before 0029 the cost column doesn't exist (and the link is required): save the link alone.
      if (error && (error.code === "PGRST204" || error.code === "42703" || error.code === "23502")) {
        if (unit_cost != null) throw new Error("Product costs need the 0029_referrals_bags_costs.sql migration. Run pnpm db:migrate first.");
        ({ error } = source_url ? await supabase.from("product_sources").upsert(row) : await supabase.from("product_sources").delete().eq("product_id", productId!));
      }
      if (error?.code === "42P01" || error?.code === "PGRST205") {
        if (source_url) throw new Error("The supplier link needs the 0019_product_sources.sql migration. Run pnpm db:migrate first.");
      } else if (error) throw error;
    }

    // Used goods (0030): the report, then publishing (the database refuses an incomplete report).
    if (is_used !== undefined) {
      const { error } = await supabase.from("products").update({
        is_used, used_condition: is_used ? used_condition ?? null : null, used_report: is_used ? used_report ?? null : null,
      }).eq("id", productId!);
      if (error?.code === "42703" || error?.code === "PGRST204") {
        if (is_used) throw new Error("Used goods need the 0030_used_goods.sql migration. Run pnpm db:migrate first.");
      } else if (error) throw error;
      if (publishUsed) {
        const { error: pubError } = await supabase.from("products").update({ is_active: true }).eq("id", productId!);
        if (pubError?.message?.includes("USED_REPORT_INCOMPLETE")) {
          refreshCatalog();
          return { ok: false, error: `Saved as a draft, but it can't be published yet: the condition report is missing ${pubError.message.split(":")[1]?.replaceAll(",", ", ")}.` };
        }
        if (pubError) throw pubError;
      }
    }

    // Price drops and restocks queue alerts for shoppers who saved this product; send them now.
    after(() => sendPendingPushes().catch((e) => console.error("[push]", e)));

    refreshCatalog();
    return { ok: true, data: { id: productId! }, message: id ? "Product updated" : "Product created" };
  } catch (e) {
    return fail(e, "We couldn't save this product.");
  }
}

export async function deleteProduct(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const supabase = await admin("products.delete");
    const { error } = await supabase.from("products").delete().eq("id", id);
    if (error) return fail(error, "We couldn't delete this product.");
    refreshCatalog();
    return { ok: true, message: "Product deleted" };
  });
}

export async function setProductActive(id: string, active: boolean): Promise<ActionResult> {
  return guarded(async () => {
    const supabase = await admin("products.edit");
    const { error } = await supabase.from("products").update({ is_active: active }).eq("id", id);
    if (error?.message?.includes("USED_REPORT_INCOMPLETE")) return { ok: false, error: "This used item's condition report isn't complete. Open it and fill in everything on the checklist first." };
    if (error) return fail(error, "We couldn't update this product.");
    refreshCatalog();
    return { ok: true };
  });
}

export async function adjustStock(id: string, stock: number): Promise<ActionResult> {
  if (!Number.isInteger(stock) || stock < 0) return { ok: false, error: "Stock must be a whole number." };
  return guarded(async () => {
    const supabase = await admin("products.edit");
    const { error } = await supabase.from("products").update({ stock_quantity: stock }).eq("id", id);
    if (error) return fail(error, "We couldn't update stock.");
    refreshCatalog();
    return { ok: true, message: "Stock updated" };
  });
}

// Categories -----------------------------------------------------------------

const categorySchema = z.object({
  id: z.uuid().optional().or(z.literal("")),
  name: z.string().trim().min(2, "Name is required").max(80),
  slug: z.string().trim().max(80).optional(),
  description: z.string().trim().max(500).optional(),
  image_url: z.url().optional().or(z.literal("")),
});

export async function saveCategory(_: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = categorySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return guarded(async () => {
    const supabase = await admin("categories.manage");
    const { id, ...c } = parsed.data;
    const row = { name: c.name, slug: slugify(c.slug || c.name), description: c.description || null, image_url: c.image_url || null };
    let error;
    if (id) ({ error } = await supabase.from("categories").update(row).eq("id", id));
    else {
    const { count } = await supabase.from("categories").select("id", { count: "exact", head: true });
    ({ error } = await supabase.from("categories").insert({ ...row, sort_order: count ?? 0 }));
    }
    if (error) return fail(error, "We couldn't save this category.");
    refreshCatalog();
    return { ok: true, message: id ? "Category updated" : "Category created" };
  });
}

export async function deleteCategory(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const supabase = await admin("categories.manage");
    const { error } = await supabase.from("categories").delete().eq("id", id);
    if (error) return fail(error, "We couldn't delete this category.");
    refreshCatalog();
    return { ok: true, message: "Category deleted. Its products are now uncategorised." };
  });
}

export async function reorderCategories(ids: string[]): Promise<ActionResult> {
  return guarded(async () => {
    const supabase = await admin("categories.manage");
    const { error } = await supabase.rpc("admin_reorder_categories", { ids });
    if (error) return fail(error, "We couldn't reorder categories.");
    refreshCatalog();
    return { ok: true };
  });
}

// Orders ---------------------------------------------------------------------

export async function updateOrderStatus(id: string, status: string): Promise<ActionResult> {
  if (!ORDER_STATUSES.includes(status as never)) return { ok: false, error: "Unknown status" };
  return guarded(async () => {
    const supabase = await admin("orders.update");
    const update: Record<string, string> = { status };
    const { data: cur } = await supabase.from("orders").select("order_number, status, payment_status").eq("id", id).maybeSingle();
    // Cancelling an unpaid order: give its stock and coupon back (after checking Snippe it wasn't paid).
    if (status === "cancelled" && cur?.payment_status === "pending") {
      const result = await releaseUnpaidOrder(cur.order_number);
      revalidatePath("/admin/orders", "layout");
      revalidatePath("/admin");
      if (result === "paid") return { ok: false, error: "Snippe shows this order as paid, so it was marked paid instead of cancelled." };
      if (result === "error") return { ok: false, error: "We couldn't cancel this order. Check Admin → Payments." };
      return { ok: true, message: "Unpaid order cancelled and its stock returned" };
    }
    if (status === "cancelled") {
      // Only money that was actually received is refunded; an unpaid order is just closed.
      update.payment_status = cur?.payment_status === "paid" ? "refunded" : "failed";
    }
    const { error } = await supabase.from("orders").update(update).eq("id", id);
    if (error?.message?.includes("BALANCE_UNPAID")) return { ok: false, error: "This is a deposit order and the balance isn't paid yet. Request the balance first; it can be delivered once it's paid." };
    if (error) return fail(error, "We couldn't update this order.");
    // Email the customer when the order actually moves (a cancelled order only if it had been paid).
    const changed = cur && cur.status !== status;
    const emailable = ORDER_EVENTS.includes(status as OrderEvent) && (status !== "cancelled" || cur?.payment_status === "paid");
    if (changed && emailable) after(() => notifyOrder(id, status as OrderEvent));
    revalidatePath("/admin/orders", "layout");
    revalidatePath("/admin");
    return { ok: true, message: `Order marked as ${ORDER_STATUS_LABEL[status as OrderStatus].toLowerCase()}` };
  });
}

const batchDate = z.iso.date().refine((d) => SHIP_DAYS.includes(Number(d.slice(8, 10))), "Batches ship on the 14th and 28th");

/** Close a shipping batch: packed orders go in transit, orders not yet in the warehouse roll to the next batch. */
export async function dispatchBatch(date: string): Promise<ActionResult> {
  const parsed = batchDate.safeParse(date);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return guarded(async () => {
    const supabase = await admin("orders.update");
    // The packed orders this batch ships, so each customer gets a "shipped" email.
    const { data: leaving } = await supabase.from("orders").select("id").eq("status", "processing").lte("ship_date", parsed.data);
    const { data, error } = await supabase.rpc("admin_dispatch_batch", { p_date: parsed.data }).single<{ shipped: number; rolled: number }>();
    if (error) return fail(error, "We couldn't dispatch this batch.");
    if (leaving?.length) after(async () => { for (const o of leaving) await notifyOrder(o.id, "shipped"); });
    revalidatePath("/admin/orders", "layout");
    revalidatePath("/admin");
    const rolled = data.rolled ? `, ${data.rolled} moved to the next batch` : "";
    return { ok: true, message: `${data.shipped} order${data.shipped === 1 ? "" : "s"} in transit${rolled}` };
  });
}

/** Move one order to another batch (e.g. the supplier is late delivering to the warehouse). */
export async function setOrderShipDate(id: string, date: string): Promise<ActionResult> {
  const parsed = batchDate.safeParse(date);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return guarded(async () => {
    const supabase = await admin("orders.update");
    const { error } = await supabase.from("orders").update({ ship_date: parsed.data }).eq("id", id);
    if (error) return fail(error, "We couldn't reschedule this order.");
    revalidatePath("/admin/orders", "layout");
    return { ok: true, message: "Shipping batch updated" };
  });
}

// Customers ------------------------------------------------------------------

export async function setCustomerStatus(userId: string, status: "active" | "suspended"): Promise<ActionResult> {
  return guarded(async () => {
    const supabase = await admin("customers.suspend");
    const { error } = await supabase.rpc("admin_set_customer_status", { p_user_id: userId, p_status: status });
    if (error) return fail(error, "We couldn't update this customer.");
    revalidatePath("/admin/customers", "layout");
    return { ok: true, message: status === "suspended" ? "Account suspended" : "Account reactivated" };
  });
}

// Coupons --------------------------------------------------------------------

const couponSchema = z.object({
  id: z.uuid().optional().or(z.literal("")),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,32}$/, "Use 3–32 letters, numbers, - or _"),
  description: z.string().trim().max(200).optional(),
  type: z.enum(["percentage", "fixed"]),
  value: z.coerce.number().positive("Value must be greater than 0"),
  min_subtotal: z.coerce.number().min(0).default(0),
  expires_at: z.string().optional(),
  usage_limit: z.string().optional(),
  is_active: z.string().optional(),
  assigned_admin_id: z.uuid().optional().or(z.literal("")),
}).refine((c) => c.type !== "percentage" || c.value <= 100, { message: "Percentage can't exceed 100", path: ["value"] });

export async function saveCoupon(_: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = couponSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { id, expires_at, usage_limit, is_active, assigned_admin_id, ...c } = parsed.data;
  const limit = usage_limit ? Number(usage_limit) : null;
  if (limit !== null && (!Number.isInteger(limit) || limit < 1)) return { ok: false, error: "Usage limit must be a whole number" };
  const row = {
    ...c,
    description: c.description || null,
    expires_at: expires_at ? new Date(`${expires_at}T23:59:59`).toISOString() : null,
    usage_limit: limit,
    is_active: is_active === "on",
  };
  return guarded(async () => {
    const me = await assertAdmin("discounts.manage");
    // Super admins can assign a code to any staff member; other admins' codes are always their own (RLS enforces this too).
    const owner = me.role === "super_admin" ? assigned_admin_id || me.user_id : me.user_id;
    const supabase = await createClient();
    const { data, error } = id
      ? await supabase.from("coupons").update({ ...row, assigned_admin_id: owner }).eq("id", id).select("id")
      : await supabase.from("coupons").insert({ ...row, assigned_admin_id: owner }).select("id");
    if (error) return fail(error, "We couldn't save this discount.");
    if (!data?.length) return { ok: false, error: "You can only edit discount codes assigned to you." };
    revalidatePath("/admin/discounts");
    return { ok: true, message: id ? "Discount updated" : "Discount created" };
  });
}

export async function deleteCoupon(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const supabase = await admin("discounts.manage");
    const { error } = await supabase.from("coupons").delete().eq("id", id);
    if (error) return fail(error, "We couldn't delete this discount.");
    revalidatePath("/admin/discounts");
    return { ok: true, message: "Discount deleted" };
  });
}

export async function answerQuestion(id: string, answer: string): Promise<ActionResult> {
  const text = answer.trim();
  if (text.length < 2) return { ok: false, error: "Write an answer first." };
  return guarded(async () => {
    const supabase = await admin("questions.answer");
    const { error } = await supabase.from("product_questions").update({ answer: text, answered_at: new Date().toISOString() }).eq("id", id);
    if (error) return fail(error, "We couldn't save the answer.");
    updateTag(CATALOG_TAG);
    return { ok: true, message: "Answer published" };
  });
}

// Shipping rates -----------------------------------------------------------------

const rateSchema = z.object({
  method: z.enum(["standard", "express", "sea"]),
  rate: z.coerce.number().min(0),
  volumetric_kg_per_cbm: z.coerce.number().positive().max(1000),
  min_charge: z.coerce.number().min(0),
  free_over: z.string().optional(),
  free_max_cbm: z.string().optional(),
  eta_min_days: z.coerce.number().int().positive(),
  eta_max_days: z.coerce.number().int().positive(),
  is_active: z.string().optional(),
}).refine((r) => r.eta_max_days >= r.eta_min_days, { message: "Max days must be at least min days", path: ["eta_max_days"] });

export async function saveShippingRate(_: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = rateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { method, rate, free_over, free_max_cbm, is_active, ...r } = parsed.data;
  return guarded(async () => {
    const supabase = await admin("shipping.manage");
    const perCbm = method === "sea";
    const { error } = await supabase.from("shipping_rates").update({
    ...r,
    rate_per_kg: perCbm ? null : rate,
    rate_per_cbm: perCbm ? rate : null,
    // Free shipping is a sea-freight promotion only; air methods are always charged.
    free_over: perCbm && free_over !== undefined && free_over !== "" ? Number(free_over) : null,
    free_max_cbm: perCbm && free_max_cbm ? Number(free_max_cbm) : null,
    free_max_kg: null,
    is_active: is_active === "on",
    }).eq("method", method);
    if (error) return fail(error, "We couldn't save these rates.");
    refreshCatalog();
    revalidatePath("/admin/shipping");
    return { ok: true, message: "Shipping rates saved" };
  });
}

// Staff (super admins only) -------------------------------------------------------

const staffSchema = z.object({
  email: z.email("Enter the email they signed up with").trim().toLowerCase(),
  role: z.enum(["customer", "admin", "super_admin"]),
  permissions: z.array(z.enum(PERMISSIONS.map((p) => p.key) as [Permission, ...Permission[]])).default([]),
});

/** Promote an existing account to admin/super admin, change an admin's permissions, or remove staff access (role "customer"). */
export async function setStaff(input: z.input<typeof staffSchema>): Promise<ActionResult> {
  const parsed = staffSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the form." };
  const { email, role, permissions } = parsed.data;
  try {
    await assertSuperAdmin();
  } catch (e) {
    return fail(e, "Only a super admin can do that.");
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_staff", { p_email: email, p_role: role, p_permissions: role === "admin" ? permissions : [] });
  if (error) return fail(error, "We couldn't update this staff member.");
  revalidatePath("/admin", "layout");
  return { ok: true, message: role === "customer" ? "Staff access removed" : "Staff updated" };
}

// Bulk delete (super admins only) -------------------------------------------------

export type BulkKind = "products" | "categories" | "coupons";

/** Delete many products, categories or discount codes at once. Super admins only (also enforced in admin_bulk_delete). */
export async function bulkDelete(kind: BulkKind, ids: string[]): Promise<ActionResult<{ count: number }>> {
  if (!["products", "categories", "coupons"].includes(kind)) return { ok: false, error: "Unknown item type" };
  const clean = [...new Set(ids)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (!clean.length) return { ok: false, error: "Select at least one item." };
  if (clean.length > 500) return { ok: false, error: "Delete at most 500 items at a time." };
  try {
    await assertSuperAdmin();
  } catch (e) {
    return fail(e, "Only a super admin can delete in bulk.");
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_bulk_delete", { p_kind: kind, p_ids: clean });
  if (error) return fail(error, "We couldn't delete these items.");
  const count = Number(data ?? 0);
  if (kind === "coupons") revalidatePath("/admin/discounts");
  else refreshCatalog();
  revalidatePath("/admin", "layout");
  const noun = { products: "product", categories: "category", coupons: "discount code" }[kind];
  const plural = kind === "categories" ? (count === 1 ? "category" : "categories") : `${noun}${count === 1 ? "" : "s"}`;
  return { ok: true, data: { count }, message: `Deleted ${count} ${plural}` };
}

// Engagement settings (0013): daily check-in rewards and group deal timing -----------------------

const engagementSchema = z.object({
  checkin_enabled: z.string().optional(),
  checkin_cycle: z.coerce.number().int().min(2, "A streak needs at least 2 days").max(30),
  checkin_reward_type: z.enum(["percentage", "fixed"]),
  checkin_reward_value: z.coerce.number().positive("Reward must be greater than 0").max(1000000),
  checkin_min_subtotal: z.coerce.number().min(0).max(100000000),
  checkin_coupon_days: z.coerce.number().int().min(1).max(90),
  group_hours: z.coerce.number().int().min(1).max(168),
  group_price_days: z.coerce.number().int().min(1).max(30),
}).refine((s) => s.checkin_reward_type !== "percentage" || s.checkin_reward_value <= 100, { message: "Percentage can't exceed 100" });

export async function saveEngagementSettings(_: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = engagementSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return guarded(async () => {
    const supabase = await admin("discounts.manage");
    const { checkin_enabled, ...rest } = parsed.data;
    const { data, error } = await supabase.from("engagement_settings")
      .update({ ...rest, checkin_enabled: checkin_enabled === "on", updated_at: new Date().toISOString() })
      .eq("id", true).select("id");
    if (error) return fail(error, "We couldn't save these settings.");
    if (!data?.length) return { ok: false, error: "You do not have permission to do that." };
    revalidatePath("/admin/discounts");
    return { ok: true, message: "Rewards updated" };
  });
}

/** Staff "Send again" for one order update email. */
export async function resendOrderEmail(orderId: string, event: string): Promise<ActionResult> {
  if (!z.uuid().safeParse(orderId).success || !ORDER_EVENTS.includes(event as OrderEvent)) return { ok: false, error: "Unknown email" };
  return guarded(async () => {
    await admin("orders.update");
    await notifyOrder(orderId, event as OrderEvent, { force: true });
    revalidatePath(`/admin/orders/${orderId}`);
    return { ok: true, message: "Email sent again" };
  });
}

// Deposits (0028) -------------------------------------------------------------

/** The order reached Tanzania: ask the customer for the balance (email with a pay link). */
export async function requestBalance(orderId: string): Promise<ActionResult> {
  if (!z.uuid().safeParse(orderId).success) return { ok: false, error: "Unknown order" };
  return guarded(async () => {
    const supabase = await admin("orders.update");
    const { error } = await supabase.rpc("admin_request_balance", { p_order_id: orderId });
    if (error?.message?.includes("BALANCE_ALREADY")) return { ok: false, error: "The balance was already requested or paid." };
    if (error?.message?.includes("NOT_A_DEPOSIT_ORDER")) return { ok: false, error: "Only paid, active deposit orders have a balance to request." };
    if (error) return fail(error, "We couldn't request the balance.");
    after(() => notifyOrder(orderId, "balance_due"));
    revalidatePath("/admin/orders", "layout");
    return { ok: true, message: "Balance requested; the customer has been emailed a pay link" };
  });
}

/** Give the customer more days to pay the balance. */
export async function extendBalance(orderId: string, days: number): Promise<ActionResult> {
  if (!z.uuid().safeParse(orderId).success || !Number.isInteger(days) || days < 1 || days > 60) return { ok: false, error: "Choose 1 to 60 days" };
  return guarded(async () => {
    const supabase = await admin("orders.update");
    const { error } = await supabase.rpc("admin_extend_balance", { p_order_id: orderId, p_days: days });
    if (error?.message?.includes("NOT_DUE")) return { ok: false, error: "Only a requested, unpaid balance can be extended." };
    if (error) return fail(error, "We couldn't extend the deadline.");
    revalidatePath("/admin/orders", "layout");
    return { ok: true, message: `Deadline moved ${days} day${days === 1 ? "" : "s"} later` };
  });
}

const depositSchema = z.object({
  deposit_enabled: z.literal("on").optional(),
  deposit_percent: z.coerce.number().int().min(10, "Deposit must be 10% to 90%").max(90, "Deposit must be 10% to 90%"),
  deposit_min_total: z.coerce.number().min(0, "Minimum can't be negative").max(1_000_000_000),
  balance_grace_days: z.coerce.number().int().min(3, "Grace period must be 3 to 60 days").max(60, "Grace period must be 3 to 60 days"),
});

export async function saveDepositSettings(_: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = depositSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return guarded(async () => {
    const supabase = await admin("orders.update");
    const { deposit_enabled, ...rest } = parsed.data;
    const { data, error } = await supabase.from("payment_settings")
      .update({ ...rest, deposit_enabled: deposit_enabled === "on", updated_at: new Date().toISOString() })
      .eq("id", true).select("id");
    if (error) return fail(error, "We couldn't save these settings.");
    if (!data?.length) return { ok: false, error: "You do not have permission to do that." };
    updateTag(CATALOG_TAG);
    revalidatePath("/admin/payments");
    revalidatePath("/checkout");
    return { ok: true, message: "Deposit settings saved" };
  });
}

// Wholesale price requests (0029) ----------------------------------------------

const answerSchema = z.object({
  id: z.uuid(),
  offeredPrice: z.number().positive().max(1_000_000_000).nullable(),
  reply: z.string().trim().max(2000),
  status: z.enum(["answered", "closed"]),
});

/** Staff reply to a wholesaler's price request; the customer is emailed the answer. */
export async function answerPriceRequest(input: z.infer<typeof answerSchema>): Promise<ActionResult> {
  const parsed = answerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { id, offeredPrice, reply, status } = parsed.data;
  if (status === "answered" && offeredPrice == null && !reply) return { ok: false, error: "Add a price or a reply." };
  return guarded(async () => {
    const supabase = await admin("wholesale.manage");
    const { error } = await supabase.rpc("admin_answer_price_request", { p_id: id, p_offered_price: offeredPrice, p_reply: reply, p_status: status });
    if (error) return fail(error, "We couldn't save the reply.");
    if (status === "answered") after(() => emailPriceAnswer(id));
    revalidatePath("/admin/wholesale/requests");
    return { ok: true, message: status === "answered" ? "Reply sent to the customer" : "Request closed" };
  });
}

async function emailPriceAnswer(id: string) {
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

// Referral programme (0029) -----------------------------------------------------

const referralSchema = z.object({
  referral_enabled: z.literal("on").optional(),
  referral_friend_type: z.enum(["percentage", "fixed"]),
  referral_friend_value: z.coerce.number().positive("Discounts must be greater than 0").max(1_000_000),
  referral_reward_type: z.enum(["percentage", "fixed"]),
  referral_reward_value: z.coerce.number().positive("Rewards must be greater than 0").max(1_000_000),
  referral_min_subtotal: z.coerce.number().min(0).max(100_000_000),
  referral_coupon_days: z.coerce.number().int().min(1, "Codes must last 1 to 365 days").max(365, "Codes must last 1 to 365 days"),
}).refine((s) => (s.referral_friend_type !== "percentage" || s.referral_friend_value <= 100) && (s.referral_reward_type !== "percentage" || s.referral_reward_value <= 100), { message: "Percentage can't exceed 100" });

export async function saveReferralSettings(_: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = referralSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return guarded(async () => {
    const supabase = await admin("discounts.manage");
    const { referral_enabled, ...rest } = parsed.data;
    const { data, error } = await supabase.from("engagement_settings")
      .update({ ...rest, referral_enabled: referral_enabled === "on", updated_at: new Date().toISOString() })
      .eq("id", true).select("id");
    if (error) return fail(error, "We couldn't save these settings.");
    if (!data?.length) return { ok: false, error: "You do not have permission to do that." };
    revalidatePath("/admin/discounts");
    return { ok: true, message: "Invite programme saved" };
  });
}
