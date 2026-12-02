/**
 * Money rules for invoices, kept pure so they can be tested without a database.
 *
 * A payment may never take an invoice past its total: overpaying used to be accepted and
 * counted as revenue, so the invoice total no longer described what the client owed.
 */

export type RuleViolation = { code: "BAD_REQUEST" | "FORBIDDEN"; message: string };

const usd = (minor: number): string => `USD ${(minor / 100).toFixed(2)}`;

/** What is still owed on an invoice, never negative. */
export function invoiceBalanceMinor(totalMinor: number, paidMinor: number): number {
  return Math.max(0, totalMinor - paidMinor);
}

/**
 * Why a payment cannot be recorded, or null when it can.
 * `paidMinor` is everything already received against the document.
 */
export function paymentProblem(
  number: string,
  totalMinor: number,
  paidMinor: number,
  amountMinor: number
): RuleViolation | null {
  const balanceMinor = invoiceBalanceMinor(totalMinor, paidMinor);
  if (balanceMinor === 0) {
    return { code: "BAD_REQUEST", message: `${number} is already fully paid (${usd(totalMinor)}).` };
  }
  if (amountMinor > balanceMinor) {
    return {
      code: "BAD_REQUEST",
      message: `That is more than the outstanding balance of ${usd(balanceMinor)} on ${number}.`,
    };
  }
  return null;
}
