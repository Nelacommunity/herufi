import type { Metadata } from "next";
import Link from "next/link";
import { Clock, Factory, PackageCheck, Search, Ship, XCircle } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Pagination } from "@/components/catalog/pagination";
import { WholesaleCard } from "@/components/wholesale/wholesale-card";
import { WholesaleSessionSync } from "@/components/wholesale/session-sync";
import { getWholesaleAccess, getWholesaleCategories, listWholesaleProducts } from "@/lib/queries/wholesale";
import { categoryName, cn } from "@/lib/utils";
import { getI18n } from "@/i18n/server";
import { fmt } from "@/i18n/config";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.wholesale.nav, robots: { index: false } };
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function WholesalePage({ searchParams }: PageProps<"/wholesale">) {
  const [params, access, { t }] = await Promise.all([searchParams, getWholesaleAccess(), getI18n()]);
  const w = t.wholesale;

  if (access.status !== "approved") {
    return (
      <div className="container-page pt-10 sm:pt-16">
        <WholesaleSessionSync approved={false} />
        <section className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-medium uppercase tracking-[0.12em] text-muted">{w.heroEyebrow}</p>
          <h1 className="mt-3 text-balance text-4xl font-semibold tracking-tight sm:text-5xl">{w.heroTitle}</h1>
          <p className="mx-auto mt-5 max-w-2xl text-pretty text-lg leading-relaxed text-muted">{w.heroText}</p>
        </section>

        <ul className="mx-auto mt-12 grid max-w-4xl gap-4 sm:grid-cols-3">
          {[[Factory, w.perk1], [PackageCheck, w.perk2], [Ship, w.perk3]].map(([Icon, text], i) => {
            const I = Icon as typeof Factory;
            return (
              <li key={i} className="rounded-2xl border border-border p-5">
                <I className="h-6 w-6" />
                <p className="mt-3 font-medium">{text as string}</p>
              </li>
            );
          })}
        </ul>

        <div className="mx-auto mt-12 max-w-xl">
          {access.status === "pending" ? (
            <div className="rounded-2xl bg-surface-2 p-6 text-center">
              <Clock className="mx-auto h-7 w-7" />
              <h2 className="mt-3 text-xl font-semibold">{w.pendingTitle}</h2>
              <p className="mt-2 text-muted">{w.pendingText}</p>
              <Link href="/help/contact" className="mt-4 inline-block text-sm font-medium underline underline-offset-4">{t.footer.contact}</Link>
            </div>
          ) : access.status === "rejected" ? (
            <div className="rounded-2xl bg-surface-2 p-6 text-center">
              <XCircle className="mx-auto h-7 w-7 text-sale" />
              <h2 className="mt-3 text-xl font-semibold">{w.rejectedTitle}</h2>
              <p className="mt-2 text-muted">{w.rejectedText}</p>
              {access.reviewNote && <p className="mt-3 text-sm">{fmt(w.reviewNote, { note: access.reviewNote })}</p>}
              <div className="mt-5 flex justify-center gap-2">
                <Link href="/wholesale/apply" className={buttonVariants({ size: "lg" })}>{w.apply}</Link>
                <Link href="/help/contact" className={buttonVariants({ size: "lg", variant: "secondary" })}>{t.footer.contact}</Link>
              </div>
            </div>
          ) : (
            <div className="text-center">
              <Link href={access.signedIn ? "/wholesale/apply" : "/login?next=/wholesale/apply"} className={buttonVariants({ size: "lg" })}>
                {access.signedIn ? w.apply : w.signInToApply}
              </Link>
            </div>
          )}
        </div>
      </div>
    );
  }

  const q = first(params.q)?.slice(0, 100) ?? "";
  const category = first(params.category) ?? "";
  const page = Math.max(1, Number(first(params.page)) || 1);
  const [{ items, total, pageCount }, categories] = await Promise.all([
    listWholesaleProducts({ q, category, page }),
    getWholesaleCategories(),
  ]);
  const chip = (active: boolean) => cn("shrink-0 rounded-full px-4 py-2 text-sm font-medium transition-colors", active ? "bg-foreground text-background" : "bg-surface-2 text-muted hover:text-foreground");
  const withCategory = (slug: string) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (slug) sp.set("category", slug);
    const s = sp.toString();
    return s ? `/wholesale?${s}` : "/wholesale";
  };

  return (
    <div className="container-page pt-8 sm:pt-12">
      <WholesaleSessionSync approved />
      <p className="text-sm font-medium uppercase tracking-[0.12em] text-muted">{w.heroEyebrow}{access.businessName ? ` · ${access.businessName}` : ""}</p>
      <h1 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">{w.catalogTitle}</h1>
      <p className="mt-3 max-w-2xl text-muted">{w.catalogText}</p>

      <form action="/wholesale" className="mt-8 flex max-w-xl gap-2" role="search">
        {category && <input type="hidden" name="category" value={category} />}
        <div className="relative flex-1">
          <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input name="q" defaultValue={q} placeholder={w.searchPlaceholder} aria-label={w.searchPlaceholder} maxLength={100}
            className="h-12 w-full rounded-full border border-border-strong bg-surface pl-11 pr-4 outline-none focus:border-foreground" />
        </div>
        <button type="submit" className={buttonVariants({ size: "lg" })}>{w.search}</button>
      </form>

      {categories.length > 1 && (
        <nav aria-label={t.nav.categories} className="-mx-4 mt-6 flex gap-2 overflow-x-auto px-4 no-scrollbar sm:mx-0 sm:flex-wrap sm:px-0">
          <Link href={withCategory("")} className={chip(!category)}>{w.all}</Link>
          {categories.map((c) => <Link key={c.id} href={withCategory(c.slug)} className={chip(category === c.slug)}>{categoryName(t.categories, c)}</Link>)}
        </nav>
      )}

      {items.length ? (
        <>
          <p className="mt-8 text-sm text-muted">{fmt(t.search.itemCount, { n: total })}</p>
          <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-3 xl:grid-cols-4">
            {items.map((p, i) => <WholesaleCard key={p.id} product={p} terms={p.terms} priority={i < 4} />)}
          </div>
          <Pagination page={page} pageCount={pageCount} basePath="/wholesale" params={params}
            labels={{ nav: t.catalog.pagination, prev: t.catalog.prev, next: t.catalog.next }} />
        </>
      ) : (
        <p className="mt-12 rounded-2xl bg-surface-2 p-10 text-center text-muted">{w.empty}</p>
      )}
    </div>
  );
}
