import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/env";
import { putObject, r2Configured } from "@/lib/r2";
import { rateLimit } from "@/lib/rate-limit";

export const maxDuration = 60;

/**
 * Image uploads for the website, the admin app and the shopping app. Everything goes through here,
 * so the storage keys stay on the server.
 *
 * POST multipart/form-data: `file` (JPEG, PNG, WebP, AVIF or HEIC) and `kind`:
 *   product   staff with products.create or products.edit
 *   category  staff with categories.manage
 *   avatar    any signed-in user (stored under their own id)
 * Auth: the website's session cookie, or `Authorization: Bearer <Supabase access token>` from the apps.
 *
 * Images are re-encoded: rotated upright, metadata (including GPS) removed, scaled down to at most
 * 2400 px (avatars 800 px) and saved as WebP. Returns { url }.
 * Stored in Cloudflare R2 when it's configured, otherwise in Supabase Storage (same buckets as before).
 */
const KINDS = {
  product: { max: 2400, bucket: "product-images", folder: "products" },
  category: { max: 2400, bucket: "category-images", folder: "categories" },
  avatar: { max: 800, bucket: "avatars", folder: "avatars" },
} as const;
type Kind = keyof typeof KINDS;
const MAX_BYTES = 15 * 1024 * 1024;

export async function POST(request: NextRequest) {
  const bearer = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  const db = bearer
    ? createSupabaseClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${bearer}` } }, auth: { persistSession: false, autoRefreshToken: false } })
    : await createClient();
  const { data: { user } } = bearer ? await db.auth.getUser(bearer) : await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to upload images." }, { status: 401 });
  if (!(await rateLimit("upload", 60, 600))) return NextResponse.json({ error: "Too many uploads. Wait a few minutes." }, { status: 429 });

  const form = await request.formData().catch(() => null);
  const kind = String(form?.get("kind") ?? "") as Kind;
  const file = form?.get("file");
  if (!(kind in KINDS)) return NextResponse.json({ error: "Unknown upload type." }, { status: 400 });
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose an image to upload." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "Images can be at most 15 MB." }, { status: 413 });

  if (kind !== "avatar") {
    const perms = kind === "product" ? ["products.create", "products.edit"] : ["categories.manage"];
    const checks = await Promise.all(perms.map((p) => db.rpc("has_permission", { p })));
    if (!checks.some((c) => c.data === true)) return NextResponse.json({ error: "You don't have permission to upload these images." }, { status: 403 });
  }

  // Decoding the image is also the real type check: anything sharp can't read is refused.
  let webp: Buffer;
  try {
    const input = Buffer.from(await file.arrayBuffer());
    const meta = await sharp(input).metadata();
    if (!meta.format || !["jpeg", "png", "webp", "avif", "heif", "gif"].includes(meta.format)) throw new Error("format");
    webp = await sharp(input, { failOn: "error" })
      .rotate()
      .resize({ width: KINDS[kind].max, height: KINDS[kind].max, fit: "inside", withoutEnlargement: true })
      .webp({ quality: kind === "avatar" ? 80 : 85 })
      .toBuffer();
  } catch {
    return NextResponse.json({ error: "That file isn't a supported image (JPEG, PNG, WebP, AVIF or HEIC)." }, { status: 415 });
  }

  const name = `${randomUUID()}.webp`;
  const path = kind === "avatar" ? `${user.id}/${name}` : `${new Date().toISOString().slice(0, 7)}/${name}`;
  try {
    if (r2Configured()) {
      const url = await putObject(`${KINDS[kind].folder}/${path}`, new Uint8Array(webp), "image/webp");
      return NextResponse.json({ url });
    }
    const admin = createAdminClient();
    const { error } = await admin.storage.from(KINDS[kind].bucket).upload(path, webp, { contentType: "image/webp", cacheControl: "31536000" });
    if (error) throw error;
    return NextResponse.json({ url: admin.storage.from(KINDS[kind].bucket).getPublicUrl(path).data.publicUrl });
  } catch (err) {
    console.error("Upload failed", kind, err);
    return NextResponse.json({ error: "The upload failed. Please try again." }, { status: 502 });
  }
}
