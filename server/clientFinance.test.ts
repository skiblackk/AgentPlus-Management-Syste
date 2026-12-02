import { describe, expect, it } from "vitest";
import { effectiveAccess } from "./access";
import { clientFinanceVisible, redactClientDetail } from "./clientFinance";

describe("who sees client money", () => {
  it("gives finance access to owners, administrators and finance managers only", () => {
    expect(clientFinanceVisible(effectiveAccess("owner"))).toBe(true);
    expect(clientFinanceVisible(effectiveAccess("admin"))).toBe(true);
    expect(clientFinanceVisible(effectiveAccess("finance"))).toBe(true);
    expect(clientFinanceVisible(effectiveAccess("project_manager"))).toBe(false);
    expect(clientFinanceVisible(effectiveAccess("staff"))).toBe(false);
  });

  it("honours a per-member grant and a per-member revocation", () => {
    expect(clientFinanceVisible(effectiveAccess("staff", { finance: true }))).toBe(true);
    expect(clientFinanceVisible(effectiveAccess("finance", { finance: false }))).toBe(false);
  });

  it("never narrows an owner", () => {
    expect(clientFinanceVisible(effectiveAccess("owner", { finance: false }))).toBe(true);
  });
});

describe("client detail redaction", () => {
  const detail = {
    projects: [{ id: 1, name: "Support agent", budgetMinor: 300000 }],
    transactions: [{ id: 9, amountMinor: 50000 }],
    documents: [{ id: 6, totalMinor: 92136 }],
    totals: { receivedMinor: 50000, outstandingMinor: 42136 },
  };

  it("returns the profile untouched for a member who may see finance", () => {
    expect(redactClientDetail(true, detail)).toBe(detail);
  });

  it("sends no invoices, payments, balances or budgets to anyone else", () => {
    const redacted = redactClientDetail(false, detail);
    expect(redacted.transactions).toEqual([]);
    expect(redacted.documents).toEqual([]);
    expect(redacted.totals).toEqual({ receivedMinor: 0, outstandingMinor: 0 });
    expect(redacted.projects).toEqual([{ id: 1, name: "Support agent", budgetMinor: 0 }]);
    // The client record itself and its non-financial project fields survive.
    expect(redacted.projects[0]).toHaveProperty("name", "Support agent");
  });
});
