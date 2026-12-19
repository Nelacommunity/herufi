import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/page-header";
import { ProductForm } from "@/components/admin/product-form";
import { EMPTY_REPORT } from "@/lib/used";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth";

export const metadata = { title: "New product" };

export default async function NewProductPage({ searchParams }: PageProps<"/admin/products/new">) {
  await requirePermission("products.create");
  const sp = await searchParams;
  const wholesaleDefault = sp.wholesale === "1";
  const usedDefault = sp.used === "1";
  const supabase = await createClient();
  const [{ data }, probe, wholesaleProbe, usedProbe] = await Promise.all([
    supabase.from("categories").select("*").order("sort_order"),
    supabase.from("products").select("group_price").limit(1), // group deals need 0013_engagement.sql
    supabase.from("products").select("is_wholesale").limit(1), // wholesale needs 0026_wholesale.sql
    supabase.from("products").select("is_used").limit(1), // used goods need 0030_used_goods.sql
  ]);
  return (
    <>
      <Link href="/admin/products" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Products</Link>
      <AdminPageHeader title={usedDefault ? "New used item" : "New product"} description={usedDefault ? "Save it as a draft while you fill in the condition report; it can be published once the checklist is complete." : undefined} />
      <ProductForm product={null} categories={data ?? []} groupDeal={probe.error ? undefined : { price: null, size: 2 }}
        wholesale={wholesaleProbe.error ? undefined : { enabled: wholesaleDefault, moq: wholesaleDefault ? 10 : 1, multiple: 1, tiers: [] }}
        used={usedProbe.error ? undefined : { enabled: usedDefault, grade: "", report: EMPTY_REPORT }} />
    </>
  );
}
