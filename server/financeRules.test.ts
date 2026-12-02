import { describe, expect, it } from "vitest";
import { invoiceBalanceMinor, paymentProblem } from "./financeRules";

describe("invoice balance", () => {
  it("never reports a negative balance when payments exceed the total", () => {
    expect(invoiceBalanceMinor(12500, 0)).toBe(12500);
    expect(invoiceBalanceMinor(12500, 5000)).toBe(7500);
    expect(invoiceBalanceMinor(12500, 13000)).toBe(0);
  });
});

describe("payment guard", () => {
  it("allows a payment up to and including the balance", () => {
    expect(paymentProblem("INV-2026-012", 12500, 0, 5000)).toBeNull();
    expect(paymentProblem("INV-2026-012", 12500, 5000, 7500)).toBeNull();
    expect(paymentProblem("INV-2026-012", 12500, 0, 12500)).toBeNull();
  });

  it("refuses a payment larger than the balance and names the amount owed", () => {
    const problem = paymentProblem("INV-2026-012", 12500, 5000, 7501);
    expect(problem?.code).toBe("BAD_REQUEST");
    expect(problem?.message).toBe(
      "That is more than the outstanding balance of USD 75.00 on INV-2026-012."
    );
  });

  it("refuses any payment on an already settled invoice", () => {
    const problem = paymentProblem("INV-2026-003", 30000, 30000, 100);
    expect(problem?.code).toBe("BAD_REQUEST");
    expect(problem?.message).toBe("INV-2026-003 is already fully paid (USD 300.00).");
  });

  it("treats an overpaid invoice as settled rather than payable", () => {
    expect(paymentProblem("INV-2026-003", 30000, 45000, 1)?.message).toContain("already fully paid");
  });
});
