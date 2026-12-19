import type { SupabaseClient } from "@supabase/supabase-js";
import type { Product, ProductImage, ProductSummary, ProductVariant } from "@/lib/types";

export const SUMMARY_SELECT =
  "id, slug, name, brand, price, compare_at_price, discount_percent, rating, review_count, stock_quantity, is_featured, created_at, " +
  "category:categories(id, name, slug), images:product_images(id, image_url, alt_text, sort_order), " +
  "variants:product_variants(id, name, value, additional_price, stock_quantity, sort_order)";

export const PRODUCT_SELECT = `${SUMMARY_SELECT}, description, details, specifications, sku, sales_count, is_active, updated_at, weight_kg, length_cm, width_cm, height_cm, volume_cbm, shipping_methods`;

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Products added within this many days get a "New" badge. */
const NEW_DAYS = 21;
const bySort = (a: { sort_order: number }, b: { sort_order: number }) => a.sort_order - b.sort_order;

/**
 * Variant photos live in a column added by 0011_variant_images.sql. They're fetched separately so the rest of the
 * catalog keeps working on databases that haven't run that migration yet (the query then just returns nothing).
 */
export async function withVariantImages<T extends { id: string; variants: ProductVariant[] }>(db: SupabaseClient, product: T): Promise<T> {
  if (!product.variants.length) return product;
  const { data, error } = await db.from("product_variants").select("id, image_url").eq("product_id", product.id);
  if (error || !data) return product;
  const map = new Map((data as { id: string; image_url: string | null }[]).map((v) => [v.id, v.image_url]));
  return { ...product, variants: product.variants.map((v) => ({ ...v, image_url: map.get(v.id) ?? null })) };
}

export function toSummary(row: any): ProductSummary {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    brand: row.brand ?? "",
    price: Number(row.price),
    compare_at_price: row.compare_at_price == null ? null : Number(row.compare_at_price),
    discount_percent: Number(row.discount_percent ?? 0),
    rating: Number(row.rating ?? 0),
    review_count: Number(row.review_count ?? 0),
    stock_quantity: Number(row.stock_quantity ?? 0),
    is_featured: Boolean(row.is_featured),
    created_at: row.created_at,
    // A used item is never "New".
    is_new: !row.is_used && Date.now() - new Date(row.created_at).getTime() < NEW_DAYS * 86_400_000,
    is_used: Boolean(row.is_used),
    used_condition: row.used_condition ?? null,
    category: row.category ?? null,
    images: ((row.images ?? []) as ProductImage[]).slice().sort(bySort),
    variants: ((row.variants ?? []) as any[])
      .map((v): ProductVariant => ({ ...v, additional_price: Number(v.additional_price), stock_quantity: Number(v.stock_quantity) }))
      .sort(bySort),
  };
}

export function toProduct(row: any): Product {
  return {
    ...toSummary(row),
    description: row.description ?? "",
    used_report: row.used_report ?? null,
    details: row.details ?? [],
    specifications: row.specifications ?? {},
    sku: row.sku ?? null,
    sales_count: Number(row.sales_count ?? 0),
    is_active: row.is_active !== false,
    weight_kg: Number(row.weight_kg ?? 0.5),
    length_cm: Number(row.length_cm ?? 20),
    width_cm: Number(row.width_cm ?? 15),
    height_cm: Number(row.height_cm ?? 10),
    volume_cbm: Number(row.volume_cbm ?? 0),
    shipping_methods: row.shipping_methods ?? ["standard", "express", "sea"],
    updated_at: row.updated_at,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Adds used-goods details (0030_used_goods.sql) to products. Read separately so the shop keeps working on a
 * database without that migration: then nothing is added. Only used items come back, so it's a small read.
 */
export async function withUsed<T extends ProductSummary>(db: SupabaseClient, items: T[], opts: { report?: boolean } = {}): Promise<T[]> {
  if (!items.length) return items;
  const { data, error } = await db.from("products")
    .select(opts.report ? "id, used_condition, used_report" : "id, used_condition")
    .eq("is_used", true).in("id", items.map((i) => i.id));
  if (error || !data?.length) return items;
  const map = new Map((data as unknown as { id: string; used_condition: ProductSummary["used_condition"]; used_report?: Record<string, unknown> | null }[]).map((r) => [r.id, r]));
  return items.map((item) => {
    const u = map.get(item.id);
    return u ? { ...item, is_used: true, is_new: false, used_condition: u.used_condition, ...(opts.report ? { used_report: u.used_report ?? null } : {}) } : item;
  });
}

/** Fetch products by id, preserving the order of `ids`. Works with any Supabase client. */
export async function fetchProductsByIds(client: SupabaseClient, ids: string[]): Promise<ProductSummary[]> {
  if (!ids.length) return [];
  const { data, error } = await client.from("products").select(SUMMARY_SELECT).in("id", ids).eq("is_active", true);
  if (error) throw error;
  const found = await withUsed(client, (data ?? []).map(toSummary));
  const map = new Map(found.map((p) => [p.id, p]));
  return ids.map((id) => map.get(id)).filter((p): p is ProductSummary => Boolean(p));
}

/** True if the product (or any variant) can be bought. */
export function isInStock(p: Pick<ProductSummary, "stock_quantity" | "variants">) {
  return p.variants.length ? p.variants.some((v) => v.stock_quantity > 0) : p.stock_quantity > 0;
}
