/** Deposit payments (0028_deposits.sql). Safe to import on the client: no secrets, pure helpers. */

export type DepositSettings = {
  deposit_enabled: boolean;
  deposit_percent: number;
  deposit_min_total: number;
  balance_grace_days: number;
};

export type PaymentPlan = "full" | "deposit";
export type BalanceStatus = "none" | "not_due" | "due" | "paid" | "forfeited";

/** Whether an order of this total may be paid with a deposit. */
export function depositEligible(total: number, s: DepositSettings | null): s is DepositSettings {
  return Boolean(s?.deposit_enabled && total > 0 && total >= s.deposit_min_total);
}

/** The deposit for an order total, rounded up to a whole shilling (same as choose_deposit_plan). */
export function depositFor(total: number, percent: number) {
  return Math.ceil((total * percent) / 100);
}

/** What the next payment for an order must collect: the deposit or total while unpaid, then the balance. */
export function amountDue(o: { payment_status: string; payment_plan?: string | null; deposit_amount?: number | string | null; total: number | string; balance_status?: string | null; balance_amount?: number | string | null }) {
  if (o.payment_status === "pending") return Number(o.payment_plan === "deposit" ? o.deposit_amount : o.total);
  if (o.payment_status === "paid" && (o.balance_status === "not_due" || o.balance_status === "due")) return Number(o.balance_amount ?? 0);
  return 0;
}

/** A balance that can be paid now (requested, or early before the goods arrive). */
export const balanceOpen = (o: { payment_status: string; status: string; balance_status?: string | null }) =>
  o.payment_status === "paid" && o.status !== "cancelled" && (o.balance_status === "due" || o.balance_status === "not_due");
