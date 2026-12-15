/** Referral programme (0029). Client-safe constants and helpers. */

/** Readable cookie holding the share code a visitor arrived with (?ref=CODE), claimed after sign-up. */
export const REFERRAL_COOKIE = "herufi_ref";

export type Reward = { type: "percentage" | "fixed"; value: number };

export type MyReferral = {
  code: string;
  enabled: boolean;
  friend_type: Reward["type"]; friend_value: number;
  reward_type: Reward["type"]; reward_value: number;
  min_subtotal: number; coupon_days: number;
  joined: number; rewarded: number;
  rewards: { code: string; type: Reward["type"]; value: number; min_subtotal: number; expires_at: string | null; used: boolean }[];
};
