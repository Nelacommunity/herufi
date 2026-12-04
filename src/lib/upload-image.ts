"use client";

/**
 * Uploads an image through /api/uploads and returns its public URL.
 * Photos are scaled down in the browser first (max 2400 px, JPEG), because Vercel refuses request
 * bodies over 4.5 MB and phone photos are often bigger. The server then re-encodes and stores it.
 */
export type UploadKind = "product" | "category" | "avatar";

const MAX_SIDE = 2400;
const SEND_AS_IS = 3.5 * 1024 * 1024;

async function shrink(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file; // a format this browser can't draw (e.g. HEIC outside Safari): let the server handle it
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= SEND_AS_IS) { bitmap.close(); return file; }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? file), "image/jpeg", 0.9));
}

export async function uploadImage(file: File, kind: UploadKind): Promise<string> {
  const body = new FormData();
  body.set("kind", kind);
  const blob = await shrink(file);
  body.set("file", blob, file.name.replace(/\.\w+$/, blob === file ? "$&" : ".jpg"));
  const res = await fetch("/api/uploads", { method: "POST", body });
  const json = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!res.ok || !json?.url) {
    throw new Error(json?.error ?? (res.status === 413 ? "That image is too large. Try a smaller photo." : "The upload failed. Please try again."));
  }
  return json.url;
}
