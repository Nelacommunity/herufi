import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/env";
import { applyScan, lookupScan, SCAN_EVENTS, type ScanEvent } from "@/lib/scan";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** The Herufi Admin app's session: its Supabase access token, so row-level security applies as that staff member. */
async function staffClient(request: NextRequest) {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return null;
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user } } = await db.auth.getUser(token);
  return user ? { db, user } : null;
}

/** GET ?code=<scanned text>: the order and the steps that apply to it now. */
export async function GET(request: NextRequest) {
  const s = await staffClient(request);
  if (!s) return NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });
  if (!(await rateLimit("scan", 240, 60))) return NextResponse.json({ ok: false, error: "Too many scans; wait a moment." }, { status: 429 });
  const result = await lookupScan(s.db, request.nextUrl.searchParams.get("code") ?? "");
  return NextResponse.json(result, { status: result.ok ? 200 : 404, headers: { "Cache-Control": "no-store" } });
}

/** POST { orderId, event, note? }: apply one step (status change, tracking entry, customer email). */
export async function POST(request: NextRequest) {
  const s = await staffClient(request);
  if (!s) return NextResponse.json({ ok: false, error: "Sign in again." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { orderId?: string; event?: string; note?: string } | null;
  if (!body?.orderId || !/^[0-9a-f-]{36}$/i.test(body.orderId) || !SCAN_EVENTS.includes(body.event as ScanEvent)) {
    return NextResponse.json({ ok: false, error: "Unknown order or step." }, { status: 400 });
  }
  const result = await applyScan(s.db, s.user.id, body.orderId, body.event as ScanEvent, body.note);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
