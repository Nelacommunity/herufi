import "server-only";
import type { BuiltDocument } from "@/lib/documents/build";

/** Serves a built PDF: shown in the browser's viewer, or saved as a file with `download`. Never cached (it's private). */
export function pdfResponse(doc: BuiltDocument, download: boolean) {
  return new Response(Buffer.from(doc.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${doc.filename}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
