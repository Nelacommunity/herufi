"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Download, Mail } from "lucide-react";
import { Button, buttonVariants, type ButtonSize } from "@/components/ui/button";
import { emailInvoice, emailQuotation } from "@/actions/documents";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/config";
import { cn } from "@/lib/utils";

/** "Download PDF" + "Email it" for an invoice or a quotation. */
export function DocumentActions({ kind, number, downloadLabel, emailLabel, size = "sm", className }: {
  kind: "invoice" | "quotation";
  number: string;
  downloadLabel?: string;
  emailLabel?: string;
  size?: ButtonSize;
  className?: string;
}) {
  const { t } = useI18n();
  const d = t.documents;
  const [pending, start] = useTransition();
  const href = `/api/documents/${kind}/${encodeURIComponent(number)}`;

  const send = () => start(async () => {
    const res = await (kind === "invoice" ? emailInvoice(number) : emailQuotation(number));
    if (res.ok) toast.success(fmt(d.sentTo, { email: res.data?.email ?? "" }));
    else toast.error(res.error);
  });

  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      <a href={href} target="_blank" rel="noopener" className={buttonVariants({ variant: "secondary", size })}>
        <Download className="h-4 w-4" /> {downloadLabel ?? d.downloadPdf}
      </a>
      <Button variant="soft" size={size} onClick={send} loading={pending} disabled={pending}>
        <Mail className="h-4 w-4" /> {pending ? d.sending : (emailLabel ?? d.emailMe)}
      </Button>
    </div>
  );
}
