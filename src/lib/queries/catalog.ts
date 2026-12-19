import "server-only";
import type { DepositSettings } from "@/lib/deposits";
import { cache } from "react";
import { createPublicClient } from "@/lib/supabase/public";
import { PAGE_SIZE, type SortValue } from "@/lib/constants";
import type { Category, Product, ProductQuestion, ProductSummary, Review, ShippingOption, ShippingRate } from "@/lib/types";
import { normalizeOptions } from "@/lib/shipping";
import { PRODUCT_SELECT, SUMMARY_SELECT, toProduct, toSummary, withUsed, withVariantImages } from "@/lib/queries/shared";

export const getCategories = cache(async (): Promise<Category[]> => {
  const db = createPublicClient(3600);
  const [{ data, error }, counts] = await Promise.all([
    db.from("categories").select("id, name, slug, description, image_url, sort_order").order("sort_order"),
    db.rpc("category_counts"),
  ]);
  if (error) throw error;
  const countMap = new Map<string, number>(
    ((counts.data ?? []) as { category_id: string; product_count: number }[]).map((c) => [c.category_id, Number(c.product_count)]),
  );
  return (data ?? []).map((c) => ({ ...c, product_count: countMap.get(c.id) ?? 0 }));
});

export async function getCategoryBySlug(slug: string) {
  return (await getCategories()).find((c) => c.slug === slug) ?? null;
}

export type ProductFilters = {
  q?: string;
  category?: string;
  brands?: string[];
  minPrice?: number;
  maxPrice?: number;
  rating?: number;
  inStock?: boolean;
  deals?: boolean;
  sort?: SortValue;
  page?: number;
  /** Used goods only (0030), optionally one condition grade. */
  used?: boolean;
  condition?: string;
};

export async function listProducts(filters: ProductFilters): Promise<{ items: ProductSummary[]; total: number; page: number; pageCount: number }> {
  const db = createPublicClient(120);
  const page = Math.max(1, filters.page ?? 1);
  const q = filters.q?.trim().slice(0, 100);

  let query = q
    ? db.rpc("search_products", { q }, { count: "exact" }).select(SUMMARY_SELECT)
    : db.from("products").select(SUMMARY_SELECT, { count: "exact" }).eq("is_active", true);

  if (filters.category) {
    const cat = await getCategoryBySlug(filters.category);
    if (!cat) return { items: [], total: 0, page, pageCount: 0 };
    query = query.eq("category_id", cat.id);
  }
  if (filters.brands?.length) query = query.in("brand", filters.brands);
  if (filters.minPrice != null && !Number.isNaN(filters.minPrice)) query = query.gte("price", filters.minPrice);
  if (filters.maxPrice != null && !Number.isNaN(filters.maxPrice)) query = query.lte("price", filters.maxPrice);
  if (filters.rating) query = query.gte("rating", filters.rating);
  if (filters.inStock) query = query.gt("stock_quantity", 0);
  if (filters.deals) query = query.gt("discount_percent", 0);
  if (filters.used) query = query.eq("is_used", true);
  if (filters.used && filters.condition) query = query.eq("used_condition", filters.condition);

  switch (filters.sort) {
    case "newest": query = query.order("created_at", { ascending: false }); break;
    case "price-asc": query = query.order("price", { ascending: true }); break;
    case "price-desc": query = query.order("price", { ascending: false }); break;
    case "popular": query = query.order("sales_count", { ascending: false }); break;
    case "rating": query = query.order("rating", { ascending: false }).order("review_count", { ascending: false }); break;
    default:
      // With a search query the function already orders by relevance.
      if (!q) query = query.order("is_featured", { ascending: false }).order("sales_count", { ascending: false });
  }
  query = query.order("id"); // stable pagination

  const from = (page - 1) * PAGE_SIZE;
  const { data, error, count } = await query.range(from, from + PAGE_SIZE - 1);
  if (error) {
    // Out-of-range pages return 416 from PostgREST.
    if (error.code === "PGRST103") return { items: [], total: count ?? 0, page, pageCount: Math.ceil((count ?? 0) / PAGE_SIZE) };
    // The used-goods columns arrive with 0030_used_goods.sql: before it, there are simply no used items.
    if (filters.used && error.code === "42703") return { items: [], total: 0, page, pageCount: 0 };
    throw error;
  }
  const total = count ?? 0;
  return { items: await withUsed(db, ((data ?? []) as unknown[]).map(toSummary)), total, page, pageCount: Math.ceil(total / PAGE_SIZE) };
}

export async function getBrandFacets(categorySlug?: string) {
  const db = createPublicClient(3600);
  const cat = categorySlug ? await getCategoryBySlug(categorySlug) : null;
  const { data, error } = await db.rpc("brand_facets", { p_category_id: cat?.id ?? null });
  if (error) throw error;
  return (data ?? []).map((b: { brand: string; product_count: number }) => ({ brand: b.brand, count: Number(b.product_count) }));
}

export type Section = "trending" | "new" | "bestsellers" | "deals" | "top-rated";

export async function getSection(section: Section, limit = 8): Promise<ProductSummary[]> {
  const db = createPublicClient(300);
  let query = db.from("products").select(SUMMARY_SELECT).eq("is_active", true);
  switch (section) {
    case "trending":
      query = query.eq("is_featured", true).order("sales_count", { ascending: false });
      break;
    case "new":
      query = query.order("created_at", { ascending: false });
      break;
    case "bestsellers":
      query = query.order("sales_count", { ascending: false });
      break;
    case "deals":
      query = query.gt("discount_percent", 0).order("discount_percent", { ascending: false });
      break;
    case "top-rated":
      query = query.gt("stock_quantity", 0).order("rating", { ascending: false }).order("review_count", { ascending: false });
      break;
  }
  const { data, error } = await query.limit(limit);
  if (error) throw error;
  return withUsed(db, (data ?? []).map(toSummary));
}

export const getProductBySlug = cache(async (slug: string): Promise<Product | null> => {
  const db = createPublicClient(300);
  let { data, error } = await db.from("products").select(PRODUCT_SELECT).eq("slug", slug).eq("is_active", true).maybeSingle();
  // 42703 = undefined column: database hasn't had 0006_shipping.sql yet; fall back to defaults.
  if (error?.code === "42703") {
    ({ data, error } = await db.from("products").select(PRODUCT_SELECT.replace(/, weight_kg.*$/, "")).eq("slug", slug).eq("is_active", true).maybeSingle());
  }
  if (error) throw error;
  if (!data) return null;
  const [withUsedInfo] = await withUsed(db, [toProduct(data)], { report: true });
  return withVariantImages(db, withUsedInfo);
});

export async function getAllProductSlugs() {
  const db = createPublicClient(3600);
  const { data, error } = await db.from("products").select("slug, updated_at").eq("is_active", true);
  if (error) throw error;
  return data ?? [];
}

export async function getRelatedProducts(product: Pick<Product, "id" | "category" | "brand">, limit = 8) {
  const db = createPublicClient(600);
  const { data, error } = await db
    .from("products")
    .select(SUMMARY_SELECT)
    .eq("is_active", true)
    .neq("id", product.id)
    .eq("category_id", product.category?.id ?? "00000000-0000-0000-0000-000000000000")
    .order("sales_count", { ascending: false })
    .limit(limit);
  if (error) throw error;
  const items = await withUsed(db, (data ?? []).map(toSummary));
  if (items.length >= 4) return items;
  // Top up thin categories with best sellers.
  const extra = await getSection("bestsellers", limit + 1);
  return [...items, ...extra.filter((p) => p.id !== product.id && !items.some((i) => i.id === p.id))].slice(0, limit);
}

export async function getReviews(productId: string): Promise<Review[]> {
  const db = createPublicClient(120);
  const { data, error } = await db
    .from("reviews")
    .select("id, author_name, rating, title, content, created_at, verified")
    .eq("product_id", productId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return data ?? [];
}

export async function getQuestions(productId: string): Promise<ProductQuestion[]> {
  const db = createPublicClient(120);
  const { data, error } = await db
    .from("product_questions")
    .select("id, author_name, question, answer, answered_at, created_at")
    .eq("product_id", productId)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) throw error;
  return data ?? [];
}

export const getShippingRates = cache(async (): Promise<ShippingRate[]> => {
  const db = createPublicClient(600);
  const { data, error } = await db.from("shipping_rates").select("*").eq("is_active", true).order("sort_order");
  if (error) return []; // table missing before migration 0006: callers fall back gracefully
  return (data ?? []).map((r) => ({
    ...r,
    rate_per_kg: r.rate_per_kg == null ? null : Number(r.rate_per_kg),
    rate_per_cbm: r.rate_per_cbm == null ? null : Number(r.rate_per_cbm),
    volumetric_kg_per_cbm: Number(r.volumetric_kg_per_cbm),
    min_charge: Number(r.min_charge),
    free_over: r.free_over == null ? null : Number(r.free_over),
    free_max_kg: r.free_max_kg == null ? null : Number(r.free_max_kg),
    free_max_cbm: r.free_max_cbm == null ? null : Number(r.free_max_cbm),
  }));
});

/** The free sea-shipping promotion, if one is active (free_over = 0 means every order). */
export const getFreeShippingPromo = cache(async () => {
  const sea = (await getShippingRates()).find((r) => r.method === "sea");
  return sea && sea.free_over != null ? { freeOver: sea.free_over, maxCbm: sea.free_max_cbm } : null;
});

/** Worked shipping examples for the buying guide, priced by the live shipping_options function. */
export async function getShippingExamples(slugs: string[]): Promise<{ name: string; slug: string; price: number; weight_kg: number; options: ShippingOption[] }[]> {
  const db = createPublicClient(3600);
  const { data, error } = await db.from("products").select("id, name, slug, price, weight_kg").in("slug", slugs).eq("is_active", true);
  if (error || !data) return []; // shipping columns missing before migration 0006
  const rows = await Promise.all(data.map(async (p) => {
    const { data: opts, error: e } = await db.rpc("shipping_options", { items: [{ product_id: p.id, quantity: 1 }], discounted_subtotal: Number(p.price) });
    return e ? null : { name: p.name, slug: p.slug, price: Number(p.price), weight_kg: Number(p.weight_kg), options: normalizeOptions(opts) };
  }));
  return slugs.map((s) => rows.find((r) => r?.slug === s)).filter((r): r is NonNullable<typeof r> => Boolean(r));
}

/** Shipping options for one unit of a product (used for Product structured data). */
export async function getProductShippingOptions(productId: string, price: number): Promise<ShippingOption[]> {
  const db = createPublicClient(3600);
  const { data, error } = await db.rpc("shipping_options", { items: [{ product_id: productId, quantity: 1 }], discounted_subtotal: price });
  return error ? [] : normalizeOptions(data);
}

/** Deposit settings (payment_settings, 0028). Null before the migration, which simply turns deposits off. */
export const getDepositSettings = cache(async (): Promise<DepositSettings | null> => {
  const db = createPublicClient(300);
  const { data, error } = await db.from("payment_settings").select("deposit_enabled, deposit_percent, deposit_min_total, balance_grace_days").maybeSingle();
  if (error || !data) return null;
  return { ...data, deposit_min_total: Number(data.deposit_min_total) };
});
