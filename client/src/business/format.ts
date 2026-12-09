import { useMemo } from "react";
import { useLocation, useSearch } from "wouter";

export const CURRENCY = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});

export const money = (minor: number | null | undefined): string => CURRENCY.format(Number(minor ?? 0) / 100);

/** The currencies a document can be issued in; USD keeps the dashboard's dollar formatting. */
export const DOCUMENT_CURRENCIES = [
  { value: "USD", label: "USD — US Dollar", mark: "$" },
  { value: "KES", label: "KSh — Kenyan Shilling", mark: "KSh" },
] as const;

const DOCUMENT_MARKS: Record<string, string> = { USD: "$", KES: "KSh", GBP: "GBP", EUR: "EUR", AED: "AED", ZAR: "ZAR" };

/** Money in the currency the document itself was written in, e.g. "KSh 90,000.00". */
export const moneyIn = (minor: number | null | undefined, currency?: string | null): string => {
  const code = (currency ?? "USD").toUpperCase();
  if (code === "USD") return money(minor);
  const value = Number(minor ?? 0) / 100;
  const mark = DOCUMENT_MARKS[code] ?? code;
  return `${mark} ${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/**
 * Several currencies side by side, e.g. "$1,200.00 · KSh 90,000.00".
 * Amounts in different currencies are listed, never added together.
 */
export const moneyEach = <T extends { currency: string }>(
  rows: T[] | null | undefined,
  pick: (row: T) => number,
  empty: string = money(0)
): string => (rows && rows.length > 0 ? rows.map(row => moneyIn(pick(row), row.currency)).join(" · ") : empty);

/** Published catalogue prices: whole dollars render without cents ($250), anything with cents keeps them. */
const PRICE_WHOLE = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

export const priceMoney = (minor: number | null | undefined): string => {
  const value = Number(minor ?? 0) / 100;
  return Number.isInteger(value) ? PRICE_WHOLE.format(value) : CURRENCY.format(value);
};

export const compactMoney = (minor: number | null | undefined): string => {
  const value = Number(minor ?? 0) / 100;
  if (Math.abs(value) >= 1_000_000) return `$${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
  if (Math.abs(value) >= 1_000) return `$${(value / 1_000).toFixed(value % 1_000 === 0 ? 0 : 1)}k`;
  return `$${value.toFixed(0)}`;
};

/** The office is in Nairobi, so dates default to the East Africa business day. */
export const BUSINESS_TIME_ZONE = "Africa/Nairobi";

export const todayIso = (): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIME_ZONE }).format(new Date());

export const monthStartIso = (): string => `${todayIso().slice(0, 7)}-01`;

export const yearStartIso = (): string => `${todayIso().slice(0, 4)}-01-01`;

export const shortDate = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

export const monthLabel = (key: string): string => {
  const date = new Date(`${key}-01T00:00:00`);
  return date.toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
};

export const relativeTime = (value: Date | string | null | undefined): string => {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  const diff = Date.now() - date.getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

const REGION_NAMES = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();

/** "KE" → "Kenya"; a stored full name passes through unchanged. */
export const countryName = (code: string | null | undefined): string => {
  if (!code) return "Unknown";
  const text = code.trim();
  if (!/^[A-Za-z]{2}$/.test(text)) return text;
  return REGION_NAMES?.of(text.toUpperCase()) ?? text.toUpperCase();
};

export const countryFlag = (code: string | null | undefined): string => {
  const text = (code ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(text) || ["XX", "T1", "ZZ"].includes(text)) return "";
  return String.fromCodePoint(...[...text].map(letter => 127397 + letter.charCodeAt(0)));
};

export const countryLabel = (code: string | null | undefined): string => {
  const flag = countryFlag(code);
  return flag ? `${flag} ${countryName(code)}` : countryName(code);
};

export const initials = (name: string | null | undefined): string =>
  (name ?? "?")
    .split(/\s+/)
    .filter(Boolean)
    .map(part => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/* ---------------- domain vocabulary ---------------- */

export const CLIENT_TYPES = [
  { value: "lead", label: "Lead" },
  { value: "prospect", label: "Prospect" },
  { value: "active", label: "Active client" },
  { value: "previous", label: "Previous client" },
  { value: "inactive", label: "Inactive" },
] as const;

export const PROJECT_STATUSES = [
  { value: "lead", label: "Lead", tone: "slate", hint: "Opportunity identified" },
  { value: "quotation_sent", label: "Quotation sent", tone: "violet", hint: "Waiting on client decision" },
  { value: "awaiting_deposit", label: "Awaiting deposit", tone: "amber", hint: "Won — deposit outstanding" },
  { value: "in_progress", label: "In progress", tone: "blue", hint: "Active delivery" },
  { value: "under_review", label: "Under review", tone: "violet", hint: "Client reviewing output" },
  { value: "completed", label: "Completed", tone: "green", hint: "Work finished" },
  { value: "delivered", label: "Delivered", tone: "green", hint: "Handed over and closed" },
  { value: "on_hold", label: "On hold", tone: "amber", hint: "Paused by either side" },
  { value: "cancelled", label: "Cancelled", tone: "red", hint: "Not proceeding" },
] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number]["value"];

export const EXPENSE_CATEGORIES = [
  "Software subscriptions",
  "API costs",
  "Hosting and domains",
  "Marketing",
  "Salaries and contractors",
  "Equipment",
  "Operations",
  "Other expenses",
] as const;

export const PAYMENT_METHODS = ["Bank transfer", "PayNow", "Card", "Stripe", "Cash", "Cheque", "Crypto", "Other"] as const;

export const DOCUMENT_TYPES = [
  { value: "invoice", label: "Invoice", prefix: "INV" },
  { value: "quotation", label: "Quotation", prefix: "QT" },
  { value: "receipt", label: "Receipt", prefix: "RCT" },
  { value: "statement", label: "Statement", prefix: "STMT" },
  { value: "proposal", label: "Proposal", prefix: "PROP" },
] as const;

export const DOCUMENT_STATUSES = ["draft", "sent", "partial", "paid", "overdue", "void"] as const;

export const projectStatusMeta = (status: string) =>
  PROJECT_STATUSES.find(item => item.value === status) ?? { value: status, label: status, tone: "slate", hint: "Custom status" };

export const labelFor = (value: string | null | undefined): string =>
  (value ?? "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, letter => letter.toUpperCase());

/* ---------------- exports ---------------- */

export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]): void {
  const body = rows
    .map(row =>
      row
        .map(cell => {
          const text = cell === null || cell === undefined ? "" : String(cell);
          return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        })
        .join(",")
    )
    .join("\r\n");
  const blob = new Blob([`\uFEFF${body}`], { type: "text/csv;charset=utf-8;" });
  triggerDownload(blob, filename);
}

export function downloadBase64Pdf(base64: string, filename: string): void {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  triggerDownload(new Blob([bytes], { type: "application/pdf" }), filename);
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/* ---------------- hooks ---------------- */

/** Reads `?new=` from the URL so quick actions can open a create dialog. */
export function useNewFlag(): [string | null, () => void] {
  const search = useSearch();
  const [path, setLocation] = useLocation();
  const open = useMemo(() => new URLSearchParams(search).get("new"), [search]);
  const close = () => setLocation(path, { replace: true });
  return [open, close];
}
