import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, gte, inArray, isNull, like, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  EXPENSE_CATEGORIES,
  activities,
  assistantMessages,
  auditLogs,
  businessNotifications,
  clientNotes,
  clients,
  documentItems,
  documents,
  projectMembers,
  projectMonitorChecks,
  projectMonitors,
  projectTodos,
  projects,
  pushSubscriptions,
  services,
  transactions,
  users,
  websiteEvents,
  workspaceMembers,
  workspaces,
} from "../drizzle/schema";
import { formatAmount, renderDocumentPdf } from "./documentsPdf";
import { ensureWorkspace, forgetWorkspaceCache } from "./workspace";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { ENV } from "./_core/env";
import { sendNotification, setVapidDetails } from "web-push";
import type { TrpcContext } from "./_core/context";
import { MODULES, effectiveAccess, has, isModuleKey, withOverride, type Access } from "./access";
import { businessToday } from "./businessDate";
import { nextInvoiceStatus } from "./invoiceStatus";
import { clientFinanceVisible, redactClientDetail } from "./clientFinance";
import { paymentProblem } from "./financeRules";
import { invoiceDeleteProblem, invoiceLinkProblem, invoiceReassignProblem, repriceProblem } from "./invoiceRules";
import { accessChangeProblem, roleChangeProblem } from "./teamRules";
import { ensureWebsiteEventsTable } from "./website";
import { readLatestSnapshots } from "./infraStore";
import { vercelConfigured } from "./vercelClient";
import { ensureSiteSchema } from "./siteHistory";
import { splitTodoText } from "./todoParser";

/* ------------------------------------------------------------------ */
/* Roles and permissions                                               */
/* ------------------------------------------------------------------ */

export const ROLES = ["owner", "admin", "finance", "project_manager", "staff"] as const;
export type Role = (typeof ROLES)[number];

type Area = "finance" | "crm" | "projects" | "team" | "catalog";

const AREAS: Record<Area, readonly Role[]> = {
  finance: ["owner", "admin", "finance"],
  crm: ["owner", "admin", "finance", "project_manager"],
  projects: ["owner", "admin", "project_manager", "finance"],
  team: ["owner", "admin"],
  catalog: ["owner", "admin", "finance", "project_manager"],
};

export function can(role: Role, area: Area): boolean {
  return AREAS[area].includes(role);
}

/**
 * AgentPlus published price list. `priceMinor` is the starting price; published ranges sit in the
 * description because the catalogue holds one number per plan. KSh figures are planning equivalents.
 */
export type ServicePlan = {
  name: string;
  category: string;
  description: string;
  /** Published deliverables, separated by " · ". */
  features: string;
  priceMinor: number;
  priceMaxMinor?: number;
  priceMaxOpen?: boolean;
  priceNote: string;
  billing: "one_time" | "recurring" | "maintenance";
  interval?: string;
};

export const PRICE_LIST: ServicePlan[] = [
  {
    name: "Starter AI Agent",
    category: "AI agents",
    priceMinor: 75_000,
    billing: "one_time",
    description:
      "For businesses automating one defined task. One primary agent, one agreed workflow and a basic integration. Starting price, consultation required.",
    priceNote: "≈ KSh 75,000 planning equivalent · USD/KSh may vary",
    features:
      "One primary AI agent · One agreed workflow · Basic integration · Deployment and testing · Initial handover and documentation",
  },
  {
    name: "Business AI Agent",
    category: "AI agents",
    priceMinor: 150_000,
    billing: "one_time",
    description:
      "For businesses needing more capable automation. Multiple integrations and reporting shaped around the agreed workflow. Starting price, scope agreed in consultation.",
    priceNote: "≈ KSh 150,000 planning equivalent · USD/KSh may vary",
    features:
      "Business-specific AI workflows · Multiple integrations as agreed · Lead handling or customer support automation · Reporting or dashboard where required · Testing and deployment",
  },
  {
    name: "Premium AI Agent",
    category: "AI agents",
    priceMinor: 300_000,
    billing: "one_time",
    description:
      "For more advanced business automation. Complex logic, integrations, monitoring and reporting quoted to scope. Starting price, written scope required.",
    priceNote: "≈ KSh 300,000 planning equivalent · USD/KSh may vary",
    features:
      "Advanced AI workflows · Multiple connected systems · More complex business logic · Monitoring and error handling · Custom integrations and reporting according to scope",
  },
  {
    name: "Custom AI Systems",
    category: "AI agents",
    priceMinor: 500_000,
    priceMaxMinor: 2_500_000,
    priceMaxOpen: true,
    billing: "one_time",
    description:
      "For complex, enterprise-oriented projects. Consultation and a written quote are required before implementation.",
    priceNote: "≈ KSh 500,000–2,500,000+ planning equivalent · USD/KSh may vary",
    features:
      "Multi-agent orchestration · Advanced workflow automation · Custom software integrations · Business-specific dashboards · Extensive testing and implementation · Documentation and handover",
  },
  {
    name: "Starter Website",
    category: "Websites",
    priceMinor: 25_000,
    priceMaxMinor: 40_000,
    billing: "one_time",
    description: "For startups, entrepreneurs and small businesses. Final price depends on pages, content and launch requirements.",
    priceNote: "≈ KSh 25,000 planning equivalent · USD/KSh may vary",
    features:
      "Up to 5 pages · Responsive mobile and desktop design · Professional layout and branding · Contact form and WhatsApp integration · Basic SEO setup · Deployment and launch assistance",
  },
  {
    name: "Business Website",
    category: "Websites",
    priceMinor: 50_000,
    priceMaxMinor: 90_000,
    billing: "one_time",
    description:
      "For established businesses seeking a stronger online presence. Final price depends on page count, content, integrations and animation depth.",
    priceNote: "≈ KSh 50,000 planning equivalent · USD/KSh may vary",
    features:
      "Premium custom website design · Up to 10 pages · Professional animations and interactive elements · SEO setup and analytics integration · Lead capture and contact integrations · Deployment and launch assistance",
  },
  {
    name: "AI-Integrated Website",
    category: "Websites",
    priceMinor: 100_000,
    priceMaxMinor: 200_000,
    billing: "one_time",
    description:
      "For businesses that want their websites to do more than display information. AI features, integrations and dashboard scope are agreed before work begins.",
    priceNote: "≈ KSh 100,000 planning equivalent · USD/KSh may vary",
    features:
      "Premium custom website · AI-powered customer-care assistant · Lead qualification and capture · AI service recommendations · Admin dashboard where included in scope · Relevant business integrations · Deployment and testing",
  },
  {
    name: "E-commerce Website",
    category: "Websites",
    priceMinor: 80_000,
    priceMaxMinor: 250_000,
    priceMaxOpen: true,
    billing: "one_time",
    description:
      "For businesses selling products online. Payment providers, inventory depth and catalogue size determine the final quote.",
    priceNote: "≈ KSh 80,000 planning equivalent · USD/KSh may vary",
    features:
      "Product catalogue · Shopping cart and checkout · Order management · M-Pesa or card payments where available · Inventory functionality where required · Responsive design · Deployment and testing",
  },
  {
    name: "Custom Web Applications",
    category: "Custom software",
    priceMinor: 300_000,
    priceMaxMinor: 1_500_000,
    priceMaxOpen: true,
    billing: "one_time",
    description:
      "For businesses that need custom software rather than a standard website. Quoted after understanding the workflow, users, integrations and delivery plan.",
    priceNote: "≈ KSh 300,000–1,500,000+ planning equivalent · USD/KSh may vary",
    features:
      "User accounts and permissions · Business dashboards · Database-backed workflows · Reporting and analytics · Third-party integrations · AI automation and custom business logic",
  },
  {
    name: "Website Care",
    category: "Support plans",
    priceMinor: 3_000,
    priceMaxMinor: 7_500,
    billing: "maintenance",
    interval: "monthly",
    description:
      "Ongoing care for websites: routine maintenance and agreed support. Scope and response expectations are agreed before activation.",
    priceNote: "≈ KSh 3,000–7,500 per month planning equivalent · USD/KSh may vary",
    features: "Routine maintenance · Agreed support scope · Updates and fixes · Response expectations agreed",
  },
  {
    name: "Website + AI Support",
    category: "Support plans",
    priceMinor: 10_000,
    priceMaxMinor: 30_000,
    billing: "maintenance",
    interval: "monthly",
    description:
      "Ongoing care for websites with AI integrations: continued assistance and support. Scope and response expectations are agreed before activation.",
    priceNote: "≈ KSh 10,000–30,000 per month planning equivalent · USD/KSh may vary",
    features: "Continued assistance · AI integration care · Agreed support scope · Response expectations agreed",
  },
  {
    name: "Advanced Automation Support",
    category: "Support plans",
    priceMinor: 30_000,
    billing: "maintenance",
    interval: "monthly",
    description:
      "Ongoing technical support for complex automation systems. Scope and response expectations are agreed before activation.",
    priceNote: "≈ KSh 30,000 per month planning equivalent · USD/KSh may vary",
    features: "Ongoing technical support · Automation monitoring · Complex system assistance · Agreed support scope",
  },
];

/**
 * Earlier placeholder catalogue: names only, zero price, no description. Removing these is now an
 * explicit owner/admin action (Services → Tidy catalogue), never a side effect of loading a page.
 */
const LEGACY_PLACEHOLDERS = [
  "AI agents and automation",
  "AI-powered websites",
  "Website redesigns",
  "Custom software development",
  "Business management systems",
  "Financial and accounting applications",
  "AI integrations",
  "Digital marketing and creative services",
];

/** Business days follow the Nairobi office (UTC+3), never the server's UTC clock. */
const today = (): string => businessToday();

const intId = z.number().int().positive();
const money = z.number().int().min(-1_000_000_000).max(1_000_000_000);
const nonNegativeMoney = z.number().int().min(0).max(1_000_000_000);
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optionalDate = dateString.optional().nullable();
const shortText = (max: number) => z.string().trim().max(max).optional().nullable();
const optionalId = intId.optional().nullable();

/** A published "estimate up to" may not be lower than the starting price. */
function assertEstimateRange(priceMinor: number, priceMaxMinor: number | null | undefined) {
  if (priceMaxMinor != null && priceMaxMinor < priceMinor) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "The estimate up to cannot be lower than the starting price" });
  }
}

/* ------------------------------------------------------------------ */
/* Workspace context                                                   */
/* ------------------------------------------------------------------ */

/** Resolve the shared workspace and the caller's role. Roles are assigned once, never re-derived per request. */
const priceListReady = new Map<number, number>();
const PRICE_LIST_TTL_MS = 5 * 60 * 1000;

export async function actor(ctx: TrpcContext) {
  const { db, workspace } = await ensureWorkspace(ctx.user!.id);
  const userId = ctx.user!.id;
  const [me] = await db
    .select()
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspace.id), eq(workspaceMembers.userId, userId)))
    .limit(1);
      if (!me) throw new TRPCError({ code: "FORBIDDEN", message: "Workspace access denied" });
  // The catalogue is settled on first use; re-reading it on every request is wasted latency.
  const pricedAt = priceListReady.get(workspace.id);
  if (!pricedAt || Date.now() - pricedAt > PRICE_LIST_TTL_MS) {
    await ensurePriceList(db, workspace.id);
    priceListReady.set(workspace.id, Date.now());
  }
  return {
    db,
    workspace,
    userId,
    role: me.role as Role,
    title: me.title,
    /** Role defaults plus the overrides an owner or admin granted on this member. */
    access: effectiveAccess(me.role, me.access),
  };
}

function requireArea(access: Access, area: Area) {
  if (!has(access, area)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `You do not have access to ${area}. Ask an owner or admin to grant it for you.`,
    });
  }
}

type Db = Awaited<ReturnType<typeof actor>>["db"];

async function recomputeProjectProgress(db: Db, projectId: number, workspaceId: number) {
  const [agg] = await db
    .select({ total: sql<number>`COUNT(*)`, done: sql<number>`SUM(${projectTodos.done})` })
    .from(projectTodos)
    .where(and(eq(projectTodos.projectId, projectId), eq(projectTodos.workspaceId, workspaceId)));
  const total = Number(agg?.total ?? 0);
  if (total === 0) {
    // No to-dos left: reset delivery percent so manual entry can take over again.
    await db.update(projects).set({ progress: 0 }).where(eq(projects.id, projectId));
    return;
  }
  const done = Number(agg?.done ?? 0);
  const percent = Math.round((done / total) * 100);
  await db.update(projects).set({ progress: percent }).where(eq(projects.id, projectId));
}


/** The revenue figure the owner reports for the company, separate from recorded payments. */
export type CompanyRevenue = { amountMinor: number; currency: string; asOf: string | null; note: string | null };

async function readCompanyRevenue(db: Db, workspaceId: number): Promise<CompanyRevenue> {
  const [row] = await db
    .select({
      amountMinor: workspaces.revenueMinor,
      currency: workspaces.revenueCurrency,
      asOf: workspaces.revenueAsOf,
      note: workspaces.revenueNote,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  return row ?? { amountMinor: 0, currency: "USD", asOf: null, note: null };
}

/**
 * Keeps the catalogue on the published price list: adds missing plans, fills prices into untouched
 * placeholders, and retires the old zero-price placeholders nothing references. Safe to run per request.
 */
/**
 * The stored logo is a data URL of a few hundred kilobytes. Sending it with every session call
 * made the app slow to start, especially on a phone, so it is served as a cached image instead.
 */
function logoHref(workspace: { logoUrl: string | null; updatedAt: Date }): string | null {
  const raw = workspace.logoUrl;
  if (!raw) return null;
  if (!raw.startsWith("data:")) return raw;
  // Timestamps are second-precision, so the size goes in too: a replaced logo never reuses a URL.
  return `/api/branding/logo?v=${Math.floor(workspace.updatedAt.getTime() / 1000)}-${raw.length.toString(36)}`;
}

async function ensurePriceList(db: Db, workspaceId: number) {
  const rows = await db.select().from(services).where(eq(services.workspaceId, workspaceId));
  const byName = new Map(rows.map(row => [row.name.toLowerCase(), row]));

  const missing = PRICE_LIST.filter(plan => !byName.has(plan.name.toLowerCase()));
  if (missing.length) {
    try {
      await db.insert(services).values(
        missing.map(plan => ({
          workspaceId,
          name: plan.name,
          category: plan.category,
          description: plan.description,
          features: plan.features,
          priceMinor: plan.priceMinor,
          priceMaxMinor: plan.priceMaxMinor ?? null,
          priceMaxOpen: plan.priceMaxOpen ?? false,
          priceNote: plan.priceNote,
          billing: plan.billing,
          interval: plan.interval ?? null,
        }))
      );
    } catch {
      // A concurrent request already inserted the plan.
    }
  }

  for (const plan of PRICE_LIST) {
    const row = byName.get(plan.name.toLowerCase());
    if (!row) continue;
    const patch: Record<string, unknown> = {};
    if (row.priceMinor === 0 && !row.description) {
      Object.assign(patch, {
        category: plan.category,
        description: plan.description,
        priceMinor: plan.priceMinor,
        billing: plan.billing,
        interval: plan.interval ?? null,
        active: true,
      });
    }
    // Backfill published pricing detail once; later edits from the Services screen are kept.
    if (row.priceMaxMinor == null && plan.priceMaxMinor != null) patch.priceMaxMinor = plan.priceMaxMinor;
    if (!row.priceMaxOpen && plan.priceMaxOpen) patch.priceMaxOpen = true;
    if (!row.priceNote && plan.priceNote) patch.priceNote = plan.priceNote;
    if (!row.features && plan.features) patch.features = plan.features;
    if (Object.keys(patch).length > 0) {
      await db.update(services).set(patch).where(eq(services.id, row.id));
    }
  }

}

/** Rows left behind by the first placeholder catalogue, with whether anything still points at them. */
async function legacyPlaceholderRows(db: Db, workspaceId: number) {
  const rows = await db.select().from(services).where(eq(services.workspaceId, workspaceId));
  const placeholders = rows.filter(
    row => LEGACY_PLACEHOLDERS.includes(row.name) && row.priceMinor === 0 && !row.description
  );
  if (placeholders.length === 0) return [] as { id: number; name: string; inUse: boolean }[];
  const ids = placeholders.map(row => row.id);
  const [usedByTransactions, usedByProjects] = await Promise.all([
    db.select({ serviceId: transactions.serviceId }).from(transactions).where(inArray(transactions.serviceId, ids)),
    db.select({ serviceId: projects.serviceId }).from(projects).where(inArray(projects.serviceId, ids)),
  ]);
  const inUse = new Set([...usedByTransactions, ...usedByProjects].map(row => row.serviceId));
  return placeholders.map(row => ({ id: row.id, name: row.name, inUse: inUse.has(row.id) }));
}

/* ------------------------------------------------------------------ */
/* Activity, notifications, audit                                      */
/* ------------------------------------------------------------------ */

export async function logActivity(
  db: Db,
  workspaceId: number,
  actorUserId: number,
  kind: string,
  summary: string,
  meta: { entityType?: string; entityId?: number; amountMinor?: number } = {}
) {
  await db.insert(activities).values({
    workspaceId,
    actorUserId,
    kind,
    summary: summary.slice(0, 400),
    entityType: meta.entityType,
    entityId: meta.entityId,
    amountMinor: meta.amountMinor,
  });
}

export async function notify(
  db: Db,
  workspaceId: number,
  kind: string,
  title: string,
  body: string,
  link?: string,
  options: { actorUserId?: number | null; recipientUserId?: number | null } = {}
) {
  await db.insert(businessNotifications).values({
    workspaceId,
    actorUserId: options.actorUserId ?? null,
    recipientUserId: options.recipientUserId ?? null,
    kind,
    title: title.slice(0, 200),
    body: body.slice(0, 500),
    link,
  });

  // Web push so a phone is reached even when the app is closed. This has to be awaited:
  // serverless functions are frozen once the response is sent, so a fire-and-forget send
  // could be dropped and the alert only show up on the next inbox poll minutes later.
  try {
    await withTimeout(sendPushForNotification(db, workspaceId, title, body, link, options), PUSH_TIMEOUT_MS);
  } catch (error) {
    console.warn("[push] notification push failed", error);
  }
}

const PUSH_TIMEOUT_MS = 8000;

/** Waits for the push, but never lets an unreachable push service hold the request open. */
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function sendPushForNotification(
  db: Db,
  workspaceId: number,
  title: string,
  body: string,
  link: string | undefined,
  options: { actorUserId?: number | null; recipientUserId?: number | null }
) {
  if (!ENV.vapidPublicKey || !ENV.vapidPrivateKey) return;
  setVapidDetails(ENV.vapidSubject, ENV.vapidPublicKey, ENV.vapidPrivateKey);

  let userIds: number[] = [];
  if (options.recipientUserId != null) {
    if (options.recipientUserId !== (options.actorUserId ?? null)) userIds = [options.recipientUserId];
  } else {
    const members = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId));
    userIds = members.map(row => row.userId).filter(id => id !== (options.actorUserId ?? null));
  }
  if (userIds.length === 0) return;

  const subs = await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, userIds));
  await Promise.all(
    subs.map(async sub => {
      try {
        await sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({ title: title.slice(0, 200), body: body.slice(0, 500), url: link ?? "/" })
        );
      } catch (error: any) {
        const status = error?.statusCode ?? error?.status;
        if (status === 404 || status === 410) {
          await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
        } else {
          console.warn("[push] send failed", status, error?.body);
        }
      }
    })
  );
}

/** Rows a member may see: workspace-wide events plus the private ones addressed to them. */
export function visibleTo(userId: number) {
  return or(isNull(businessNotifications.recipientUserId), eq(businessNotifications.recipientUserId, userId));
}

export async function audit(
  db: Db,
  workspaceId: number,
  actorUserId: number,
  action: string,
  entityType: string,
  entityId: number,
  detail: Record<string, unknown>
) {
  await db.insert(auditLogs).values({ workspaceId, actorUserId, action, entityType, entityId, detail });
}

/* ------------------------------------------------------------------ */
/* Shared read models                                                  */
/* ------------------------------------------------------------------ */

type Tx = typeof transactions.$inferSelect;
type Doc = typeof documents.$inferSelect;

const receivedIncome = (rows: Tx[]) => rows.filter(t => t.kind === "income" && t.status === "received");
const recordedExpenses = (rows: Tx[]) => rows.filter(t => t.kind === "expense" && t.status !== "cancelled");
const openInvoices = (rows: Doc[]) => rows.filter(d => d.type === "invoice" && ["sent", "partial", "overdue"].includes(d.status));

function paidByDocument(rows: Tx[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const tx of receivedIncome(rows)) {
    if (!tx.invoiceId) continue;
    map.set(tx.invoiceId, (map.get(tx.invoiceId) ?? 0) + tx.amountMinor);
  }
  return map;
}

async function loadTransactions(db: Db, workspaceId: number): Promise<Tx[]> {
  return db.select().from(transactions).where(eq(transactions.workspaceId, workspaceId));
}

async function loadDocuments(db: Db, workspaceId: number): Promise<Doc[]> {
  return db.select().from(documents).where(eq(documents.workspaceId, workspaceId));
}

/** Money keeps the currency it was recorded in: totals are grouped per currency and never converted. */
export type CurrencyTotal = { currency: string; amountMinor: number };

const CURRENCY_ORDER = ["USD", "KES"];
const currencyOf = (code: string | null | undefined) => (code || "USD").toUpperCase();
const currencyRank = (code: string) => {
  const index = CURRENCY_ORDER.indexOf(code);
  return index === -1 ? CURRENCY_ORDER.length : index;
};

const sortCurrencyTotals = (rows: CurrencyTotal[]): CurrencyTotal[] =>
  rows.sort((a, b) => currencyRank(a.currency) - currencyRank(b.currency) || a.currency.localeCompare(b.currency));

/** Sums minor-unit amounts per currency so a KSh invoice is never added to a dollar total. */
export function totalsByCurrency(rows: { currency?: string | null; amountMinor: number }[]): CurrencyTotal[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const code = currencyOf(row.currency);
    totals.set(code, (totals.get(code) ?? 0) + row.amountMinor);
  }
  return sortCurrencyTotals([...totals.entries()].map(([currency, amountMinor]) => ({ currency, amountMinor })));
}

/** Revenue and expenses only ever cancel inside one currency, never across two. */
export function netByCurrency(revenue: CurrencyTotal[], expenses: CurrencyTotal[]): CurrencyTotal[] {
  const codes = new Set([...revenue, ...expenses].map(row => row.currency));
  return sortCurrencyTotals(
    [...codes].map(currency => ({
      currency,
      amountMinor:
        (revenue.find(row => row.currency === currency)?.amountMinor ?? 0) -
        (expenses.find(row => row.currency === currency)?.amountMinor ?? 0),
    }))
  );
}

/** What is still owed on each open invoice, kept in the invoice's own currency. */
const balancesByCurrency = (docs: Doc[], paid: Map<number, number>): CurrencyTotal[] =>
  totalsByCurrency(
    docs.map(doc => ({ currency: doc.currency, amountMinor: Math.max(0, doc.totalMinor - (paid.get(doc.id) ?? 0)) }))
  );

/** The currency most money is recorded in. Charts and category splits are drawn in it alone. */
function dominantCurrency(rows: { currency?: string | null; amountMinor: number }[]): string {
  const totals = totalsByCurrency(rows.map(row => ({ currency: row.currency, amountMinor: Math.abs(row.amountMinor) })));
  return [...totals].sort((a, b) => b.amountMinor - a.amountMinor || currencyRank(a.currency) - currencyRank(b.currency))[0]
    ?.currency ?? "USD";
}

const monthKey = (date: string) => date.slice(0, 7);

function monthRange(count: number, reference = today()): string[] {
  const [year, month] = reference.split("-").map(Number);
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(year, month - 1 - i, 1));
    keys.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
}

/** Totals every financial view relies on. Unpaid invoices never count as revenue. */
export async function financials(db: Db, workspaceId: number) {
  const [txs, docs] = await Promise.all([loadTransactions(db, workspaceId), loadDocuments(db, workspaceId)]);
  const income = receivedIncome(txs);
  const expenses = recordedExpenses(txs);
  const paid = paidByDocument(txs);
  const currentMonth = monthKey(today());
  const revenueByCurrency = totalsByCurrency(income);
  const expenseByCurrency = totalsByCurrency(expenses);
  const recurringByCurrency = totalsByCurrency(
    income.filter(tx => monthKey(tx.occurredOn) === currentMonth && tx.serviceId)
  );
  return {
    currency: dominantCurrency([...income, ...expenses]),
    revenueByCurrency,
    expenseByCurrency,
    netByCurrency: netByCurrency(revenueByCurrency, expenseByCurrency),
    cashReceivedByCurrency: revenueByCurrency,
    outstandingByCurrency: balancesByCurrency(openInvoices(docs), paid),
    recurringByCurrency,
    invoiceCount: docs.filter(d => d.type === "invoice").length,
    paidInvoiceCount: docs.filter(d => d.type === "invoice" && d.status === "paid").length,
    transactions: txs,
    documents: docs,
    paidByDocument: paid,
  };
}

/* ------------------------------------------------------------------ */
/* Procedures                                                          */
/* ------------------------------------------------------------------ */

const clientType = z.enum(["lead", "prospect", "active", "previous", "inactive"]);
const projectStatus = z.enum([
  "lead",
  "quotation_sent",
  "awaiting_deposit",
  "in_progress",
  "under_review",
  "completed",
  "delivered",
  "on_hold",
  "cancelled",
]);
const documentType = z.enum(["quotation", "invoice", "receipt", "statement", "proposal"]);
const documentStatus = z.enum(["draft", "sent", "partial", "paid", "overdue", "void"]);
/** The currencies a customer-facing document can be written in. Stored amounts are not converted. */
const documentCurrency = z.enum(["USD", "KES"]);

export const businessRouter = router({
  /* ---------------- identity ---------------- */
  session: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace, role, title, access } = await actor(ctx);
    const [me] = await db.select().from(users).where(eq(users.id, ctx.user!.id)).limit(1);
    return {
      workspace: {
        id: workspace.id,
        name: workspace.name,
        websiteUrl: workspace.websiteUrl,
        logoUrl: logoHref(workspace),
      },
      role,
      title,
      user: { id: ctx.user!.id, name: me?.name ?? ctx.user!.name, email: me?.email ?? ctx.user!.email },
      // Every module, so the navigation and pages gate on the same map the server enforces.
      permissions: access,
    };
  }),

  /* ---------------- workspace branding ---------------- */
  workspace: router({
    update: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(1).max(200).optional(),
          websiteUrl: z.string().trim().max(2048).optional(),
          logoUrl: z.string().max(900_000).nullish(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "team");
        const patch: Record<string, unknown> = {};
        for (const key of ["name", "websiteUrl", "logoUrl"] as const) {
          if (input[key] !== undefined) patch[key] = input[key];
        }
        if (Object.keys(patch).length === 0) return { ok: true };
        await db.update(workspaces).set(patch).where(eq(workspaces.id, workspace.id));
        forgetWorkspaceCache();
        await audit(db, workspace.id, userId, "workspace.update", "workspace", workspace.id, {
          fields: Object.keys(patch),
          logoChanged: input.logoUrl !== undefined,
        });
        return { ok: true };
      }),
  }),

  /* ---------------- company revenue ---------------- */
  revenue: router({
    /** A reported figure, so the owner can set it in seconds without inventing a transaction. */
    update: protectedProcedure
      .input(
        z.object({
          amountMinor: nonNegativeMoney,
          currency: z.enum(["USD", "KES"]),
          asOf: dateString,
          note: shortText(200),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId, access } = await actor(ctx);
        requireArea(access, "finance");
        await ensureSiteSchema(db);
        await db
          .update(workspaces)
          .set({
            revenueMinor: input.amountMinor,
            revenueCurrency: input.currency,
            revenueAsOf: input.asOf,
            revenueNote: input.note ?? null,
          })
          .where(eq(workspaces.id, workspace.id));
        forgetWorkspaceCache();
        await audit(db, workspace.id, userId, "revenue.update", "workspace", workspace.id, {
          amountMinor: input.amountMinor,
          currency: input.currency,
          asOf: input.asOf,
        });
        return { ok: true };
      }),
  }),

  /* ---------------- dashboard ---------------- */
  dashboard: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace, role, access } = await actor(ctx);
    await ensureSiteSchema(db);
    const [txs, docs, clientRows, projectRows, serviceRows, recent, monitorRows] = await Promise.all([
      loadTransactions(db, workspace.id),
      loadDocuments(db, workspace.id),
      db.select().from(clients).where(eq(clients.workspaceId, workspace.id)),
      db.select().from(projects).where(eq(projects.workspaceId, workspace.id)),
      db.select().from(services).where(eq(services.workspaceId, workspace.id)),
      db.select().from(activities).where(eq(activities.workspaceId, workspace.id)).orderBy(desc(activities.id)).limit(12),
      // Infrastructure in one read: each monitor with only its newest probe, so no check history is shipped.
      // TiDB rejects a subquery in a join condition, so the newest id per monitor comes from a grouped table.
      db
        .select({
          id: projectMonitors.id,
          name: projectMonitors.name,
          url: projectMonitors.url,
          active: projectMonitors.active,
          ok: projectMonitorChecks.ok,
          latencyMs: projectMonitorChecks.latencyMs,
          detail: projectMonitorChecks.detail,
          checkedAt: projectMonitorChecks.checkedAt,
        })
        .from(projectMonitors)
        .leftJoin(
          db
            .select({
              monitorId: projectMonitorChecks.monitorId,
              lastId: sql<number>`max(${projectMonitorChecks.id})`.as("lastId"),
            })
            .from(projectMonitorChecks)
            .where(eq(projectMonitorChecks.workspaceId, workspace.id))
            .groupBy(projectMonitorChecks.monitorId)
            .as("latestCheck"),
          eq(projectMonitors.id, sql`latestCheck.monitorId`)
        )
        .leftJoin(projectMonitorChecks, eq(projectMonitorChecks.id, sql`latestCheck.lastId`))
        .where(eq(projectMonitors.workspaceId, workspace.id)),
    ]);

    // Deployment state comes from the stored Vercel snapshots, never a Vercel call per page view.
    // Without a token the read is skipped entirely, so an unconnected install pays nothing for it.
    const deploymentSnapshots = vercelConfigured() ? await readLatestSnapshots(db, workspace.id) : new Map();

    const showFinance = has(access, "finance");
    const income = receivedIncome(txs);
    const expenses = recordedExpenses(txs);
    const paid = paidByDocument(txs);
    const months = monthRange(6);
    // Every total travels per currency; the charts are drawn in the currency most money is in.
    const currency = dominantCurrency([...income, ...expenses]);
    const chartIncome = income.filter(tx => currencyOf(tx.currency) === currency);
    const chartExpenses = expenses.filter(tx => currencyOf(tx.currency) === currency);

    const series = months.map(month => ({
      month,
      revenue: chartIncome.filter(tx => monthKey(tx.occurredOn) === month).reduce((t, tx) => t + tx.amountMinor, 0),
      expenses: chartExpenses.filter(tx => monthKey(tx.occurredOn) === month).reduce((t, tx) => t + tx.amountMinor, 0),
    }));

    const serviceName = new Map(serviceRows.map(service => [service.id, service.name]));
    const revenueByServiceMap = new Map<string, number>();
    for (const tx of chartIncome) {
      const key = tx.serviceId ? serviceName.get(tx.serviceId) ?? "Unassigned" : "Unassigned";
      revenueByServiceMap.set(key, (revenueByServiceMap.get(key) ?? 0) + tx.amountMinor);
    }

    const categoryMap = new Map<string, number>();
    for (const tx of chartExpenses) {
      const key = tx.category || "Other expenses";
      categoryMap.set(key, (categoryMap.get(key) ?? 0) + tx.amountMinor);
    }

    const acquisition = months.map(month => ({
      month,
      clients: clientRows.filter(client => monthKey(client.createdAt.toISOString()) === month).length,
    }));

    const activeStatuses = ["in_progress", "under_review", "awaiting_deposit"];
    const pendingStatuses = ["lead", "quotation_sent", "on_hold"];
    const doneStatuses = ["completed", "delivered"];
    const deadlines = projectRows
      .filter(project => project.deadline && !doneStatuses.includes(project.status) && project.status !== "cancelled")
      .sort((a, b) => String(a.deadline).localeCompare(String(b.deadline)))
      .slice(0, 5)
      .map(project => ({
        id: project.id,
        name: project.name,
        deadline: project.deadline,
        status: project.status,
        overdue: String(project.deadline) < today(),
      }));

    const outstanding = openInvoices(docs).filter(doc => doc.totalMinor - (paid.get(doc.id) ?? 0) > 0);

    /* ---------------- infrastructure ---------------- */

    const activeMonitors = monitorRows.filter(monitor => monitor.active);
    const deploymentOf = (monitorId: number) => {
      const snapshot = deploymentSnapshots.get(monitorId);
      if (!snapshot || !snapshot.deploymentState) return null;
      return {
        state: snapshot.deploymentState,
        url: snapshot.deploymentUrl || null,
        target: snapshot.deploymentTarget || null,
        commit: snapshot.deploymentCommit || null,
        message: snapshot.deploymentMessage || null,
        capturedAt: snapshot.capturedAt.toISOString(),
      };
    };
    const monitorState = activeMonitors.map(monitor => ({
      monitor: { id: monitor.id, name: monitor.name, url: monitor.url },
      deployment: deploymentOf(monitor.id),
      latest: monitor.checkedAt
        ? {
            ok: Boolean(monitor.ok),
            latencyMs: monitor.latencyMs ?? 0,
            detail: monitor.detail,
            checkedAt: monitor.checkedAt,
          }
        : null,
    }));
    // A check older than a day says nothing about the site now, so it is not counted as
    // operational. Otherwise the same monitor showed as both up and needing attention.
    const staleBefore = Date.now() - 24 * 60 * 60 * 1000;
    const fresh = (row: (typeof monitorState)[number]) =>
      Boolean(row.latest) && new Date(row.latest!.checkedAt).getTime() >= staleBefore;
    const up = monitorState.filter(row => fresh(row) && row.latest!.ok).length;
    const down = monitorState.filter(row => fresh(row) && !row.latest!.ok).length;
    const unknown = monitorState.length - up - down;
    const latencies = monitorState
      .filter(row => fresh(row) && row.latest!.ok)
      .map(row => row.latest!.latencyMs);
    const lastCheckedAt =
      monitorState
        .map(row => row.latest?.checkedAt)
        .filter((value): value is Date => Boolean(value))
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const attention = monitorState
      .filter(row => !row.latest || !row.latest.ok || new Date(row.latest.checkedAt).getTime() < staleBefore)
      .map(row => ({
        id: row.monitor.id,
        name: row.monitor.name,
        url: row.monitor.url,
        down: Boolean(row.latest && !row.latest.ok),
        reason: !row.latest
          ? "Not checked yet"
          : !row.latest.ok
            ? `Unreachable · ${row.latest.detail || "no answer"}`
            : "No check in the last 24 hours",
        checkedAt: row.latest ? new Date(row.latest.checkedAt).toISOString() : null,
      }));

    /* ---------------- intelligence ---------------- */

    const overdue = outstanding.filter(doc => doc.dueDate && String(doc.dueDate) < today());
    const overdueByCurrency = new Map<string, number>();
    for (const doc of overdue) {
      const currency = currencyOf(doc.currency);
      overdueByCurrency.set(currency, (overdueByCurrency.get(currency) ?? 0) + (doc.totalMinor - (paid.get(doc.id) ?? 0)));
    }

    const clientName = new Map(clientRows.map(client => [client.id, client.name]));
    const outstandingByClient = new Map<string, { clientId: number; name: string; amountMinor: number; currency: string }>();
    for (const doc of outstanding) {
      const balance = doc.totalMinor - (paid.get(doc.id) ?? 0);
      if (balance <= 0) continue;
      const currency = currencyOf(doc.currency);
      const key = `${doc.clientId}:${currency}`;
      const current = outstandingByClient.get(key);
      if (current) current.amountMinor += balance;
      else
        outstandingByClient.set(key, {
          clientId: doc.clientId,
          name: clientName.get(doc.clientId) ?? "Client",
          amountMinor: balance,
          currency,
        });
    }
    const topOutstanding = [...outstandingByClient.values()].sort((a, b) => b.amountMinor - a.amountMinor).slice(0, 3);

    const currentMonth = series[series.length - 1];
    const previousMonth = series[series.length - 2];
    const expenseChange =
      currentMonth && previousMonth
        ? {
            currency,
            currentMinor: currentMonth.expenses,
            previousMinor: previousMonth.expenses,
            percent:
              previousMonth.expenses > 0
                ? Math.round(((currentMonth.expenses - previousMonth.expenses) / previousMonth.expenses) * 100)
                : null,
          }
        : null;

    const soonLimit = new Date(`${today()}T00:00:00Z`);
    soonLimit.setUTCDate(soonLimit.getUTCDate() + 14);
    const soonIso = soonLimit.toISOString().slice(0, 10);
    const dueSoon = projectRows
      .filter(project => project.deadline && !doneStatuses.includes(project.status) && project.status !== "cancelled")
      .filter(project => String(project.deadline) >= today() && String(project.deadline) <= soonIso)
      .sort((a, b) => String(a.deadline).localeCompare(String(b.deadline)))
      .slice(0, 4)
      .map(project => ({
        id: project.id,
        name: project.name,
        deadline: String(project.deadline),
        days: Math.max(
          0,
          Math.round(
            (new Date(`${project.deadline}T00:00:00Z`).getTime() - new Date(`${today()}T00:00:00Z`).getTime()) / 86_400_000
          )
        ),
      }));

    /* ---------------- alerts ---------------- */

    const alerts: { id: string; severity: "critical" | "warning" | "info"; title: string; detail: string; link: string }[] = [];
    for (const row of attention) {
      alerts.push({
        id: `monitor-${row.id}`,
        severity: row.down ? "critical" : "warning",
        title: `${row.name} needs attention`,
        detail: row.reason,
        link: `/monitor/${row.id}`,
      });
    }
    // A failed deployment outranks a slow answer: the site may still be serving an old build.
    for (const row of monitorState) {
      if (row.deployment?.state !== "ERROR") continue;
      alerts.push({
        id: `deployment-${row.monitor.id}`,
        severity: "critical",
        title: `${row.monitor.name} has a failed deployment`,
        detail: row.deployment.message ? `Newest deployment failed: ${row.deployment.message}` : "The newest Vercel deployment ended in ERROR.",
        link: `/monitor/${row.monitor.id}`,
      });
    }
    // Money alerts are only built for members who may see finance figures.
    if (showFinance && overdue.length > 0) {
      alerts.push({
        id: "invoices-overdue",
        severity: overdue.length >= 3 ? "critical" : "warning",
        title: `${overdue.length} invoice${overdue.length === 1 ? "" : "s"} overdue`,
        detail: [...overdueByCurrency.entries()]
          .map(([code, amount]) => `${code} ${(amount / 100).toFixed(2)}`)
          .join(" · "),
        link: "/documents",
      });
    }
    if (showFinance && expenseChange && expenseChange.percent !== null && expenseChange.percent >= 25 && expenseChange.currentMinor > 0) {
      alerts.push({
        id: "expenses-up",
        severity: "warning",
        title: `Spending is up ${expenseChange.percent}% this month`,
        detail: `${expenseChange.currency} ${(expenseChange.currentMinor / 100).toFixed(2)} against ${(expenseChange.previousMinor / 100).toFixed(2)} last month`,
        link: "/finance",
      });
    }
    for (const project of dueSoon.filter(project => project.days <= 7)) {
      alerts.push({
        id: `due-${project.id}`,
        severity: project.days <= 2 ? "warning" : "info",
        title: `${project.name} is due ${project.days === 0 ? "today" : `in ${project.days} day${project.days === 1 ? "" : "s"}`}`,
        detail: `Deadline ${project.deadline}`,
        link: `/projects/${project.id}`,
      });
    }
    const severityRank = { critical: 0, warning: 1, info: 2 } as const;
    alerts.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

    return {
      finance: showFinance
        ? {
            currency,
            revenueByCurrency: totalsByCurrency(income),
            expenseByCurrency: totalsByCurrency(expenses),
            netByCurrency: netByCurrency(totalsByCurrency(income), totalsByCurrency(expenses)),
            outstandingByCurrency: balancesByCurrency(outstanding, paid),
            recurringByCurrency: totalsByCurrency(income.filter(tx => monthKey(tx.occurredOn) === monthKey(today()))),
            overdueCount: outstanding.filter(doc => doc.dueDate && String(doc.dueDate) < today()).length,
            series,
            expenseBreakdown: [...categoryMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
            revenueByService: [...revenueByServiceMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
          }
        : null,
      business: {
        clients: clientRows.length,
        activeClients: clientRows.filter(c => c.type === "active").length,
        newLeads: clientRows.filter(c => c.type === "lead" || c.type === "prospect").length,
        activeProjects: projectRows.filter(p => activeStatuses.includes(p.status)).length,
        pendingProjects: projectRows.filter(p => pendingStatuses.includes(p.status)).length,
        completedProjects: projectRows.filter(p => doneStatuses.includes(p.status)).length,
        totalProjects: projectRows.length,
        acquisition,
        deadlines,
      },
      companyRevenue: showFinance ? await readCompanyRevenue(db, workspace.id) : null,
      // Invoice and payment amounts stay out of the feed for members without finance access.
      activity: showFinance ? recent : recent.map(row => ({ ...row, amountMinor: null })),
      infrastructure: {
        tracked: monitorRows.length,
        active: activeMonitors.length,
        up,
        down,
        unknown,
        avgLatencyMs: latencies.length
          ? Math.round(latencies.reduce((total, value) => total + value, 0) / latencies.length)
          : null,
        lastCheckedAt: lastCheckedAt ? lastCheckedAt.toISOString() : null,
        attention,
        deployments: monitorState
          .filter(row => row.deployment !== null)
          .map(row => ({
            monitorId: row.monitor.id,
            name: row.monitor.name,
            state: row.deployment!.state,
            url: row.deployment!.url,
            target: row.deployment!.target,
            commit: row.deployment!.commit,
            capturedAt: row.deployment!.capturedAt,
          }))
          .slice(0, 6),
      },
      insights: {
        overdueInvoices: showFinance
          ? {
              count: overdue.length,
              byCurrency: [...overdueByCurrency.entries()].map(([code, amountMinor]) => ({ currency: code, amountMinor })),
            }
          : { count: 0, byCurrency: [] },
        topOutstanding: showFinance ? topOutstanding : [],
        expenseChange: showFinance ? expenseChange : null,
        dueSoon,
      },
      alerts,
      hasData: {
        clients: clientRows.length > 0,
        transactions: txs.length > 0,
        projects: projectRows.length > 0,
        documents: docs.length > 0,
      },
    };
  }),

  /* ---------------- clients ---------------- */
  clients: router({
    list: protectedProcedure
      .input(
        z
          .object({
            q: z.string().trim().max(120).optional(),
            type: clientType.optional(),
            sort: z.enum(["recent", "name", "outstanding"]).default("recent"),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        const { db, workspace, role, access } = await actor(ctx);
        requireArea(access, "crm");
        const conditions = [eq(clients.workspaceId, workspace.id)];
        if (input?.type) conditions.push(eq(clients.type, input.type));
        if (input?.q) {
          const needle = `%${input.q}%`;
          conditions.push(
            or(
              like(clients.name, needle),
              like(clients.company, needle),
              like(clients.email, needle),
              like(clients.phone, needle),
              like(clients.code, needle)
            )!
          );
        }
        const rows = await db
          .select()
          .from(clients)
          .where(and(...conditions))
          .orderBy(input?.sort === "name" ? asc(clients.name) : desc(clients.id));

        // A project manager works the client relationship without seeing money owed.
        const canFinance = has(access, "finance");
        const [txs, docs] = canFinance
          ? await Promise.all([loadTransactions(db, workspace.id), loadDocuments(db, workspace.id)])
          : ([[], []] as [Tx[], Doc[]]);
        const paid = paidByDocument(txs);
        const withBalance = rows.map(client => {
          const outstandingMinor = canFinance
            ? openInvoices(docs)
                .filter(doc => doc.clientId === client.id)
                .reduce((total, doc) => total + Math.max(0, doc.totalMinor - (paid.get(doc.id) ?? 0)), 0)
            : 0;
          const receivedMinor = canFinance
            ? receivedIncome(txs)
                .filter(tx => tx.clientId === client.id)
                .reduce((total, tx) => total + tx.amountMinor, 0)
            : 0;
          return { ...client, outstandingMinor, receivedMinor };
        });
        return input?.sort === "outstanding"
          ? withBalance.sort((a, b) => b.outstandingMinor - a.outstandingMinor)
          : withBalance;
      }),

    get: protectedProcedure.input(z.object({ id: intId })).query(async ({ ctx, input }) => {
      const { db, workspace, role, access } = await actor(ctx);
      requireArea(access, "crm");
      const [client] = await db
        .select()
        .from(clients)
        .where(and(eq(clients.id, input.id), eq(clients.workspaceId, workspace.id)))
        .limit(1);
      if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Client not found" });
      const [notes, projectRows, txRows, docRows] = await Promise.all([
        db.select().from(clientNotes).where(eq(clientNotes.clientId, client.id)).orderBy(desc(clientNotes.id)),
        db.select().from(projects).where(eq(projects.clientId, client.id)).orderBy(desc(projects.id)),
        db
          .select()
          .from(transactions)
          .where(and(eq(transactions.workspaceId, workspace.id), eq(transactions.clientId, client.id)))
          .orderBy(desc(transactions.occurredOn)),
        db
          .select()
          .from(documents)
          .where(and(eq(documents.workspaceId, workspace.id), eq(documents.clientId, client.id)))
          .orderBy(desc(documents.id)),
      ]);
      // Money is withheld from the response itself, not hidden in the browser: a project
      // manager with CRM access must not receive invoices and payments they cannot see.
      const canFinance = clientFinanceVisible(access);
      const paid = paidByDocument(txRows);
      return {
        client,
        notes,
        ...redactClientDetail(canFinance, {
          projects: projectRows,
          transactions: txRows,
          documents: docRows.map(doc => ({
            ...doc,
            paidMinor: paid.get(doc.id) ?? 0,
            balanceMinor: Math.max(0, doc.totalMinor - (paid.get(doc.id) ?? 0)),
          })),
          totals: {
            receivedMinor: receivedIncome(txRows).reduce((t, tx) => t + tx.amountMinor, 0),
            outstandingMinor: openInvoices(docRows).reduce(
              (t, doc) => t + Math.max(0, doc.totalMinor - (paid.get(doc.id) ?? 0)),
              0
            ),
          },
        }),
        canSeeFinance: canFinance,
      };
    }),

    create: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(1).max(200),
          company: shortText(200),
          phone: shortText(40),
          email: shortText(320),
          location: shortText(200),
          type: clientType.default("lead"),
          source: shortText(120),
          notes: shortText(2000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "crm");
        const [inserted] = await db.insert(clients).values({
          workspaceId: workspace.id,
          code: `CL-${Date.now().toString(36).toUpperCase()}`,
          name: input.name,
          company: input.company ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          location: input.location ?? null,
          type: input.type,
          source: input.source ?? null,
          notes: input.notes ?? null,
          createdBy: userId,
        });
        const id = inserted.insertId;
        await db.update(clients).set({ code: `CL-${String(1000 + id).slice(1)}` }).where(eq(clients.id, id));
        await logActivity(db, workspace.id, userId, "client.created", `New client added: ${input.name}`, { entityType: "client", entityId: id });
        await notify(db, workspace.id, "client", "New client added", `${input.name} was added to the CRM.`, `/clients/${id}`, { actorUserId: userId });
        return { id };
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: intId,
          name: z.string().trim().min(1).max(200).optional(),
          company: shortText(200),
          phone: shortText(40),
          email: shortText(320),
          location: shortText(200),
          type: clientType.optional(),
          source: shortText(120),
          notes: shortText(2000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "crm");
        const [existing] = await db
          .select()
          .from(clients)
          .where(and(eq(clients.id, input.id), eq(clients.workspaceId, workspace.id)))
          .limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Client not found" });
        const patch: Record<string, unknown> = {};
        for (const key of ["name", "company", "phone", "email", "location", "type", "source", "notes"] as const) {
          if (input[key] !== undefined) patch[key] = input[key];
        }
        if (Object.keys(patch).length === 0) return { ok: true };
        await db.update(clients).set(patch).where(eq(clients.id, input.id));
        await writeClientAudit(db, workspace.id, userId, input.id, existing, patch);
        return { ok: true };
      }),

    addNote: protectedProcedure
      .input(
        z.object({
          clientId: intId,
          kind: z.enum(["note", "call", "email", "meeting", "whatsapp", "follow_up"]).default("note"),
          body: z.string().trim().min(1).max(4000),
          followUpOn: optionalDate,
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, access } = await actor(ctx);
        requireArea(access, "crm");
        const [client] = await db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(and(eq(clients.id, input.clientId), eq(clients.workspaceId, workspace.id)))
          .limit(1);
        if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Client not found" });
        await db.insert(clientNotes).values({
          clientId: input.clientId,
          kind: input.kind,
          body: input.body,
          followUpOn: input.followUpOn ?? null,
          authorUserId: ctx.user!.id,
        });
        return { ok: true };
      }),

    completeFollowUp: protectedProcedure
      .input(z.object({ noteId: intId }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, access } = await actor(ctx);
        requireArea(access, "crm");
        const [note] = await db.select().from(clientNotes).where(eq(clientNotes.id, input.noteId)).limit(1);
        if (!note) throw new TRPCError({ code: "NOT_FOUND", message: "Note not found" });
        const [client] = await db
          .select({ id: clients.id })
          .from(clients)
          .where(and(eq(clients.id, note.clientId), eq(clients.workspaceId, workspace.id)))
          .limit(1);
        if (!client) throw new TRPCError({ code: "FORBIDDEN", message: "Client access denied" });
        await db.update(clientNotes).set({ followUpDone: true }).where(eq(clientNotes.id, input.noteId));
        return { ok: true };
      }),
  }),

  /* ---------------- services ---------------- */
  services: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const { db, workspace } = await actor(ctx);
      const rows = await db.select().from(services).where(eq(services.workspaceId, workspace.id)).orderBy(asc(services.name));
      const [txRows, projectRows] = await Promise.all([
        loadTransactions(db, workspace.id),
        db.select({ serviceId: projects.serviceId }).from(projects).where(eq(projects.workspaceId, workspace.id)),
      ]);
      const txs = receivedIncome(txRows);
      return rows.map(service => ({
        ...service,
        revenueMinor: txs.filter(tx => tx.serviceId === service.id).reduce((t, tx) => t + tx.amountMinor, 0),
        projectCount: projectRows.filter(row => row.serviceId === service.id).length,
      }));
    }),
    /** Old zero-price placeholders still sitting in the catalogue. */
    legacyPlaceholders: protectedProcedure.query(async ({ ctx }) => {
      const { db, workspace, role, access } = await actor(ctx);
      const rows = await legacyPlaceholderRows(db, workspace.id);
      return { rows, canCleanup: has(access, "team") };
    }),
    /** Explicit one-time tidy: removes unused placeholder rows only when an owner/admin asks. */
    cleanupPlaceholders: protectedProcedure.mutation(async ({ ctx }) => {
      const { db, workspace, role, userId, access } = await actor(ctx);
      if (!has(access, "team")) throw new TRPCError({ code: "FORBIDDEN", message: "Only owners and admins can tidy the catalogue" });
      const rows = await legacyPlaceholderRows(db, workspace.id);
      const removable = rows.filter(row => !row.inUse);
      if (removable.length > 0) {
        await db.delete(services).where(
          and(eq(services.workspaceId, workspace.id), inArray(services.id, removable.map(row => row.id)))
        );
        await audit(db, workspace.id, userId, "service.cleanup", "service", workspace.id, {
          removed: removable.map(row => row.name),
        });
        await logActivity(
          db,
          workspace.id,
          userId,
          "service.cleanup",
          `${removable.length} placeholder service${removable.length === 1 ? "" : "s"} removed from the catalogue`,
          { entityType: "service" }
        );
      }
      return {
        removed: removable.length,
        kept: rows.length - removable.length,
        keptNames: rows.filter(row => row.inUse).map(row => row.name),
      };
    }),
    create: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(1).max(200),
          category: z.string().trim().min(1).max(120),
          description: shortText(2000),
          features: shortText(2000),
          priceMinor: nonNegativeMoney.default(0),
          priceMaxMinor: nonNegativeMoney.optional().nullable(),
          priceMaxOpen: z.boolean().default(false),
          priceNote: shortText(255),
          billing: z.enum(["one_time", "recurring", "maintenance"]).default("one_time"),
          interval: shortText(40),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "catalog");
        assertEstimateRange(input.priceMinor, input.priceMaxMinor);
        const [existing] = await db
          .select({ id: services.id })
          .from(services)
          .where(and(eq(services.workspaceId, workspace.id), eq(services.name, input.name)))
          .limit(1);
        if (existing) throw new TRPCError({ code: "CONFLICT", message: "A service with that name already exists" });
        const [inserted] = await db.insert(services).values({
          workspaceId: workspace.id,
          name: input.name,
          category: input.category,
          description: input.description ?? null,
          features: input.features ?? null,
          priceMinor: input.priceMinor,
          priceMaxMinor: input.priceMaxMinor ?? null,
          priceMaxOpen: input.priceMaxOpen,
          priceNote: input.priceNote ?? null,
          billing: input.billing,
          interval: input.interval ?? null,
        });
        await logActivity(db, workspace.id, userId, "service.created", `Service added: ${input.name}`, { entityType: "service", entityId: inserted.insertId });
        return { id: inserted.insertId };
      }),
    update: protectedProcedure
      .input(
        z.object({
          id: intId,
          name: z.string().trim().min(1).max(200).optional(),
          category: z.string().trim().min(1).max(120).optional(),
          description: shortText(2000),
          features: shortText(2000),
          priceMinor: nonNegativeMoney.optional(),
          priceMaxMinor: nonNegativeMoney.optional().nullable(),
          priceMaxOpen: z.boolean().optional(),
          priceNote: shortText(255),
          billing: z.enum(["one_time", "recurring", "maintenance"]).optional(),
          interval: shortText(40),
          active: z.boolean().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, access } = await actor(ctx);
        requireArea(access, "catalog");
        const [existing] = await db
          .select()
          .from(services)
          .where(and(eq(services.id, input.id), eq(services.workspaceId, workspace.id)))
          .limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Service not found" });
        assertEstimateRange(input.priceMinor ?? existing.priceMinor, input.priceMaxMinor === undefined ? existing.priceMaxMinor : input.priceMaxMinor);
        const patch: Record<string, unknown> = {};
        for (const key of [
          "name",
          "category",
          "description",
          "features",
          "priceMinor",
          "priceMaxMinor",
          "priceMaxOpen",
          "priceNote",
          "billing",
          "interval",
          "active",
        ] as const) {
          if (input[key] !== undefined) patch[key] = input[key];
        }
        if (Object.keys(patch).length === 0) return { ok: true };
        await db.update(services).set(patch).where(eq(services.id, input.id));
        return { ok: true };
      }),
  }),

  /* ---------------- projects ---------------- */
  projects: router({
    list: protectedProcedure
      .input(
        z
          .object({
            q: z.string().trim().max(120).optional(),
            status: projectStatus.optional(),
            clientId: optionalId,
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        const { db, workspace, role, access } = await actor(ctx);
        requireArea(access, "projects");
        const conditions = [eq(projects.workspaceId, workspace.id)];
        if (input?.status) conditions.push(eq(projects.status, input.status));
        if (input?.clientId) conditions.push(eq(projects.clientId, input.clientId));
        if (input?.q) {
          const needle = `%${input.q}%`;
          conditions.push(or(like(projects.name, needle), like(projects.code, needle), like(projects.description, needle))!);
        }
        const rows = await db.select().from(projects).where(and(...conditions)).orderBy(desc(projects.id));
        const [txs, clientRows] = await Promise.all([
          loadTransactions(db, workspace.id),
          db.select({ id: clients.id, name: clients.name, company: clients.company }).from(clients).where(eq(clients.workspaceId, workspace.id)),
        ]);
        const clientMap = new Map(clientRows.map(client => [client.id, client]));
        return rows.map(project => {
          const receivedMinor = receivedIncome(txs)
            .filter(tx => tx.projectId === project.id)
            .reduce((t, tx) => t + tx.amountMinor, 0);
          const spentMinor = recordedExpenses(txs)
            .filter(tx => tx.projectId === project.id)
            .reduce((t, tx) => t + tx.amountMinor, 0);
          return {
            ...project,
            clientName: clientMap.get(project.clientId)?.name ?? "Unknown client",
            clientCompany: clientMap.get(project.clientId)?.company ?? null,
            receivedMinor,
            spentMinor,
            outstandingMinor: Math.max(0, project.budgetMinor - receivedMinor),
            overdue: Boolean(project.deadline && String(project.deadline) < today() && !["completed", "delivered", "cancelled"].includes(project.status)),
          };
        });
      }),

    get: protectedProcedure.input(z.object({ id: intId })).query(async ({ ctx, input }) => {
      const { db, workspace, role, access } = await actor(ctx);
      requireArea(access, "projects");
      const [project] = await db
        .select()
        .from(projects)
        .where(and(eq(projects.id, input.id), eq(projects.workspaceId, workspace.id)))
        .limit(1);
      if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
      const [client] = await db.select().from(clients).where(eq(clients.id, project.clientId)).limit(1);
      const [members, txRows, docRows] = await Promise.all([
        db
          .select({
            id: projectMembers.id,
            userId: projectMembers.userId,
            role: projectMembers.role,
            name: users.name,
            email: users.email,
          })
          .from(projectMembers)
          .leftJoin(users, eq(users.id, projectMembers.userId))
          .where(eq(projectMembers.projectId, project.id)),
        db
          .select()
          .from(transactions)
          .where(and(eq(transactions.workspaceId, workspace.id), eq(transactions.projectId, project.id)))
          .orderBy(desc(transactions.occurredOn)),
        db
          .select()
          .from(documents)
          .where(and(eq(documents.workspaceId, workspace.id), eq(documents.projectId, project.id)))
          .orderBy(desc(documents.id)),
      ]);
      const receivedMinor = receivedIncome(txRows).reduce((t, tx) => t + tx.amountMinor, 0);
      const spentMinor = recordedExpenses(txRows).reduce((t, tx) => t + tx.amountMinor, 0);
      const docPaid = paidByDocument(txRows);
      return {
        project,
        client,
        members,
        transactions: txRows,
        documents: docRows.map(doc => ({
          ...doc,
          paidMinor: docPaid.get(doc.id) ?? 0,
          balanceMinor: Math.max(0, doc.totalMinor - (docPaid.get(doc.id) ?? 0)),
        })),
        totals: {
          receivedMinor,
          spentMinor,
          outstandingMinor: Math.max(0, project.budgetMinor - receivedMinor),
          marginMinor: receivedMinor - spentMinor,
        },
      };
    }),

    create: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(1).max(240),
          clientId: intId,
          serviceId: optionalId,
          description: shortText(4000),
          serviceCategory: shortText(120),
          budgetMinor: nonNegativeMoney.default(0),
          startDate: optionalDate,
          deadline: optionalDate,
          status: projectStatus.default("lead"),
          notes: shortText(4000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "projects");
        const [client] = await db
          .select({ id: clients.id })
          .from(clients)
          .where(and(eq(clients.id, input.clientId), eq(clients.workspaceId, workspace.id)))
          .limit(1);
        if (!client) throw new TRPCError({ code: "BAD_REQUEST", message: "Client not found in this workspace" });
        let serviceCategory = input.serviceCategory ?? null;
        if (input.serviceId) {
          const [service] = await db.select().from(services).where(eq(services.id, input.serviceId)).limit(1);
          serviceCategory = serviceCategory ?? service?.category ?? null;
        }
        const [inserted] = await db.insert(projects).values({
          workspaceId: workspace.id,
          code: `PRJ-${Date.now().toString(36).toUpperCase()}`,
          clientId: input.clientId,
          serviceId: input.serviceId ?? null,
          name: input.name,
          description: input.description ?? null,
          serviceCategory,
          budgetMinor: input.budgetMinor,
          startDate: input.startDate ?? null,
          deadline: input.deadline ?? null,
          status: input.status,
          notes: input.notes ?? null,
          createdBy: userId,
        });
        const id = inserted.insertId;
        await db.update(projects).set({ code: `PRJ-${String(1000 + id).slice(1)}` }).where(eq(projects.id, id));
        await logActivity(db, workspace.id, userId, "project.created", `New project created: ${input.name}`, { entityType: "project", entityId: id });
        await notify(db, workspace.id, "project", "New project", `${input.name} has been created.`, `/projects/${id}`, { actorUserId: userId });
        return { id };
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: intId,
          name: z.string().trim().min(1).max(240).optional(),
          description: shortText(4000),
          serviceCategory: shortText(120),
          budgetMinor: nonNegativeMoney.optional(),
          startDate: optionalDate,
          deadline: optionalDate,
          status: projectStatus.optional(),
          progress: z.number().int().min(0).max(100).optional(),
          notes: shortText(4000),
          clientId: optionalId,
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "projects");
        const [existing] = await db
          .select()
          .from(projects)
          .where(and(eq(projects.id, input.id), eq(projects.workspaceId, workspace.id)))
          .limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
        // While to-dos exist, progress is driven by them, so a manual value is ignored.
        const hasTodos = (await db
          .select({ id: projectTodos.id })
          .from(projectTodos)
          .where(and(eq(projectTodos.projectId, input.id), eq(projectTodos.workspaceId, workspace.id)))
          .limit(1)).length > 0;
        const patch: Record<string, unknown> = {};
        for (const key of ["name", "description", "serviceCategory", "budgetMinor", "startDate", "deadline", "status", "progress", "notes", "clientId"] as const) {
          if (key === "progress" && hasTodos) continue;
          if (input[key] !== undefined) patch[key] = input[key];
        }
        if (Object.keys(patch).length === 0) return { ok: true };
        await db.update(projects).set(patch).where(eq(projects.id, input.id));
        await audit(db, workspace.id, userId, "project.update", "project", input.id, { before: existing, after: patch });
        if (input.status && input.status !== existing.status) {
          await logActivity(db, workspace.id, userId, "project.status", `${existing.name} moved to ${input.status.replace(/_/g, " ")}`, {
            entityType: "project",
            entityId: input.id,
          });
        }
        return { ok: true };
      }),

    /** Sets how much the client has paid on a project, then mirrors it onto that project's invoices. */
    setPaid: protectedProcedure
      .input(z.object({ id: intId, paidMinor: nonNegativeMoney, occurredOn: dateString.optional() }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "finance");
        const [project] = await db
          .select()
          .from(projects)
          .where(and(eq(projects.id, input.id), eq(projects.workspaceId, workspace.id)))
          .limit(1);
        if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });

        const day = input.occurredOn ?? today();
        const txRows = await db
          .select()
          .from(transactions)
          .where(and(eq(transactions.workspaceId, workspace.id), eq(transactions.projectId, project.id)));
        const current = receivedIncome(txRows).reduce((total, tx) => total + tx.amountMinor, 0);
        const delta = input.paidMinor - current;
        let invoicesUpdated = 0;

        if (delta > 0) {
          const projectDocs = (
            await db
              .select()
              .from(documents)
              .where(and(eq(documents.workspaceId, workspace.id), eq(documents.projectId, project.id)))
          )
            .filter(doc => doc.type === "invoice" && !["void", "draft"].includes(doc.status))
            .sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.id - b.id);
          const paidMap = paidByDocument(txRows);
          let remaining = delta;
          for (const doc of projectDocs) {
            if (remaining <= 0) break;
            const balance = Math.max(0, doc.totalMinor - (paidMap.get(doc.id) ?? 0));
            const applied = Math.min(remaining, balance);
            if (applied <= 0) continue;
            await db.insert(transactions).values({
              workspaceId: workspace.id,
              kind: "income",
              clientId: project.clientId,
              projectId: project.id,
              invoiceId: doc.id,
              occurredOn: day,
              amountMinor: applied,
              description: `Payment for ${doc.number}`,
              status: "received",
              createdBy: userId,
            });
            await syncInvoiceStatus(db, doc.id);
            invoicesUpdated += 1;
            remaining -= applied;
          }
          if (remaining > 0) {
            await db.insert(transactions).values({
              workspaceId: workspace.id,
              kind: "income",
              clientId: project.clientId,
              projectId: project.id,
              occurredOn: day,
              amountMinor: remaining,
              description: `Project payment — ${project.name}`,
              status: "received",
              createdBy: userId,
            });
          }
        } else if (delta < 0) {
          let reduce = -delta;
          const payments = receivedIncome(txRows)
            .slice()
            .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.id - a.id);
          for (const tx of payments) {
            if (reduce <= 0) break;
            const take = Math.min(reduce, tx.amountMinor);
            if (take === tx.amountMinor) await db.delete(transactions).where(eq(transactions.id, tx.id));
            else await db.update(transactions).set({ amountMinor: tx.amountMinor - take }).where(eq(transactions.id, tx.id));
            if (tx.invoiceId) {
              await syncInvoiceStatus(db, tx.invoiceId);
              invoicesUpdated += 1;
            }
            reduce -= take;
          }
        }

        await audit(db, workspace.id, userId, "project.paid", "project", project.id, {
          beforeMinor: current,
          afterMinor: input.paidMinor,
          day,
        });
        await logActivity(
          db,
          workspace.id,
          userId,
          "project.paid",
          `Payments for ${project.name} set to ${(input.paidMinor / 100).toFixed(2)} USD`,
          { entityType: "project", entityId: project.id, amountMinor: input.paidMinor }
        );
        return { ok: true, receivedMinor: input.paidMinor, invoicesUpdated };
      }),

    assign: protectedProcedure
      .input(z.object({ projectId: intId, userId: intId, role: z.string().trim().max(80).default("Contributor") }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, access } = await actor(ctx);
        requireArea(access, "projects");
        if (!has(access, "team")) throw new TRPCError({ code: "FORBIDDEN", message: "Only owners and admins can assign team members" });
        const [project] = await db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, workspace.id)))
          .limit(1);
        if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
        const [member] = await db
          .select({ id: workspaceMembers.id })
          .from(workspaceMembers)
          .where(and(eq(workspaceMembers.workspaceId, workspace.id), eq(workspaceMembers.userId, input.userId)))
          .limit(1);
        if (!member) throw new TRPCError({ code: "BAD_REQUEST", message: "That user is not in this workspace" });
        await db
          .insert(projectMembers)
          .values({ projectId: input.projectId, userId: input.userId, role: input.role })
          .onDuplicateKeyUpdate({ set: { role: input.role } });
        return { ok: true };
      }),

    unassign: protectedProcedure
      .input(z.object({ projectId: intId, userId: intId }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, access } = await actor(ctx);
        requireArea(access, "projects");
        if (!has(access, "team")) throw new TRPCError({ code: "FORBIDDEN", message: "Only owners and admins can change assignments" });
        const [project] = await db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, workspace.id)))
          .limit(1);
        if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
        await db
          .delete(projectMembers)
          .where(and(eq(projectMembers.projectId, input.projectId), eq(projectMembers.userId, input.userId)));
        return { ok: true };
      }),
  }),

  /* ---------------- project to-dos ---------------- */
  projectTodos: router({
    list: protectedProcedure
      .input(z.object({ projectId: intId }))
      .query(async ({ ctx, input }) => {
        const { db, workspace, access } = await actor(ctx);
        requireArea(access, "projects");
        const [project] = await db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, workspace.id)))
          .limit(1);
        if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
        const rows = await db
          .select()
          .from(projectTodos)
          .where(and(eq(projectTodos.projectId, input.projectId), eq(projectTodos.workspaceId, workspace.id)))
          .orderBy(asc(projectTodos.position), asc(projectTodos.id));
        return rows;
      }),

    create: protectedProcedure
      .input(z.object({ projectId: intId, title: z.string().trim().min(1).max(240) }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId, access } = await actor(ctx);
        requireArea(access, "projects");
        const [project] = await db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, workspace.id)))
          .limit(1);
        if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
        const [inserted] = await db.insert(projectTodos).values({
          projectId: input.projectId,
          workspaceId: workspace.id,
          title: input.title,
          done: false,
          createdBy: userId,
        });
        const id = Number(inserted.insertId);
        await recomputeProjectProgress(db, input.projectId, workspace.id);
        return { id };
      }),

    /** Paste a paragraph or a list and create one to-do per found item. */
    import: protectedProcedure
      .input(z.object({ projectId: intId, text: z.string().trim().min(1).max(8000) }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId, access } = await actor(ctx);
        requireArea(access, "projects");
        const [project] = await db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, workspace.id)))
          .limit(1);
        if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
        const titles = splitTodoText(input.text);
        if (titles.length === 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "No to-do items were found in that text" });
        }
        const [last] = await db
          .select({ maxPosition: sql<number>`COALESCE(MAX(${projectTodos.position}), 0)` })
          .from(projectTodos)
          .where(and(eq(projectTodos.projectId, input.projectId), eq(projectTodos.workspaceId, workspace.id)));
        const base = Number(last?.maxPosition ?? 0);
        await db.insert(projectTodos).values(
          titles.map((title, index) => ({
            projectId: input.projectId,
            workspaceId: workspace.id,
            title,
            done: false,
            position: base + index + 1,
            createdBy: userId,
          }))
        );
        await recomputeProjectProgress(db, input.projectId, workspace.id);
        return { created: titles.length };
      }),

    toggle: protectedProcedure
      .input(z.object({ id: intId, done: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId, access } = await actor(ctx);
        requireArea(access, "projects");
        const [todo] = await db
          .select()
          .from(projectTodos)
          .where(and(eq(projectTodos.id, input.id), eq(projectTodos.workspaceId, workspace.id)))
          .limit(1);
        if (!todo) throw new TRPCError({ code: "NOT_FOUND", message: "To-do not found" });
        await db
          .update(projectTodos)
          .set({ done: input.done, completedAt: input.done ? new Date() : null })
          .where(eq(projectTodos.id, input.id));
        await recomputeProjectProgress(db, todo.projectId, workspace.id);
        return { ok: true };
      }),

    delete: protectedProcedure
      .input(z.object({ id: intId }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, access } = await actor(ctx);
        requireArea(access, "projects");
        const [todo] = await db
          .select()
          .from(projectTodos)
          .where(and(eq(projectTodos.id, input.id), eq(projectTodos.workspaceId, workspace.id)))
          .limit(1);
        if (!todo) throw new TRPCError({ code: "NOT_FOUND", message: "To-do not found" });
        await db.delete(projectTodos).where(eq(projectTodos.id, input.id));
        await recomputeProjectProgress(db, todo.projectId, workspace.id);
        return { ok: true };
      }),
  }),

  /* ---------------- transactions ---------------- */
  transactions: router({
    list: protectedProcedure
      .input(
        z
          .object({
            kind: z.enum(["income", "expense"]).optional(),
            q: z.string().trim().max(120).optional(),
            from: dateString.optional(),
            to: dateString.optional(),
            status: z.enum(["received", "pending", "refunded", "cancelled"]).optional(),
            clientId: optionalId,
            projectId: optionalId,
            category: z.string().trim().max(80).optional(),
            limit: z.number().int().min(1).max(500).default(200),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        const { db, workspace, role, access } = await actor(ctx);
        requireArea(access, "finance");
        const conditions = [eq(transactions.workspaceId, workspace.id)];
        if (input?.kind) conditions.push(eq(transactions.kind, input.kind));
        if (input?.status) conditions.push(eq(transactions.status, input.status));
        if (input?.clientId) conditions.push(eq(transactions.clientId, input.clientId));
        if (input?.projectId) conditions.push(eq(transactions.projectId, input.projectId));
        if (input?.category) conditions.push(eq(transactions.category, input.category));
        if (input?.from) conditions.push(gte(transactions.occurredOn, input.from));
        if (input?.to) conditions.push(lte(transactions.occurredOn, input.to));
        if (input?.q) {
          const needle = `%${input.q}%`;
          conditions.push(
            or(like(transactions.description, needle), like(transactions.reference, needle), like(transactions.method, needle))!
          );
        }
        const rows = await db
          .select()
          .from(transactions)
          .where(and(...conditions))
          .orderBy(desc(transactions.occurredOn), desc(transactions.id))
          .limit(input?.limit ?? 200);
        const clientRows = await db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(eq(clients.workspaceId, workspace.id));
        const projectRows = await db
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(eq(projects.workspaceId, workspace.id));
        const clientMap = new Map(clientRows.map(row => [row.id, row.name]));
        const projectMap = new Map(projectRows.map(row => [row.id, row.name]));
        return rows.map(tx => ({
          ...tx,
          clientName: tx.clientId ? clientMap.get(tx.clientId) ?? null : null,
          projectName: tx.projectId ? projectMap.get(tx.projectId) ?? null : null,
        }));
      }),

    summary: protectedProcedure
      .input(
        z
          .object({ from: dateString.optional(), to: dateString.optional(), kind: z.enum(["income", "expense"]).optional() })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        const { db, workspace, role, access } = await actor(ctx);
        requireArea(access, "finance");
        const rows = await loadTransactions(db, workspace.id);
        const inRange = rows.filter(tx => (!input?.from || tx.occurredOn >= input.from) && (!input?.to || tx.occurredOn <= input.to));
        const income = receivedIncome(inRange);
        const expenses = recordedExpenses(inRange);
        // Borders split by the currency most money is in; the totals below still never mix currencies.
        const currency = dominantCurrency([...income, ...expenses]);
        const byCategory = new Map<string, number>();
        for (const tx of expenses.filter(row => currencyOf(row.currency) === currency)) {
          const key = tx.category || "Other expenses";
          byCategory.set(key, (byCategory.get(key) ?? 0) + tx.amountMinor);
        }
        const byMethod = new Map<string, number>();
        for (const tx of income.filter(row => currencyOf(row.currency) === currency)) {
          const key = tx.method || "Unspecified";
          byMethod.set(key, (byMethod.get(key) ?? 0) + tx.amountMinor);
        }
        const revenueByCurrency = totalsByCurrency(income);
        const expenseByCurrency = totalsByCurrency(expenses);
        return {
          currency,
          revenueByCurrency,
          expenseByCurrency,
          netByCurrency: netByCurrency(revenueByCurrency, expenseByCurrency),
          pendingIncomeByCurrency: totalsByCurrency(inRange.filter(tx => tx.kind === "income" && tx.status === "pending")),
          byCategory: [...byCategory.entries()].map(([name, value]) => ({ name, value })),
          byMethod: [...byMethod.entries()].map(([name, value]) => ({ name, value })),
          count: inRange.length,
        };
      }),

    create: protectedProcedure
      .input(
        z.object({
          kind: z.enum(["income", "expense"]),
          occurredOn: dateString,
          amountMinor: money.refine(value => value !== 0, "Amount cannot be zero"),
          currency: z.enum(["USD", "KES"]).optional(),
          clientId: optionalId,
          projectId: optionalId,
          serviceId: optionalId,
          category: shortText(80),
          method: shortText(40),
          reference: shortText(120),
          description: shortText(2000),
          status: z.enum(["received", "pending", "refunded", "cancelled"]).default("received"),
          receiptUrl: shortText(2048),
          invoiceId: optionalId,
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "finance");
        if (input.kind === "expense" && !input.category) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Expense category is required" });
        }
        if (input.category && !EXPENSE_CATEGORIES.includes(input.category as (typeof EXPENSE_CATEGORIES)[number]) && input.kind === "expense") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown expense category" });
        }
        if (input.invoiceId && input.kind !== "income") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Only income can be applied to an invoice" });
        }
        // An income row may now name the invoice it settles, so a deposit recorded here
        // reduces what the client owes instead of sitting beside the invoice untouched.
        // The guard also refuses an invoice issued to another client.
        const invoice = input.invoiceId
          ? await assertInvoicePayment(db, workspace.id, input.invoiceId, {
              kind: input.kind,
              clientId: input.clientId ?? null,
              amountMinor: input.amountMinor,
              status: input.status,
            })
          : null;
        // A payment lives in its invoice's currency; anything else could not be compared with the balance.
        if (invoice && input.currency && input.currency !== invoice.currency) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `${invoice.number} is issued in ${invoice.currency} — record this payment in ${invoice.currency}.`,
          });
        }
        const currency = invoice?.currency ?? input.currency ?? "USD";
        await assertLinks(db, workspace.id, { clientId: input.clientId ?? invoice?.clientId ?? null, projectId: input.projectId });
        // The payment row and the invoice status it drives must commit together.
        const id = await db.transaction(async tx => {
          const [inserted] = await tx.insert(transactions).values({
            workspaceId: workspace.id,
            kind: input.kind,
            clientId: input.clientId ?? invoice?.clientId ?? null,
            projectId: input.projectId ?? invoice?.projectId ?? null,
            serviceId: input.serviceId ?? null,
            invoiceId: invoice?.id ?? null,
            occurredOn: input.occurredOn,
            amountMinor: input.amountMinor,
            currency,
            method: input.method ?? null,
            reference: input.reference ?? null,
            description: input.description ?? null,
            category: input.kind === "expense" ? input.category ?? "Other expenses" : null,
            status: input.status,
            receiptUrl: input.receiptUrl ?? null,
            createdBy: userId,
          });
          if (invoice) await syncInvoiceStatus(tx, invoice.id);
          return inserted.insertId;
        });
        const label = input.kind === "income" ? "Payment received" : "Expense recorded";
        await logActivity(db, workspace.id, userId, `${input.kind}.created`, `${label}: ${input.description ?? input.category ?? "transaction"}`, {
          entityType: "transaction",
          entityId: id,
          amountMinor: input.amountMinor,
        });
        if (input.kind === "income" && input.status === "received") {
          await notify(db, workspace.id, "payment", "Payment received", `${input.description ?? "Income"} recorded.`, "/finance", { actorUserId: userId });
        }
        return { id };
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: intId,
          occurredOn: dateString.optional(),
          amountMinor: money.optional(),
          currency: z.enum(["USD", "KES"]).optional(),
          category: shortText(80),
          method: shortText(40),
          reference: shortText(120),
          description: shortText(2000),
          status: z.enum(["received", "pending", "refunded", "cancelled"]).optional(),
          clientId: optionalId,
          projectId: optionalId,
          invoiceId: optionalId,
          reason: z.string().trim().max(300).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "finance");
        const [existing] = await db
          .select()
          .from(transactions)
          .where(and(eq(transactions.id, input.id), eq(transactions.workspaceId, workspace.id)))
          .limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Transaction not found" });
        const patch: Record<string, unknown> = {};
        for (const key of [
          "occurredOn",
          "amountMinor",
          "currency",
          "category",
          "method",
          "reference",
          "description",
          "status",
          "clientId",
          "projectId",
          "invoiceId",
        ] as const) {
          if (input[key] !== undefined) patch[key] = input[key];
        }
        if (Object.keys(patch).length === 0) return { ok: true };
        await assertLinks(db, workspace.id, { clientId: patch.clientId as number | null, projectId: patch.projectId as number | null });
        // A corrected payment must still respect the invoice it settles, otherwise editing
        // an amount would be a way around the overpayment guard.
        const invoiceId = patch.invoiceId === undefined ? existing.invoiceId : (patch.invoiceId as number | null);
        // A correction is checked against the same rules as a fresh payment: the invoice has to
        // belong to the client the row will end up with, not the one it had before the edit.
        if (invoiceId) {
          const invoice = await assertInvoicePayment(db, workspace.id, invoiceId, {
            kind: existing.kind,
            clientId: patch.clientId === undefined ? existing.clientId : (patch.clientId as number | null),
            amountMinor: (patch.amountMinor as number | undefined) ?? existing.amountMinor,
            status: (patch.status as string | undefined) ?? existing.status,
            excludeTransactionId: existing.id,
          });
          // The payment follows its invoice, so its client can never drift away from it.
          patch.clientId = invoice.clientId;
          patch.invoiceId = invoice.id;
          patch.currency = invoice.currency;
        }
        await db.update(transactions).set(patch).where(eq(transactions.id, input.id));
        // Both the invoice a payment left and the one it joined need their status re-derived.
        const affectedInvoices = new Set<number>();
        if (existing.invoiceId) affectedInvoices.add(existing.invoiceId);
        if (typeof invoiceId === "number") affectedInvoices.add(invoiceId);
        for (const documentId of affectedInvoices) await syncInvoiceStatus(db, documentId);
        await audit(db, workspace.id, userId, "transaction.update", "transaction", input.id, {
          reason: input.reason ?? null,
          before: existing,
          after: patch,
        });
        await logActivity(db, workspace.id, userId, "transaction.updated", `Transaction corrected${input.reason ? `: ${input.reason}` : ""}`, {
          entityType: "transaction",
          entityId: input.id,
        });
        return { ok: true };
      }),

    delete: protectedProcedure
      .input(z.object({ id: intId, reason: z.string().trim().max(300).optional() }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId, access } = await actor(ctx);
        requireArea(access, "finance");
        const [existing] = await db
          .select()
          .from(transactions)
          .where(and(eq(transactions.id, input.id), eq(transactions.workspaceId, workspace.id)))
          .limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Transaction not found" });
        // Removing a payment changes what its invoice is owed, so both writes commit together.
        await db.transaction(async tx => {
          await tx.delete(transactions).where(eq(transactions.id, existing.id));
          if (existing.invoiceId) await syncInvoiceStatus(tx, existing.invoiceId);
        });
        await audit(db, workspace.id, userId, "transaction.delete", "transaction", existing.id, {
          reason: input.reason ?? null,
          deleted: existing,
        });
        await logActivity(db, workspace.id, userId, "transaction.deleted", `Transaction deleted${input.reason ? `: ${input.reason}` : ""}`, {
          entityType: "transaction",
          entityId: existing.id,
          amountMinor: existing.amountMinor,
        });
        return { ok: true };
      }),
  }),

  /* ---------------- documents ---------------- */
  documents: router({
    list: protectedProcedure
      .input(
        z
          .object({
            type: documentType.optional(),
            status: documentStatus.optional(),
            clientId: optionalId,
            q: z.string().trim().max(120).optional(),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        const { db, workspace, role, access } = await actor(ctx);
        requireArea(access, "finance");
        const conditions = [eq(documents.workspaceId, workspace.id)];
        if (input?.type) conditions.push(eq(documents.type, input.type));
        if (input?.status) conditions.push(eq(documents.status, input.status));
        if (input?.clientId) conditions.push(eq(documents.clientId, input.clientId));
        if (input?.q) {
          const needle = `%${input.q}%`;
          conditions.push(or(like(documents.number, needle), like(documents.notes, needle))!);
        }
        const rows = await db.select().from(documents).where(and(...conditions)).orderBy(desc(documents.id));
        const [txs, clientRows] = await Promise.all([
          loadTransactions(db, workspace.id),
          db.select({ id: clients.id, name: clients.name }).from(clients).where(eq(clients.workspaceId, workspace.id)),
        ]);
        const paid = paidByDocument(txs);
        const clientMap = new Map(clientRows.map(row => [row.id, row.name]));
        return rows.map(doc => ({
          ...doc,
          clientName: clientMap.get(doc.clientId) ?? "Unknown client",
          paidMinor: paid.get(doc.id) ?? 0,
          balanceMinor: Math.max(0, doc.totalMinor - (paid.get(doc.id) ?? 0)),
        }));
      }),

    get: protectedProcedure.input(z.object({ id: intId })).query(async ({ ctx, input }) => {
      const { db, workspace, role, access } = await actor(ctx);
      requireArea(access, "finance");
      const [doc] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, input.id), eq(documents.workspaceId, workspace.id)))
        .limit(1);
      if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Document not found" });
      const [items, client, txRows, project] = await Promise.all([
        db.select().from(documentItems).where(eq(documentItems.documentId, doc.id)).orderBy(asc(documentItems.sortOrder)),
        db.select().from(clients).where(eq(clients.id, doc.clientId)).limit(1),
        db.select().from(transactions).where(and(eq(transactions.workspaceId, workspace.id), eq(transactions.invoiceId, doc.id))),
        doc.projectId
          ? db.select().from(projects).where(eq(projects.id, doc.projectId)).limit(1)
          : Promise.resolve([]),
      ]);
      const paidMinor = receivedIncome(txRows).reduce((t, tx) => t + tx.amountMinor, 0);
      return {
        document: doc,
        items,
        client: client[0] ?? null,
        project: project[0] ?? null,
        payments: txRows,
        paidMinor,
        balanceMinor: Math.max(0, doc.totalMinor - paidMinor),
      };
    }),

    pdf: protectedProcedure.input(z.object({ id: intId })).mutation(async ({ ctx, input }) => {
      const { db, workspace, role, access } = await actor(ctx);
      requireArea(access, "finance");
      const [doc] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.id, input.id), eq(documents.workspaceId, workspace.id)))
        .limit(1);
      if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Document not found" });
      const [itemRows, clientRows, projectRows, paymentRows] = await Promise.all([
        db.select().from(documentItems).where(eq(documentItems.documentId, doc.id)).orderBy(asc(documentItems.sortOrder)),
        db.select().from(clients).where(eq(clients.id, doc.clientId)).limit(1),
        doc.projectId ? db.select().from(projects).where(eq(projects.id, doc.projectId)).limit(1) : Promise.resolve([]),
        db.select().from(transactions).where(and(eq(transactions.workspaceId, workspace.id), eq(transactions.invoiceId, doc.id))),
      ]);
      const client = clientRows[0];
      if (!client) throw new TRPCError({ code: "BAD_REQUEST", message: "Client missing for this document" });

      let items = itemRows.map(item => ({
        description: item.description,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor,
      }));
      let subtotalMinor = doc.subtotalMinor;
      let discountMinor = doc.discountMinor;
      let totalMinor = doc.totalMinor;
      let paidMinor = receivedIncome(paymentRows).reduce((total, tx) => total + tx.amountMinor, 0);
      let summaryLines: { label: string; value: string }[] | undefined;

      if (doc.type === "statement") {
        const [clientDocs, clientTx] = await Promise.all([
          db.select().from(documents).where(and(eq(documents.workspaceId, workspace.id), eq(documents.clientId, doc.clientId))),
          db.select().from(transactions).where(and(eq(transactions.workspaceId, workspace.id), eq(transactions.clientId, doc.clientId))),
        ]);
        const paidMap = paidByDocument(clientTx);
        const invoices = clientDocs.filter(row => row.type === "invoice" && row.status !== "void" && row.status !== "draft");
        items = invoices.map(row => ({
          description: `${row.number} · issued ${row.issueDate}${row.dueDate ? ` · due ${row.dueDate}` : ""} · ${row.status}`,
          quantity: 1,
          unitPriceMinor: row.totalMinor,
        }));
        subtotalMinor = invoices.reduce((total, row) => total + row.totalMinor, 0);
        discountMinor = 0;
        totalMinor = subtotalMinor;
        paidMinor = invoices.reduce((total, row) => total + (paidMap.get(row.id) ?? 0), 0);
        summaryLines = [
          { label: "Invoices issued", value: String(invoices.length) },
          { label: "Balance owing", value: formatAmount(Math.max(0, totalMinor - paidMinor), doc.currency) },
        ];
      }

      const bytes = await renderDocumentPdf({
        kind: doc.type,
        number: doc.number,
        issueDate: doc.issueDate,
        dueDate: doc.dueDate,
        status: doc.status,
        currency: doc.currency,
        company: { name: workspace.name, website: workspace.websiteUrl, logoUrl: workspace.logoUrl ?? null },
        client: {
          name: client.name,
          company: client.company,
          email: client.email,
          phone: client.phone,
          location: client.location,
        },
        project: projectRows[0] ? { code: projectRows[0].code, name: projectRows[0].name } : null,
        items,
        subtotalMinor,
        discountMinor,
        taxPercent: doc.taxPercent,
        totalMinor,
        paidMinor,
        notes: doc.notes,
        paymentInstructions: doc.paymentInstructions,
        summaryLines,
      });

      return { filename: `${doc.number}.pdf`, base64: Buffer.from(bytes).toString("base64") };
    }),

    create: protectedProcedure
      .input(
        z.object({
          type: documentType.default("invoice"),
          currency: documentCurrency.default("USD"),
          clientId: intId,
          projectId: optionalId,
          issueDate: dateString,
          dueDate: optionalDate,
          discountMinor: nonNegativeMoney.default(0),
          taxPercent: z.number().int().min(0).max(100).default(0),
          notes: shortText(2000),
          paymentInstructions: shortText(2000),
          items: z
            .array(
              z.object({
                description: z.string().trim().min(1).max(400),
                quantity: z.number().int().min(1).max(10000).default(1),
                unitPriceMinor: nonNegativeMoney.default(0),
              })
            )
            .min(1)
            .max(50),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "finance");
        const [client] = await db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(and(eq(clients.id, input.clientId), eq(clients.workspaceId, workspace.id)))
          .limit(1);
        if (!client) throw new TRPCError({ code: "BAD_REQUEST", message: "Client not found in this workspace" });
        if (input.projectId) {
          const [project] = await db
            .select({ id: projects.id, clientId: projects.clientId })
            .from(projects)
            .where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, workspace.id)))
            .limit(1);
          if (!project) throw new TRPCError({ code: "BAD_REQUEST", message: "Project not found" });
          if (project.clientId !== input.clientId) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "That project belongs to a different client" });
          }
        }
        const subtotal = input.items.reduce((total, item) => total + item.quantity * item.unitPriceMinor, 0);
        const discounted = Math.max(0, subtotal - input.discountMinor);
        const total = Math.round(discounted + (discounted * input.taxPercent) / 100);
        // The document, its final number and its line items must land together. Before this,
        // a failure on the items left an invoice stranded with a TMP- number and no lines.
        const { id, number } = await db.transaction(async tx => {
          const [inserted] = await tx.insert(documents).values({
            workspaceId: workspace.id,
            type: input.type,
            currency: input.currency,
            number: `TMP-${Date.now().toString(36).toUpperCase()}`,
            clientId: input.clientId,
            projectId: input.projectId ?? null,
            status: "draft",
            issueDate: input.issueDate,
            dueDate: input.dueDate ?? null,
            subtotalMinor: subtotal,
            discountMinor: input.discountMinor,
            taxPercent: input.taxPercent,
            totalMinor: total,
            notes: input.notes ?? null,
            paymentInstructions: input.paymentInstructions ?? null,
            createdBy: userId,
          });
          const documentId = inserted.insertId;
          const prefix = { quotation: "QT", invoice: "INV", receipt: "RCT", statement: "STMT", proposal: "PROP" }[input.type];
          const created = `${prefix}-${input.issueDate.slice(0, 4)}-${String(1000 + documentId).slice(1)}`;
          await tx.update(documents).set({ number: created }).where(eq(documents.id, documentId));
          await tx.insert(documentItems).values(
            input.items.map((item, index) => ({
              documentId,
              description: item.description,
              quantity: item.quantity,
              unitPriceMinor: item.unitPriceMinor,
              sortOrder: index,
            }))
          );

          // A payment recorded before this invoice existed has no invoice to settle, so it
          // sits unlinked. When the invoice is created for the same client/project/currency,
          // pick those receipts up automatically instead of leaving them orphaned.
          const unlinked = await tx
            .select()
            .from(transactions)
            .where(
              and(
                eq(transactions.workspaceId, workspace.id),
                eq(transactions.kind, "income"),
                eq(transactions.status, "received"),
                isNull(transactions.invoiceId),
                eq(transactions.clientId, input.clientId),
                input.projectId === undefined || input.projectId === null
                  ? isNull(transactions.projectId)
                  : eq(transactions.projectId, input.projectId),
                eq(transactions.currency, input.currency)
              )
            );
          unlinked.sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.id - b.id);
          let remaining = total;
          const toLink: number[] = [];
          for (const txRow of unlinked) {
            if (txRow.amountMinor <= remaining) {
              toLink.push(txRow.id);
              remaining -= txRow.amountMinor;
            }
          }
          for (const paymentId of toLink) {
            await tx.update(transactions).set({ invoiceId: documentId }).where(eq(transactions.id, paymentId));
          }
          await syncInvoiceStatus(tx, documentId);
          return { id: documentId, number: created };
        });
        await logActivity(db, workspace.id, userId, `${input.type}.created`, `${input.type} ${number} created for ${client.name}`, {
          entityType: "document",
          entityId: id,
          amountMinor: total,
        });
        await notify(db, workspace.id, "document", `${input.type} ${number}`, `Created for ${client.name}.`, `/documents?doc=${id}`, { actorUserId: userId });
        return { id, number };
      }),

    update: protectedProcedure
      .input(
        z.object({
          id: intId,
          currency: documentCurrency.optional(),
          clientId: intId.optional(),
          projectId: optionalId,
          issueDate: dateString.optional(),
          dueDate: optionalDate,
          discountMinor: nonNegativeMoney.optional(),
          taxPercent: z.number().int().min(0).max(100).optional(),
          notes: shortText(2000),
          paymentInstructions: shortText(2000),
          items: z
            .array(
              z.object({
                description: z.string().trim().min(1).max(400),
                quantity: z.number().int().min(1).max(10000).default(1),
                unitPriceMinor: nonNegativeMoney.default(0),
              })
            )
            .min(1)
            .max(50)
            .optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "finance");
        const [doc] = await db
          .select()
          .from(documents)
          .where(and(eq(documents.id, input.id), eq(documents.workspaceId, workspace.id)))
          .limit(1);
        if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Document not found" });
        if (doc.status === "void") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Void documents cannot be edited — create a new one instead." });
        }
        const paymentRows = await db.select().from(transactions).where(eq(transactions.invoiceId, doc.id));
        const alreadyPaidMinor = receivedIncome(paymentRows).reduce((total, tx) => total + tx.amountMinor, 0);

        const clientId = input.clientId ?? doc.clientId;
        const [client] = await db
          .select({ id: clients.id, name: clients.name })
          .from(clients)
          .where(and(eq(clients.id, clientId), eq(clients.workspaceId, workspace.id)))
          .limit(1);
        if (!client) throw new TRPCError({ code: "BAD_REQUEST", message: "Client not found in this workspace" });

        const projectId = input.projectId === undefined ? doc.projectId : input.projectId ?? null;
        if (projectId) {
          const [project] = await db
            .select({ id: projects.id, clientId: projects.clientId })
            .from(projects)
            .where(and(eq(projects.id, projectId), eq(projects.workspaceId, workspace.id)))
            .limit(1);
          if (!project) throw new TRPCError({ code: "BAD_REQUEST", message: "Project not found" });
          if (project.clientId !== clientId) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "That project belongs to a different client" });
          }
        }

        const existingItems = input.items
          ? input.items
          : (
              await db
                .select()
                .from(documentItems)
                .where(eq(documentItems.documentId, doc.id))
                .orderBy(asc(documentItems.sortOrder))
            ).map(item => ({ description: item.description, quantity: item.quantity, unitPriceMinor: item.unitPriceMinor }));
        if (existingItems.length === 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Add at least one line item" });
        }

        const subtotal = existingItems.reduce((total, item) => total + item.quantity * item.unitPriceMinor, 0);
        const discountMinor = input.discountMinor ?? doc.discountMinor;
        const taxPercent = input.taxPercent ?? doc.taxPercent;
        const discounted = Math.max(0, subtotal - discountMinor);
        const total = Math.round(discounted + (discounted * taxPercent) / 100);

        // A price may be corrected after a deposit has landed. What cannot happen is a total
        // below money already received, or the invoice moving to another client while that
        // client's payments are still attached to it.
        const priceProblem = repriceProblem(total, alreadyPaidMinor);
        if (priceProblem) throw new TRPCError(priceProblem);
        const reassignProblem = invoiceReassignProblem(doc.number, doc.clientId, clientId, alreadyPaidMinor);
        if (reassignProblem) throw new TRPCError(reassignProblem);

        // Header, line items and the status implied by the new total must land together.
        await db.transaction(async tx => {
          await tx
            .update(documents)
            .set({
              currency: input.currency ?? doc.currency,
              clientId,
              projectId,
              issueDate: input.issueDate ?? doc.issueDate,
              dueDate: input.dueDate === undefined ? doc.dueDate : input.dueDate ?? null,
              subtotalMinor: subtotal,
              discountMinor,
              taxPercent,
              totalMinor: total,
              notes: input.notes === undefined ? doc.notes : input.notes ?? null,
              paymentInstructions:
                input.paymentInstructions === undefined ? doc.paymentInstructions : input.paymentInstructions ?? null,
            })
            .where(eq(documents.id, doc.id));

          if (input.items) {
            await tx.delete(documentItems).where(eq(documentItems.documentId, doc.id));
            await tx.insert(documentItems).values(
              input.items.map((item, index) => ({
                documentId: doc.id,
                description: item.description,
                quantity: item.quantity,
                unitPriceMinor: item.unitPriceMinor,
                sortOrder: index,
              }))
            );
          }
          await syncInvoiceStatus(tx, doc.id);
        });

        await audit(db, workspace.id, userId, "document.update", "document", doc.id, {
          before: { subtotalMinor: doc.subtotalMinor, totalMinor: doc.totalMinor, clientId: doc.clientId },
          after: { subtotalMinor: subtotal, totalMinor: total, clientId },
        });
        await logActivity(db, workspace.id, userId, `${doc.type}.updated`, `${doc.type} ${doc.number} updated for ${client.name}`, {
          entityType: "document",
          entityId: doc.id,
          amountMinor: total,
        });
        return { ok: true, totalMinor: total };
      }),

    setStatus: protectedProcedure
      .input(z.object({ id: intId, status: documentStatus }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "finance");
        const [doc] = await db
          .select()
          .from(documents)
          .where(and(eq(documents.id, input.id), eq(documents.workspaceId, workspace.id)))
          .limit(1);
        if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Document not found" });
        if (input.status === "paid") {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Invoices become paid only when payments are recorded against them.",
          });
        }
        await db.update(documents).set({ status: input.status }).where(eq(documents.id, input.id));
        await audit(db, workspace.id, userId, "document.status", "document", input.id, { from: doc.status, to: input.status });
        return { ok: true };
      }),

    delete: protectedProcedure
      .input(z.object({ id: intId, reason: z.string().trim().max(300).optional() }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId, access } = await actor(ctx);
        requireArea(access, "finance");
        const [doc] = await db
          .select()
          .from(documents)
          .where(and(eq(documents.id, input.id), eq(documents.workspaceId, workspace.id)))
          .limit(1);
        if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Document not found" });
        const paymentRows = await db.select().from(transactions).where(eq(transactions.invoiceId, doc.id));
        const paidMinor = receivedIncome(paymentRows).reduce((total, tx) => total + tx.amountMinor, 0);
        // Money recorded against a document outlives the paperwork: those rows are real
        // receipts, so the document is only removed once nothing is attached to it.
        const blocked = invoiceDeleteProblem(doc.number, paidMinor);
        if (blocked) throw new TRPCError(blocked);
        await db.transaction(async tx => {
          await tx.delete(documentItems).where(eq(documentItems.documentId, doc.id));
          await tx.delete(documents).where(eq(documents.id, doc.id));
        });
        await audit(db, workspace.id, userId, "document.delete", "document", doc.id, {
          reason: input.reason ?? null,
          deleted: doc,
        });
        await logActivity(
          db,
          workspace.id,
          userId,
          `${doc.type}.deleted`,
          `${doc.type} ${doc.number} deleted${input.reason ? `: ${input.reason}` : ""}`,
          { entityType: "document", entityId: doc.id, amountMinor: doc.totalMinor }
        );
        return { ok: true };
      }),

    recordPayment: protectedProcedure
      .input(
        z.object({
          documentId: intId,
          amountMinor: nonNegativeMoney.refine(value => value > 0, "Payment must be greater than zero"),
          occurredOn: dateString,
          method: shortText(40),
          reference: shortText(120),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "finance");
        const [doc] = await db
          .select()
          .from(documents)
          .where(and(eq(documents.id, input.documentId), eq(documents.workspaceId, workspace.id)))
          .limit(1);
        if (!doc) throw new TRPCError({ code: "NOT_FOUND", message: "Document not found" });
        if (doc.type !== "invoice") throw new TRPCError({ code: "BAD_REQUEST", message: "Payments apply to invoices" });
        if (doc.status === "void") throw new TRPCError({ code: "BAD_REQUEST", message: "This invoice is void" });
        // Payments may not exceed what is still owed on the invoice. Overpaying used to be
        // accepted silently and inflated revenue beyond the invoice total.
        const paidRows = await db.select().from(transactions).where(eq(transactions.invoiceId, doc.id));
        const paidMinor = receivedIncome(paidRows).reduce((total, tx) => total + tx.amountMinor, 0);
        const problem = paymentProblem(doc.number, doc.totalMinor, paidMinor, input.amountMinor);
        if (problem) throw new TRPCError(problem);
        // The payment row and the invoice status it drives must commit together, or a
        // partial write could leave money recorded against a document still marked sent.
        const paymentId = await db.transaction(async tx => {
          const [inserted] = await tx.insert(transactions).values({
            workspaceId: workspace.id,
            kind: "income",
            clientId: doc.clientId,
            projectId: doc.projectId,
            invoiceId: doc.id,
            occurredOn: input.occurredOn,
            amountMinor: input.amountMinor,
            // The receipt is money in the invoice's own currency, so the two stay comparable.
            currency: doc.currency,
            method: input.method ?? null,
            reference: input.reference ?? null,
            description: `Payment for ${doc.number}`,
            status: "received",
            createdBy: userId,
          });
          await syncInvoiceStatus(tx, doc.id);
          return inserted.insertId;
        });
        const [client] = await db.select({ name: clients.name }).from(clients).where(eq(clients.id, doc.clientId)).limit(1);
        await logActivity(db, workspace.id, userId, "payment.received", `Payment received for ${doc.number}`, {
          entityType: "document",
          entityId: doc.id,
          amountMinor: input.amountMinor,
        });
        await notify(db, workspace.id, "payment", "Payment received", `${client?.name ?? "Client"} paid ${doc.number}.`, `/documents?doc=${doc.id}`, { actorUserId: userId });
        return { id: paymentId };
      }),
  }),

  /* ---------------- reports ---------------- */
  reports: protectedProcedure
    .input(z.object({ from: dateString, to: dateString }))
    .query(async ({ ctx, input }) => {
      const { db, workspace, role, access } = await actor(ctx);
      requireArea(access, "finance");
      if (input.from > input.to) throw new TRPCError({ code: "BAD_REQUEST", message: "Start date must be before the end date" });
      const [txs, docs, clientRows, projectRows, serviceRows] = await Promise.all([
        loadTransactions(db, workspace.id),
        loadDocuments(db, workspace.id),
        db.select().from(clients).where(eq(clients.workspaceId, workspace.id)),
        db.select().from(projects).where(eq(projects.workspaceId, workspace.id)),
        db.select().from(services).where(eq(services.workspaceId, workspace.id)),
      ]);
      const inRange = txs.filter(tx => tx.occurredOn >= input.from && tx.occurredOn <= input.to);
      const income = receivedIncome(inRange);
      const expenses = recordedExpenses(inRange);
      const paid = paidByDocument(txs);
      const serviceMap = new Map(serviceRows.map(service => [service.id, service.name]));
      const clientMap = new Map(clientRows.map(client => [client.id, client.name]));

      // Daily flow and category splits follow the currency most money is in; the totals stay split.
      const currency = dominantCurrency([...income, ...expenses]);
      const chartIncome = income.filter(tx => currencyOf(tx.currency) === currency);
      const chartExpenses = expenses.filter(tx => currencyOf(tx.currency) === currency);

      const expenseByCategory = new Map<string, number>();
      for (const tx of chartExpenses) {
        const key = tx.category || "Other expenses";
        expenseByCategory.set(key, (expenseByCategory.get(key) ?? 0) + tx.amountMinor);
      }
      const revenueByService = new Map<string, number>();
      for (const tx of chartIncome) {
        const key = tx.serviceId ? serviceMap.get(tx.serviceId) ?? "Unassigned" : "Unassigned";
        revenueByService.set(key, (revenueByService.get(key) ?? 0) + tx.amountMinor);
      }
      const daily = new Map<string, { date: string; revenue: number; expenses: number }>();
      for (const tx of chartIncome) {
        const entry = daily.get(tx.occurredOn) ?? { date: tx.occurredOn, revenue: 0, expenses: 0 };
        entry.revenue += tx.amountMinor;
        daily.set(tx.occurredOn, entry);
      }
      for (const tx of chartExpenses) {
        const entry = daily.get(tx.occurredOn) ?? { date: tx.occurredOn, revenue: 0, expenses: 0 };
        entry.expenses += tx.amountMinor;
        daily.set(tx.occurredOn, entry);
      }

      return {
        range: input,
        totals: {
          currency,
          revenueByCurrency: totalsByCurrency(income),
          expenseByCurrency: totalsByCurrency(expenses),
          netByCurrency: netByCurrency(totalsByCurrency(income), totalsByCurrency(expenses)),
          incomeCount: income.length,
          expenseCount: expenses.length,
        },
        outstandingByCurrency: balancesByCurrency(openInvoices(docs), paid),
        expenseByCategory: [...expenseByCategory.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
        revenueByService: [...revenueByService.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
        daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)),
        transactions: inRange
          .slice()
          .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn))
          .map(tx => ({
            ...tx,
            clientName: tx.clientId ? clientMap.get(tx.clientId) ?? null : null,
            serviceName: tx.serviceId ? serviceMap.get(tx.serviceId) ?? null : null,
          })),
        outstanding: openInvoices(docs)
          .map(doc => ({
            id: doc.id,
            number: doc.number,
            currency: doc.currency,
            clientId: doc.clientId,
            clientName: clientMap.get(doc.clientId) ?? "Unknown client",
            dueDate: doc.dueDate,
            totalMinor: doc.totalMinor,
            paidMinor: paid.get(doc.id) ?? 0,
            balanceMinor: Math.max(0, doc.totalMinor - (paid.get(doc.id) ?? 0)),
            overdue: Boolean(doc.dueDate && String(doc.dueDate) < today()),
          }))
          .filter(row => row.balanceMinor > 0)
          .sort((a, b) => b.balanceMinor - a.balanceMinor),
        projectProfitability: projectRows.map(project => {
          const projectIncome = receivedIncome(txs).filter(tx => tx.projectId === project.id).reduce((t, tx) => t + tx.amountMinor, 0);
          const projectExpense = recordedExpenses(txs).filter(tx => tx.projectId === project.id).reduce((t, tx) => t + tx.amountMinor, 0);
          return {
            id: project.id,
            code: project.code,
            name: project.name,
            clientName: clientMap.get(project.clientId) ?? "Unknown client",
            status: project.status,
            budgetMinor: project.budgetMinor,
            receivedMinor: projectIncome,
            expenseMinor: projectExpense,
            marginMinor: projectIncome - projectExpense,
          };
        }),
        acquisitions: clientRows
          .filter(client => {
            const created = client.createdAt.toISOString().slice(0, 10);
            return created >= input.from && created <= input.to;
          })
          .map(client => ({
            id: client.id,
            code: client.code,
            name: client.name,
            type: client.type,
            createdAt: client.createdAt.toISOString().slice(0, 10),
          })),
      };
    }),

  /* ---------------- team ---------------- */
  team: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const { db, workspace, role, access } = await actor(ctx);
      requireArea(access, "team");
      const rows = await db
        .select({
          id: workspaceMembers.id,
          userId: workspaceMembers.userId,
          role: workspaceMembers.role,
          title: workspaceMembers.title,
          access: workspaceMembers.access,
          joinedAt: workspaceMembers.createdAt,
          name: users.name,
          email: users.email,
          lastSignedIn: users.lastSignedIn,
        })
        .from(workspaceMembers)
        .leftJoin(users, eq(users.id, workspaceMembers.userId))
        .where(eq(workspaceMembers.workspaceId, workspace.id))
        .orderBy(asc(workspaceMembers.id));
      const assignments = await db
        .select({ userId: projectMembers.userId, projectId: projectMembers.projectId, name: projects.name, status: projects.status })
        .from(projectMembers)
        .leftJoin(projects, eq(projects.id, projectMembers.projectId))
        .where(eq(projects.workspaceId, workspace.id));
      return rows.map(member => ({
        ...member,
        access: effectiveAccess(member.role, member.access),
        projects: assignments.filter(row => row.userId === member.userId).map(row => ({ id: row.projectId, name: row.name, status: row.status })),
      }));
    }),
    /** Module catalogue for the access panel, with each role's starting access. */
    modules: protectedProcedure.query(async ({ ctx }) => {
      const { access } = await actor(ctx);
      requireArea(access, "team");
      return MODULES.map(module => ({
        key: module.key,
        label: module.label,
        description: module.description,
        startsOn: module.roles,
      }));
    }),
    /** Grants or revokes one module for one member. Applies to their very next request. */
    access: protectedProcedure
      .input(z.object({ userId: intId, module: z.string().max(40), allowed: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId, role, access } = await actor(ctx);
        requireArea(access, "team");
        if (!isModuleKey(input.module)) throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown module" });
        const [target] = await db
          .select()
          .from(workspaceMembers)
          .where(and(eq(workspaceMembers.workspaceId, workspace.id), eq(workspaceMembers.userId, input.userId)))
          .limit(1);
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Team member not found" });
        const problem = accessChangeProblem({
          actorRole: role,
          actorUserId: userId,
          targetUserId: target.userId,
          targetRole: target.role,
          module: input.module,
          allowed: input.allowed,
        });
        if (problem) throw new TRPCError(problem);
        const next = withOverride(target.access, input.module, input.allowed);
        await db.update(workspaceMembers).set({ access: next }).where(eq(workspaceMembers.id, target.id));
        await audit(db, workspace.id, userId, "team.access", "member", target.id, {
          module: input.module,
          allowed: input.allowed,
        });
        return { ok: true, access: effectiveAccess(target.role, next) };
      }),
    update: protectedProcedure
      .input(
        z.object({
          userId: intId,
          role: z.enum(ROLES).optional(),
          title: shortText(120),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, role, userId, access } = await actor(ctx);
        requireArea(access, "team");
        const [target] = await db
          .select()
          .from(workspaceMembers)
          .where(and(eq(workspaceMembers.workspaceId, workspace.id), eq(workspaceMembers.userId, input.userId)))
          .limit(1);
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Team member not found" });
        const owners = await db
          .select({ id: workspaceMembers.id })
          .from(workspaceMembers)
          .where(and(eq(workspaceMembers.workspaceId, workspace.id), eq(workspaceMembers.role, "owner")));
        const problem = roleChangeProblem({
          actorRole: role,
          targetRole: target.role,
          nextRole: input.role,
          ownerCount: owners.length,
        });
        if (problem) throw new TRPCError(problem);
        const patch: Record<string, unknown> = {};
        if (input.role) patch.role = input.role;
        if (input.title !== undefined) patch.title = input.title;
        if (Object.keys(patch).length === 0) return { ok: true };
        await db.update(workspaceMembers).set(patch).where(eq(workspaceMembers.id, target.id));
        await audit(db, workspace.id, userId, "team.update", "member", target.id, { before: target, after: patch });
        return { ok: true };
      }),
  }),

  /* ---------------- admin control room ---------------- */
  admin: router({
    /** Owner/admin visibility across the whole workspace: people, money, catalogue state and the audit trail. */
    overview: protectedProcedure.query(async ({ ctx }) => {
      const { db, workspace, role, access } = await actor(ctx);
      if (!has(access, "team")) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only owners and admins can open the control room." });
      }
      await ensureWebsiteEventsTable(db);
      await ensureSiteSchema(db);
      const [fin, clientRows, projectRows, serviceRows, memberRows, userRows, activityRows, auditRows, memoRows, websiteRows] =
        await Promise.all([
          financials(db, workspace.id),
          db.select().from(clients).where(eq(clients.workspaceId, workspace.id)),
          db.select().from(projects).where(eq(projects.workspaceId, workspace.id)),
          db.select().from(services).where(eq(services.workspaceId, workspace.id)),
          db
            .select({
              userId: workspaceMembers.userId,
              role: workspaceMembers.role,
              title: workspaceMembers.title,
              joinedAt: workspaceMembers.createdAt,
              name: users.name,
              email: users.email,
              lastSignedIn: users.lastSignedIn,
            })
            .from(workspaceMembers)
            .leftJoin(users, eq(users.id, workspaceMembers.userId))
            .where(eq(workspaceMembers.workspaceId, workspace.id)),
          db.select({ id: users.id, name: users.name, email: users.email }).from(users),
          db
            .select()
            .from(activities)
            .where(eq(activities.workspaceId, workspace.id))
            .orderBy(desc(activities.id))
            .limit(40),
          db
            .select()
            .from(auditLogs)
            .where(eq(auditLogs.workspaceId, workspace.id))
            .orderBy(desc(auditLogs.id))
            .limit(40),
          db
            .select({ id: assistantMessages.id })
            .from(assistantMessages)
            .where(eq(assistantMessages.workspaceId, workspace.id)),
          db
            .select()
            .from(websiteEvents)
            .where(eq(websiteEvents.workspaceId, workspace.id))
            .orderBy(desc(websiteEvents.occurredAt))
            .limit(30),
        ]);
      const people = new Map(userRows.map(row => [row.id, row.name ?? row.email ?? `User ${row.id}`]));
      const personName = (id: number | null) => (id ? people.get(id) ?? `User ${id}` : "System");
      const legacy = await legacyPlaceholderRows(db, workspace.id);
      const clientName = new Map(clientRows.map(row => [row.id, row.name]));

      return {
        workspace: {
          id: workspace.id,
          name: workspace.name,
          websiteUrl: workspace.websiteUrl,
          logoUrl: logoHref(workspace),
        },
        role,
        companyRevenue: await readCompanyRevenue(db, workspace.id),
        money: {
          currency: fin.currency,
          revenueByCurrency: fin.revenueByCurrency,
          expenseByCurrency: fin.expenseByCurrency,
          netByCurrency: fin.netByCurrency,
          outstandingByCurrency: fin.outstandingByCurrency,
          invoiceCount: fin.invoiceCount,
          paidInvoiceCount: fin.paidInvoiceCount,
        },
        counts: {
          clients: clientRows.length,
          activeClients: clientRows.filter(client => client.type === "active").length,
          projects: projectRows.length,
          activeProjects: projectRows.filter(project =>
            ["in_progress", "under_review", "awaiting_deposit"].includes(project.status)
          ).length,
          services: serviceRows.length,
          documents: fin.documents.length,
          transactions: fin.transactions.length,
          assistantMessages: memoRows.length,
          placeholders: legacy.length,
        },
        members: memberRows.map(row => ({ ...row, lastSignedIn: row.lastSignedIn ?? null })),
        activity: activityRows.map(row => ({ ...row, actorName: personName(row.actorUserId) })),
        audit: auditRows.map(row => ({ ...row, actorName: personName(row.actorUserId) })),
        website: {
          total: websiteRows.length,
          visitors: websiteRows.filter(row => row.eventType === "visitor").length,
          rows: websiteRows.slice(0, 12),
          countries: [...websiteRows.reduce((all, row) => {
            const code = row.country ?? null;
            if (!code) return all;
            all.set(code, (all.get(code) ?? 0) + 1);
            return all;
          }, new Map<string, number>())]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6)
            .map(([country, count]) => ({ country, count })),
        },
        recentTransactions: fin.transactions
          .slice()
          .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.id - a.id)
          .slice(0, 8)
          .map(tx => ({ ...tx, clientName: tx.clientId ? clientName.get(tx.clientId) ?? null : null })),
        recentDocuments: fin.documents
          .slice()
          .sort((a, b) => b.id - a.id)
          .slice(0, 8)
          .map(doc => ({
            ...doc,
            clientName: clientName.get(doc.clientId) ?? "Unknown client",
            paidMinor: fin.paidByDocument.get(doc.id) ?? 0,
            balanceMinor: Math.max(0, doc.totalMinor - (fin.paidByDocument.get(doc.id) ?? 0)),
          })),
        legacyPlaceholders: legacy,
      };
    }),
  }),

  /* ---------------- notifications ---------------- */
  notifications: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const { db, workspace, userId } = await actor(ctx);
      const rows = await db
        .select()
        .from(businessNotifications)
        .where(and(eq(businessNotifications.workspaceId, workspace.id), visibleTo(userId)))
        .orderBy(desc(businessNotifications.id))
        .limit(40);
      return { rows, unread: rows.filter(row => !row.readAt).length };
    }),
    markRead: protectedProcedure.input(z.object({ id: intId })).mutation(async ({ ctx, input }) => {
      const { db, workspace, userId } = await actor(ctx);
      await db
        .update(businessNotifications)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(businessNotifications.id, input.id),
            eq(businessNotifications.workspaceId, workspace.id),
            visibleTo(userId)
          )
        );
      return { ok: true };
    }),
    markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
      const { db, workspace, userId } = await actor(ctx);
      await db
        .update(businessNotifications)
        .set({ readAt: new Date() })
        .where(and(eq(businessNotifications.workspaceId, workspace.id), visibleTo(userId)));
      return { ok: true };
    }),
  }),

  push: router({
    vapidPublicKey: publicProcedure.query(() => ({ publicKey: ENV.vapidPublicKey })),
    subscribe: protectedProcedure
      .input(
        z.object({
          endpoint: z.string().min(1).max(500),
          keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, userId } = await actor(ctx);
        await db
          .insert(pushSubscriptions)
          .values({ userId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth })
          .onDuplicateKeyUpdate({ set: { userId, p256dh: input.keys.p256dh, auth: input.keys.auth } });
        return { ok: true };
      }),
    unsubscribe: protectedProcedure
      .input(z.object({ endpoint: z.string().min(1).max(500) }))
      .mutation(async ({ ctx, input }) => {
        const { db, userId } = await actor(ctx);
        // Scope by member: knowing an endpoint URL must not let someone switch off another phone.
        await db
          .delete(pushSubscriptions)
          .where(and(eq(pushSubscriptions.endpoint, input.endpoint), eq(pushSubscriptions.userId, userId)));
        return { ok: true };
      }),
  }),

  /* ---------------- global search ---------------- */
  search: protectedProcedure
    .input(z.object({ q: z.string().trim().min(1).max(120) }))
    .query(async ({ ctx, input }) => {
      const { db, workspace, role, access } = await actor(ctx);
      const needle = `%${input.q}%`;
      const [clientRows, projectRows, serviceRows] = await Promise.all([
        has(access, "crm")
          ? db
              .select({ id: clients.id, code: clients.code, name: clients.name, company: clients.company })
              .from(clients)
              .where(and(eq(clients.workspaceId, workspace.id), or(like(clients.name, needle), like(clients.company, needle), like(clients.code, needle))!))
              .limit(6)
          : Promise.resolve([]),
        has(access, "projects")
          ? db
              .select({ id: projects.id, code: projects.code, name: projects.name, status: projects.status })
              .from(projects)
              .where(and(eq(projects.workspaceId, workspace.id), or(like(projects.name, needle), like(projects.code, needle))!))
              .limit(6)
          : Promise.resolve([]),
        has(access, "catalog")
          ? db
              .select({ id: services.id, name: services.name, category: services.category })
              .from(services)
              .where(and(eq(services.workspaceId, workspace.id), or(like(services.name, needle), like(services.category, needle))!))
              .limit(6)
          : Promise.resolve([]),
      ]);
      const [txRows, docRows] = has(access, "finance")
        ? await Promise.all([
            db
              .select({ id: transactions.id, description: transactions.description, amountMinor: transactions.amountMinor, occurredOn: transactions.occurredOn, kind: transactions.kind })
              .from(transactions)
              .where(and(eq(transactions.workspaceId, workspace.id), or(like(transactions.description, needle), like(transactions.reference, needle))!))
              .limit(6),
            db
              .select({ id: documents.id, number: documents.number, totalMinor: documents.totalMinor, type: documents.type, status: documents.status })
              .from(documents)
              .where(and(eq(documents.workspaceId, workspace.id), or(like(documents.number, needle), like(documents.notes, needle))!))
              .limit(6),
          ])
        : [[], []];
      return { clients: clientRows, projects: projectRows, services: serviceRows, transactions: txRows, documents: docRows };
    }),
});

/* ------------------------------------------------------------------ */
/* Helpers used by the router                                          */
/* ------------------------------------------------------------------ */

async function assertLinks(db: Db, workspaceId: number, links: { clientId?: number | null; projectId?: number | null }) {
  if (links.clientId) {
    const [client] = await db
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.id, links.clientId), eq(clients.workspaceId, workspaceId)))
      .limit(1);
    if (!client) throw new TRPCError({ code: "BAD_REQUEST", message: "Client not found in this workspace" });
  }
  if (links.projectId) {
    const [project] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, links.projectId), eq(projects.workspaceId, workspaceId)))
      .limit(1);
    if (!project) throw new TRPCError({ code: "BAD_REQUEST", message: "Project not found in this workspace" });
  }
}

async function writeClientAudit(db: Db, workspaceId: number, userId: number, clientId: number, before: unknown, patch: Record<string, unknown>) {
  await audit(db, workspaceId, userId, "client.update", "client", clientId, { before, after: patch });
  await logActivity(db, workspaceId, userId, "client.updated", "Client details updated", { entityType: "client", entityId: clientId });
}

export async function syncInvoiceStatus(db: Pick<Db, "select" | "update">, documentId: number) {
  const [doc] = await db.select().from(documents).where(eq(documents.id, documentId)).limit(1);
  if (!doc || doc.type !== "invoice") return;
  const rows = await db.select().from(transactions).where(eq(transactions.invoiceId, documentId));
  const paid = receivedIncome(rows).reduce((total, tx) => total + tx.amountMinor, 0);
  const next = nextInvoiceStatus(doc.status, doc.totalMinor, paid);
  if (next !== doc.status) {
    await db.update(documents).set({ status: next as typeof doc.status }).where(eq(documents.id, documentId));
  }
}

export { EXPENSE_CATEGORIES };

/**
 * Guards a payment row against the invoice it settles. Returns the invoice so callers can
 * inherit its client and project. Ownership is checked here rather than at each caller, so a
 * payment recorded now and one corrected later can never point at another client's invoice.
 */
async function assertInvoicePayment(
  db: Db,
  workspaceId: number,
  invoiceId: number,
  payment: {
    kind: string;
    clientId: number | null;
    amountMinor: number;
    status: string;
    excludeTransactionId?: number;
  }
) {
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, invoiceId), eq(documents.workspaceId, workspaceId)))
    .limit(1);
  if (!doc) throw new TRPCError({ code: "BAD_REQUEST", message: "Invoice not found in this workspace" });
  const linkProblem = invoiceLinkProblem({
    kind: payment.kind,
    invoice: { number: doc.number, type: doc.type, status: doc.status, clientId: doc.clientId },
    paymentClientId: payment.clientId,
  });
  if (linkProblem) throw new TRPCError(linkProblem);
  if (payment.status !== "received") return doc;
  const rows = await db.select().from(transactions).where(eq(transactions.invoiceId, doc.id));
  const paidMinor = receivedIncome(rows.filter(row => row.id !== payment.excludeTransactionId)).reduce(
    (sum, row) => sum + row.amountMinor,
    0
  );
  const problem = paymentProblem(doc.number, doc.totalMinor, paidMinor, payment.amountMinor);
  if (problem) throw new TRPCError(problem);
  return doc;
}
