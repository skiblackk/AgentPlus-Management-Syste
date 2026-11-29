import { describe, expect, it } from "vitest";
import { canSeeMessage } from "./messages";

const direct = { kind: "direct", senderUserId: 1, recipientUserId: 2 };
const broadcast = { kind: "broadcast", senderUserId: 1, recipientUserId: null };

describe("canSeeMessage", () => {
  it("shows a direct message to its sender and recipient only", () => {
    expect(canSeeMessage(direct, 1)).toBe(true);
    expect(canSeeMessage(direct, 2)).toBe(true);
    expect(canSeeMessage(direct, 3)).toBe(false);
  });

  it("shows a broadcast to every member", () => {
    expect(canSeeMessage(broadcast, 1)).toBe(true);
    expect(canSeeMessage(broadcast, 2)).toBe(true);
    expect(canSeeMessage(broadcast, 99)).toBe(true);
  });

  it("never treats a missing recipient as visible to a stranger", () => {
    expect(canSeeMessage({ kind: "direct", senderUserId: 1, recipientUserId: null }, 2)).toBe(false);
  });
});
