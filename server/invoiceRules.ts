/**
 * Rules for linking money to paperwork, kept pure so the same answer is given when a payment
 * is recorded, when it is corrected, and in tests without a database.
 *
 * The invariant that matters is ownership: a payment may only settle an invoice issued to the
 * same client, and an invoice may not be repriced below money already received or handed to
 * another client while payments are still attached to it.
 */

import type { RuleViolation } from "./financeRules";

const usd = (minor: number): string => `USD ${(minor / 100).toFixed(2)}`;

/** Why a corrected total is refused, or null when the price may be saved. */
export function repriceProblem(totalMinor: number, paidMinor: number): RuleViolation | null {
  if (totalMinor >= paidMinor) return null;
  return {
    code: "BAD_REQUEST",
    message: `The new total (${usd(totalMinor)}) is below the ${usd(paidMinor)} already paid. Delete or refund that payment first.`,
  };
}

export type InvoiceLinkInput = {
  kind: string;
  invoice: { number: string; type: string; status: string; clientId: number };
  /** The client that will be stored on the payment, or null when it inherits the invoice's. */
  paymentClientId: number | null;
};

/** Why a payment cannot settle this invoice, or null when it can. */
export function invoiceLinkProblem({ kind, invoice, paymentClientId }: InvoiceLinkInput): RuleViolation | null {
  if (kind !== "income") {
    return { code: "BAD_REQUEST", message: "Only income can be applied to an invoice" };
  }
  if (invoice.type !== "invoice") {
    return { code: "BAD_REQUEST", message: "Payments can only be applied to invoices" };
  }
  if (invoice.status === "void") {
    return { code: "BAD_REQUEST", message: `${invoice.number} is void` };
  }
  if (paymentClientId !== null && paymentClientId !== invoice.clientId) {
    return {
      code: "BAD_REQUEST",
      message: "That invoice belongs to a different client. Pick an invoice issued to this client.",
    };
  }
  return null;
}

/** Why a document cannot be deleted, or null when it can. */
export function invoiceDeleteProblem(number: string, paidMinor: number): RuleViolation | null {
  if (paidMinor <= 0) return null;
  return {
    code: "BAD_REQUEST",
    message: `${number} has ${usd(paidMinor)} recorded against it. Delete or refund those payments first, or void the document to keep the record.`,
  };
}

/** Why an invoice cannot be moved to another client, or null when it can. */
export function invoiceReassignProblem(
  number: string,
  fromClientId: number,
  toClientId: number,
  paidMinor: number
): RuleViolation | null {
  if (fromClientId === toClientId || paidMinor <= 0) return null;
  return {
    code: "BAD_REQUEST",
    message: `${number} has ${usd(paidMinor)} recorded for its current client. Delete or refund those payments before moving it to another client.`,
  };
}
