import Link from "next/link";
import { redirect } from "next/navigation";
import { ShoppingBag } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { SavedBagActions } from "@/components/bags/saved-bag-actions";
import { getI18n } from "@/i18n/server";
import { fmt } from "@/i18n/config";
import { getUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/utils";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.savedBags.title };
}

export default async function SavedBagsPage() {
  const user = await getUser();
  if (!user) redirect("/login?next=/account/saved-bags");
  const [{ t, locale }, supabase] = await Promise.all([getI18n(), createClient()]);
  const b = t.savedBags;
  const { data } = await supabase.from("saved_carts").select("id, name, items, created_at").eq("user_id", user.id).order("created_at", { ascending: false });
  const bags = (data ?? []) as { id: string; name: string; items: { quantity: number }[]; created_at: string }[];

  return (
    <div>
      <h2 className="text-2xl font-semibold tracking-tight">{b.title}</h2>
      <p className="mt-1 text-muted">{b.intro}</p>
      {bags.length ? (
        <ul className="mt-6 space-y-3">
          {bags.map((bag) => (
            <li key={bag.id} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border p-5">
              <div>
                <p className="font-semibold">{bag.name}</p>
                <p className="mt-0.5 text-sm text-muted">{fmt(b.items, { n: bag.items.reduce((n, i) => n + Number(i.quantity), 0).toLocaleString() })} · {formatDate(bag.created_at, "short", locale)}</p>
              </div>
              <SavedBagActions id={bag.id} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<ShoppingBag />} title={b.empty} description={b.emptyDesc}
          action={<Link href="/cart" className={buttonVariants({ size: "lg" })}>{t.documents.goToBag}</Link>} />
      )}
    </div>
  );
}
