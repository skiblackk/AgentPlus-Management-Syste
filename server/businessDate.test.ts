import { describe, expect, it } from "vitest";
import { BUSINESS_TIME_ZONE, businessDayStart, businessToday } from "./businessDate";
import { nextInvoiceStatus } from "./invoiceStatus";

describe("business date", () => {
  it("keeps the Nairobi calendar day after the Singapore day has rolled over", () => {
    // 17:00 UTC is 20:00 in Nairobi (still 2 Dec) and 01:00 on 3 Dec in Singapore.
    expect(businessToday(new Date("2026-12-02T17:00:00.000Z"))).toBe("2026-12-02");
  });

  it("rolls over at Nairobi midnight", () => {
    expect(businessToday(new Date("2026-12-02T20:59:00.000Z"))).toBe("2026-12-02");
    expect(businessToday(new Date("2026-12-02T21:00:00.000Z"))).toBe("2026-12-03");
  });

  it("is the East Africa time zone", () => {
    expect(BUSINESS_TIME_ZONE).toBe("Africa/Nairobi");
  });

  it("starts the day at Nairobi midnight, three hours before UTC", () => {
    expect(businessDayStart(new Date("2026-12-02T17:00:00.000Z")).toISOString()).toBe(
      "2026-12-01T21:00:00.000Z"
    );
    // The same moment a minute later is still the 2nd, until 21:00 UTC.
    expect(businessDayStart(new Date("2026-12-02T20:59:00.000Z")).toISOString()).toBe(
      "2026-12-01T21:00:00.000Z"
    );
    expect(businessDayStart(new Date("2026-12-02T21:00:00.000Z")).toISOString()).toBe(
      "2026-12-02T21:00:00.000Z"
    );
  });
});

describe("invoice status", () => {
  it("marks a fully settled invoice paid", () => {
    expect(nextInvoiceStatus("sent", 30000, 30000)).toBe("paid");
    expect(nextInvoiceStatus("draft", 30000, 45000)).toBe("paid");
  });

  it("marks a part payment partial and returns to sent when removed", () => {
    expect(nextInvoiceStatus("sent", 30000, 10000)).toBe("partial");
    expect(nextInvoiceStatus("partial", 30000, 0)).toBe("sent");
  });

  it("never revives a void invoice", () => {
    expect(nextInvoiceStatus("void", 30000, 30000)).toBe("void");
  });

  it("leaves an unpaid invoice in its current state", () => {
    expect(nextInvoiceStatus("draft", 30000, 0)).toBe("draft");
    expect(nextInvoiceStatus("overdue", 30000, 0)).toBe("overdue");
  });
});
