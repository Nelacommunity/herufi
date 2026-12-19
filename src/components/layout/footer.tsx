import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { HerufiTechMark } from "@/components/layout/herufi-tech-mark";
import { NewsletterForm } from "@/components/layout/newsletter-form";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { getI18n } from "@/i18n/server";
import type { Category } from "@/lib/types";
import { categoryName } from "@/lib/utils";
import { HELP_TOPICS } from "@/lib/help";

export async function Footer({ categories }: { categories: Category[] }) {
  const { t, locale } = await getI18n();
  const f = t.footer;
  const policy = (slug: string) => ({ href: `/help/${slug}`, label: HELP_TOPICS.find((x) => x.slug === slug)?.[locale].title ?? slug });
  const columns = [
    { title: f.shop, links: [{ href: "/products?sort=newest", label: f.newArrivals }, { href: "/products?sort=popular", label: f.bestSellers }, { href: "/products?deals=1", label: f.deals }, { href: "/used", label: t.used.title }, { href: "/wholesale", label: t.wholesale.nav }, ...categories.slice(0, 5).map((c) => ({ href: `/categories/${c.slug}`, label: categoryName(t.categories, c) }))] },
    { title: f.help, links: [{ href: "/guides/buy-from-china-to-tanzania", label: t.footer.guide }, { href: "/help/shipping", label: f.shipping }, { href: "/help/returns", label: f.returns }, { href: "/help/faq", label: f.faq }, { href: "/help/contact", label: f.contact }, { href: "/account/orders", label: f.track }] },
    { title: f.company, links: [{ href: "/help/about", label: f.about }, policy("terms"), policy("refunds"), policy("privacy"), policy("payments"), policy("warranty"), policy("cookies")] },
  ];
  return (
    <footer className="mt-24 border-t border-border bg-surface">
      <div className="container-page grid gap-12 py-16 lg:grid-cols-[1.4fr_2fr] lg:gap-20">
        <div className="max-w-sm">
          <Logo className="text-[32px]" />
          <p className="mt-4 text-pretty text-muted">{f.blurb}</p>
          <p className="mb-3 mt-8 text-sm font-medium">{f.newsletter}</p>
          <NewsletterForm />
        </div>
        <div className="grid grid-cols-2 gap-10 sm:grid-cols-3">
          {columns.map((col) => (
            <div key={col.title}>
              <h3 className="text-sm font-semibold">{col.title}</h3>
              <ul className="mt-4 space-y-3">
                {col.links.map((l) => (
                  <li key={l.href}><Link href={l.href} className="text-sm text-muted transition-colors hover:text-foreground">{l.label}</Link></li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
      <div className="border-t border-border">
        <div className="container-page flex flex-col items-center justify-between gap-4 py-6 text-sm text-muted md:flex-row">
          <div className="flex flex-col items-center gap-1 md:items-start">
            <p>© {new Date().getFullYear()} Herufi. {f.rights}</p>
            <p className="inline-flex items-center gap-1.5 text-xs">
              {f.madeBy} <HerufiTechMark className="text-foreground" /> <span className="font-medium text-foreground">Herufi Tech</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <span className="flex flex-wrap items-center justify-center gap-1.5" aria-label={f.payments}>
              {["M-Pesa", "Tigo Pesa", "Airtel Money", "Visa", "Mastercard"].map((p) => (
                <span key={p} className="rounded-md border border-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">{p}</span>
              ))}
            </span>
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </div>
      </div>
    </footer>
  );
}
