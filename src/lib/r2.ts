import "server-only";
import { AwsClient } from "aws4fetch";

/**
 * Cloudflare R2 (S3-compatible) image storage. Server-only: the keys never reach a browser or app.
 *
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY  an R2 API token with Object Read & Write
 *   R2_BUCKET                                              e.g. herufi-images
 *   NEXT_PUBLIC_IMAGES_URL                                 the bucket's public address, e.g. https://images.herufi.shop
 */
const accountId = process.env.R2_ACCOUNT_ID ?? "";
const bucket = process.env.R2_BUCKET ?? "";
export const IMAGES_URL = (process.env.NEXT_PUBLIC_IMAGES_URL ?? "").replace(/\/$/, "");

export const r2Configured = () =>
  Boolean(accountId && bucket && IMAGES_URL && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY);

let client: AwsClient | null = null;
function r2() {
  client ??= new AwsClient({
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    service: "s3",
    region: "auto",
  });
  return client;
}

const objectUrl = (key: string) =>
  `https://${accountId}.r2.cloudflarestorage.com/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

/** Public address of an object key. */
export const publicUrl = (key: string) => `${IMAGES_URL}/${key}`;

/** The object key of a public URL in our bucket, or null if it isn't one. */
export function keyFromUrl(url: string) {
  if (!IMAGES_URL || !url.startsWith(`${IMAGES_URL}/`)) return null;
  return url.slice(IMAGES_URL.length + 1).split("?")[0];
}

/** Uploads bytes; returns the public URL. Objects are immutable (new key per upload), so cache them for a year. */
export async function putObject(key: string, body: Uint8Array<ArrayBuffer>, contentType: string) {
  const res = await r2().fetch(objectUrl(key), {
    method: "PUT",
    body,
    headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=31536000, immutable" },
  });
  if (!res.ok) throw new Error(`R2 upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return publicUrl(key);
}

export async function deleteObject(key: string) {
  const res = await r2().fetch(objectUrl(key), { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(`R2 delete failed (${res.status})`);
}

/** Deletes every object under a prefix (e.g. one shopper's avatars). */
export async function deletePrefix(prefix: string) {
  const list = await r2().fetch(`https://${accountId}.r2.cloudflarestorage.com/${bucket}?list-type=2&prefix=${encodeURIComponent(prefix)}`);
  if (!list.ok) return;
  const keys = [...(await list.text()).matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  for (const key of keys) await deleteObject(key);
}
