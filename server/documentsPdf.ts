import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";

export type PdfItem = { description: string; quantity: number; unitPriceMinor: number };

export type PdfModel = {
  kind: "quotation" | "invoice" | "receipt" | "statement" | "proposal";
  number: string;
  issueDate: string;
  dueDate?: string | null;
  status?: string | null;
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

/** What the header calls the second party for each document type. */
const PARTY_LABEL: Record<PdfModel["kind"], string> = {
  quotation: "PREPARED FOR",
  invoice: "BILLED TO",
  receipt: "RECEIVED FROM",
  statement: "STATEMENT FOR",
  proposal: "PREPARED FOR",
};

const amount = (minor: number) =>
  (minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (minor: number) => `USD ${amount(minor)}`;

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
      .replace(/[^\x20-\x7E\n]/g, "");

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

  const showPaid = model.kind === "invoice" || model.kind === "receipt" || model.kind === "statement";
  const balanceMinor = Math.max(0, model.totalMinor - model.paidMinor);
  const headlineMinor = showPaid ? balanceMinor : model.totalMinor;
  const headlineLabel = showPaid
    ? balanceMinor > 0
      ? "BALANCE DUE"
      : "PAID IN FULL"
    : "TOTAL DUE";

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

  /* ---------------------------------------------------------------- header */
  page.drawRectangle({ x: 0, y: A4[1] - 5, width: A4[0], height: 5, color: BRAND });

  const brandTop = A4[1] - 42;
  const logoHeight = 46;
  let brandX = MARGIN;
  if (logo) {
    const width = Math.min(160, (logo.width / logo.height) * logoHeight);
    page.drawImage(logo, { x: MARGIN, y: brandTop - logoHeight, width, height: logoHeight });
    brandX = MARGIN + width + 16;
  } else {
    // A monogram tile keeps documents without an uploaded logo looking deliberate.
    page.drawRectangle({ x: MARGIN, y: brandTop - logoHeight, width: logoHeight, height: logoHeight, color: BRAND });
    page.drawText(safe((model.company.name || "A").trim().charAt(0).toUpperCase()), {
      x: MARGIN + 16,
      y: brandTop - logoHeight + 14,
      size: 20,
      font: bold,
      color: WHITE,
    });
    brandX = MARGIN + logoHeight + 16;
  }
  page.drawText(safe(model.company.name || "AgentPlus"), {
    x: brandX,
    y: brandTop - 20,
    size: 16.5,
    font: bold,
    color: INK,
  });
  page.drawText(safe(model.company.website ?? ""), {
    x: brandX,
    y: brandTop - 34,
    size: 8.4,
    font: regular,
    color: FAINT,
  });

  tracedRight(page, TITLES[model.kind].toUpperCase(), bold, 7.2, A4[0] - MARGIN, brandTop - 2, MUTED, 1.6);
  right(page, model.number, bold, 21, A4[0] - MARGIN, brandTop - 26, INK);
  if (model.status) {
    const label = model.status.toUpperCase();
    const size = 6.8;
    const tone = STATUS_TONE[(model.status ?? "").toLowerCase()];
    const width = regular.widthOfTextAtSize(label, size) + 16;
    const pillY = brandTop - 46;
    page.drawRectangle({
      x: A4[0] - MARGIN - width,
      y: pillY,
      width,
      height: 15,
      color: tone?.fill ?? PANEL,
    });
    right(page, label, bold, size, A4[0] - MARGIN - 8, pillY + 4.6, tone?.text ?? MUTED);
  }

  /* ------------------------------------------------------- amount hero band */
  const heroTop = A4[1] - 108;
  const heroHeight = 68;
  page.drawRectangle({ x: MARGIN, y: heroTop - heroHeight, width: CONTENT, height: heroHeight, color: BRAND_TINT });
  page.drawRectangle({ x: MARGIN, y: heroTop - heroHeight, width: 3, height: heroHeight, color: BRAND });

  traced(page, headlineLabel, bold, 7, MARGIN + 18, heroTop - 23, BRAND_DEEP, 1.6);
  page.drawText(safe(money(headlineMinor)), {
    x: MARGIN + 18,
    y: heroTop - 51,
    size: 22,
    font: bold,
    color: BRAND_DEEP,
  });

  const heroRight = A4[0] - MARGIN - 18;
  if (showPaid) {
    tracedRight(page, "PAID TO DATE", bold, 6.6, heroRight, heroTop - 23, BRAND_DEEP, 1.3);
    right(page, money(model.paidMinor), bold, 10.5, heroRight, heroTop - 38, INK);
    right(page, `of ${money(model.totalMinor)}`, regular, 8.2, heroRight, heroTop - 50, BODY);
  }
  right(
    page,
    model.dueDate ? `Due ${model.dueDate}` : `Issued ${model.issueDate}`,
    regular,
    8.2,
    heroRight,
    heroTop - (showPaid ? 64 : 48),
    BODY
  );

  page.drawLine({
    start: { x: MARGIN, y: heroTop - heroHeight - 26 },
    end: { x: A4[0] - MARGIN, y: heroTop - heroHeight - 26 },
    thickness: 0.7,
    color: HAIR,
  });
  y = heroTop - heroHeight - 56;

  /* --------------------------------------------------------------- parties */
  const detailX = MARGIN + CONTENT * 0.56;
  traced(page, PARTY_LABEL[model.kind], bold, 7, MARGIN, y, FAINT, 1.3);
  traced(page, "DOCUMENT DETAILS", bold, 7, detailX, y, FAINT, 1.3);

  y -= 20;
  const clientLines = [model.client.company, model.client.name, model.client.email, model.client.phone, model.client.location].filter(
    (line): line is string => Boolean(line && line.trim())
  );
  let clientY = y;
  for (const [index, line] of clientLines.entries()) {
    const isLead = index === 0;
    const lines = wrap(line, isLead ? bold : regular, isLead ? 11.5 : 9, CONTENT * 0.5);
    for (const [lineIndex, text] of lines.entries()) {
      page.drawText(text, {
        x: MARGIN,
        y: clientY - lineIndex * 12,
        size: isLead ? 11.5 : 9,
        font: isLead ? bold : regular,
        color: isLead ? INK : BODY,
      });
    }
    clientY -= lines.length * 12 + 2.5;
  }

  const detailLines: [string, string][] = [
    ["Issued", model.issueDate],
    ...(model.dueDate ? ([[ "Due", model.dueDate]] as [string, string][]) : []),
    ...(model.project ? ([["Project", `${model.project.code} - ${model.project.name}`]] as [string, string][]) : []),
  ];
  let detailY = y;
  for (const [label, value] of detailLines) {
    page.drawText(label, { x: detailX, y: detailY, size: 8.5, font: regular, color: FAINT });
    const valueLines = wrap(value, bold, 9, CONTENT * 0.4);
    valueLines.forEach((line, index) => {
      right(page, line, bold, 9, A4[0] - MARGIN, detailY - index * 11, INK);
    });
    detailY -= valueLines.length * 11 + 3;
  }

  y = Math.min(clientY, detailY) - 28;

  /* ----------------------------------------------------------------- table */
  const colQty = A4[0] - MARGIN - 236;
  const colUnit = A4[0] - MARGIN - 140;
  const colAmount = A4[0] - MARGIN;

  const drawTableHead = () => {
    page.drawRectangle({ x: MARGIN - 10, y: y - 8, width: CONTENT + 20, height: 24, color: INK });
    traced(page, "DESCRIPTION", bold, 6.6, MARGIN, y, WHITE, 1.4);
    tracedRight(page, "QTY", bold, 6.6, colQty + 26, y, WHITE, 1.4);
    tracedRight(page, "UNIT PRICE", bold, 6.6, colUnit + 66, y, WHITE, 1.4);
    tracedRight(page, "AMOUNT", bold, 6.6, colAmount, y, WHITE, 1.4);
    y -= 28;
  };
  drawTableHead();

  model.items.forEach((item, index) => {
    const lines = wrap(item.description, regular, 9.6, colQty - MARGIN - 26);
    const rowHeight = Math.max(27, lines.length * 12.4 + 14);
    if (y - rowHeight < 200) {
      y = startContinuationPage();
      drawTableHead();
    }
    if (index % 2 === 1) {
      page.drawRectangle({ x: MARGIN - 10, y: y - rowHeight + 15, width: CONTENT + 20, height: rowHeight, color: WASH });
    }
    lines.forEach((line, lineIndex) => {
      page.drawText(line, { x: MARGIN, y: y - lineIndex * 12.4, size: 9.6, font: regular, color: INK });
    });
    const qtyLabel = String(item.quantity);
    page.drawText(qtyLabel, {
      x: colQty + 26 - regular.widthOfTextAtSize(qtyLabel, 9.6),
      y,
      size: 9.6,
      font: regular,
      color: BODY,
    });
    right(page, amount(item.unitPriceMinor), regular, 9.6, colUnit + 66, y, BODY);
    right(page, amount(item.quantity * item.unitPriceMinor), bold, 9.6, colAmount, y, INK);
    y -= rowHeight;
    page.drawLine({ start: { x: MARGIN - 10, y: y + 15 }, end: { x: colAmount, y: y + 15 }, thickness: 0.5, color: HAIR });
  });

  /* ---------------------------------------------------------------- totals */
  y -= 24;
  const cardWidth = 238;
  const cardX = A4[0] - MARGIN - cardWidth;
  const taxMinor = Math.round(((model.subtotalMinor - model.discountMinor) * model.taxPercent) / 100);

  type TotalRow = { label: string; value: string };
  const rows: TotalRow[] = [{ label: "Subtotal", value: money(model.subtotalMinor) }];
  if (model.discountMinor > 0) rows.push({ label: "Discount", value: `- ${money(model.discountMinor)}` });
  if (model.taxPercent > 0) rows.push({ label: `Tax (${model.taxPercent}%)`, value: money(taxMinor) });
  for (const line of model.summaryLines ?? []) rows.push({ label: line.label, value: line.value });
  rows.push({ label: "Total", value: money(model.totalMinor) });
  if (showPaid) rows.push({ label: "Paid to date", value: `- ${money(model.paidMinor)}` });

  const progressHeight = showPaid && model.totalMinor > 0 ? 30 : 0;
  const bandHeight = 48;
  const cardHeight = rows.length * 17 + 20 + progressHeight + bandHeight;
  if (y + 4 - cardHeight < 130) {
    y = startContinuationPage();
  }
  const finalTop = y + 4;
  page.drawRectangle({ x: cardX, y: finalTop - cardHeight, width: cardWidth, height: cardHeight, color: WHITE });
  page.drawRectangle({ x: cardX, y: finalTop - cardHeight, width: cardWidth, height: cardHeight, borderColor: HAIR, borderWidth: 0.7 });
  page.drawRectangle({ x: cardX, y: finalTop - cardHeight, width: 3, height: cardHeight - bandHeight, color: BRAND });

  let rowY = finalTop - 22;
  for (const row of rows) {
    const isTotal = row.label === "Total";
    page.drawText(safe(row.label), { x: cardX + 18, y: rowY, size: isTotal ? 9.8 : 8.8, font: isTotal ? bold : regular, color: isTotal ? INK : MUTED });
    right(page, row.value, isTotal ? bold : regular, isTotal ? 10.4 : 9, cardX + cardWidth - 16, rowY, isTotal ? INK : BODY);
    if (isTotal) {
      page.drawLine({
        start: { x: cardX + 18, y: rowY - 7 },
        end: { x: cardX + cardWidth - 16, y: rowY - 7 },
        thickness: 0.6,
        color: rgb(0.85, 0.86, 0.88),
      });
    }
    rowY -= 17 + (isTotal ? 3 : 0);
  }

  /* how much of the invoice has actually been settled */
  const bandY = finalTop - cardHeight;
  if (progressHeight > 0) {
    const barX = cardX + 18;
    const barWidth = cardWidth - 36;
    const barY = bandY + bandHeight + 12;
    const ratio = Math.max(0, Math.min(1, model.paidMinor / model.totalMinor));
    traced(page, "SETTLED", bold, 6.2, barX, barY + 7, FAINT, 1.3);
    right(page, `${Math.round(ratio * 100)}%`, bold, 7.4, barX + barWidth, barY + 7, MUTED);
    page.drawRectangle({ x: barX, y: barY, width: barWidth, height: 3.5, color: rgb(0.91, 0.91, 0.92) });
    if (ratio > 0) page.drawRectangle({ x: barX, y: barY, width: barWidth * ratio, height: 3.5, color: BRAND });
  }

  /* the closing band: what the client actually owes */
  page.drawRectangle({ x: cardX, y: bandY, width: cardWidth, height: bandHeight, color: INK });
  traced(
    page,
    showPaid ? (balanceMinor > 0 ? "BALANCE DUE" : "PAID IN FULL") : "TOTAL",
    bold,
    6.8,
    cardX + 18,
    bandY + 20,
    rgb(0.72, 0.74, 0.79),
    1.3
  );
  right(page, money(headlineMinor), bold, 15, cardX + cardWidth - 16, bandY + 16, WHITE);
  page.drawRectangle({ x: cardX + cardWidth - 18, y: bandY + bandHeight - 3, width: 18, height: 3, color: BRAND });
  y = bandY - 26;

  /* ------------------------------------------------------- notes and payment */
  const asideWidth = cardX - MARGIN - 24;
  const textWidth = asideWidth;
  const panel = (heading: string, body: string | null | undefined) => {
    if (!body || !body.trim()) return 0;
    const lines: string[] = [];
    for (const paragraph of safe(body).split(/\n+/).filter(Boolean)) {
      lines.push(...wrap(paragraph, regular, 8.6, textWidth - 32));
    }
    const height = lines.length * 11.6 + 40;
    return { lines, height };
  };
  const note = panel("NOTES", model.notes);
  const payment = panel(
    "PAYMENT INSTRUCTIONS",
    model.paymentInstructions ??
      (model.kind === "invoice" ? "Payable by bank transfer or PayNow. Please quote the invoice number as the payment reference." : null)
  );

  if (note || payment) {
    if (y < 210) {
      y = startContinuationPage() - 14;
    }
    const drawPanel = (heading: string, data: { lines: string[]; height: number }) => {
      const top = y;
      page.drawRectangle({ x: MARGIN, y: top - data.height, width: asideWidth, height: data.height, color: WASH });
      page.drawRectangle({ x: MARGIN, y: top - data.height, width: 2.5, height: data.height, color: BRAND });
      traced(page, heading, bold, 6.8, MARGIN + 18, top - 19, BRAND_DEEP, 1.3);
      data.lines.forEach((line, index) => {
        page.drawText(line, { x: MARGIN + 18, y: top - 35 - index * 11.6, size: 8.6, font: regular, color: BODY });
      });
      y = top - data.height - 12;
    };
    if (note) drawPanel("NOTES", note);
    if (payment) drawPanel("PAYMENT INSTRUCTIONS", payment);
  }

  /* ---------------------------------------------------------------- footer */
  const pages = pdf.getPages();
  pages.forEach((current, index) => {
    current.drawLine({
      start: { x: MARGIN, y: 62 },
      end: { x: A4[0] - MARGIN, y: 62 },
      thickness: 0.6,
      color: HAIR,
    });
    current.drawRectangle({ x: MARGIN, y: 44, width: 6, height: 6, color: BRAND });
    current.drawText(safe(`${model.company.name || "AgentPlus"}`), {
      x: MARGIN + 13,
      y: 44,
      size: 7.6,
      font: bold,
      color: MUTED,
    });
    current.drawText(safe(`${TITLES[model.kind]} ${model.number}`), {
      x: MARGIN + 13,
      y: 33,
      size: 7.2,
      font: regular,
      color: FAINT,
    });
    right(current, `Page ${index + 1} of ${pages.length}`, regular, 7.2, A4[0] - MARGIN, 44, FAINT);
    right(current, model.company.website ?? "", regular, 7.2, A4[0] - MARGIN, 33, FAINT);
  });

  pdf.setTitle(`${TITLES[model.kind]} ${model.number}`);
  pdf.setAuthor(model.company.name || "AgentPlus");
  pdf.setSubject(`${TITLES[model.kind]} ${model.number} for ${model.client.name}`);
  pdf.setProducer("AgentPlus");
  pdf.setCreationDate(new Date());
  return pdf.save();
}
