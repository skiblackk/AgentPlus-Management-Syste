/**
 * The only place an invoice status is derived from money.
 *
 * Kept pure so the rule can be tested without a database, and so a correction that
 * removes a payment can never leave an invoice marked paid.
 */
export function nextInvoiceStatus(current: string, totalMinor: number, paidMinor: number): string {
  if (current === "void") return "void";
  if (totalMinor > 0 && paidMinor >= totalMinor) return "paid";
  if (paidMinor > 0) return "partial";
  if (current === "paid" || current === "partial") return "sent";
  return current;
}
