import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  activities,
  assistantMessages,
  auditLogs,
  businessNotifications,
  clientNotes,
  clients,
  documentItems,
  departments,
  employeeProfiles,
  documents,
  projects,
  services,
  tasks,
  transactions,
  users,
} from "../drizzle/schema";
import { actor, can, syncInvoiceStatus } from "./business";
import { has } from "./access";
import { businessToday } from "./businessDate";

/** The assistant has its own module switch, so an owner or admin can withdraw it per member. */
async function assistantActor(ctx: Parameters<typeof actor>[0]) {
  const membership = await actor(ctx);
  if (!has(membership.access, "assistant")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to the AI assistant." });
  }
  return membership;
}
import { protectedProcedure, router } from "./_core/trpc";

type Db = Awaited<ReturnType<typeof actor>>["db"];

const currency = (minor: number): string =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(minor / 100);

/** Published catalogue prices read as whole dollars ($250) unless the plan has cents. */
const priceCurrency = (minor: number): string =>
  Number.isInteger(minor / 100)
    ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(minor / 100)
    : currency(minor);

/** "monthly" reads as "per month"; other intervals read as written. */
const cadence = (interval?: string | null): string => {
  const value = interval?.toLowerCase();
  if (!value || value === "monthly" || value === "month") return "per month";
  if (value === "annual" || value === "annually" || value === "yearly") return "per year";
  if (value === "quarterly") return "per quarter";
  return `per ${interval}`;
};

/** Conversation memory: what this person already asked in this workspace. */
async function recentConversation(db: Db, workspaceId: number, userId: number) {
  const rows = await db
    .select()
    .from(assistantMessages)
    .where(and(eq(assistantMessages.workspaceId, workspaceId), eq(assistantMessages.userId, userId)))
    .orderBy(desc(assistantMessages.id))
    .limit(24);
  return rows.reverse();
}

const today = (): string => businessToday();
const monthKey = (date: string) => date.slice(0, 7);

/** Inclusive date bounds for the period named in the question. */
function period(question: string): { from: string; to: string; label: string } {
  const now = today();
  const [year, month] = now.split("-").map(Number);
  const iso = (y: number, m: number, d = 1) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const endOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

  if (/\btoday\b/.test(question)) return { from: now, to: now, label: "today" };
  if (/\blast month\b/.test(question)) {
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    return { from: iso(prevYear, prevMonth), to: endOfMonth(prevYear, prevMonth), label: "last month" };
  }
  if (/\b(this|current) quarter\b|\bquarter\b/.test(question)) {
    const startMonth = Math.floor((month - 1) / 3) * 3 + 1;
    return { from: iso(year, startMonth), to: endOfMonth(year, startMonth + 2), label: "this quarter" };
  }
  if (/\b(this|current) year\b|\bytd\b|\bannual\b/.test(question)) {
    return { from: iso(year, 1), to: `${year}-12-31`, label: "this year" };
  }
  if (/\blast (30|thirty) days\b/.test(question)) {
    const start = new Date(Date.UTC(year, month - 1, new Date(now).getUTCDate() - 29)).toISOString().slice(0, 10);
    return { from: start, to: now, label: "the last 30 days" };
  }
  if (/\blast week\b/.test(question)) {
    const start = new Date(Date.UTC(year, month - 1, new Date(now).getUTCDate() - 6)).toISOString().slice(0, 10);
    return { from: start, to: now, label: "the last 7 days" };
  }
  return { from: iso(year, month), to: endOfMonth(year, month), label: "this month" };
}

type Reply = {
  answer: string;
  bullets: string[];
  kind: string;
  data?: { label: string; value: string }[];
  action?: ActionProposal;
};

/* ------------------------------------------------------------------ */
/* Write proposals                                                     */
/* ------------------------------------------------------------------ */

const CLIENT_TYPES = ["lead", "prospect", "active", "previous", "inactive"] as const;

type LineItem = { description: string; quantity: number; unitPriceMinor: number };

type ActionProposal =
  | {
      intent: "client.create";
      summary: string;
      confirmLabel: string;
      payload: { name: string; company: string | null; email: string | null; phone: string | null; type: (typeof CLIENT_TYPES)[number] };
    }
  | { intent: "client.delete"; summary: string; confirmLabel: string; payload: { clientId: number; name: string } }
  | {
      intent: "invoice.create";
      summary: string;
      confirmLabel: string;
      payload: { clientId: number; clientName: string; type: "invoice" | "quotation"; issueDate: string; dueDate: string | null; items: LineItem[] };
    }
  | { intent: "invoice.delete"; summary: string; confirmLabel: string; payload: { documentId: number; number: string } }
  | {
      intent: "payment.create";
      summary: string;
      confirmLabel: string;
      payload: {
        clientId: number;
        invoiceId: number;
        invoiceNumber: string;
        amountMinor: number;
        occurredOn: string;
        method: string | null;
      };
    };

const stripDecorations = (value: string) => value.replace(/[\u201c\u201d\u2018\u2019]/g, '"').replace(/\s+/g, " " ).trim();

/** Reads an amount in minor units from free text, preferring currency-marked numbers. */
function parseAmountMinor(text: string): number | null {
  const cleaned = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ").replace(/\b(?:INV|QT|RCT|STMT|PROP)-\d{4}-\d{3}\b/gi, " ");
  const toMinor = (digits: string, thousands?: string) => {
    const value = Number(digits.replace(/,/g, ""));
    if (!Number.isFinite(value) || value <= 0) return null as number | null;
    return Math.round(value * (thousands ? 1000 : 1) * 100);
  };
  const biggest = (matches: RegExpMatchArray[]): number | null => {
    let best: number | null = null;
    for (const match of matches) {
      const value = toMinor(match[1], match[2]);
      if (value !== null && (best === null || value > best)) best = value;
    }
    return best;
  };
  const currency = biggest([...cleaned.matchAll(/(?:sgd|s\$|\$)\s*([\d,]+(?:\.\d{1,2})?)\s*(k\b)?/gi)]);
  if (currency) return currency;
  const afterKey = biggest([
    ...cleaned.matchAll(/(?:for|amount(?: of)?|worth|valued at|total(?: of)?|price(?: of)?)\s*(?:sgd|s\$|\$)?\s*([\d,]+(?:\.\d{1,2})?)\s*(k\b)?/gi),
  ]);
  if (afterKey) return afterKey;
  const plain = biggest(
    [...cleaned.matchAll(/\b([\d]{1,3}(?:,\d{3})+|\d{2,9})(?:\.(\d{1,2}))?\b/g)].filter(match => {
      const tail = cleaned.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 10);
      return !/^\s*(?:day|days|week|weeks|month|months|year|years|%|st|nd|rd|th)\b/i.test(tail);
    })
  );
  return plain;
}

function matchByName<T extends { id: number; name: string }>(text: string, rows: T[]): T | null {
  const lower = text.toLowerCase();
  return (
    rows
      .filter(row => row.name.trim().length > 1 && lower.includes(row.name.trim().toLowerCase()))
      .sort((a, b) => b.name.length - a.name.length)[0] ?? null
  );
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");


/**
 * Reads a client from casual wording: full name, company, client code, or just a first name.
 * Two clients fitting equally well come back as ambiguous so the assistant asks instead of guessing.
 */
function matchClient<T extends { id: number; name: string; company?: string | null; code?: string }>(
  text: string,
  rows: T[]
): { client: T | null; ambiguous: T[] } {
  const lower = text.toLowerCase();
  const scored: { row: T; score: number }[] = [];
  for (const row of rows) {
    const full = row.name.trim().toLowerCase();
    const company = row.company?.trim().toLowerCase() ?? "";
    const code = row.code?.trim().toLowerCase() ?? "";
    let score = 0;
    if (full.length > 1 && new RegExp(`\\b${escapeRegExp(full)}\\b`).test(lower)) score = 100 + full.length;
    else if (company.length > 1 && new RegExp(`\\b${escapeRegExp(company)}\\b`).test(lower)) score = 90 + company.length;
    else if (code.length > 1 && new RegExp(`\\b${escapeRegExp(code)}\\b`).test(lower)) score = 80;
    else {
      const tokens = full.split(/[^a-z0-9]+/).filter(token => token.length > 1);
      const hits = tokens.filter(token => new RegExp(`\\b${escapeRegExp(token)}\\b`).test(lower));
      if (hits.length > 0) score = 40 + hits.reduce((total, token) => total + token.length, 0);
    }
    if (score > 0) scored.push({ row, score });
  }
  if (scored.length === 0) return { client: null, ambiguous: [] };
  scored.sort((a, b) => b.score - a.score);
  const top = scored.filter(entry => entry.score === scored[0].score);
  if (top.length > 1) return { client: null, ambiguous: top.map(entry => entry.row) };
  return { client: scored[0].row, ambiguous: [] };
}

function parseClientName(raw: string): string | null {
  const text = stripDecorations(raw);
  const quoted = text.match(/"([^"]{2,120})"/);
  if (quoted) return quoted[1].trim();
  const marker = text.match(/\b(?:named|called|name is)\s+(?:is\s+|as\s+)?([^,;\n]+)/i) ?? text.match(/\b(?:client|company)\s+(?:is\s+|as\s+)?([^,;\n]+)/i);
  if (!marker) return null;
  const value = marker[1]
    .split(/\s+(?:with|who|whose|and email|email|phone|mobile|contact|located)\b/i)[0]
    .replace(/^[-:]+/, "")
    .replace(/[.!?]+$/, "")
    .trim();
  return value.length >= 2 ? value.slice(0, 120) : null;
}

function addDays(date: string, days: number): string {
  const base = new Date(`${date}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

function parseDueDate(raw: string, from: string): string | null {
  const iso = raw.match(/\bdue(?: on| by| date)?\s*(\d{4}-\d{2}-\d{2})\b/i);
  if (iso) return iso[1];
  const relative = raw.match(/\b(?:net|due in|in|within)\s*(\d{1,3})\s*(day|days|week|weeks)\b/i);
  if (relative) {
    const count = Number(relative[1]) * (/week/i.test(relative[2]) ? 7 : 1);
    return addDays(from, count);
  }
  const net = raw.match(/\bnet\s*(\d{1,3})\b/i);
  if (net) return addDays(from, Number(net[1]));
  return null;
}

function proposeAction(
  raw: string,
  role: "owner" | "admin" | "finance" | "project_manager" | "staff",
  context: {
    clients: { id: number; name: string; code: string; company: string | null; type: string }[];
    services: {
      id: number;
      name: string;
      priceMinor: number;
      priceMaxMinor: number | null;
      priceMaxOpen: boolean;
      priceNote: string | null;
      features: string | null;
    }[];
    documents: { id: number; number: string; type: string; status: string; clientId: number; totalMinor: number; paidMinor: number }[];
    today: string;
    priorText: string;
  }
): Reply | null {
  const text = stripDecorations(raw);
  const lower = text.toLowerCase();
  const deleting = /\b(delete|remove|discard|erase)\b/.test(lower);
  const creating = /\b(create|add|make|new|generate|draft|raise|issue)\b/.test(lower);
  const talksClients = /\bclient|customer|lead\b/.test(lower);
  const talksInvoices = /\binvoice|quotation|quote|billing\b/.test(lower);
  const talksPayment = /\b(paid|pay|payment|payments|remitted|remittance|settle|settled|settlement|clearing|cleared|deposit)\b/.test(lower);
  if (!talksClients && !talksInvoices && !talksPayment) return null;

  const needCrm = talksClients && !talksInvoices && !talksPayment;
  const allowed = needCrm ? can(role, "crm") : can(role, "finance");
  if (!allowed) {
    return {
      kind: "restricted",
      answer: needCrm
        ? "Your role cannot change client records, so I cannot do that."
        : "Your role cannot change billing documents, so I cannot do that.",
      bullets: [`Your role: ${role.replace(/_/g, " ")}`],
    };
  }

  /* payments — "JM paid 500", "settle INV-2026-003" */
  {
    const invoiceRef = text.match(/\bINV-?\d{4}-?\d{3}\b/i)?.[0]?.toUpperCase() ?? null;
    const asksForTotals = /\b(how much|how many|what is|what was|which|total|outstanding|revenue|collected)\b/.test(lower);
    const priceQuestion = /\b(price|prices|pricing|rate card|rates)\b/.test(lower);
    const stated = parseAmountMinor(text);
    if (talksPayment && !deleting && !asksForTotals && !priceQuestion) {
      const matched = matchClient(text, context.clients);
      const remembered = matched.client ? null : matchClient(context.priorText, context.clients);
      const client = matched.client ?? remembered?.client ?? null;
      if (matched.ambiguous.length > 1) {
        return {
          kind: "action.missing",
          answer: "Which client paid? More than one client fits that name.",
          bullets: matched.ambiguous.map(row => `${row.name}${row.company ? ` · ${row.company}` : ""}`),
        };
      }
      let doc = invoiceRef ? context.documents.find(row => row.number.toUpperCase() === invoiceRef) ?? null : null;
      const open = client
        ? context.documents
            .filter(
              row =>
                row.clientId === client.id &&
                row.type === "invoice" &&
                !["void", "draft", "paid"].includes(row.status) &&
                row.totalMinor - row.paidMinor > 0
            )
            .sort((a, b) => a.id - b.id)
        : [];
      if (!doc && open.length === 1) doc = open[0];
      if (!doc && open.length > 1 && !stated) {
        return {
          kind: "action.missing",
          answer: `${client!.name} has ${open.length} open invoices — which one did they pay?`,
          bullets: open.slice(0, 6).map(row => `${row.number}: ${currency(Math.max(0, row.totalMinor - row.paidMinor))} open`),
        };
      }
      if (!doc && open.length > 1) doc = open[0];
      if (!doc) {
        return {
          kind: "action.missing",
          answer: client
            ? `${client.name} has no open invoice to apply a payment to. Create an invoice first, or record the money under Finance → Income.`
            : "Which client paid, and against which invoice? For example: JM paid 500 against INV-2026-003.",
          bullets: context.documents
            .filter(row => row.type === "invoice" && row.totalMinor - row.paidMinor > 0)
            .slice(0, 6)
            .map(row => `${row.number} · ${currency(Math.max(0, row.totalMinor - row.paidMinor))} open`),
        };
      }
      const target = doc;
      const balance = Math.max(0, target.totalMinor - target.paidMinor);
      const amountMinor = stated ?? balance;
      if (amountMinor <= 0) {
        return { kind: "action.missing", answer: `${target.number} is already settled — nothing left to record.`, bullets: [] };
      }
      const method = /\bmpesa|m-pesa\b/.test(lower)
        ? "M-Pesa"
        : /\bpaynow\b/.test(lower)
          ? "PayNow"
          : /\bcard|stripe\b/.test(lower)
            ? "Card"
            : /\bcash\b/.test(lower)
              ? "Cash"
              : /\bcheque|check\b/.test(lower)
                ? "Cheque"
                : /\bbank|transfer|wire\b/.test(lower)
                  ? "Bank transfer"
                  : null;
      const owner = context.clients.find(row => row.id === target.clientId);
      const after = Math.max(0, balance - amountMinor);
      return {
        kind: "action",
        answer: `I can record ${currency(amountMinor)} from ${owner?.name ?? "the client"} against ${target.number}. Confirm below and the invoice updates itself.`,
        bullets: [
          `Client: ${owner?.name ?? "Client"}${owner ? ` (${owner.code})` : ""}`,
          `Invoice: ${target.number} · ${target.status}`,
          `Payment: ${currency(amountMinor)}${stated ? "" : " · full outstanding balance"}${method ? ` · ${method}` : ""}`,
          after === 0 ? "This settles the invoice: it becomes paid." : `New balance: ${currency(after)} — the invoice becomes partially paid.`,
        ],
        action: {
          intent: "payment.create",
          summary: `Record ${currency(amountMinor)} on ${target.number}`,
          confirmLabel: "Record payment",
          payload: {
            clientId: target.clientId,
            invoiceId: target.id,
            invoiceNumber: target.number,
            amountMinor,
            occurredOn: context.today,
            method,
          },
        },
      };
    }
  }

  if (talksInvoices && !deleting) {
    const matched = matchClient(text, context.clients);
    const remembered = matched.client ? null : matchClient(context.priorText, context.clients);
    const client = matched.client ?? remembered?.client ?? null;
    if (matched.ambiguous.length > 1) {
      return {
        kind: "action.missing",
        answer: `Which client is this ${talksInvoices ? "billing document" : "record"} for? More than one client fits that name.`,
        bullets: matched.ambiguous.map(row => `${row.name}${row.company ? ` · ${row.company}` : ""}`),
      };
    }
    const service = matchByName(text, context.services);
    const statedMinor = parseAmountMinor(text);
    const catalogueMinor = service && service.priceMinor > 0 ? service.priceMinor : null;
    const wantsQuotation = /\bquotation|quote\b/.test(lower);
    const type: "invoice" | "quotation" = wantsQuotation ? "quotation" : "invoice";
    if (!creating && !statedMinor) return null;
    if (!client) {
      return {
        kind: "action.missing",
        answer: `Which client is this ${type} for? I could not match a client name in that instruction.`,
        bullets: context.clients.length
          ? [`Known clients: ${context.clients.map(row => row.name).slice(0, 8).join(", ")}`]
          : ["Add a client first under Clients → New client."],
      };
    }
    const amountMinor = statedMinor ?? catalogueMinor;
    if (!amountMinor) {
      return {
        kind: "action.missing",
        answer: `How much should I bill ${client.name}? Name a plan from the price list or include an amount, for example: create an invoice for ${client.name} for the Business Website.`,
        bullets: [
          "Amounts are read in USD.",
          ...context.services
            .filter(row => row.priceMinor > 0)
            .slice(0, 4)
            .map(row => `${row.name}: ${priceCurrency(row.priceMinor)}`),
        ],
      };
    }
    const dueDate = parseDueDate(text, context.today);
    const items: LineItem[] = [
      { description: service ? service.name : /\bwebsite|app|software|design|marketing|automation|agent/i.test(text) ? text.replace(/^.*?\b(?:for|re:|regarding)\s*/i, "").slice(0, 120) : "Professional services", quantity: 1, unitPriceMinor: amountMinor },
    ];
    return {
      kind: "action",
      answer: `I can draft ${type === "invoice" ? "an invoice" : "a quotation"} for ${client.name} — confirm below and I will create it as a draft.`,
      bullets: [
        `Client: ${client.name} (${client.code})`,
        `Line item: ${items[0].description} · ${statedMinor ? currency(amountMinor) : priceCurrency(amountMinor)}${statedMinor ? "" : " (starting catalogue price)"}`,
        ...(service && !statedMinor && service.priceMaxMinor
          ? [`Published estimate: ${priceCurrency(service.priceMinor)}–${priceCurrency(service.priceMaxMinor)}${service.priceMaxOpen ? "+" : ""} — adjust the line if this scope is larger.`]
          : []),
        `Issued ${context.today}${dueDate ? ` · due ${dueDate}` : ""}`,
        "Drafts stay editable and are not counted as revenue until a payment is recorded.",
      ],
      action: {
        intent: "invoice.create",
        summary: `Create draft ${type} for ${client.name} — ${currency(amountMinor)}`,
        confirmLabel: `Create ${type}`,
        payload: { clientId: client.id, clientName: client.name, type, issueDate: context.today, dueDate, items },
      },
    };
  }

  if (talksInvoices && deleting) {
    const number = text.match(/\b(?:INV|QT|RCT|STMT|PROP)-\d{4}-\d{3}\b/i)?.[0];
    const client = matchClient(text, context.clients).client;
    const candidates = context.documents.filter(doc =>
      number ? doc.number.toLowerCase() === number.toLowerCase() : client ? doc.clientId === client.id : true
    );
    const target = candidates.sort((a, b) => b.id - a.id)[0];
    if (!target) {
      return {
        kind: "action.missing",
        answer: number
          ? `I could not find ${number.toUpperCase()} in this workspace.`
          : "Which invoice should I delete? Give me the number, for example INV-2026-004.",
        bullets: context.documents.length
          ? [`Recent documents: ${context.documents.slice(0, 6).map(doc => doc.number).join(", ")}`]
          : ["There are no billing documents yet."],
      };
    }
    return {
      kind: "action",
      answer: `I can delete ${target.number}. This permanently removes the document and its line items — confirm below.`,
      bullets: [
        `Document: ${target.number} (${target.type}, ${target.status})`,
        `Total: ${currency(target.totalMinor)}`,
        "Invoices with recorded payments cannot be deleted; void them instead.",
      ],
      action: {
        intent: "invoice.delete",
        summary: `Delete ${target.number} and its line items`,
        confirmLabel: "Delete document",
        payload: { documentId: target.id, number: target.number },
      },
    };
  }

  if (talksClients && deleting) {
    const matched = matchClient(text, context.clients);
    const remembered = matched.client ? null : matchClient(context.priorText, context.clients);
    const client = matched.client ?? remembered?.client ?? null;
    if (matched.ambiguous.length > 1) {
      return {
        kind: "action.missing",
        answer: "Which client should I delete? More than one client fits that name.",
        bullets: matched.ambiguous.map(row => `${row.name}${row.company ? ` · ${row.company}` : ""}`),
      };
    }
    if (!client) {
      return {
        kind: "action.missing",
        answer: "Which client should I delete? Tell me the client's name, for example: delete client JM.",
        bullets: context.clients.length
          ? [`Known clients: ${context.clients.map(row => row.name).slice(0, 8).join(", ")}`]
          : ["There are no clients yet."],
      };
    }
    return {
      kind: "action",
      answer: `I can delete ${client.name} (${client.code}) and its CRM notes. Confirm below.`,
      bullets: [
        "Clients with projects, documents or payments are protected — I will tell you what to remove first.",
      ],
      action: {
        intent: "client.delete",
        summary: `Delete client ${client.name} (${client.code})`,
        confirmLabel: "Delete client",
        payload: { clientId: client.id, name: client.name },
      },
    };
  }

  if (talksClients && creating) {
    const name = parseClientName(text);
    if (!name) {
      return {
        kind: "action.missing",
        answer: 'What is the client called? For example: create a client named "Nova Labs" with email hello@novalabs.sg.',
        bullets: [],
      };
    }
    const email = text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)?.[0] ?? null;
    const phoneMatch = text.match(/\b(?:phone|mobile|call|contact number)\s*(?:is|:)?\s*(\+?[\d][\d\s-]{6,}\d)/i);
    const type = (CLIENT_TYPES.find(value => new RegExp(`\\b${value}\\b`).test(lower)) ?? "lead") as (typeof CLIENT_TYPES)[number];
    return {
      kind: "action",
      answer: `I can add ${name} to the CRM. Confirm below and it appears in Clients immediately.`,
      bullets: [
        `Name: ${name}`,
        `Pipeline stage: ${type}`,
        ...(email ? [`Email: ${email}`] : []),
        ...(phoneMatch ? [`Phone: ${phoneMatch[1].trim()}`] : []),
      ],
      action: {
        intent: "client.create",
        summary: `Create client ${name}`,
        confirmLabel: "Create client",
        payload: { name, company: null, email, phone: phoneMatch?.[1].trim() ?? null, type },
      },
    };
  }

  return null;
}

export const assistantRouter = router({
  ask: protectedProcedure
    .input(z.object({ question: z.string().trim().min(2).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, role, userId } = await assistantActor(ctx);
      const history = await recentConversation(db, workspace.id, userId);
      const priorText = history
        .filter(row => row.role === "user")
        .map(row => row.content)
        .join(" \n ");
      await db.insert(assistantMessages).values({
        workspaceId: workspace.id,
        userId,
        role: "user",
        content: input.question,
      });
      const answer = async (): Promise<Reply> => {
      const question = input.question.toLowerCase();
      const { from, to, label } = period(question);
      const financeAllowed = ["owner", "admin", "finance"].includes(role);

      const [txRows, docRows, clientRows, projectRows, serviceRows, deptRows, empRows, taskRows] = await Promise.all([
        db.select().from(transactions).where(eq(transactions.workspaceId, workspace.id)),
        db.select().from(documents).where(eq(documents.workspaceId, workspace.id)),
        db.select().from(clients).where(eq(clients.workspaceId, workspace.id)),
        db.select().from(projects).where(eq(projects.workspaceId, workspace.id)),
        db.select().from(services).where(eq(services.workspaceId, workspace.id)),
        db.select().from(departments).where(eq(departments.workspaceId, workspace.id)),
        db.select({ profile: employeeProfiles, user: users }).from(employeeProfiles).innerJoin(users, eq(users.id, employeeProfiles.userId)).where(eq(employeeProfiles.workspaceId, workspace.id)),
        db.select().from(tasks).where(eq(tasks.workspaceId, workspace.id)),
      ]);

      // HR visibility: employees only see their own tasks/records.
      const hrManager = ["owner", "admin", "project_manager"].includes(role);
      const scopedTasks = hrManager ? taskRows : taskRows.filter(t => t.assignedUserId === userId);
      const scopedEmps = hrManager ? empRows : empRows.filter(e => e.profile.userId === userId);

      const income = txRows.filter(tx => tx.kind === "income" && tx.status === "received" && tx.occurredOn >= from && tx.occurredOn <= to);
      const expenses = txRows.filter(tx => tx.kind === "expense" && tx.status !== "cancelled" && tx.occurredOn >= from && tx.occurredOn <= to);
      const revenueMinor = income.reduce((t, tx) => t + tx.amountMinor, 0);
      const expenseMinor = expenses.reduce((t, tx) => t + tx.amountMinor, 0);
      const paidByDoc = new Map<number, number>();
      for (const tx of txRows) {
        if (tx.kind === "income" && tx.status === "received" && tx.invoiceId) {
          paidByDoc.set(tx.invoiceId, (paidByDoc.get(tx.invoiceId) ?? 0) + tx.amountMinor);
        }
      }
      const openInvoices = docRows.filter(doc => doc.type === "invoice" && ["sent", "partial", "overdue"].includes(doc.status));
      const outstanding = openInvoices
        .map(doc => ({ doc, balance: Math.max(0, doc.totalMinor - (paidByDoc.get(doc.id) ?? 0)) }))
        .filter(row => row.balance > 0);
      const clientName = new Map(clientRows.map(client => [client.id, client.name]));
      const serviceName = new Map(serviceRows.map(service => [service.id, service.name]));
      const financialAnswer = (reply: Reply): Reply => {
        if (financeAllowed) return reply;
        return {
          kind: "restricted",
          answer: "That question needs financial visibility, which your role does not have. Ask an owner, admin or finance manager for access.",
          bullets: [`Your role: ${role.replace(/_/g, " ")}`],
        };
      };

      /* create / delete instructions — always proposed first, never executed silently */
      const proposal = proposeAction(input.question, role, {
        clients: clientRows,
        services: serviceRows,
        documents: docRows.map(doc => ({ ...doc, paidMinor: paidByDoc.get(doc.id) ?? 0 })),
        today: today(),
        priorText,
      });
      if (proposal) return proposal;

      /* price list — answered from the catalogue, not from financial history */
      {
        const priced = serviceRows.filter(service => service.active && service.priceMinor > 0);
        const plan = matchByName(input.question, priced);
        const asksPrice = /\b(price|prices|pricing|rate card|rates)\b/.test(question) || Boolean(plan && /\b(how much|cost|charge)\b/.test(question));
        const talksMoneyFlow =
          /\b(?:revenue|income|earn(?:ed|ings)?|spend|spent|expense|expenses|outstanding|unpaid|owe|owed|profit|margin|invoice|invoiced|paid)\b/.test(
            question
          );
        if (asksPrice && !talksMoneyFlow) {
          if (priced.length === 0) {
            return {
              kind: "pricing",
              answer: "No prices are set in the service catalogue yet.",
              bullets: ["Open Services → Add service to price your plans."],
            };
          }
          if (plan) {
            const range = plan.priceMaxMinor
              ? `${priceCurrency(plan.priceMinor)}–${priceCurrency(plan.priceMaxMinor)}${plan.priceMaxOpen ? "+" : ""}`
              : null;
            return {
              kind: "pricing",
              answer: `${plan.name} starts at ${priceCurrency(plan.priceMinor)}${plan.billing === "one_time" ? "" : ` ${cadence(plan.interval)}`}${range ? `, with a ${range} ${plan.billing === "one_time" ? "project estimate" : "range"}` : ""}.`,
              bullets: [
                ...(range
                  ? [
                      plan.billing === "one_time"
                        ? `Project estimate: ${range}`
                        : `Estimate: ${range} ${cadence(plan.interval)}`,
                    ]
                  : []),
                ...(plan.priceNote ? [plan.priceNote] : []),
                ...(plan.features ? plan.features.split(" · ").slice(0, 7) : []),
              ],
            };
          }
          const ordered = [...priced].sort((a, b) => a.category.localeCompare(b.category) || a.priceMinor - b.priceMinor);
          const cheapest = [...priced].sort((a, b) => a.priceMinor - b.priceMinor)[0];
          return {
            kind: "pricing",
            answer: `The catalogue holds ${priced.length} priced plans, starting at ${priceCurrency(cheapest.priceMinor)} for ${cheapest.name}.`,
            bullets: ordered.map(
              service =>
                `${service.name} (${service.category}): ${priceCurrency(service.priceMinor)}${service.priceMaxMinor ? `–${priceCurrency(service.priceMaxMinor)}${service.priceMaxOpen ? "+" : ""}` : ""}${service.billing === "one_time" ? "" : ` ${cadence(service.interval)}`}`
            ),
          };
        }
      }

      /* expenses by category */
      if (/\bexpense|spend|spent|cost/.test(question)) {
        const category = /api/.test(question)
          ? "API costs"
          : /software|subscription/.test(question)
            ? "Software subscriptions"
            : /hosting|domain/.test(question)
              ? "Hosting and domains"
              : /marketing/.test(question)
                ? "Marketing"
                : /salar|contractor|payroll/.test(question)
                  ? "Salaries and contractors"
                  : /equipment|hardware/.test(question)
                    ? "Equipment"
                    : null;
        const scoped = category ? expenses.filter(tx => tx.category === category) : expenses;
        const total = scoped.reduce((t, tx) => t + tx.amountMinor, 0);
        if (scoped.length === 0) {
          return financialAnswer({
            kind: "expenses",
            answer: `No ${category ? category.toLowerCase() : "expenses"} recorded for ${label}.`,
            bullets: ["Record expenses under Finance → Expenses to build this view."],
          });
        }
        const groups = new Map<string, number>();
        for (const tx of scoped) {
          const key = tx.category || "Other expenses";
          groups.set(key, (groups.get(key) ?? 0) + tx.amountMinor);
        }
        const ranked = [...groups.entries()].sort((a, b) => b[1] - a[1]);
        return financialAnswer({
          kind: "expenses",
          answer: `${category ? category : "Total expenses"} for ${label}: ${currency(total)} across ${scoped.length} entr${scoped.length === 1 ? "y" : "ies"}.`,
          bullets: ranked.map(([name, value]) => `${name}: ${currency(value)}`),
          data: ranked.slice(0, 6).map(([name, value]) => ({ label: name, value: currency(value) })),
        });
      }

      /* outstanding balances */
      if (/\boutstanding|unpaid|owed|owe|receivable|debt/.test(question)) {
        if (outstanding.length === 0) {
          return financialAnswer({
            kind: "outstanding",
            answer: "No client owes anything right now — there are no unpaid invoices.",
            bullets: ["Issued invoices with a remaining balance appear here automatically."],
          });
        }
        const total = outstanding.reduce((t, row) => t + row.balance, 0);
        return financialAnswer({
          kind: "outstanding",
          answer: `${outstanding.length} invoice${outstanding.length === 1 ? "" : "s"} still owe ${currency(total)}.`,
          bullets: outstanding
            .sort((a, b) => b.balance - a.balance)
            .slice(0, 5)
            .map(row => `${clientName.get(row.doc.clientId) ?? "Client"} · ${row.doc.number}: ${currency(row.balance)}${row.doc.dueDate && row.doc.dueDate < today() ? " (overdue)" : ""}`),
          data: outstanding.slice(0, 6).map(row => ({ label: row.doc.number, value: currency(row.balance) })),
        });
      }

      /* overdue projects */
      if (/\boverdue|late|deadline|behind/.test(question)) {
        const overdue = projectRows.filter(
          project => project.deadline && project.deadline < today() && !["completed", "delivered", "cancelled"].includes(project.status)
        );
        if (overdue.length === 0) {
          return {
            kind: "projects",
            answer: "No projects are past their deadline.",
            bullets: projectRows.filter(p => p.deadline).length === 0 ? ["Add deadlines to projects to enable this check."] : [],
          };
        }
        return {
          kind: "projects",
          answer: `${overdue.length} project${overdue.length === 1 ? " is" : "s are"} past the deadline.`,
          bullets: overdue.slice(0, 6).map(project => `${project.name} · ${clientName.get(project.clientId) ?? "Client"} · due ${project.deadline} (${project.status.replace(/_/g, " ")})`),
        };
      }

      /* revenue by service */
      if (/\bservice|services\b/.test(question)) {
        const groups = new Map<string, number>();
        for (const tx of income) {
          const key = tx.serviceId ? serviceName.get(tx.serviceId) ?? "Unassigned" : "Unassigned";
          groups.set(key, (groups.get(key) ?? 0) + tx.amountMinor);
        }
        if (groups.size === 0) {
          return financialAnswer({
            kind: "services",
            answer: `No service revenue recorded for ${label}.`,
            bullets: ["Link income to a service when recording a payment."],
          });
        }
        const ranked = [...groups.entries()].sort((a, b) => b[1] - a[1]);
        return financialAnswer({
          kind: "services",
          answer: `${ranked[0][0]} is the top earner for ${label} at ${currency(ranked[0][1])}.`,
          bullets: ranked.map(([name, value]) => `${name}: ${currency(value)}`),
          data: ranked.slice(0, 6).map(([name, value]) => ({ label: name, value: currency(value) })),
        });
      }

      /* invoices */
      if (/\binvoice|quotation|billing/.test(question)) {
        const invoices = docRows.filter(doc => doc.type === "invoice");
        const paid = invoices.filter(doc => doc.status === "paid");
        const draft = invoices.filter(doc => doc.status === "draft");
        return financialAnswer({
          kind: "invoices",
          answer: `${invoices.length} invoice${invoices.length === 1 ? "" : "s"} issued: ${paid.length} paid, ${outstanding.length} open, ${draft.length} draft.`,
          bullets: [
            `Invoiced value: ${currency(invoices.reduce((t, doc) => t + doc.totalMinor, 0))}`,
            `Collected: ${currency(paid.reduce((t, doc) => t + doc.totalMinor, 0))}`,
            `Open balance: ${currency(outstanding.reduce((t, row) => t + row.balance, 0))}`,
          ],
        });
      }

      /* clients */
      if (/\bclient|customer|lead/.test(question)) {
        const byType = new Map<string, number>();
        for (const client of clientRows) byType.set(client.type, (byType.get(client.type) ?? 0) + 1);
        return {
          kind: "clients",
          answer: `You have ${clientRows.length} client${clientRows.length === 1 ? "" : "s"} on file.`,
          bullets: [...byType.entries()].map(([type, count]) => `${type.replace(/_/g, " ")}: ${count}`),
          data: [...byType.entries()].map(([type, count]) => ({ label: type, value: String(count) })),
        };
      }

      /* revenue */
      if (/\brevenue|income|earn|turnover|cash\b/.test(question)) {
        if (income.length === 0) {
          return financialAnswer({
            kind: "revenue",
            answer: `No income has been received in ${label}.`,
            bullets: ["Unpaid invoices are not counted as revenue until a payment is recorded."],
          });
        }
        const byMonth = new Map<string, number>();
        for (const tx of income) byMonth.set(monthKey(tx.occurredOn), (byMonth.get(monthKey(tx.occurredOn)) ?? 0) + tx.amountMinor);
        return financialAnswer({
          kind: "revenue",
          answer: `Revenue for ${label} is ${currency(revenueMinor)} from ${income.length} received payment${income.length === 1 ? "" : "s"}.`,
          bullets: [
            `Average payment: ${currency(Math.round(revenueMinor / income.length))}`,
            `Largest payment: ${currency(Math.max(...income.map(tx => tx.amountMinor)))}`,
            ...(byMonth.size > 1 ? [[...byMonth.entries()].sort().map(([month, value]) => `${month}: ${currency(value)}`).join(" · ")] : []),
          ],
          data: [...byMonth.entries()].sort().map(([month, value]) => ({ label: month, value: currency(value) })),
        });
      }

      /* profit */
      if (/\bprofit|margin|net\b/.test(question)) {
        return financialAnswer({
          kind: "profit",
          answer: `Net operating result for ${label}: ${currency(revenueMinor - expenseMinor)} (${currency(revenueMinor)} revenue − ${currency(expenseMinor)} expenses).`,
          bullets: income.length === 0 && expenses.length === 0 ? ["No transactions fall inside this period yet."] : [],
          data: [
            { label: "Revenue", value: currency(revenueMinor) },
            { label: "Expenses", value: currency(expenseMinor) },
            { label: "Net", value: currency(revenueMinor - expenseMinor) },
          ],
        });
      }

      /* HR tasks — overdue */
      if (/\boverdue task|overdue work|late task/.test(question)) {
        const overdue = scopedTasks.filter(t => t.dueDate && String(t.dueDate) < today() && !["completed", "rejected"].includes(t.status));
        if (overdue.length === 0) {
          return { kind: "tasks", answer: "No tasks are overdue.", bullets: [] };
        }
        return {
          kind: "tasks",
          answer: `${overdue.length} task${overdue.length === 1 ? " is" : "s are"} overdue.`,
          bullets: overdue.slice(0, 8).map(t => `${t.title} · ${t.assignedUserId ? "assigned" : "unassigned"}${t.dueDate ? ` · due ${t.dueDate}` : ""} (${t.status.replace(/_/g, " ")})`),
        };
      }

      /* HR tasks — counts by status */
      if (/\btask|tasks\b/.test(question)) {
        const byStatus = new Map<string, number>();
        for (const t of scopedTasks) byStatus.set(t.status, (byStatus.get(t.status) ?? 0) + 1);
        const total = scopedTasks.length;
        return {
          kind: "tasks",
          answer: `${total} task${total === 1 ? "" : "s"} in scope${hrManager ? " across the workspace" : " assigned to you"}.`,
          bullets: [...byStatus.entries()].map(([s, n]) => `${s.replace(/_/g, " ")}: ${n}`),
          data: [...byStatus.entries()].map(([s, n]) => ({ label: s.replace(/_/g, " "), value: String(n) })),
        };
      }

      /* HR employees */
      if (/\bemployee|employees|staff directory|workload/.test(question)) {
        if (scopedEmps.length === 0) {
          return { kind: "employees", answer: "No employee profiles on file yet.", bullets: ["Add employees under Employees → New employee."] };
        }
        const deptName = new Map(deptRows.map(d => [d.id, d.name]));
        return {
          kind: "employees",
          answer: `${scopedEmps.length} employee profile${scopedEmps.length === 1 ? "" : "s"} on file.`,
          bullets: scopedEmps.slice(0, 10).map(e => `${e.user.name ?? e.user.email} · ${e.profile.jobTitle ?? "no title"} · ${e.profile.employmentStatus}${e.profile.departmentId ? ` · ${deptName.get(e.profile.departmentId) ?? ""}` : ""}`),
        };
      }

      /* HR departments */
      if (/\bdepartment|departments\b/.test(question)) {
        if (deptRows.length === 0) {
          return { kind: "departments", answer: "No departments set up yet.", bullets: ["Create departments under Departments."] };
        }
        const counts = new Map<number, number>();
        for (const t of scopedTasks) if (t.departmentId) counts.set(t.departmentId, (counts.get(t.departmentId) ?? 0) + 1);
        return {
          kind: "departments",
          answer: `${deptRows.length} department${deptRows.length === 1 ? "" : "s"} in this workspace.`,
          bullets: deptRows.map(d => `${d.name}: ${counts.get(d.id) ?? 0} task${(counts.get(d.id) ?? 0) === 1 ? "" : "s"}`),
        };
      }

      /* summary / default */
      const activeProjects = projectRows.filter(p => ["in_progress", "under_review", "awaiting_deposit"].includes(p.status));
      const summary: Reply = {
        kind: "summary",
        answer: financeAllowed
          ? `For ${label}: ${currency(revenueMinor)} received, ${currency(expenseMinor)} spent, ${currency(revenueMinor - expenseMinor)} net across ${clientRows.length} clients and ${activeProjects.length} active projects.`
          : `For ${label}: ${clientRows.length} clients on file and ${activeProjects.length} active projects.`,
        bullets: financeAllowed
          ? [
              `Outstanding receivables: ${currency(outstanding.reduce((t, row) => t + row.balance, 0))}`,
              `Open invoices: ${outstanding.length}`,
              `Income entries: ${income.length} · expense entries: ${expenses.length}`,
            ]
          : [],
        data: financeAllowed
          ? [
              { label: "Revenue", value: currency(revenueMinor) },
              { label: "Expenses", value: currency(expenseMinor) },
              { label: "Net", value: currency(revenueMinor - expenseMinor) },
              { label: "Outstanding", value: currency(outstanding.reduce((t, row) => t + row.balance, 0)) },
            ]
          : undefined,
      };
      return summary;
      };
      const reply = await answer();
      await db.insert(assistantMessages).values({
        workspaceId: workspace.id,
        userId,
        role: "assistant",
        content: reply.answer,
        payload: reply as unknown as Record<string, unknown>,
      });
      return reply;
    }),

  /** This person's recent conversation, so the assistant remembers what was already discussed. */
  history: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace, userId } = await assistantActor(ctx);
    const rows = await recentConversation(db, workspace.id, userId);
    return rows.map(row => ({
      id: row.id,
      role: row.role as "user" | "assistant",
      content: row.content,
      reply: (row.payload ?? null) as Reply | null,
      createdAt: row.createdAt,
    }));
  }),

  clearHistory: protectedProcedure.mutation(async ({ ctx }) => {
    const { db, workspace, userId } = await assistantActor(ctx);
    await db
      .delete(assistantMessages)
      .where(and(eq(assistantMessages.workspaceId, workspace.id), eq(assistantMessages.userId, userId)));
    return { ok: true };
  }),

  /** Runs a write proposal the assistant showed the user, after they confirm it. */
  execute: protectedProcedure
    .input(
      z.discriminatedUnion("intent", [
        z.object({
          intent: z.literal("client.create"),
          payload: z.object({
            name: z.string().trim().min(1).max(200),
            company: z.string().trim().max(200).nullish(),
            email: z.string().trim().max(320).nullish(),
            phone: z.string().trim().max(40).nullish(),
            type: z.enum(CLIENT_TYPES).default("lead"),
          }),
        }),
        z.object({
          intent: z.literal("client.delete"),
          payload: z.object({ clientId: z.number().int().positive(), name: z.string().optional() }),
        }),
        z.object({
          intent: z.literal("invoice.create"),
          payload: z.object({
            clientId: z.number().int().positive(),
            clientName: z.string().optional(),
            type: z.enum(["invoice", "quotation"]).default("invoice"),
            issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
            items: z
              .array(
                z.object({
                  description: z.string().trim().min(1).max(400),
                  quantity: z.number().int().min(1).max(10000).default(1),
                  unitPriceMinor: z.number().int().min(0).max(1_000_000_000),
                })
              )
              .min(1)
              .max(50),
          }),
        }),
        z.object({
          intent: z.literal("invoice.delete"),
          payload: z.object({ documentId: z.number().int().positive(), number: z.string().optional() }),
        }),
        z.object({
          intent: z.literal("payment.create"),
          payload: z.object({
            clientId: z.number().int().positive().optional(),
            invoiceId: z.number().int().positive(),
            invoiceNumber: z.string().optional(),
            amountMinor: z.number().int().min(1).max(1_000_000_000),
            occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            method: z.string().trim().max(40).nullish(),
          }),
        }),
      ])
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, role, userId } = await assistantActor(ctx);

      if (input.intent === "client.create") {
        if (!can(role, "crm")) throw new TRPCError({ code: "FORBIDDEN", message: "Your role cannot create clients" });
        const [inserted] = await db.insert(clients).values({
          workspaceId: workspace.id,
          code: `CL-${Date.now().toString(36).toUpperCase()}`,
          name: input.payload.name,
          company: input.payload.company ?? null,
          email: input.payload.email ?? null,
          phone: input.payload.phone ?? null,
          type: input.payload.type,
          source: "AI assistant",
          createdBy: userId,
        });
        const id = inserted.insertId;
        const code = `CL-${String(1000 + id).slice(1)}`;
        await db.update(clients).set({ code }).where(eq(clients.id, id));
        await db.insert(activities).values({
          workspaceId: workspace.id,
          actorUserId: userId,
          kind: "client.created",
          summary: `Client ${input.payload.name} added via the assistant`.slice(0, 400),
          entityType: "client",
          entityId: id,
        });
        await db.insert(businessNotifications).values({
          workspaceId: workspace.id,
          kind: "client",
          title: "New client added",
          body: `${input.payload.name} was added to the CRM.`,
          link: `/clients/${id}`,
        });
        return { answer: `Done — ${input.payload.name} is now client ${code} at stage ${input.payload.type}.`, link: `/clients/${id}` };
      }

      if (input.intent === "client.delete") {
        if (!can(role, "crm")) throw new TRPCError({ code: "FORBIDDEN", message: "Your role cannot delete clients" });
        const [client] = await db
          .select()
          .from(clients)
          .where(and(eq(clients.id, input.payload.clientId), eq(clients.workspaceId, workspace.id)))
          .limit(1);
        if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Client not found" });
        const [projectRows, docRows, txRows] = await Promise.all([
          db.select({ id: projects.id }).from(projects).where(and(eq(projects.workspaceId, workspace.id), eq(projects.clientId, client.id))),
          db.select({ id: documents.id }).from(documents).where(and(eq(documents.workspaceId, workspace.id), eq(documents.clientId, client.id))),
          db.select({ id: transactions.id }).from(transactions).where(and(eq(transactions.workspaceId, workspace.id), eq(transactions.clientId, client.id))),
        ]);
        const blockers = [
          projectRows.length ? `${projectRows.length} project${projectRows.length === 1 ? "" : "s"}` : null,
          docRows.length ? `${docRows.length} document${docRows.length === 1 ? "" : "s"}` : null,
          txRows.length ? `${txRows.length} transaction${txRows.length === 1 ? "" : "s"}` : null,
        ].filter(Boolean);
        if (blockers.length > 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `${client.name} is still linked to ${blockers.join(", ")}. Remove those first, then I can delete the client.`,
          });
        }
        await db.delete(clientNotes).where(eq(clientNotes.clientId, client.id));
        await db.delete(clients).where(eq(clients.id, client.id));
        await db.insert(auditLogs).values({
          workspaceId: workspace.id,
          actorUserId: userId,
          action: "client.delete",
          entityType: "client",
          entityId: client.id,
          detail: { code: client.code, name: client.name, via: "assistant" },
        });
        await db.insert(activities).values({
          workspaceId: workspace.id,
          actorUserId: userId,
          kind: "client.deleted",
          summary: `Client ${client.name} (${client.code}) deleted via the assistant`.slice(0, 400),
          entityType: "client",
          entityId: client.id,
        });
        return { answer: `Deleted ${client.name} (${client.code}) and its CRM notes.`, link: "/clients" };
      }

      if (input.intent === "invoice.create") {
        if (!can(role, "finance")) throw new TRPCError({ code: "FORBIDDEN", message: "Your role cannot create invoices" });
        const [client] = await db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(and(eq(clients.id, input.payload.clientId), eq(clients.workspaceId, workspace.id)))
          .limit(1);
        if (!client) throw new TRPCError({ code: "BAD_REQUEST", message: "Client not found in this workspace" });
        const subtotal = input.payload.items.reduce((total, item) => total + item.quantity * item.unitPriceMinor, 0);
        if (subtotal <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Give the line items a price above zero" });
        const [inserted] = await db.insert(documents).values({
          workspaceId: workspace.id,
          type: input.payload.type,
          number: `TMP-${Date.now().toString(36).toUpperCase()}`,
          clientId: client.id,
          projectId: null,
          status: "draft",
          issueDate: input.payload.issueDate,
          dueDate: input.payload.dueDate ?? null,
          subtotalMinor: subtotal,
          discountMinor: 0,
          taxPercent: 0,
          totalMinor: subtotal,
          notes: null,
          createdBy: userId,
        });
        const id = inserted.insertId;
        const prefix = input.payload.type === "invoice" ? "INV" : "QT";
        const number = `${prefix}-${input.payload.issueDate.slice(0, 4)}-${String(1000 + id).slice(1)}`;
        await db.update(documents).set({ number }).where(eq(documents.id, id));
        await db.insert(documentItems).values(
          input.payload.items.map((item, index) => ({
            documentId: id,
            description: item.description,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
            sortOrder: index,
          }))
        );
        // Pick up payments recorded before this invoice existed for the same client/project.
        const unlinked = await db
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.workspaceId, workspace.id),
              eq(transactions.kind, "income"),
              eq(transactions.status, "received"),
              isNull(transactions.invoiceId),
              eq(transactions.clientId, client.id),
              isNull(transactions.projectId),
              eq(transactions.currency, "USD")
            )
          );
        unlinked.sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.id - b.id);
        let remaining = subtotal;
        const toLink: number[] = [];
        for (const txRow of unlinked) {
          if (txRow.amountMinor <= remaining) {
            toLink.push(txRow.id);
            remaining -= txRow.amountMinor;
          }
        }
        for (const paymentId of toLink) {
          await db.update(transactions).set({ invoiceId: id }).where(eq(transactions.id, paymentId));
        }
        if (toLink.length > 0) await syncInvoiceStatus(db, id);
        await db.insert(activities).values({
          workspaceId: workspace.id,
          actorUserId: userId,
          kind: `${input.payload.type}.created`,
          summary: `${input.payload.type} ${number} created for ${client.name}`.slice(0, 400),
          entityType: "document",
          entityId: id,
          amountMinor: subtotal,
        });
        await db.insert(businessNotifications).values({
          workspaceId: workspace.id,
          kind: "document",
          title: `${input.payload.type} ${number}`,
          body: `Created for ${client.name}.`,
          link: `/documents?doc=${id}`,
        });
        return { answer: `Created draft ${number} for ${client.name} — ${currency(subtotal)}, ${input.payload.items.length} line item${input.payload.items.length === 1 ? "" : "s"}.`, link: `/documents?doc=${id}` };
      }

      if (input.intent === "payment.create") {
        if (!can(role, "finance")) throw new TRPCError({ code: "FORBIDDEN", message: "Your role cannot record payments" });
        const [doc] = await db
          .select()
          .from(documents)
          .where(and(eq(documents.id, input.payload.invoiceId), eq(documents.workspaceId, workspace.id)))
          .limit(1);
        if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Invoice not found" });
        if (doc.type !== "invoice") throw new TRPCError({ code: "BAD_REQUEST", message: "Payments apply to invoices" });
        if (doc.status === "void") throw new TRPCError({ code: "BAD_REQUEST", message: "This invoice is void" });
        const [inserted] = await db.insert(transactions).values({
          workspaceId: workspace.id,
          kind: "income",
          clientId: doc.clientId,
          projectId: doc.projectId,
          invoiceId: doc.id,
          occurredOn: input.payload.occurredOn,
          amountMinor: input.payload.amountMinor,
          method: input.payload.method ?? null,
          description: `Payment for ${doc.number}`,
          status: "received",
          createdBy: userId,
        });
        await syncInvoiceStatus(db, doc.id);
        const [updated] = await db
          .select({ status: documents.status, totalMinor: documents.totalMinor })
          .from(documents)
          .where(eq(documents.id, doc.id))
          .limit(1);
        const [client] = await db.select({ name: clients.name }).from(clients).where(eq(clients.id, doc.clientId)).limit(1);
        const [paid] = await db
          .select({ amountMinor: transactions.amountMinor })
          .from(transactions)
          .where(eq(transactions.id, inserted.insertId))
          .limit(1);
        await db.insert(activities).values({
          workspaceId: workspace.id,
          actorUserId: userId,
          kind: "payment.received",
          summary: `Payment of ${currency(paid?.amountMinor ?? input.payload.amountMinor)} recorded on ${doc.number} via the assistant`.slice(0, 400),
          entityType: "document",
          entityId: doc.id,
          amountMinor: input.payload.amountMinor,
        });
        await db.insert(businessNotifications).values({
          workspaceId: workspace.id,
          kind: "payment",
          title: "Payment received",
          body: `${client?.name ?? "Client"} paid ${currency(input.payload.amountMinor)} on ${doc.number}.`,
          link: `/documents?doc=${doc.id}`,
        });
        await db.insert(auditLogs).values({
          workspaceId: workspace.id,
          actorUserId: userId,
          action: "payment.create",
          entityType: "document",
          entityId: doc.id,
          detail: { invoice: doc.number, amountMinor: input.payload.amountMinor, via: "assistant" },
        });
        return {
          answer: `Recorded ${currency(input.payload.amountMinor)} from ${client?.name ?? "the client"} against ${doc.number}. Invoice status is now ${updated?.status ?? "updated"}.`,
          link: `/documents?doc=${doc.id}`,
        };
      }

      if (!can(role, "finance")) throw new TRPCError({ code: "FORBIDDEN", message: "Your role cannot delete invoices" });
      const [doc] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, input.payload.documentId), eq(documents.workspaceId, workspace.id)))
        .limit(1);
      if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Document not found" });
      const payments = await db.select({ id: transactions.id }).from(transactions).where(eq(transactions.invoiceId, doc.id));
      if (payments.length > 0 || doc.status === "paid") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `${doc.number} has recorded payments, so it must stay on file. Void it instead of deleting.`,
        });
      }
      await db.delete(documentItems).where(eq(documentItems.documentId, doc.id));
      await db.delete(documents).where(eq(documents.id, doc.id));
      await db.insert(auditLogs).values({
        workspaceId: workspace.id,
        actorUserId: userId,
        action: "document.delete",
        entityType: "document",
        entityId: doc.id,
        detail: { number: doc.number, type: doc.type, totalMinor: doc.totalMinor, via: "assistant" },
      });
      await db.insert(activities).values({
        workspaceId: workspace.id,
        actorUserId: userId,
        kind: `${doc.type}.deleted`,
        summary: `${doc.type} ${doc.number} deleted via the assistant`.slice(0, 400),
        entityType: "document",
        entityId: doc.id,
      });
      return { answer: `Deleted ${doc.number} and its line items.`, link: "/documents" };
    }),
});
