import "server-only";
import type { Locale } from "@/i18n/config";
import { BUSINESS } from "@/lib/business";
import { SITE_URL } from "@/lib/env";
import { emailConfigured, sendEmail, type EmailResult } from "@/lib/email";
import { formatPrice } from "@/lib/utils";
import { buildInvoice, buildQuotation, type BuiltDocument } from "@/lib/documents/build";

const COPY: Record<Locale, {
  hi: string;
  invoice: (n: string) => { subject: string; title: string; body: string };
  proforma: (n: string) => { subject: string; title: string; body: string };
  quotation: (n: string, valid: string) => { subject: string; title: string; body: string };
  total: string; open: Record<"order" | "quotes", string>; help: string;
}> = {
  en: {
    hi: "Hi",
    invoice: (n) => ({ subject: `Your Herufi invoice ${n}`, title: "Your invoice", body: `Your invoice ${n} is attached as a PDF. Keep it for your records.` }),
    proforma: (n) => ({ subject: `Proforma invoice ${n} from Herufi`, title: "Your proforma invoice", body: `Your proforma invoice ${n} is attached as a PDF. It is not a receipt: the order is confirmed once it's paid.` }),
    quotation: (n, valid) => ({ subject: `Your Herufi quotation ${n}`, title: "Your quotation", body: `Your quotation ${n} is attached as a PDF. It is valid until ${valid}. Prices and stock are confirmed again when you place the order.` }),
    total: "Total",
    open: { order: "View your order", quotes: "View your quotations" },
    help: "Questions? Contact us on",
  },
  sw: {
    hi: "Habari",
    invoice: (n) => ({ subject: `Ankara yako ya Herufi ${n}`, title: "Ankara yako", body: `Ankara yako ${n} imeambatishwa kama PDF. Ihifadhi kwa kumbukumbu zako.` }),
    proforma: (n) => ({ subject: `Ankara ya awali ${n} kutoka Herufi`, title: "Ankara yako ya awali", body: `Ankara yako ya awali ${n} imeambatishwa kama PDF. Si risiti: oda inathibitishwa ikishalipwa.` }),
    quotation: (n, valid) => ({ subject: `Nukuu yako ya bei ya Herufi ${n}`, title: "Nukuu yako ya bei", body: `Nukuu yako ${n} imeambatishwa kama PDF. Inatumika hadi ${valid}. Bei na upatikanaji vinathibitishwa tena unapoweka oda.` }),
    total: "Jumla",
    open: { order: "Tazama oda yako", quotes: "Tazama nukuu zako" },
    help: "Una swali? Wasiliana nasi kwa",
  },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function documentEmail(doc: BuiltDocument, link: string, linkKind: "order" | "quotes", name?: string | null) {
  const c = COPY[doc.locale];
  const copy = doc.kind === "quotation" ? c.quotation(doc.number, doc.validUntil ?? "") : c[doc.kind](doc.number);
  const first = (name ?? "").trim().split(/\s+/)[0];
  const html = `<!doctype html>
<html lang="${doc.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(copy.subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f3ef;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3ef;padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:32px 28px">
        <tr><td style="font-family:Georgia,serif;font-size:26px;color:#121212;padding-bottom:24px">herufi</td></tr>
        <tr><td style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#6b6a66;padding-bottom:6px">${esc(doc.number)}</td></tr>
        <tr><td style="font-size:24px;font-weight:600;color:#121212;line-height:1.25;padding-bottom:16px">${esc(copy.title)}</td></tr>
        <tr><td style="font-size:15px;line-height:1.6;color:#121212">
          ${first ? `<p style="margin:0 0 12px">${c.hi} ${esc(first)},</p>` : ""}
          <p style="margin:0 0 12px">${esc(copy.body)}</p>
          <p style="margin:0 0 12px"><strong>${c.total}: ${esc(formatPrice(doc.total))}</strong></p>
        </td></tr>
        <tr><td style="padding:12px 0 8px"><a href="${esc(link)}" style="display:inline-block;background:#121212;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;border-radius:999px">${c.open[linkKind]}</a></td></tr>
        <tr><td style="padding-top:24px;border-top:1px solid #ebe9e4;font-size:13px;line-height:1.5;color:#6b6a66">
          ${c.help} ${esc(BUSINESS.phone)} · ${esc(BUSINESS.email)}<br>Herufi · ${esc(BUSINESS.address)}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  const text = [copy.title, "", ...(first ? [`${c.hi} ${first},`, ""] : []), copy.body, `${c.total}: ${formatPrice(doc.total)}`, "", `${c.open[linkKind]}: ${link}`, "", `${c.help} ${BUSINESS.phone} · ${BUSINESS.email}`].join("\n");
  return { subject: copy.subject, html, text };
}

const notConfigured: EmailResult = { ok: false, error: "Email is not configured", retryable: false };

/** Emails an order's invoice (or proforma invoice) as a PDF attachment to the order's email address. */
export async function sendInvoiceEmail(orderId: string, opts: { name?: string | null; orderNumber: string; guestLink?: string }): Promise<EmailResult> {
  if (!emailConfigured()) return notConfigured;
  const doc = await buildInvoice(orderId);
  if (!doc) return { ok: false, error: "Order not found", retryable: false };
  if (!doc.email) return { ok: false, error: "This order has no email address (the invoice link went by SMS).", retryable: false };
  const link = opts.guestLink ?? `${SITE_URL}/account/orders/${encodeURIComponent(opts.orderNumber)}`;
  return sendEmail({ to: doc.email, ...documentEmail(doc, link, "order", opts.name), attachments: [{ filename: doc.filename, content: doc.pdf }] });
}

/** Emails a quotation as a PDF attachment to the customer it was made for. */
export async function sendQuotationEmail(quoteId: string, opts: { name?: string | null } = {}): Promise<EmailResult> {
  if (!emailConfigured()) return notConfigured;
  const doc = await buildQuotation(quoteId);
  if (!doc) return { ok: false, error: "Quotation not found", retryable: false };
  return sendEmail({
    to: doc.email,
    ...documentEmail(doc, `${SITE_URL}/account/quotations`, "quotes", opts.name),
    attachments: [{ filename: doc.filename, content: doc.pdf }],
  });
}
