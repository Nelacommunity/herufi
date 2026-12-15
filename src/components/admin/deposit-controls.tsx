"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { extendBalance, requestBalance } from "@/actions/admin";
import { Button } from "@/components/ui/button";

/** Staff controls for a deposit order's balance. */
export function DepositControls({ orderId, balanceStatus }: { orderId: string; balanceStatus: string }) {
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) => start(async () => {
    const res = await fn();
    if (res.ok) toast.success(res.message ?? "Done");
    else toast.error(res.error ?? "Something went wrong");
  });
  if (balanceStatus === "not_due") {
    return (
      <div className="mt-3">
        <Button size="xs" onClick={() => run(() => requestBalance(orderId))} loading={pending} disabled={pending}>Arrived in Tanzania: request balance</Button>
        <p className="mt-2 text-xs text-muted">Emails the customer a pay link and starts the deadline.</p>
      </div>
    );
  }
  if (balanceStatus === "due") {
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="xs" variant="soft" onClick={() => run(() => extendBalance(orderId, 7))} loading={pending} disabled={pending}>Give 7 more days</Button>
      </div>
    );
  }
  return null;
}
