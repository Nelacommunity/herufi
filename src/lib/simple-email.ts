import "server-only";
import { BUSINESS } from "@/lib/business";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A plain branded email: title, a few paragraphs, one button. Same look as the order emails. */
export function simpleEmail(o: { lang: "en" | "sw"; subject: string; title: string; paragraphs: string[]; cta: string; link: string; name?: string | null }) {
  const first = (o.name ?? "").trim().split(/\s+/)[0];
  const hi = o.lang === "sw" ? "Habari" : "Hi";
  const html = `<!doctype html><html lang="${o.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f3ef;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3ef;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:32px 28px">
<tr><td style="font-family:Georgia,serif;font-size:26px;color:#121212;padding-bottom:24px">herufi</td></tr>
<tr><td style="font-size:24px;font-weight:600;color:#121212;line-height:1.25;padding-bottom:16px">${esc(o.title)}</td></tr>
<tr><td style="font-size:15px;line-height:1.6;color:#121212">${first ? `<p style="margin:0 0 12px">${hi} ${esc(first)},</p>` : ""}${o.paragraphs.map((p) => `<p style="margin:0 0 12px;white-space:pre-line">${esc(p)}</p>`).join("")}</td></tr>
<tr><td style="padding:12px 0 8px"><a href="${esc(o.link)}" style="display:inline-block;background:#121212;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;border-radius:999px">${esc(o.cta)}</a></td></tr>
<tr><td style="padding-top:24px;border-top:1px solid #ebe9e4;font-size:13px;line-height:1.5;color:#6b6a66">${esc(BUSINESS.phone)} · ${esc(BUSINESS.email)}<br>Herufi · ${esc(BUSINESS.address)}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [o.title, "", ...(first ? [`${hi} ${first},`, ""] : []), ...o.paragraphs, "", `${o.cta}: ${o.link}`, "", `${BUSINESS.phone} · ${BUSINESS.email}`].join("\n");
  return { subject: o.subject, html, text };
}
