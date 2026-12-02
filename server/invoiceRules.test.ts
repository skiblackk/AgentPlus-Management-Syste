import { describe, expect, it } from "vitest";
import { invoiceBalanceMinor } from "./financeRules";
import { nextInvoiceStatus } from "./invoiceStatus";
import { invoiceDeleteProblem, invoiceLinkProblem, invoiceReassignProblem, repriceProblem } from "./invoiceRules";

const invoice = (overrides: Partial<{ number: string; type: string; status: string; clientId: number }> = {}) => ({
  number: "INV-2026-012",
  type: "invoice",
  status: "sent",
  clientId: 3,
  ...overrides,
});

describe("invoice repricing", () => {
  it("allows a corrected price above or equal to what has been paid", () => {
    expect(repriceProblem(50000, 12000)).toBeNull();
    expect(repriceProblem(12000, 12000)).toBeNull();
    expect(repriceProblem(50000, 0)).toBeNull();
  });

  it("refuses a total below money already received and says what to do", () => {
    expect(repriceProblem(10000, 12000)).toEqual({
      code: "BAD_REQUEST",
      message: "The new total (USD 100.00) is below the USD 120.00 already paid. Delete or refund that payment first.",
    });
  });

  it("leaves the client owing the difference after a reprice, never a negative balance", () => {
    expect(invoiceBalanceMinor(60000, 12000)).toBe(48000);
    expect(invoiceBalanceMinor(12000, 12000)).toBe(0);
  });
});

describe("payment linking", () => {
  it("applies an income payment to an invoice issued to the same client", () => {
    expect(invoiceLinkProblem({ kind: "income", invoice: invoice(), paymentClientId: 3 })).toBeNull();
  });

  it("lets a payment inherit the invoice's client when none was chosen", () => {
    expect(invoiceLinkProblem({ kind: "income", invoice: invoice(), paymentClientId: null })).toBeNull();
  });

  it("refuses an invoice that belongs to another client", () => {
    expect(invoiceLinkProblem({ kind: "income", invoice: invoice(), paymentClientId: 7 })).toEqual({
      code: "BAD_REQUEST",
      message: "That invoice belongs to a different client. Pick an invoice issued to this client.",
    });
  });

  it("refuses a document that is not an invoice, a void invoice, and non-income rows", () => {
    expect(invoiceLinkProblem({ kind: "income", invoice: invoice({ type: "quotation" }), paymentClientId: 3 })?.message).toBe(
      "Payments can only be applied to invoices"
    );
    expect(invoiceLinkProblem({ kind: "income", invoice: invoice({ status: "void" }), paymentClientId: 3 })?.message).toBe(
      "INV-2026-012 is void"
    );
    expect(invoiceLinkProblem({ kind: "expense", invoice: invoice(), paymentClientId: 3 })?.message).toBe(
      "Only income can be applied to an invoice"
    );
  });
});

describe("deleting a document", () => {
  it("allows a document with nothing recorded against it", () => {
    expect(invoiceDeleteProblem("INV-2026-012", 0)).toBeNull();
  });

  it("refuses a document that still carries payments and names the amount", () => {
    expect(invoiceDeleteProblem("INV-2026-012", 12000)).toEqual({
      code: "BAD_REQUEST",
      message:
        "INV-2026-012 has USD 120.00 recorded against it. Delete or refund those payments first, or void the document to keep the record.",
    });
  });

  it("re-derives the invoice status once a payment is deleted", () => {
    // 500.00 invoice with a 120.00 deposit, then the deposit is removed.
    expect(nextInvoiceStatus("partial", 50000, 12000)).toBe("partial");
    expect(nextInvoiceStatus("partial", 50000, 0)).toBe("sent");
    expect(nextInvoiceStatus("paid", 50000, 0)).toBe("sent");
    expect(invoiceBalanceMinor(50000, 0)).toBe(50000);
    // A fully settled invoice loses one of two payments and drops back to partial.
    expect(nextInvoiceStatus("paid", 50000, 20000)).toBe("partial");
    // Void paperwork stays void no matter what money is removed.
    expect(nextInvoiceStatus("void", 50000, 0)).toBe("void");
  });
});

describe("moving an invoice to another client", () => {
  it("allows the change while nothing has been paid", () => {
    expect(invoiceReassignProblem("INV-2026-012", 3, 7, 0)).toBeNull();
  });

  it("allows saving the same client again", () => {
    expect(invoiceReassignProblem("INV-2026-012", 3, 3, 12000)).toBeNull();
  });

  it("refuses the move while that client's payments are attached", () => {
    expect(invoiceReassignProblem("INV-2026-012", 3, 7, 12000)).toEqual({
      code: "BAD_REQUEST",
      message:
        "INV-2026-012 has USD 120.00 recorded for its current client. Delete or refund those payments before moving it to another client.",
    });
  });
});
