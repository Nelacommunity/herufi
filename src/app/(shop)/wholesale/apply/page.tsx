import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { WholesaleApplyForm } from "@/components/wholesale/apply-form";
import { requireUser } from "@/lib/auth";
import { getWholesaleAccess } from "@/lib/queries/wholesale";
import { getI18n } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.wholesale.applyTitle, robots: { index: false } };
}

export default async function WholesaleApplyPage() {
  await requireUser("/wholesale/apply");
  const [access, { t }] = await Promise.all([getWholesaleAccess(), getI18n()]);
  if (access.status === "approved") redirect("/wholesale");
  const w = t.wholesale;

  return (
    <div className="container-page max-w-xl pt-8 sm:pt-12">
      <Link href="/wholesale" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground"><ArrowLeft className="h-4 w-4" /> {w.nav}</Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">{w.applyTitle}</h1>
      <p className="mt-3 text-muted">{w.applyText}</p>
      <div className="mt-8">
        <WholesaleApplyForm initial={{
          businessName: access.businessName ?? "",
          businessType: access.businessType ?? "",
          tin: access.tin ?? "",
          message: access.message ?? "",
        }} />
      </div>
    </div>
  );
}
