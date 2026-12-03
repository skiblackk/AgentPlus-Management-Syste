import { describe, expect, it } from "vitest";
import { cleanNotes, formatAmount, longDate, paymentTerms, shortDate } from "./documentsPdf";

describe("invoice money formatting", () => {
  it("writes a Kenyan shilling invoice the way the sample does", () => {
    expect(formatAmount(9_000_000, "KES")).toBe("KSh 90,000.00");
  });

  it("keeps the document's own currency instead of forcing USD", () => {
    expect(formatAmount(123_450, "USD")).toBe("US$ 1,234.50");
    expect(formatAmount(50_000, "GBP")).toBe("GBP 500.00");
  });

  it("falls back to the currency code for an unlisted currency", () => {
    expect(formatAmount(100, "TND")).toBe("TND 1.00");
  });

  it("defaults to USD when no currency is stored", () => {
    expect(formatAmount(250)).toBe("US$ 2.50");
  });

  it("renders zero as a real amount rather than an empty label", () => {
    expect(formatAmount(0, "KES")).toBe("KSh 0.00");
  });
});

describe("document notes", () => {
  it("drops the assistant's internal provenance note", () => {
    expect(cleanNotes("Created with the AI assistant.")).toBe("");
  });

  it("keeps real notes sitting beside that line", () => {
    expect(cleanNotes("Scope valid for 30 days.\nCreated with the AI assistant.\nPay 50% on signature.")).toBe(
      "Scope valid for 30 days.\nPay 50% on signature."
    );
  });
});

describe("invoice dates", () => {
  it("writes the long date used under the document number", () => {
    expect(longDate("2026-12-02")).toBe("2 December 2026");
  });

  it("writes the short date used in the detail strip", () => {
    expect(shortDate("2026-12-02")).toBe("2 Dec 2026");
  });

  it("leaves an unreadable date untouched", () => {
    expect(longDate("not a date")).toBe("not a date");
  });
});

describe("payment terms", () => {
  it("says due upon receipt when the document carries no due date", () => {
    expect(paymentTerms("2026-12-02", null)).toBe("Due upon receipt");
  });

  it("says due upon receipt when the due date is the issue date", () => {
    expect(paymentTerms("2026-12-02", "2026-12-02")).toBe("Due upon receipt");
  });

  it("counts short terms in days", () => {
    expect(paymentTerms("2026-12-02", "2026-12-16")).toBe("Due within 14 days");
  });

  it("counts a single day in the singular", () => {
    expect(paymentTerms("2026-12-02", "2026-12-03")).toBe("Due within 1 day");
  });

  it("names the date for longer terms", () => {
    expect(paymentTerms("2026-12-02", "2027-03-02")).toBe("Due 2 Mar 2027");
  });

  it("prints the date for an overdue term instead of calling it due upon receipt", () => {
    expect(paymentTerms("2026-12-02", "2026-11-01")).toBe("Due 1 Nov 2026");
  });
});
