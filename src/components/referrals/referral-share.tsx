"use client";

import { Copy, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { useI18n } from "@/i18n/client";
import { cn } from "@/lib/utils";

export function ReferralShare({ link, shareText, className }: { link: string; shareText: string; className?: string }) {
  const { t } = useI18n();
  const r = t.referrals;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast.success(r.copied); } catch { toast.error(t.errors.generic); }
  };
  return (
    <div className={cn("rounded-2xl border border-border p-5", className)}>
      <p className="text-sm font-medium">{r.yourLink}</p>
      <p className="mt-2 break-all rounded-xl bg-surface-2 px-4 py-3 font-mono text-sm">{link}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={copy}><Copy className="h-4 w-4" /> {r.copy}</Button>
        <a href={`https://wa.me/?text=${encodeURIComponent(`${shareText} ${link}`)}`} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: "sm" })}>
          <MessageCircle className="h-4 w-4" /> {r.share}
        </a>
      </div>
    </div>
  );
}
