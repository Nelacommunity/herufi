import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ProductGallery } from "@/components/product/product-gallery";
import { VariantImageProvider } from "@/components/product/variant-image";
import { WholesalePurchasePanel } from "@/components/wholesale/wholesale-purchase-panel";
import { PriceRequestForm } from "@/components/wholesale/price-request-form";
import { getWholesaleAccess, getWholesaleProduct } from "@/lib/queries/wholesale";
import { getI18n } from "@/i18n/server";

export async function generateMetadata({ params }: PageProps<"/wholesale/products/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const product = await getWholesaleProduct(slug);
  return { title: product?.name ?? "404", robots: { index: false } };
}

export default async function WholesaleProductPage({ params }: PageProps<"/wholesale/products/[slug]">) {
  const [{ slug }, access, { t }] = await Promise.all([params, getWholesaleAccess(), getI18n()]);
  if (access.status !== "approved") redirect("/wholesale");
  const product = await getWholesaleProduct(slug);
  if (!product) notFound();
  const p = t.product;
  const s = t.shipping;

  return (
    <div className="container-page pb-8 pt-4 sm:pt-8">
      <Link href="/wholesale" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground"><ArrowLeft className="h-4 w-4" /> {t.wholesale.backToCatalog}</Link>
      <VariantImageProvider>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-14 xl:gap-20">
          <ProductGallery images={product.images} name={product.name} />
          <div className="min-w-0 lg:sticky lg:top-24 lg:self-start">
            <WholesalePurchasePanel product={product} terms={product.terms} />
            <PriceRequestForm productId={product.id} suggestedQty={Math.max(product.terms.moq, ...product.terms.tiers.map((x) => x.min_qty)) * 2} />
          </div>
        </div>
      </VariantImageProvider>

      <div className="mt-16 max-w-3xl space-y-10">
        {product.description && (
          <section>
            <h2 className="text-lg font-semibold">{p.description}</h2>
            <p className="mt-3 text-pretty leading-relaxed text-muted">{product.description}</p>
            {product.details.length > 0 && (
              <ul className="mt-4 space-y-2 text-muted">
                {product.details.map((d) => <li key={d} className="flex gap-3"><span className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-foreground" />{d}</li>)}
              </ul>
            )}
          </section>
        )}
        <section>
          <h2 className="text-lg font-semibold">{p.specifications}</h2>
          <dl className="mt-3 divide-y divide-border rounded-xl border border-border">
            {Object.entries(product.specifications).map(([k, v]) => (
              <div key={k} className="grid grid-cols-[40%_1fr] gap-4 px-4 py-3 text-sm"><dt className="font-medium">{k}</dt><dd className="text-muted">{String(v)}</dd></div>
            ))}
            <div className="grid grid-cols-[40%_1fr] gap-4 px-4 py-3 text-sm"><dt className="font-medium">{s.weight}</dt><dd className="text-muted">{product.weight_kg} kg</dd></div>
            <div className="grid grid-cols-[40%_1fr] gap-4 px-4 py-3 text-sm"><dt className="font-medium">{s.packageSize}</dt><dd className="text-muted">{product.length_cm} × {product.width_cm} × {product.height_cm} cm</dd></div>
            {product.sku && <div className="grid grid-cols-[40%_1fr] gap-4 px-4 py-3 text-sm"><dt className="font-medium">{p.sku}</dt><dd className="font-mono text-xs leading-5 text-muted">{product.sku}</dd></div>}
          </dl>
        </section>
      </div>
    </div>
  );
}
