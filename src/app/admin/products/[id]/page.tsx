import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/page-header";
import { toReport } from "@/lib/used";
import { ProductForm } from "@/components/admin/product-form";
import { QuestionAnswerList } from "@/components/admin/question-answer-list";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { PRODUCT_SELECT, toProduct, withUsed, withVariantImages } from "@/lib/queries/shared";
import { WHOLESALE_COLUMNS, normalizeTiers } from "@/lib/wholesale";

export const metadata = { title: "Edit product" };

export default async function EditProductPage({ params }: PageProps<"/admin/products/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { profile } = await requirePermission("products.edit", "products.delete", "questions.answer");
  const supabase = await createClient();
  const [{ data }, { data: categories }, { data: questions }, deal, source, wholesale] = await Promise.all([
    supabase.from("products").select(PRODUCT_SELECT).eq("id", id).maybeSingle(),
    supabase.from("categories").select("*").order("sort_order"),
    supabase.from("product_questions").select("id, author_name, question, answer, answered_at, created_at").eq("product_id", id).order("created_at", { ascending: false }),
    // Group deal columns arrive with 0013_engagement.sql; without them the form hides the section.
    supabase.from("products").select("group_price, group_size").eq("id", id).maybeSingle(),
    // Staff-only supplier link (0019_product_sources.sql); missing table = empty field.
    supabase.from("product_sources").select("*").eq("product_id", id).maybeSingle(),
    // Wholesale columns arrive with 0026_wholesale.sql; without them the form hides the section.
    supabase.from("products").select(WHOLESALE_COLUMNS).eq("id", id).maybeSingle(),
  ]);
  if (!data) notFound();
  const [withUsedInfo] = await withUsed(supabase, [toProduct(data)], { report: true });
  const product = await withVariantImages(supabase, withUsedInfo);
  return (
    <>
      <Link href="/admin/products" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Products</Link>
      <AdminPageHeader title={product.name} description={`${product.sales_count.toLocaleString()} sold · ${product.review_count} reviews · ${product.rating.toFixed(1)}★`} />
      <ProductForm product={product} categories={categories ?? []}
        groupDeal={deal.error ? undefined : { price: deal.data?.group_price == null ? null : Number(deal.data.group_price), size: Number(deal.data?.group_size ?? 2) }} sourceUrl={source.data?.source_url ?? ""} unitCost={source.data?.unit_cost == null ? null : Number(source.data.unit_cost)}
        wholesale={wholesale.error ? undefined : {
          enabled: Boolean(wholesale.data?.is_wholesale), moq: Number(wholesale.data?.moq ?? 1),
          multiple: Number(wholesale.data?.order_multiple ?? 1), tiers: normalizeTiers(wholesale.data?.price_tiers),
        }} used={{ enabled: Boolean(product.is_used), grade: product.used_condition ?? "", report: toReport(product.used_report) }}
        canEdit={can(profile, "products.edit")} canDelete={can(profile, "products.delete")} />
      {questions && questions.length > 0 && can(profile, "questions.answer") && <QuestionAnswerList questions={questions} />}
    </>
  );
}
