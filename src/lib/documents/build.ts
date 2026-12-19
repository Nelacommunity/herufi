import "server-only";
import type { Locale } from "@/i18n/config";
import { isLocale } from "@/i18n/config";
import { dictionaries } from "@/i18n/dictionaries";
import { createAdminClient } from "@/lib/supabase/admin";
import { BUSINESS, LEGAL_NAME } from "@/lib/business";
import { formatDate, formatPrice } from "@/lib/utils";
import { renderPdf, type PdfDocument } from "@/lib/documents/pdf";
import { SITE_URL } from "@/lib/env";
import { orderToken } from "@/lib/order-link";

/** Fixed wording for the PDFs (kept here, like the order emails, rather than in the UI dictionaries). */
const L = {
  en: {
    invoice: "Invoice", proforma: "Proforma invoice", quotation: "Quotation",
    invoiceNo: "Invoice no.", quoteNo: "Quotation no.", orderNo: "Order no.", date: "Date", orderDate: "Order date",
    validUntil: "Valid until", payment: "Payment", delivery: "Delivery",
    billTo: "Bill to", preparedFor: "Prepared for", tin: "TIN", vrn: "VRN",
    item: "Item", qty: "Qty", unit: "Unit price", amount: "Amount",
    subtotal: "Subtotal", discount: "Discount", shipping: "Shipping", tax: "VAT (18%)", total: "Total (TZS)", free: "Free",
    paid: "Paid", unpaid: "Awaiting payment", refunded: "Refunded", cancelled: "Cancelled", wholesale: "Wholesale",
    depositPaid: "Deposit paid", depositDue: "Deposit due now", balanceDue: "Balance due", balanceOnArrival: "Balance due on arrival", balancePaid: "Balance paid",
    depositNote: (days: number | null) => `Deposit order: the balance is requested when the order arrives in Tanzania and must be paid${days ? ` within ${days} days of the request` : ""} before delivery; otherwise the order is cancelled and the deposit is not refunded.`,
    endingIn: (brand: string, last4: string) => `${brand} ending ${last4}`,
    notes: {
      invoice: "Thank you for shopping with Herufi. Amounts are in Tanzanian shillings (TZS); VAT is shown separately.",
      proforma: "This is a proforma invoice, not a receipt. Stock is held for a short time while the order is unpaid; pay from your order page at herufi.shop.",
      quotation: (date: string) => `This quotation is valid until ${date}. Prices are in Tanzanian shillings (TZS) and are confirmed again when you place the order; stock is not reserved.`,
      howToOrder: "To order, add these items to your bag at herufi.shop and check out, or contact us and quote the number above.",
      wholesale: "Wholesale prices: minimum order quantities and carton multiples apply per product.",
      questions: (phone: string, email: string) => `Questions? ${phone} · ${email}`,
    },
    page: (p: number, n: number) => `Page ${p} of ${n}`,
    scanOrder: "Scan to view this order and its delivery status at herufi.shop",
    scanQuote: "Scan to see your quotations at herufi.shop",
  },
  sw: {
    invoice: "Ankara", proforma: "Ankara ya awali (proforma)", quotation: "Nukuu ya bei",
    invoiceNo: "Namba ya ankara", quoteNo: "Namba ya nukuu", orderNo: "Namba ya oda", date: "Tarehe", orderDate: "Tarehe ya oda",
    validUntil: "Inatumika hadi", payment: "Malipo", delivery: "Usafirishaji",
    billTo: "Kwa", preparedFor: "Imeandaliwa kwa", tin: "TIN", vrn: "VRN",
    item: "Bidhaa", qty: "Idadi", unit: "Bei ya kimoja", amount: "Kiasi",
    subtotal: "Jumla ndogo", discount: "Punguzo", shipping: "Usafirishaji", tax: "VAT (18%)", total: "Jumla (TZS)", free: "Bure",
    paid: "Imelipwa", unpaid: "Inasubiri malipo", refunded: "Imerudishwa", cancelled: "Imeghairiwa", wholesale: "Jumla (wholesale)",
    depositPaid: "Kianzio kimelipwa", depositDue: "Kianzio cha kulipa sasa", balanceDue: "Salio linalodaiwa", balanceOnArrival: "Salio (oda ikifika)", balancePaid: "Salio limelipwa",
    depositNote: (days: number | null) => `Oda ya kianzio: salio linaombwa oda ikifika Tanzania na lazima lilipwe${days ? ` ndani ya siku ${days} tangu kuombwa` : ""} kabla ya kuletewa; vinginevyo oda inaghairiwa na kianzio hakirudishwi.`,
    endingIn: (brand: string, last4: string) => `${brand} inayoishia ${last4}`,
    notes: {
      invoice: "Asante kwa kununua Herufi. Kiasi kiko kwa shilingi za Tanzania (TZS); VAT imeonyeshwa peke yake.",
      proforma: "Hii ni ankara ya awali, si risiti. Bidhaa zinashikiliwa kwa muda mfupi oda ikiwa haijalipwa; lipa kupitia ukurasa wa oda yako herufi.shop.",
      quotation: (date: string) => `Nukuu hii inatumika hadi ${date}. Bei ziko kwa shilingi za Tanzania (TZS) na zinathibitishwa tena unapoweka oda; bidhaa hazijashikiliwa.`,
      howToOrder: "Kuagiza, weka bidhaa hizi kwenye kikapu chako herufi.shop kisha lipia, au wasiliana nasi ukitaja namba iliyo juu.",
      wholesale: "Bei za jumla: kiwango cha chini cha oda na idadi kwa katoni vinatumika kwa kila bidhaa.",
      questions: (phone: string, email: string) => `Una swali? ${phone} · ${email}`,
    },
    page: (p: number, n: number) => `Ukurasa ${p} kati ya ${n}`,
    scanOrder: "Skani kuona oda hii na hali ya usafirishaji wake herufi.shop",
    scanQuote: "Skani kuona nukuu zako herufi.shop",
  },
} satisfies Record<Locale, unknown>;

export type DocKind = "invoice" | "proforma" | "quotation";
export type BuiltDocument = { kind: DocKind; number: string; title: string; filename: string; email: string; locale: Locale; total: number; validUntil?: string; pdf: Uint8Array };

function seller(): string[] {
  return [
    LEGAL_NAME,
    BUSINESS.address,
    `${BUSINESS.email} · ${BUSINESS.phone} · herufi.shop`,
    [BUSINESS.tin && `TIN ${BUSINESS.tin}`, BUSINESS.vrn && `VRN ${BUSINESS.vrn}`].filter(Boolean).join(" · "),
  ].filter(Boolean);
}

const money = (n: unknown) => formatPrice(Number(n ?? 0));
const qty = (n: unknown) => Number(n ?? 0).toLocaleString("en-US");

/** HF-100329 → INV-100329. One invoice per order, so the number follows the order number. */
export const invoiceNumber = (orderNumber: string) => `INV-${orderNumber.replace(/^[A-Z]+-/, "")}`;

type InvoiceOrder = {
  id: string; order_number: string; email: string; user_id: string | null; locale: string | null; status: string;
  payment_status: string; payment_method: { brand?: string; last4?: string } | null; delivery_method: string; is_wholesale?: boolean | null;
  subtotal: number; discount: number; coupon_code: string | null; shipping: number; tax: number; total: number; created_at: string;
  payment_plan?: string | null; deposit_amount?: number | null; balance_amount?: number | null; balance_status?: string | null;
  shipping_address: { full_name?: string; line1?: string; line2?: string | null; city?: string; region?: string | null; phone?: string | null };
  items: { product_name: string; variant: string | null; quantity: number; price: number }[];
};

/** Builds the invoice (or proforma invoice, while unpaid) for one order. Callers check access first. */
export async function buildInvoice(orderId: string, localeOverride?: Locale): Promise<BuiltDocument | null> {
  const db = createAdminClient();
  const { data } = await db.from("orders")
    .select("*, items:order_items(product_name, variant, quantity, price)")
    .eq("id", orderId).maybeSingle();
  if (!data) return null;
  const order = data as unknown as InvoiceOrder;
  const locale: Locale = localeOverride ?? (isLocale(order.locale) ? order.locale : "sw");
  const t = L[locale];
  const deliveryLabels = dictionaries[locale].checkout.deliveryMethods;

  // A wholesale buyer's business name and TIN go on the invoice.
  let business: { business_name: string | null; business_tin: string | null } | null = null;
  if (order.user_id) {
    const { data: p } = await db.from("profiles").select("business_name, business_tin, wholesale_status").eq("user_id", order.user_id).maybeSingle();
    if (p && p.wholesale_status === "approved") business = p;
  }

  const paid = order.payment_status === "paid" || order.payment_status === "refunded";
  const graceDays = order.payment_plan === "deposit"
    ? ((await db.from("payment_settings").select("balance_grace_days").maybeSingle()).data?.balance_grace_days ?? null)
    : null;
  const kind: DocKind = paid ? "invoice" : "proforma";
  const number = paid ? invoiceNumber(order.order_number) : `PF-${order.order_number.replace(/^[A-Z]+-/, "")}`;
  const a = order.shipping_address ?? {};
  const deposit = order.payment_plan === "deposit";
  const balanceOwed = deposit && (order.balance_status === "not_due" || order.balance_status === "due");
  const stamp: PdfDocument["stamp"] =
    order.payment_status === "refunded" ? { text: t.refunded, tone: "muted" }
    : order.status === "cancelled" ? { text: t.cancelled, tone: "muted" }
    : paid && balanceOwed ? { text: t.depositPaid, tone: "warning" }
    : paid ? { text: t.paid, tone: "success" }
    : { text: t.unpaid, tone: "warning" };
  const pm = order.payment_method;

  const doc: PdfDocument = {
    title: paid ? t.invoice : t.proforma,
    subject: `${paid ? t.invoice : t.proforma} ${number}`,
    stamp,
    seller: seller(),
    meta: [
      [t.invoiceNo, number],
      [t.orderNo, order.order_number],
      [t.date, formatDate(order.created_at, "long", locale)],
      [t.delivery, deliveryLabels[order.delivery_method]?.label ?? order.delivery_method],
      ...(pm?.last4 ? [[t.payment, t.endingIn(pm.brand ?? "", pm.last4)] as [string, string]] : pm?.brand ? [[t.payment, pm.brand] as [string, string]] : []),
    ],
    billToLabel: t.billTo,
    billTo: [
      business?.business_name || a.full_name || order.email,
      ...(business?.business_name && a.full_name ? [a.full_name] : []),
      ...(business?.business_tin ? [`${t.tin}: ${business.business_tin}`] : []),
      [a.line1, a.line2].filter(Boolean).join(", "),
      [a.city, a.region].filter(Boolean).join(", "),
      [a.phone, order.email].filter(Boolean).join(" · "),
    ].filter((s): s is string => Boolean(s)),
    columns: { item: t.item, qty: t.qty, unit: t.unit, amount: t.amount },
    lines: order.items.map((i) => ({ name: i.product_name, detail: i.variant, qty: qty(i.quantity), unit: money(i.price), amount: money(Number(i.price) * i.quantity) })),
    totals: [
      ...totals(t, order),
      ...(deposit ? [
        paid ? { label: t.depositPaid, value: `-${money(order.deposit_amount)}` } : { label: t.depositDue, value: money(order.deposit_amount), strong: true },
        order.balance_status === "paid" ? { label: t.balancePaid, value: money(order.balance_amount) }
          : { label: order.balance_status === "due" ? t.balanceDue : t.balanceOnArrival, value: money(order.balance_amount), strong: paid && balanceOwed },
      ] : []),
    ],
    notes: [paid ? t.notes.invoice : t.notes.proforma, ...(deposit && order.balance_status !== "paid" ? [t.depositNote(graceDays)] : []), t.notes.questions(BUSINESS.phone, BUSINESS.email)],
    footer: `${LEGAL_NAME} · herufi.shop`,
    // The QR opens this order: the account page for signed-in customers, the private status link for guests.
    codes: {
      barcode: number,
      qr: order.user_id ? `${SITE_URL}/account/orders/${encodeURIComponent(order.order_number)}` : `${SITE_URL}/checkout/success?order=${encodeURIComponent(order.order_number)}&t=${orderToken(order.order_number)}`,
      caption: t.scanOrder,
    },
    pageLabel: t.page,
  };

  return {
    kind, number, title: doc.subject, email: order.email, locale, total: Number(order.total),
    filename: `Herufi-${number}.pdf`,
    pdf: await renderPdf(doc),
  };
}

function totals(t: (typeof L)[Locale], d: { subtotal: number; discount: number; coupon_code: string | null; shipping: number; tax: number; total: number }) {
  return [
    { label: t.subtotal, value: money(d.subtotal) },
    ...(Number(d.discount) > 0 ? [{ label: d.coupon_code ? `${t.discount} (${d.coupon_code})` : t.discount, value: `-${money(d.discount)}` }] : []),
    { label: t.shipping, value: Number(d.shipping) === 0 ? t.free : money(d.shipping) },
    { label: t.tax, value: money(d.tax) },
    { label: t.total, value: money(d.total), strong: true },
  ];
}

export type QuoteRow = {
  id: string; quote_number: string; user_id: string; email: string; locale: string;
  customer: { full_name?: string; phone?: string; business_name?: string; business_tin?: string };
  items: { product_name: string; variant_label: string | null; quantity: number; unit_price: number; line_total: number; product_slug?: string | null; image_url?: string | null; product_id?: string; variant_id?: string | null }[];
  subtotal: number; discount: number; coupon_code: string | null; shipping: number; tax: number; total: number;
  delivery_method: string; is_wholesale: boolean; valid_until: string; created_at: string;
};

export async function buildQuotation(quoteId: string, localeOverride?: Locale): Promise<BuiltDocument | null> {
  const { data } = await createAdminClient().from("quotes").select("*").eq("id", quoteId).maybeSingle();
  if (!data) return null;
  const q = data as QuoteRow;
  const locale: Locale = localeOverride ?? (isLocale(q.locale) ? q.locale : "sw");
  const t = L[locale];
  const c = q.customer ?? {};
  // valid_until is a calendar date; read it at noon so no time zone can shift the day.
  const validUntil = formatDate(`${q.valid_until}T12:00:00`, "long", locale);
  const expired = new Date(`${q.valid_until}T23:59:59+03:00`).getTime() < Date.now();

  const doc: PdfDocument = {
    title: t.quotation,
    subject: `${t.quotation} ${q.quote_number}`,
    stamp: expired ? { text: `${t.validUntil} ${validUntil}`, tone: "muted" } : q.is_wholesale ? { text: t.wholesale, tone: "success" } : undefined,
    seller: seller(),
    meta: [
      [t.quoteNo, q.quote_number],
      [t.date, formatDate(q.created_at, "long", locale)],
      [t.validUntil, validUntil],
      [t.delivery, dictionaries[locale].checkout.deliveryMethods[q.delivery_method]?.label ?? q.delivery_method],
    ],
    billToLabel: t.preparedFor,
    billTo: [
      c.business_name || c.full_name || q.email,
      ...(c.business_name && c.full_name ? [c.full_name] : []),
      ...(c.business_tin ? [`${t.tin}: ${c.business_tin}`] : []),
      [c.phone, q.email].filter(Boolean).join(" · "),
    ].filter((s): s is string => Boolean(s)),
    columns: { item: t.item, qty: t.qty, unit: t.unit, amount: t.amount },
    lines: q.items.map((i) => ({ name: i.product_name, detail: i.variant_label, qty: qty(i.quantity), unit: money(i.unit_price), amount: money(i.line_total) })),
    totals: totals(t, q),
    notes: [t.notes.quotation(validUntil), ...(q.is_wholesale ? [t.notes.wholesale] : []), t.notes.howToOrder, t.notes.questions(BUSINESS.phone, BUSINESS.email)],
    footer: `${LEGAL_NAME} · herufi.shop`,
    codes: { barcode: q.quote_number, qr: `${SITE_URL}/account/quotations`, caption: t.scanQuote },
    pageLabel: t.page,
  };

  return {
    kind: "quotation", number: q.quote_number, title: doc.subject, email: q.email, locale, total: Number(q.total), validUntil,
    filename: `Herufi-${q.quote_number}.pdf`,
    pdf: await renderPdf(doc),
  };
}
