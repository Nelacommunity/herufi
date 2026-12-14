import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth";
import { PAGE_SIZE } from "@/lib/constants";
import { PRODUCT_SELECT, SUMMARY_SELECT, toProduct, toSummary, withVariantImages } from "@/lib/queries/shared";
import type { Category, Product, ProductSummary } from "@/lib/types";
import { WHOLESALE_COLUMNS, toTerms, type WholesaleStatus, type WholesaleTerms } from "@/lib/wholesale";

export type WholesaleSummary = ProductSummary & { terms: WholesaleTerms };
export type WholesaleProduct = Product & { terms: WholesaleTerms };

export type WholesaleAccess = {
  signedIn: boolean;
  status: WholesaleStatus;
  businessName: string | null;
  businessType: string | null;
  tin: string | null;
  message: string | null;
  reviewNote: string | null;
};

/**
 * The signed-in shopper's wholesale account. Wholesale reads use the shopper's own session (never the cached
 * public client): Row Level Security only shows wholesale products to approved wholesalers.
 */
export const getWholesaleAccess = cache(async (): Promise<WholesaleAccess> => {
  const none: WholesaleAccess = { signedIn: false, status: "none", businessName: null, businessType: null, tin: null, message: null, reviewNote: null };
  const user = await getUser();
  if (!user) return none;
  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles")
    .select("wholesale_status, business_name, business_type, business_tin, wholesale_message, wholesale_review_note")
    .eq("user_id", user.id).maybeSingle();
  if (error || !data) return { ...none, signedIn: true }; // no 0026 migration yet
  return {
    signedIn: true,
    status: (data.wholesale_status as WholesaleStatus) ?? "none",
    businessName: data.business_name,
    businessType: data.business_type,
    tin: data.business_tin,
    message: data.wholesale_message,
    reviewNote: data.wholesale_review_note,
  };
});

export async function listWholesaleProducts({ q, category, page = 1 }: { q?: string; category?: string; page?: number }) {
  const supabase = await createClient();
  const select = `${SUMMARY_SELECT}, ${WHOLESALE_COLUMNS}`;
  const term = q?.trim().slice(0, 100);
  let query = term
    ? supabase.rpc("search_products", { q: term }, { count: "exact" }).select(select)
    : supabase.from("products").select(select, { count: "exact" }).eq("is_active", true);
  query = query.eq("is_wholesale", true);
  if (category) {
    const { data: cat } = await supabase.from("categories").select("id").eq("slug", category).maybeSingle();
    if (!cat) return { items: [] as WholesaleSummary[], total: 0, page, pageCount: 0 };
    query = query.eq("category_id", cat.id);
  }
  if (!term) query = query.order("is_featured", { ascending: false }).order("sales_count", { ascending: false });
  query = query.order("id");
  const from = (Math.max(1, page) - 1) * PAGE_SIZE;
  const { data, error, count } = await query.range(from, from + PAGE_SIZE - 1);
  if (error && error.code !== "PGRST103") throw error;
  const items = ((data ?? []) as unknown[]).map((row) => ({ ...toSummary(row), terms: toTerms(row)! })).filter((p) => p.terms);
  const total = count ?? 0;
  return { items, total, page, pageCount: Math.ceil(total / PAGE_SIZE) };
}

/** Categories that have wholesale products the shopper can see. */
export async function getWholesaleCategories(): Promise<Pick<Category, "id" | "name" | "slug">[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("products").select("category:categories(id, name, slug, sort_order)").eq("is_active", true).eq("is_wholesale", true);
  const map = new Map<string, Pick<Category, "id" | "name" | "slug"> & { sort_order: number }>();
  for (const row of (data ?? []) as unknown as { category: (Pick<Category, "id" | "name" | "slug"> & { sort_order: number }) | null }[]) {
    if (row.category) map.set(row.category.id, row.category);
  }
  return [...map.values()].sort((a, b) => a.sort_order - b.sort_order);
}

export async function getWholesaleProduct(slug: string): Promise<WholesaleProduct | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("products").select(`${PRODUCT_SELECT}, ${WHOLESALE_COLUMNS}`)
    .eq("slug", slug).eq("is_active", true).eq("is_wholesale", true).maybeSingle();
  const terms = toTerms(data);
  if (!data || !terms) return null;
  return { ...(await withVariantImages(supabase, toProduct(data))), terms };
}
