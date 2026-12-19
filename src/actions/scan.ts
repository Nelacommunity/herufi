"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth";
import { applyScan, lookupScan, SCAN_EVENTS, type ScanEvent, type ScanOrder } from "@/lib/scan";

export async function scanLookup(code: string): Promise<{ ok: true; order: ScanOrder } | { ok: false; error: string }> {
  if (!(await getUser())) return { ok: false, error: "Sign in again." };
  return lookupScan(await createClient(), code.slice(0, 500));
}

export async function scanApply(orderId: string, event: ScanEvent, note?: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const user = await getUser();
  if (!user) return { ok: false, error: "Sign in again." };
  if (!/^[0-9a-f-]{36}$/i.test(orderId) || !SCAN_EVENTS.includes(event)) return { ok: false, error: "Unknown order or step." };
  const result = await applyScan(await createClient(), user.id, orderId, event, note);
  if (result.ok) revalidatePath("/admin/orders", "layout");
  return result;
}
