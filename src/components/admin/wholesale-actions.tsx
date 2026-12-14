"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { grantWholesaleByEmail, reviewWholesale } from "@/actions/wholesale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Status = "pending" | "approved" | "rejected";

/** Approve / reject / remove buttons for one wholesale account, with an optional note shown to the shopper. */
export function WholesaleReview({ userId, status }: { userId: string; status: Status }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const decide = (next: "approved" | "rejected" | "none") => start(async () => {
    const r = await reviewWholesale({ userId, status: next, note });
    if (r.ok) { toast.success(r.message); router.refresh(); } else toast.error(r.error);
  });
  return (
    <div className="flex flex-col gap-2 sm:items-end">
      {status !== "approved" && (
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Note to the shopper (optional)" aria-label="Note to the shopper"
          className="h-9 w-full rounded-lg border border-border-strong bg-surface px-3 text-sm outline-none focus:border-foreground sm:w-64" />
      )}
      <div className="flex gap-2">
        {status !== "approved" && <Button size="sm" loading={pending} onClick={() => decide("approved")}>Approve</Button>}
        {status === "pending" && <Button size="sm" variant="secondary" disabled={pending} className="text-sale" onClick={() => decide("rejected")}>Reject</Button>}
        {status === "approved" && <Button size="sm" variant="secondary" loading={pending} className="text-sale" onClick={() => decide("none")}>Remove wholesale access</Button>}
      </div>
    </div>
  );
}

/** Make an existing account a wholesaler without an application. */
export function GrantWholesaleForm() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [email, setEmail] = useState("");
  const [businessName, setBusinessName] = useState("");
  return (
    <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        const r = await grantWholesaleByEmail({ email, businessName });
        if (r.ok) { toast.success(r.message); setEmail(""); setBusinessName(""); router.refresh(); } else toast.error(r.error);
      });
    }}>
      <Input type="email" required placeholder="Customer email" aria-label="Customer email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-10 sm:w-64" />
      <Input required placeholder="Business name" aria-label="Business name" value={businessName} onChange={(e) => setBusinessName(e.target.value)} className="h-10 sm:w-56" />
      <Button type="submit" loading={pending}>Add wholesaler</Button>
    </form>
  );
}
