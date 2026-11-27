import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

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
const INK = rgb(0.07, 0.09, 0.13);
const MUTED = rgb(0.42, 0.45, 0.5);
const LINE = rgb(0.87, 0.88, 0.9);
const ACCENT = rgb(0.78, 0.35, 0.23);
const SOFT = rgb(0.965, 0.968, 0.975);

const money = (minor: number) =>
  `USD ${(minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Decodes a PNG/JPEG data URL so the workspace logo can sit on the document header. */
async function embedLogo(pdf: PDFDocument, dataUrl?: string | null) {
  if (!dataUrl) return null;
  const match = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  try {
    const bytes = Buffer.from(match[2], "base64");
    return /\.?png$/i.test(match[1]) || /^png$/i.test(match[1]) ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  } catch {
    return null;
  }
}

const TITLES: Record<PdfModel["kind"], string> = {
  quotation: "Quotation",
  invoice: "Invoice",
  receipt: "Payment receipt",
  statement: "Statement of account",
  proposal: "Project proposal",
};

export async function renderDocumentPdf(model: PdfModel): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const safe = (value: string) =>
    value
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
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

  let page = pdf.addPage(A4);
  let y = A4[1] - MARGIN;

  /* header band */
  page.drawRectangle({ x: 0, y: A4[1] - 132, width: A4[0], height: 132, color: INK });
  page.drawRectangle({ x: 0, y: A4[1] - 136, width: A4[0], height: 4, color: ACCENT });
  const logo = await embedLogo(pdf, model.company.logoUrl);
  if (logo) {
    const height = 36;
    const width = Math.min(120, (logo.width / logo.height) * height);
    page.drawImage(logo, { x: MARGIN, y: A4[1] - 92, width, height });
  }
  const brandX = logo ? MARGIN + Math.min(120, (logo.width / logo.height) * 36) + 12 : MARGIN;
  page.drawText(safe(model.company.name || "AgentPlus"), { x: brandX, y: A4[1] - 74, size: 24, font: bold, color: rgb(1, 1, 1) });
  page.drawText(safe(model.company.website ?? "Business workspace"), {
    x: brandX,
    y: A4[1] - 94,
    size: 9,
    font: regular,
    color: rgb(0.72, 0.75, 0.8),
  });
  right(page, TITLES[model.kind].toUpperCase(), bold, 10, A4[0] - MARGIN, A4[1] - 72, rgb(0.85, 0.85, 0.88));
  right(page, model.number, bold, 17, A4[0] - MARGIN, A4[1] - 96, rgb(1, 1, 1));
  if (model.status) {
    right(page, model.status.toUpperCase(), regular, 8, A4[0] - MARGIN, A4[1] - 114, rgb(0.72, 0.75, 0.8));
  }

  y = A4[1] - 168;

  /* parties */
  page.drawText("BILLED TO", { x: MARGIN, y, size: 8, font: bold, color: MUTED });
  page.drawText("DETAILS", { x: MARGIN + CONTENT / 2 + 20, y, size: 8, font: bold, color: MUTED });
  y -= 16;
  const clientLines = [model.client.company, model.client.name, model.client.email, model.client.phone, model.client.location].filter(
    (line): line is string => Boolean(line)
  );
  let clientY = y;
  for (const [index, line] of clientLines.entries()) {
    page.drawText(safe(line), { x: MARGIN, y: clientY, size: index === 0 ? 11 : 9.5, font: index === 0 ? bold : regular, color: index === 0 ? INK : MUTED });
    clientY -= 14;
  }
  const detailLines: [string, string][] = [
    ["Issue date", model.issueDate],
    ...(model.dueDate ? ([["Due date", model.dueDate]] as [string, string][]) : []),
    ...(model.project ? ([["Project", `${model.project.code} · ${model.project.name}`]] as [string, string][]) : []),
  ];
  let detailY = y;
  for (const [label, value] of detailLines) {
    page.drawText(label, { x: MARGIN + CONTENT / 2 + 20, y: detailY, size: 9, font: regular, color: MUTED });
    page.drawText(safe(value), { x: MARGIN + CONTENT / 2 + 110, y: detailY, size: 9, font: bold, color: INK });
    detailY -= 14;
  }
  y = Math.min(clientY, detailY) - 18;

  /* table */
  const cols = { desc: MARGIN + 10, qty: MARGIN + CONTENT - 205, unit: MARGIN + CONTENT - 120, amount: MARGIN + CONTENT - 10 };
  const drawTableHead = () => {
    page.drawRectangle({ x: MARGIN, y: y - 6, width: CONTENT, height: 26, color: SOFT });
    page.drawText("DESCRIPTION", { x: cols.desc, y: y + 4, size: 8, font: bold, color: MUTED });
    right(page, "QTY", bold, 8, cols.qty + 20, y + 4, MUTED);
    right(page, "UNIT PRICE", bold, 8, cols.unit + 62, y + 4, MUTED);
    right(page, "AMOUNT", bold, 8, cols.amount + 30, y + 4, MUTED);
    y -= 30;
  };
  drawTableHead();

  for (const item of model.items) {
    const lines = wrap(item.description, regular, 10, 290);
    const rowHeight = Math.max(22, lines.length * 13 + 10);
    if (y - rowHeight < 150) {
      page = pdf.addPage(A4);
      y = A4[1] - MARGIN;
      drawTableHead();
    }
    let lineY = y;
    for (const line of lines) {
      page.drawText(line, { x: cols.desc, y: lineY, size: 10, font: regular, color: INK });
      lineY -= 13;
    }
    page.drawText(String(item.quantity), { x: cols.qty + 10, y, size: 10, font: regular, color: MUTED });
    right(page, money(item.unitPriceMinor).replace("USD ", ""), regular, 10, cols.unit + 62, y, MUTED);
    right(page, money(item.quantity * item.unitPriceMinor), regular, 10, cols.amount + 30, y, INK);
    y -= rowHeight;
    page.drawLine({ start: { x: MARGIN, y: y + 6 }, end: { x: MARGIN + CONTENT, y: y + 6 }, thickness: 0.5, color: LINE });
  }

  /* totals */
  y -= 12;
  const totalsX = MARGIN + CONTENT - 210;
  const totalsRow = (label: string, value: string, strong = false) => {
    page.drawText(label, { x: totalsX, y, size: strong ? 11 : 9.5, font: strong ? bold : regular, color: strong ? INK : MUTED });
    right(page, value, strong ? bold : regular, strong ? 12 : 10, MARGIN + CONTENT, y, strong ? INK : INK);
    y -= strong ? 22 : 16;
  };
  totalsRow("Subtotal", money(model.subtotalMinor));
  if (model.discountMinor > 0) totalsRow("Discount", `- ${money(model.discountMinor)}`);
  if (model.taxPercent > 0) totalsRow(`Tax (${model.taxPercent}%)`, money(Math.round((model.subtotalMinor - model.discountMinor) * model.taxPercent / 100)));
  page.drawLine({ start: { x: totalsX, y: y + 8 }, end: { x: MARGIN + CONTENT, y: y + 8 }, thickness: 0.5, color: LINE });
  totalsRow("Total", money(model.totalMinor), true);
  if (model.kind === "invoice" || model.kind === "receipt") {
    totalsRow("Paid", money(model.paidMinor));
    totalsRow("Balance due", money(Math.max(0, model.totalMinor - model.paidMinor)), true);
  }
  for (const line of model.summaryLines ?? []) {
    page.drawText(line.label, { x: totalsX, y, size: 9.5, font: regular, color: MUTED });
    right(page, line.value, regular, 10, MARGIN + CONTENT, y, INK);
    y -= 16;
  }

  /* notes and payment instructions */
  const block = (heading: string, body: string) => {
    if (!body) return;
    const lines = wrap(body, regular, 9.5, CONTENT);
    if (y - (lines.length * 13 + 30) < 110) {
      page = pdf.addPage(A4);
      y = A4[1] - MARGIN;
    }
    y -= 26;
    page.drawText(heading, { x: MARGIN, y, size: 8, font: bold, color: MUTED });
    y -= 14;
    for (const line of lines) {
      page.drawText(line, { x: MARGIN, y, size: 9.5, font: regular, color: INK });
      y -= 13;
    }
  };
  block("NOTES", model.notes ?? "");
  block(
    "PAYMENT INSTRUCTIONS",
    model.paymentInstructions ??
      (model.kind === "invoice" ? "Payable by bank transfer or PayNow. Please quote the invoice number as the payment reference." : "")
  );

  /* footer on every page */
  const pages = pdf.getPages();
  pages.forEach((current, index) => {
    current.drawLine({ start: { x: MARGIN, y: 64 }, end: { x: A4[0] - MARGIN, y: 64 }, thickness: 0.5, color: LINE });
    current.drawText(safe(`${model.company.name} · ${TITLES[model.kind]} ${model.number}`), {
      x: MARGIN,
      y: 48,
      size: 8,
      font: regular,
      color: MUTED,
    });
    right(current, `Page ${index + 1} of ${pages.length}`, regular, 8, A4[0] - MARGIN, 48, MUTED);
  });

  pdf.setTitle(`${TITLES[model.kind]} ${model.number}`);
  pdf.setProducer("AgentPlus");
  pdf.setCreationDate(new Date());
  return pdf.save();
}
