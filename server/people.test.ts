import { describe, expect, it } from "vitest";
import { hoursBetween, isManager, leaveWindowError, nairobiDate, validDate } from "./people";

describe("people business dates", () => {
  it("rolls over at Nairobi midnight, not UTC midnight", () => {
    expect(nairobiDate(new Date("2026-11-28T20:59:59Z"))).toBe("2026-11-28");
    expect(nairobiDate(new Date("2026-11-28T21:00:00Z"))).toBe("2026-11-29");
    expect(nairobiDate(new Date("2026-11-29T00:30:00Z"))).toBe("2026-11-29");
  });

  it("rejects impossible and malformed dates", () => {
    expect(validDate("2026-11-29")).toBe(true);
    expect(validDate("2024-02-29")).toBe(true);
    expect(validDate("2026-02-30")).toBe(false);
    expect(validDate("2026-11-29T00:00:00Z")).toBe(false);
    expect(validDate("29-11-2026")).toBe(false);
  });

  it("rounds worked hours to two decimals", () => {
    expect(hoursBetween(new Date("2026-11-29T06:00:00Z"), new Date("2026-11-29T14:30:00Z"))).toBe(8.5);
    expect(hoursBetween(new Date("2026-11-29T06:00:00Z"), new Date("2026-11-29T06:20:00Z"))).toBe(0.33);
  });
});

describe("people leave windows", () => {
  it("accepts a single day and a forward range", () => {
    expect(leaveWindowError("2026-11-29", "2026-11-29")).toBeNull();
    expect(leaveWindowError("2026-11-29", "2026-12-02")).toBeNull();
  });

  it("rejects reversed and invalid windows", () => {
    expect(leaveWindowError("2026-12-02", "2026-11-29")).toMatch(/on or before/);
    expect(leaveWindowError("2026-02-30", "2026-03-02")).toMatch(/Invalid date/);
  });
});

describe("people manager access", () => {
  it("treats owner, admin and project manager as managers", () => {
    for (const role of ["owner", "admin", "project_manager"]) expect(isManager(role)).toBe(true);
    for (const role of ["finance", "staff"]) expect(isManager(role)).toBe(false);
  });
});
