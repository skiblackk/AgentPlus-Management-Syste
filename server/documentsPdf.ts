import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";

export type PdfItem = { description: string; quantity: number; unitPriceMinor: number };

export type PdfModel = {
  kind: "quotation" | "invoice" | "receipt" | "statement" | "proposal";
  number: string;
  issueDate: string;
  dueDate?: string | null;
  status?: string | null;
  currency: string;
  company: { name: string; website?: string | null; logoUrl?: string | null };
  client: { name: string; company?: string | null; email?: string | null; phone?: string | null; location?: string | null };
  project?: { code: string; name: string } | null;
  items: PdfItem[];
  subtotalMinor: number;
  discountMinor: number;
  taxPercent: number;
  totalMinor: number;
  paidMinor: number;
  notes?: string | null;
  paymentInstructions?: string | null;
  summaryLines?: { label: string; value: string }[];
};

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 48;
const CONTENT = A4[0] - MARGIN * 2;

const INK = rgb(0.09, 0.1, 0.12);
const BODY = rgb(0.27, 0.28, 0.32);
const MUTED = rgb(0.45, 0.47, 0.51);
const FAINT = rgb(0.62, 0.64, 0.68);
const HAIR = rgb(0.9, 0.9, 0.91);
const WASH = rgb(0.988, 0.975, 0.968);
const PANEL = rgb(0.972, 0.972, 0.976);
const WHITE = rgb(1, 1, 1);

/** The workspace theme: terracotta #c65a3a with its deeper ink for small type. */
const BRAND = rgb(0.776, 0.353, 0.227);
const BRAND_DEEP = rgb(0.659, 0.271, 0.165);
const BRAND_TINT = rgb(0.992, 0.945, 0.925);

const STATUS_TONE: Record<string, { fill: ReturnType<typeof rgb>; text: ReturnType<typeof rgb> }> = {
  paid: { fill: rgb(0.898, 0.961, 0.918), text: rgb(0.098, 0.478, 0.271) },
  partial: { fill: rgb(0.996, 0.945, 0.855), text: rgb(0.71, 0.42, 0.055) },
  sent: { fill: rgb(0.898, 0.933, 0.996), text: rgb(0.153, 0.322, 0.749) },
  draft: { fill: rgb(0.941, 0.945, 0.953), text: rgb(0.29, 0.32, 0.38) },
  void: { fill: rgb(0.996, 0.906, 0.906), text: rgb(0.71, 0.145, 0.145) },
  overdue: { fill: rgb(0.996, 0.906, 0.906), text: rgb(0.71, 0.145, 0.145) },
};

const TITLES: Record<PdfModel["kind"], string> = {
  quotation: "Quotation",
  invoice: "Invoice",
  receipt: "Payment receipt",
  statement: "Statement of account",
  proposal: "Project proposal",
};

/** Small letterspaced line that sits above the document number. */
const EYEBROWS: Record<PdfModel["kind"], string> = {
  quotation: "BUSINESS QUOTATION",
  invoice: "BUSINESS INVOICE",
  receipt: "PAYMENT RECEIPT",
  statement: "STATEMENT OF ACCOUNT",
  proposal: "PROJECT PROPOSAL",
};

/** What the header calls the second party for each document type. */
const PARTY_LABEL: Record<PdfModel["kind"], string> = {
  quotation: "PREPARED FOR",
  invoice: "BILL TO",
  receipt: "RECEIVED FROM",
  statement: "STATEMENT FOR",
  proposal: "PREPARED FOR",
};

const SECTIONS: Record<PdfModel["kind"], string> = {
  quotation: "SERVICES",
  invoice: "SERVICES",
  receipt: "SERVICES PAID FOR",
  statement: "ACCOUNT ACTIVITY",
  proposal: "SERVICES",
};

/** Currency marks are ASCII only: the standard PDF fonts have no glyph for the rest. */
const CURRENCIES: Record<string, { symbol: string; name: string }> = {
  USD: { symbol: "US$", name: "US Dollar" },
  KES: { symbol: "KSh", name: "Kenyan Shilling" },
  GBP: { symbol: "GBP", name: "Pound Sterling" },
  EUR: { symbol: "EUR", name: "Euro" },
  AED: { symbol: "AED", name: "UAE Dirham" },
  AUD: { symbol: "A$", name: "Australian Dollar" },
  CAD: { symbol: "C$", name: "Canadian Dollar" },
  INR: { symbol: "INR", name: "Indian Rupee" },
  NGN: { symbol: "NGN", name: "Nigerian Naira" },
  ZAR: { symbol: "ZAR", name: "South African Rand" },
  TZS: { symbol: "TSh", name: "Tanzanian Shilling" },
  UGX: { symbol: "USh", name: "Ugandan Shilling" },
  SGD: { symbol: "S$", name: "Singapore Dollar" },
};

const currencyMeta = (code: string) => {
  const key = (code || "USD").toUpperCase();
  return { code: key, ...(CURRENCIES[key] ?? { symbol: key, name: key }) };
};

const amount = (minor: number) =>
  (minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A money label in the document's own currency, e.g. "KSh 90,000.00". */
export function formatAmount(minor: number, currency = "USD"): string {
  const meta = currencyMeta(currency);
  return `${meta.symbol} ${amount(minor)}`;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const parseDay = (iso: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((iso ?? "").trim());
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};

/** "2 December 2026", the way the business writes dates on customer-facing documents. */
export function longDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((iso ?? "").trim());
  if (!match) return iso ?? "";
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

export function shortDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((iso ?? "").trim());
  if (!match) return iso ?? "";
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1].slice(0, 3)} ${match[1]}`;
}

/** Plain-language payment terms, so an invoice never prints a bare date under a heading. */
export function paymentTerms(issueDate: string, dueDate?: string | null): string {
  if (!dueDate) return "Due upon receipt";
  const issue = parseDay(issueDate);
  const due = parseDay(dueDate);
  if (issue === null || due === null) return `Due ${shortDate(dueDate)}`;
  const days = Math.round((due - issue) / 86_400_000);
  if (days === 0) return "Due upon receipt";
  if (days < 0) return `Due ${shortDate(dueDate)}`;
  if (days === 1) return "Due within 1 day";
  if (days <= 45) return `Due within ${days} days`;
  return `Due ${shortDate(dueDate)}`;
}

/** Decodes a PNG/JPEG data URL so the workspace logo can sit on the document header. */
async function embedLogo(pdf: PDFDocument, dataUrl?: string | null): Promise<PDFImage | null> {
  if (!dataUrl) return null;
  const match = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  try {
    const bytes = Buffer.from(match[2], "base64");
    return /^png$/i.test(match[1]) ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  } catch {
    return null;
  }
}

/**
 * Assistant drafts used to be stamped with an internal "Created with the AI assistant" note.
 * That is provenance for our own records, never something a client should read on a document.
 */
export function cleanNotes(notes?: string | null): string {
  return (notes ?? "")
    .split(/\r?\n/)
    .filter(line => !/^\s*created with the ai assistant\.?\s*$/i.test(line))
    .join("\n")
    .trim();
}

export async function renderDocumentPdf(model: PdfModel): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const safe = (value: string) =>
    value
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u00b7/g, "-")
      .replace(/[^ \x20-\x7E\n]/g, "");

  /** Shortens a single line so a long name never runs into the block beside it. */
  const fit = (text: string, font: PDFFont, size: number, width: number): string => {
    const clean = safe(text);
    if (font.widthOfTextAtSize(clean, size) <= width) return clean;
    let out = clean;
    while (out.length > 1 && font.widthOfTextAtSize(`${out}...`, size) > width) out = out.slice(0, -1);
    return `${out.trimEnd()}...`;
  };

  const wrap = (text: string, font: PDFFont, size: number, width: number): string[] => {
    const words = safe(text).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width || !current) current = candidate;
      else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines.length ? lines : [""];
  };

  const right = (page: PDFPage, text: string, font: PDFFont, size: number, xRight: number, y: number, color = INK) => {
    const label = safe(text);
    page.drawText(label, { x: xRight - font.widthOfTextAtSize(label, size), y, size, font, color });
  };

  /** Letterspaced small caps used for every section heading. */
  const traced = (page: PDFPage, text: string, font: PDFFont, size: number, x: number, y: number, color = MUTED, spacing = 1.1) => {
    let cursor = x;
    for (const char of safe(text)) {
      page.drawText(char, { x: cursor, y, size, font, color });
      cursor += font.widthOfTextAtSize(char, size) + spacing;
    }
    return cursor;
  };
  const tracedWidth = (text: string, font: PDFFont, size: number, spacing = 1.1) => {
    let width = 0;
    for (const char of safe(text)) width += font.widthOfTextAtSize(char, size) + spacing;
    return width;
  };
  const tracedRight = (page: PDFPage, text: string, font: PDFFont, size: number, xRight: number, y: number, color = MUTED, spacing = 1.1) =>
    traced(page, text, font, size, xRight - tracedWidth(text, font, size, spacing), y, color, spacing);

  const meta = currencyMeta(model.currency);
  const showPaid = model.kind === "invoice" || model.kind === "receipt" || model.kind === "statement";
  const balanceMinor = Math.max(0, model.totalMinor - model.paidMinor);
  const settled = showPaid && balanceMinor === 0 && model.paidMinor > 0;

  /* The closing band states what the client owes (or what was received), never a stale total. */
  const closingMinor =
    model.kind === "receipt"
      ? model.paidMinor > 0
        ? model.paidMinor
        : model.totalMinor
      : model.kind === "invoice"
        ? settled
          ? model.totalMinor
          : balanceMinor
        : showPaid
          ? balanceMinor
          : model.totalMinor;
  const closingLabel =
    model.kind === "invoice"
      ? balanceMinor > 0 || model.paidMinor === 0
        ? "AMOUNT PAYABLE"
        : "PAID IN FULL"
      : model.kind === "receipt"
        ? "AMOUNT RECEIVED"
        : model.kind === "statement"
          ? balanceMinor > 0
            ? "BALANCE OWING"
            : "ACCOUNT SETTLED"
          : model.kind === "quotation"
            ? "QUOTED TOTAL"
            : "PROJECT VALUE";
  const closingNote =
    model.kind === "receipt"
      ? `Payment recorded on ${longDate(model.issueDate)}.`
      : settled
        ? "No balance outstanding. Thank you for your business."
        : `Payable in ${meta.name}. Quote ${model.number} as the payment reference.`;

  let page = pdf.addPage(A4);
  let y = A4[1];
  const logo = await embedLogo(pdf, model.company.logoUrl);

  /** Opens a fresh page with a slim running head; returns the new baseline for content. */
  const startContinuationPage = (): number => {
    page = pdf.addPage(A4);
    page.drawRectangle({ x: 0, y: A4[1] - 3, width: A4[0], height: 3, color: BRAND });
    traced(page, `${TITLES[model.kind].toUpperCase()} ${model.number} - CONTINUED`, bold, 7, MARGIN, A4[1] - MARGIN + 4, MUTED, 1.3);
    right(page, model.client.name, regular, 7.6, A4[0] - MARGIN, A4[1] - MARGIN + 4, FAINT);
    page.drawLine({
      start: { x: MARGIN, y: A4[1] - MARGIN - 8 },
      end: { x: A4[0] - MARGIN, y: A4[1] - MARGIN - 8 },
      thickness: 0.6,
      color: HAIR,
    });
    return A4[1] - MARGIN - 46;
  };

  /* ---------------------------------------------------------------- masthead */
  page.drawRectangle({ x: 0, y: A4[1] - 4, width: A4[0], height: 4, color: BRAND });

  const top = A4[1] - 44;
  const logoHeight = 40;
  let brandX = MARGIN;
  if (logo) {
    const width = Math.min(150, (logo.width / logo.height) * logoHeight);
    page.drawImage(logo, { x: MARGIN, y: top - logoHeight, width, height: logoHeight });
    brandX = MARGIN + width + 14;
  } else {
    // A monogram tile keeps documents without an uploaded logo looking deliberate.
    page.drawRectangle({ x: MARGIN, y: top - logoHeight, width: logoHeight, height: logoHeight, color: BRAND });
    page.drawText(safe((model.company.name || "A").trim().charAt(0).toUpperCase()), {
      x: MARGIN + 13,
      y: top - 26,
      size: 17,
      font: bold,
      color: WHITE,
    });
    brandX = MARGIN + logoHeight + 14;
  }

  const docBlockX = A4[0] - MARGIN - 168;
  page.drawText(fit(model.company.name || "AgentPlus", bold, 14.5, docBlockX - brandX - 12), {
    x: brandX,
    y: top - 17,
    size: 14.5,
    font: bold,
    color: INK,
  });
  const tagline = `AI systems and software solutions${model.company.website ? `  -  ${model.company.website}` : ""}`;
  page.drawText(fit(tagline, regular, 8, docBlockX - brandX - 12), {
    x: brandX,
    y: top - 30,
    size: 8,
    font: regular,
    color: FAINT,
  });

  tracedRight(page, EYEBROWS[model.kind], bold, 7, A4[0] - MARGIN, top - 6, MUTED, 1.9);
  right(page, model.number, bold, 20, A4[0] - MARGIN, top - 29, INK);
  right(page, `Issued ${longDate(model.issueDate)}`, regular, 8.4, A4[0] - MARGIN, top - 42, MUTED);

  if (model.status) {
    // Sits beside the eyebrow so it never lands on the issue date underneath.
    const label = model.status.toUpperCase();
    const size = 6.4;
    const tone = STATUS_TONE[(model.status ?? "").toLowerCase()];
    const width = bold.widthOfTextAtSize(label, size) + 14;
    const eyebrowWidth = tracedWidth(EYEBROWS[model.kind], bold, 7, 1.9);
    const x = A4[0] - MARGIN - eyebrowWidth - 10 - width;
    page.drawRectangle({ x, y: top - 9, width, height: 14, color: tone?.fill ?? PANEL });
    page.drawText(label, { x: x + 7, y: top - 5.2, size, font: bold, color: tone?.text ?? MUTED });
  }

  page.drawLine({
    start: { x: MARGIN, y: top - logoHeight - 16 },
    end: { x: A4[0] - MARGIN, y: top - logoHeight - 16 },
    thickness: 0.7,
    color: HAIR,
  });
  y = top - logoHeight - 44;

  /* --------------------------------------------------------------- parties */
  const leftWidth = CONTENT * 0.46;
  const rightX = MARGIN + CONTENT * 0.54;
  const rightWidth = A4[0] - MARGIN - rightX;

  traced(page, "FROM", bold, 6.6, MARGIN, y, FAINT, 1.5);
  traced(page, PARTY_LABEL[model.kind], bold, 6.6, rightX, y, FAINT, 1.5);
  y -= 18;

  type PartyLine = { text: string; font: PDFFont; size: number; color: ReturnType<typeof rgb> };
  const senderLines: PartyLine[] = [
    { text: model.company.name || "AgentPlus", font: bold, size: 11.5, color: INK },
    ...(model.company.website ? [{ text: model.company.website, font: regular, size: 8.8, color: BODY }] : []),
  ];

  const clientLead = model.client.company?.trim() || model.client.name;
  const contact = [model.client.email, model.client.phone].filter(line => Boolean(line && line.trim())).join("  -  ");
  const recipientLines: PartyLine[] = [
    { text: clientLead, font: bold, size: 11.5, color: INK },
    ...(model.client.company?.trim() ? [{ text: model.client.name, font: regular, size: 9.2, color: INK }] : []),
    ...(contact ? [{ text: contact, font: regular, size: 8.8, color: BODY }] : []),
    ...(model.client.location ? [{ text: model.client.location, font: regular, size: 8.8, color: BODY }] : []),
    ...(model.project
      ? [{ text: `Project  ${model.project.code} - ${model.project.name}`, font: regular, size: 8.6, color: BRAND_DEEP }]
      : []),
  ];

  const drawParty = (lines: PartyLine[], x: number, width: number): number => {
    let cursor = y;
    for (const line of lines) {
      for (const row of wrap(line.text, line.font, line.size, width)) {
        page.drawText(row, { x, y: cursor, size: line.size, font: line.font, color: line.color });
        cursor -= line.size + 3.4;
      }
      cursor -= 3;
    }
    return cursor;
  };

  const senderBottom = drawParty(senderLines, MARGIN, leftWidth);
  const recipientBottom = drawParty(recipientLines, rightX, rightWidth);
  y = Math.min(senderBottom, recipientBottom) - 24;

  /* ---------------------------------------------- date · terms · currency */
  const stripHeight = 46;
  page.drawRectangle({ x: MARGIN, y: y - stripHeight, width: CONTENT, height: stripHeight, color: PANEL });
  page.drawRectangle({ x: MARGIN, y: y - stripHeight, width: 3, height: stripHeight, color: BRAND });

  const cells: { label: string; value: string }[] = [
    { label: "DOCUMENT DATE", value: shortDate(model.issueDate) },
    { label: "PAYMENT TERMS", value: paymentTerms(model.issueDate, model.dueDate) },
    { label: "CURRENCY", value: `${meta.name} (${meta.code})` },
  ];
  const cellWidth = CONTENT / 3;
  cells.forEach((cell, index) => {
    const x = MARGIN + 18 + cellWidth * index;
    if (index > 0) {
      page.drawLine({
        start: { x: x - 14, y: y - 11 },
        end: { x: x - 14, y: y - stripHeight + 11 },
        thickness: 0.6,
        color: HAIR,
      });
    }
    traced(page, cell.label, bold, 6.2, x, y - 17, FAINT, 1.3);
    page.drawText(fit(cell.value, bold, 9, cellWidth - 34), { x, y: y - 33, size: 9, font: bold, color: INK });
  });
  y -= stripHeight + 28;

  /* ----------------------------------------------------------------- table */
  const colQty = A4[0] - MARGIN - 248;
  const colUnit = A4[0] - MARGIN - 148;
  const colAmount = A4[0] - MARGIN;
  const descriptionWidth = colQty - MARGIN - 24;

  const drawTableHead = () => {
    page.drawRectangle({ x: MARGIN, y: y - 4, width: CONTENT, height: 22, color: INK });
    traced(page, "DESCRIPTION", bold, 6.4, MARGIN + 4, y + 3, WHITE, 1.4);
    tracedRight(page, "QTY", bold, 6.4, colQty + 24, y + 3, WHITE, 1.4);
    tracedRight(page, "RATE", bold, 6.4, colUnit + 64, y + 3, WHITE, 1.4);
    tracedRight(page, "AMOUNT", bold, 6.4, colAmount - 4, y + 3, WHITE, 1.4);
    y -= 26;
  };

  traced(page, SECTIONS[model.kind], bold, 7.2, MARGIN, y, INK, 1.6);
  right(page, `All amounts in ${meta.code} unless noted.`, regular, 8, A4[0] - MARGIN, y, MUTED);
  y -= 26;
  drawTableHead();

  model.items.forEach((item, index) => {
    const lines = wrap(item.description, regular, 9.4, descriptionWidth);
    const rowHeight = Math.max(26, lines.length * 12.2 + 13);
    if (y - rowHeight < 150) {
      y = startContinuationPage();
      drawTableHead();
    }
    if (index % 2 === 1) {
      page.drawRectangle({ x: MARGIN, y: y - rowHeight + 13, width: CONTENT, height: rowHeight, color: WASH });
    }
    lines.forEach((line, lineIndex) => {
      page.drawText(line, { x: MARGIN + 4, y: y - lineIndex * 12.2, size: 9.4, font: regular, color: INK });
    });
    const qtyLabel = String(item.quantity);
    page.drawText(qtyLabel, {
      x: colQty + 24 - regular.widthOfTextAtSize(qtyLabel, 9.4),
      y,
      size: 9.4,
      font: regular,
      color: BODY,
    });
    right(page, amount(item.unitPriceMinor), regular, 9.4, colUnit + 64, y, BODY);
    right(page, amount(item.quantity * item.unitPriceMinor), bold, 9.4, colAmount - 4, y, INK);
    y -= rowHeight;
    page.drawLine({ start: { x: MARGIN, y: y + 13 }, end: { x: colAmount, y: y + 13 }, thickness: 0.5, color: HAIR });
  });

  /* ---------------------------------------------------------------- totals */
  y -= 22;
  const cardWidth = 252;
  const cardX = A4[0] - MARGIN - cardWidth;
  const taxMinor = Math.round(((model.subtotalMinor - model.discountMinor) * model.taxPercent) / 100);

  type TotalRow = { label: string; value: string; kind?: "total" | "paid" };
  const rows: TotalRow[] = [{ label: "Subtotal", value: formatAmount(model.subtotalMinor, meta.code) }];
  if (model.discountMinor > 0) rows.push({ label: "Discount", value: `- ${formatAmount(model.discountMinor, meta.code)}` });
  if (model.taxPercent > 0) rows.push({ label: `Tax (${model.taxPercent}%)`, value: formatAmount(taxMinor, meta.code) });
  for (const line of model.summaryLines ?? []) rows.push({ label: line.label, value: line.value });
  const totalLabel = model.kind === "receipt" || model.kind === "statement" ? "Total" : "Total due";
  rows.push({ label: totalLabel, value: formatAmount(model.totalMinor, meta.code), kind: "total" });
  if (showPaid && model.paidMinor > 0) rows.push({ label: "Paid to date", value: `- ${formatAmount(model.paidMinor, meta.code)}` });

  const progressHeight = showPaid && model.totalMinor > 0 && model.paidMinor > 0 ? 30 : 0;
  const blockHeight = rows.length * 16 + 14 + progressHeight;
  if (y - blockHeight < 200) {
    y = startContinuationPage() - 10;
  }

  let rowY = y;
  for (const row of rows) {
    const isTotal = row.kind === "total";
    if (isTotal) {
      page.drawRectangle({ x: cardX, y: rowY - 14, width: cardWidth, height: 24, color: BRAND_TINT });
      page.drawText(safe(row.label), { x: cardX + 10, y: rowY - 7, size: 9.6, font: bold, color: BRAND_DEEP });
      right(page, row.value, bold, 10.6, cardX + cardWidth - 10, rowY - 7, BRAND_DEEP);
      rowY -= 26;
      continue;
    }
    page.drawText(safe(row.label), { x: cardX + 10, y: rowY, size: 8.8, font: regular, color: MUTED });
    right(page, row.value, regular, 9, cardX + cardWidth - 10, rowY, BODY);
    rowY -= 16;
  }

  /* how much of the invoice has actually been settled */
  if (progressHeight > 0) {
    const barX = cardX + 10;
    const barWidth = cardWidth - 20;
    const barY = rowY - 12;
    const ratio = Math.max(0, Math.min(1, model.paidMinor / model.totalMinor));
    traced(page, "SETTLED", bold, 6.2, barX, barY + 9, FAINT, 1.3);
    right(page, `${Math.round(ratio * 100)}%`, bold, 7.4, barX + barWidth, barY + 9, MUTED);
    page.drawRectangle({ x: barX, y: barY, width: barWidth, height: 3.5, color: rgb(0.91, 0.91, 0.92) });
    if (ratio > 0) page.drawRectangle({ x: barX, y: barY, width: barWidth * ratio, height: 3.5, color: BRAND });
    rowY -= progressHeight;
  }
  y = rowY - 18;

  /* ------------------------------------------------------- notes and payment */
  const panels: { heading: string; body: string }[] = [];
  const notes = cleanNotes(model.notes);
  if (notes) panels.push({ heading: "NOTES", body: notes });
  const instructions =
    model.paymentInstructions ??
    (model.kind === "invoice" || model.kind === "quotation"
      ? "Pay by bank transfer or M-Pesa and quote the document number as the reference."
      : null);
  if (instructions && instructions.trim()) panels.push({ heading: "PAYMENT INSTRUCTIONS", body: instructions });

  if (panels.length > 0) {
    const gap = 16;
    const panelWidth = panels.length > 1 ? (CONTENT - gap) / 2 : CONTENT;
    const prepared = panels.map(panel => {
      const lines: string[] = [];
      for (const paragraph of safe(panel.body).split(/\n+/).filter(Boolean)) {
        lines.push(...wrap(paragraph, regular, 8.5, panelWidth - 32));
      }
      return { ...panel, lines, height: lines.length * 11.4 + 40 };
    });
    const tallest = Math.max(...prepared.map(panel => panel.height));

    if (y - tallest < 120) {
      y = startContinuationPage() - 6;
    }
    prepared.forEach((panel, index) => {
      const x = MARGIN + index * (panelWidth + gap);
      // Both panels share the tallest height so the pair reads as one band.
      page.drawRectangle({ x, y: y - tallest, width: panelWidth, height: tallest, color: WASH });
      page.drawRectangle({ x, y: y - tallest, width: 2.5, height: tallest, color: BRAND });
      traced(page, panel.heading, bold, 6.6, x + 16, y - 18, BRAND_DEEP, 1.3);
      panel.lines.forEach((line, lineIndex) => {
        page.drawText(line, { x: x + 16, y: y - 34 - lineIndex * 11.4, size: 8.5, font: regular, color: BODY });
      });
    });
    y -= tallest + 24;
  }

  /* ------------------------------------------------------ amount payable band */
  const bandHeight = 54;
  if (y - bandHeight < 104) {
    y = startContinuationPage() - 16;
  }
  page.drawRectangle({ x: MARGIN, y: y - bandHeight, width: CONTENT, height: bandHeight, color: INK });
  page.drawRectangle({ x: MARGIN, y: y - bandHeight, width: 5, height: bandHeight, color: BRAND });
  traced(page, closingLabel, bold, 6.8, MARGIN + 20, y - 20, rgb(0.72, 0.74, 0.79), 1.5);
  page.drawText(fit(closingNote, regular, 7.8, CONTENT - 200), {
    x: MARGIN + 20,
    y: y - 36,
    size: 7.8,
    font: regular,
    color: rgb(0.68, 0.7, 0.74),
  });
  right(page, formatAmount(closingMinor, meta.code), bold, 19, A4[0] - MARGIN - 20, y - 24, WHITE);
  y -= bandHeight;

  /* ---------------------------------------------------------------- footer */
  const pages = pdf.getPages();
  pages.forEach((current, index) => {
    current.drawLine({
      start: { x: MARGIN, y: 64 },
      end: { x: A4[0] - MARGIN, y: 64 },
      thickness: 0.6,
      color: HAIR,
    });
    current.drawRectangle({ x: MARGIN, y: 47, width: 5, height: 5, color: BRAND });
    current.drawText(safe(`Thank you for building with ${model.company.name || "AgentPlus"}.`), {
      x: MARGIN + 11,
      y: 47,
      size: 7.6,
      font: bold,
      color: MUTED,
    });
    current.drawText(safe(`${TITLES[model.kind]} ${model.number}${model.company.website ? `  -  ${model.company.website}` : ""}`), {
      x: MARGIN + 11,
      y: 36,
      size: 7.2,
      font: regular,
      color: FAINT,
    });
    right(current, `Page ${index + 1} of ${pages.length}`, regular, 7.2, A4[0] - MARGIN, 47, MUTED);
  });

  pdf.setTitle(`${TITLES[model.kind]} ${model.number}`);
  pdf.setAuthor(model.company.name || "AgentPlus");
  pdf.setSubject(`${TITLES[model.kind]} ${model.number} for ${model.client.name}`);
  pdf.setProducer("AgentPlus");
  pdf.setCreationDate(new Date());
  return pdf.save();
}
