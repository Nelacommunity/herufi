import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck, PackageSearch } from "lucide-react";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { ProductGrid } from "@/components/product/product-grid";
import { Pagination } from "@/components/catalog/pagination";
import { EmptyState } from "@/components/ui/empty-state";
import { listProducts } from "@/lib/queries/catalog";
import { getI18n } from "@/i18n/server";
import { USED_GRADES } from "@/lib/used";
import { pageAlternates } from "@/lib/seo";
import { cn } from "@/lib/utils";

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await getI18n();
  return { title: t.used.title, description: t.used.intro, alternates: pageAlternates("/used", locale) };
}

/** Second-hand items Herufi inspected and tested, each with a full condition report. */
export default async function UsedPage({ searchParams }: PageProps<"/used">) {
  const params = await searchParams;
  const { t } = await getI18n();
  const u = t.used;
  const c = t.catalog;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const condition = USED_GRADES.find((g) => g === first(params.condition));
  const page = Math.max(1, Math.min(500, Number(first(params.page)) || 1));
  const result = await listProducts({ used: true, condition, page, sort: "newest" });

  return (
    <div className="container-page pb-8 pt-6 sm:pt-10">
      <Breadcrumbs items={[{ label: t.common.home, href: "/" }, { label: u.title, href: "/used" }]} />
      <h1 className="mt-5 text-balance text-4xl font-semibold tracking-tight sm:text-5xl">{u.title}</h1>
      <p className="mt-3 flex max-w-2xl gap-2 text-muted"><BadgeCheck className="mt-0.5 h-5 w-5 shrink-0 text-success" /> {u.intro}</p>
      <div className="-mx-4 mt-6 flex gap-2 overflow-x-auto px-4 no-scrollbar sm:mx-0 sm:px-0">
        {[undefined, ...USED_GRADES].map((g) => (
          <Link key={g ?? "all"} href={g ? `/used?condition=${g}` : "/used"} title={g ? u.gradeHelp[g] : undefined}
            className={cn("shrink-0 rounded-full border px-3.5 py-1.5 text-sm transition-colors", condition === g ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground")}>
            {g ? u.grades[g] : u.all}
          </Link>
        ))}
      </div>
      {condition && <p className="mt-3 text-sm text-muted">{u.gradeHelp[condition]}</p>}
      {result.items.length ? (
        <>
          <ProductGrid products={result.items} columns={4} priorityCount={4} className="mt-8" />
          <Pagination page={result.page} pageCount={result.pageCount} basePath="/used" params={params} labels={{ nav: c.pagination, prev: c.prev, next: c.next }} />
        </>
      ) : (
        <EmptyState icon={<PackageSearch />} title={u.empty} description={u.emptyDesc} />
      )}
    </div>
  );
}
