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
const MARGIN = 52;
const CONTENT = A4[0] - MARGIN * 2;

const INK = rgb(0.07, 0.08, 0.11);
const BODY = rgb(0.24, 0.26, 0.31);
const MUTED = rgb(0.48, 0.51, 0.57);
const FAINT = rgb(0.63, 0.66, 0.71);
const HAIR = rgb(0.9, 0.91, 0.93);
const WASH = rgb(0.976, 0.971, 0.964);
const PANEL = rgb(0.965, 0.968, 0.973);
const BRAND = rgb(0.937, 0.451, 0.145);
const BRAND_DEEP = rgb(0.663, 0.294, 0.043);
const WHITE = rgb(1, 1, 1);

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

  let page = pdf.addPage(A4);
  let y = A4[1];
  const logo = await embedLogo(pdf, model.company.logoUrl);

  /** Opens a fresh page with a slim running head; returns the new baseline for content. */
  const startContinuationPage = (): number => {
    page = pdf.addPage(A4);
    traced(page, `${TITLES[model.kind].toUpperCase()} ${model.number} - CONTINUED`, bold, 7, MARGIN, A4[1] - MARGIN + 2, MUTED, 1.3);
    right(page, model.client.name, regular, 7.6, A4[0] - MARGIN, A4[1] - MARGIN + 2, FAINT);
    page.drawLine({
      start: { x: MARGIN, y: A4[1] - MARGIN - 8 },
      end: { x: A4[0] - MARGIN, y: A4[1] - MARGIN - 8 },
      thickness: 0.6,
      color: HAIR,
    });
    return A4[1] - MARGIN - 44;
  };

  /* ---------------------------------------------------------------- header */
  page.drawRectangle({ x: 0, y: A4[1] - 4, width: A4[0], height: 4, color: BRAND });

  let brandX = MARGIN;
  if (logo) {
    const height = 40;
    const width = Math.min(150, (logo.width / logo.height) * height);
    page.drawImage(logo, { x: MARGIN, y: A4[1] - 44 - height, width, height });
    brandX = MARGIN + width + 14;
  }
  const brandBottom = A4[1] - 44;
  page.drawText(safe(model.company.name || "AgentPlus"), {
    x: brandX,
    y: brandBottom - 16,
    size: 17,
    font: bold,
    color: INK,
  });
  page.drawText(safe(model.company.website ?? ""), {
    x: brandX,
    y: brandBottom - 30,
    size: 8.5,
    font: regular,
    color: FAINT,
  });

  const statusKey = (model.status ?? "").toLowerCase();
  const tone = STATUS_TONE[statusKey];
  tracedRight(page, TITLES[model.kind].toUpperCase(), bold, 7.5, A4[0] - MARGIN, brandBottom - 2, MUTED, 1.5);
  right(page, model.number, bold, 21, A4[0] - MARGIN, brandBottom - 26, INK);
  if (model.status) {
    const label = model.status.toUpperCase();
    const size = 6.8;
    const width = regular.widthOfTextAtSize(label, size) + 15;
    const pillY = brandBottom - 44;
    page.drawRectangle({
      x: A4[0] - MARGIN - width,
      y: pillY,
      width,
      height: 15,
      color: tone?.fill ?? PANEL,
      borderColor: tone?.fill ?? PANEL,
      borderWidth: 1,
    });
    right(page, label, bold, size, A4[0] - MARGIN - 7.5, pillY + 4.6, tone?.text ?? MUTED);
  }

  page.drawLine({
    start: { x: MARGIN, y: A4[1] - 122 },
    end: { x: A4[0] - MARGIN, y: A4[1] - 122 },
    thickness: 0.8,
    color: HAIR,
  });
  y = A4[1] - 156;

  /* --------------------------------------------------------------- parties */
  const detailX = MARGIN + CONTENT * 0.55;
  traced(page, PARTY_LABEL[model.kind], bold, 7, MARGIN, y, FAINT, 1.3);
  traced(page, "DOCUMENT DETAILS", bold, 7, detailX, y, FAINT, 1.3);

  y -= 20;
  const clientLines = [model.client.company, model.client.name, model.client.email, model.client.phone, model.client.location].filter(
    (line): line is string => Boolean(line && line.trim())
  );
  let clientY = y;
  for (const [index, line] of clientLines.entries()) {
    const lines = wrap(line, index === 0 ? bold : regular, index === 0 ? 11.5 : 9, CONTENT * 0.5);
    for (const [lineIndex, text] of lines.entries()) {
      page.drawText(text, {
        x: MARGIN,
        y: clientY - lineIndex * 12,
        size: index === 0 ? 11.5 : 9,
        font: index === 0 ? bold : regular,
        color: index === 0 ? INK : BODY,
      });
    }
    clientY -= lines.length * 12 + 2.5;
  }

  const detailLines: [string, string][] = [
    ["Issued", model.issueDate],
    ...(model.dueDate ? ([["Due", model.dueDate]] as [string, string][]) : []),
    ...(model.project ? ([["Project", `${model.project.code} - ${model.project.name}`]] as [string, string][]) : []),
  ];
  let detailY = y;
  for (const [label, value] of detailLines) {
    page.drawText(label, { x: detailX, y: detailY, size: 8.5, font: regular, color: FAINT });
    const valueLines = wrap(value, bold, 9, CONTENT * 0.42);
    valueLines.forEach((line, index) => {
      right(page, line, bold, 9, A4[0] - MARGIN, detailY - index * 11, INK);
    });
    detailY -= valueLines.length * 11 + 3;
  }

  y = Math.min(clientY, detailY) - 26;

  /* ----------------------------------------------------------------- table */
  const colQty = A4[0] - MARGIN - 232;
  const colUnit = A4[0] - MARGIN - 140;
  const colAmount = A4[0] - MARGIN;

  const drawTableHead = () => {
    page.drawLine({ start: { x: MARGIN, y: y + 14 }, end: { x: colAmount, y: y + 14 }, thickness: 1, color: INK });
    traced(page, "DESCRIPTION", bold, 6.8, MARGIN, y, MUTED, 1.3);
    tracedRight(page, "QTY", bold, 6.8, colQty + 22, y, MUTED, 1.3);
    tracedRight(page, "UNIT PRICE", bold, 6.8, colUnit + 62, y, MUTED, 1.3);
    tracedRight(page, "AMOUNT", bold, 6.8, colAmount, y, MUTED, 1.3);
    y -= 22;
  };
  drawTableHead();

  model.items.forEach((item, index) => {
    const lines = wrap(item.description, regular, 9.6, colQty - MARGIN - 26);
    const rowHeight = Math.max(26, lines.length * 12.4 + 13);
    if (y - rowHeight < 190) {
      y = startContinuationPage();
      drawTableHead();
    }
    if (index % 2 === 1) {
      page.drawRectangle({ x: MARGIN - 8, y: y - rowHeight + 16, width: CONTENT + 16, height: rowHeight, color: WASH });
    }
    lines.forEach((line, lineIndex) => {
      page.drawText(line, { x: MARGIN, y: y - lineIndex * 12.4, size: 9.6, font: regular, color: INK });
    });
    const qtyLabel = String(item.quantity);
    page.drawText(qtyLabel, {
      x: colQty + 22 - regular.widthOfTextAtSize(qtyLabel, 9.6),
      y,
      size: 9.6,
      font: regular,
      color: BODY,
    });
    right(page, amount(item.unitPriceMinor), regular, 9.6, colUnit + 62, y, BODY);
    right(page, amount(item.quantity * item.unitPriceMinor), bold, 9.6, colAmount, y, INK);
    y -= rowHeight;
    page.drawLine({ start: { x: MARGIN - 8, y: y + 14 }, end: { x: colAmount, y: y + 14 }, thickness: 0.5, color: HAIR });
  });

  /* ---------------------------------------------------------------- totals */
  y -= 22;
  const cardWidth = 226;
  const cardX = A4[0] - MARGIN - cardWidth;
  const taxMinor = Math.round(((model.subtotalMinor - model.discountMinor) * model.taxPercent) / 100);
  const showPaid = model.kind === "invoice" || model.kind === "receipt" || model.kind === "statement";
  const balanceMinor = Math.max(0, model.totalMinor - model.paidMinor);

  type TotalRow = { label: string; value: string };
  const rows: TotalRow[] = [{ label: "Subtotal", value: money(model.subtotalMinor) }];
  if (model.discountMinor > 0) rows.push({ label: "Discount", value: `- ${money(model.discountMinor)}` });
  if (model.taxPercent > 0) rows.push({ label: `Tax (${model.taxPercent}%)`, value: money(taxMinor) });
  for (const line of model.summaryLines ?? []) rows.push({ label: line.label, value: line.value });
  if (showPaid) {
    rows.push({ label: "Total", value: money(model.totalMinor) });
    rows.push({ label: "Paid to date", value: `- ${money(model.paidMinor)}` });
  }

  const rowsHeight = rows.length * 17;
  const bandHeight = 40;
  const cardHeight = rowsHeight + bandHeight + 26;
  if (y + 4 - cardHeight < 120) {
    y = startContinuationPage();
  }
  const finalTop = y + 4;
  page.drawRectangle({
    x: cardX,
    y: finalTop - cardHeight,
    width: cardWidth,
    height: cardHeight,
    color: PANEL,
  });
  let rowY = finalTop - 20;
  for (const row of rows) {
    const isTotal = showPaid && row.label === "Total";
    page.drawText(safe(row.label), { x: cardX + 16, y: rowY, size: isTotal ? 9.6 : 8.8, font: isTotal ? bold : regular, color: isTotal ? INK : MUTED });
    right(page, row.value, isTotal ? bold : regular, isTotal ? 10 : 9, cardX + cardWidth - 16, rowY, isTotal ? INK : BODY);
    if (isTotal) {
      page.drawLine({
        start: { x: cardX + 16, y: rowY - 7 },
        end: { x: cardX + cardWidth - 16, y: rowY - 7 },
        thickness: 0.6,
        color: rgb(0.85, 0.86, 0.88),
      });
    }
    rowY -= 17 + (isTotal ? 3 : 0);
  }

  /* the closing band: what the client actually owes */
  const bandY = finalTop - cardHeight;
  if (showPaid) {
    page.drawRectangle({ x: cardX, y: bandY, width: cardWidth, height: bandHeight, color: INK });
    traced(page, "BALANCE DUE", bold, 6.8, cardX + 16, bandY + 16, rgb(0.72, 0.74, 0.79), 1.2);
    right(page, money(balanceMinor), bold, 14.5, cardX + cardWidth - 16, bandY + 12, WHITE);
  } else {
    page.drawRectangle({ x: cardX, y: bandY, width: cardWidth, height: bandHeight, color: INK });
    traced(page, "TOTAL", bold, 7, cardX + 16, bandY + 17, rgb(0.72, 0.74, 0.79), 1.2);
    right(page, money(model.totalMinor), bold, 14.5, cardX + cardWidth - 16, bandY + 13, WHITE);
  }
  y = bandY - 24;

  /* ------------------------------------------------------- notes and payment */
  const asideWidth = cardX - MARGIN - 24;
  const textWidth = asideWidth;
  const panel = (heading: string, body: string | null | undefined) => {
    if (!body || !body.trim()) return 0;
    const lines: string[] = [];
    for (const paragraph of safe(body).split(/\n+/).filter(Boolean)) {
      lines.push(...wrap(paragraph, regular, 8.6, textWidth - 30));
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
    if (y < 200) {
      y = startContinuationPage() - 18;
    }
    const drawPanel = (heading: string, data: { lines: string[]; height: number }) => {
      const top = y;
      page.drawRectangle({ x: MARGIN, y: top - data.height, width: asideWidth, height: data.height, color: WASH });
      page.drawRectangle({ x: MARGIN, y: top - data.height, width: 2, height: data.height, color: BRAND });
      traced(page, heading, bold, 6.8, MARGIN + 16, top - 18, BRAND_DEEP, 1.3);
      data.lines.forEach((line, index) => {
        page.drawText(line, { x: MARGIN + 16, y: top - 34 - index * 11.6, size: 8.6, font: regular, color: BODY });
      });
      y = top - data.height - 12;
    };
    if (note) drawPanel("NOTES", note);
    if (payment) drawPanel("PAYMENT INSTRUCTIONS", payment);
  }

  /* ---------------------------------------------------------------- footer */
  const pages = pdf.getPages();
  pages.forEach((current, index) => {
    // cover the top accent of continuation pages with a hairline instead
    if (index > 0) {
      current.drawRectangle({ x: 0, y: A4[1] - 6, width: A4[0], height: 6, color: WHITE });
      current.drawRectangle({ x: 0, y: A4[1] - 3, width: A4[0], height: 3, color: BRAND });
    }
    current.drawLine({
      start: { x: MARGIN, y: 58 },
      end: { x: A4[0] - MARGIN, y: 58 },
      thickness: 0.6,
      color: HAIR,
    });
    current.drawRectangle({ x: MARGIN, y: 41, width: 5, height: 5, color: BRAND });
    current.drawText(safe(`${model.company.name || "AgentPlus"}`), {
      x: MARGIN + 11,
      y: 40,
      size: 7.6,
      font: bold,
      color: MUTED,
    });
    current.drawText(safe(`${TITLES[model.kind]} ${model.number}`), {
      x: MARGIN + 11,
      y: 30,
      size: 7.2,
      font: regular,
      color: FAINT,
    });
    right(current, `Page ${index + 1} of ${pages.length}`, regular, 7.2, A4[0] - MARGIN, 40, FAINT);
    right(current, `Generated ${new Date().toISOString().slice(0, 10)}`, regular, 7.2, A4[0] - MARGIN, 30, FAINT);
  });

  pdf.setTitle(`${TITLES[model.kind]} ${model.number}`);
  pdf.setAuthor(model.company.name || "AgentPlus");
  pdf.setSubject(`${TITLES[model.kind]} ${model.number} for ${model.client.name}`);
  pdf.setProducer("AgentPlus");
  pdf.setCreationDate(new Date());
  return pdf.save();
}
