import { describe, expect, it } from "vitest";
import { buildHunks, diffLines, diffStats, mergeSummaryMessages, unifiedDiff } from "./researchDiff";

const left = {
  id: 1,
  title: "WhatsApp agent pricing",
  author: "Amara",
  body: ["Intro line", "Charge $1,200 per agent", "Support is email only", "Keep scope to one workflow"].join("\n"),
};

const right = {
  id: 2,
  title: "Agent pricing notes",
  author: "Tunde",
  body: ["Intro line", "Charge $1,500 per agent", "Support is email only", "Add a maintenance retainer"].join("\n"),
};

describe("research merge diff", () => {
  it("keeps shared lines as context and pairs changes in order", () => {
    const operations = diffLines(left.body, right.body);
    expect(operations.filter(line => line.kind === "context").map(line => line.text)).toContain("Intro line");
    expect(operations.filter(line => line.kind === "remove").map(line => line.text)).toEqual([
      "Charge $1,200 per agent",
      "Keep scope to one workflow",
    ]);
    expect(operations.filter(line => line.kind === "add").map(line => line.text)).toEqual([
      "Charge $1,500 per agent",
      "Add a maintenance retainer",
    ]);
  });

  it("writes a unified diff with file headers and hunks", () => {
    const diff = unifiedDiff(left, right);
    expect(diff).toContain("--- a/whatsapp-agent-pricing");
    expect(diff).toContain("+++ b/agent-pricing-notes");
    expect(diff).toContain("@@ -1,4 +1,4 @@");
    expect(diff).toContain("-Charge $1,200 per agent");
    expect(diff).toContain("+Charge $1,500 per agent");
    expect(diff).toContain(" Both originals are unchanged.");

    expect(diffStats(diff)).toEqual({ added: 2, removed: 2, hunks: 1 });
  });

  it("counts a diff with no differences without inventing hunks", () => {
    const same = { ...left, title: "Same", body: left.body };
    const diff = unifiedDiff(left, same);
    expect(diffStats(diff)).toEqual({ added: 0, removed: 0, hunks: 0 });
    expect(diff).toContain("# Nothing differs between the two entries.");
  });

  it("splits far-apart changes into separate hunks and keeps three lines of context", () => {
    const a = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
    const b = [...a];
    b[1] = "line 2 changed";
    b[17] = "line 18 changed";
    const hunks = buildHunks(diffLines(a.join("\n"), b.join("\n")));
    expect(hunks).toHaveLength(2);
    expect(hunks[0].oldStart).toBe(1);
    // Three context lines before, the removed/added pair, three after.
    expect(hunks[0].lines.length).toBe(6);
    expect(hunks[1].oldStart).toBe(15);
  });

  it("diffs CRLF notes the same way as LF notes", () => {
    const diff = unifiedDiff({ ...left, body: left.body.replace(/\n/g, "\r\n") }, right);
    expect(diffStats(diff).added).toBe(2);
  });

  it("briefs the editor model with both entries and no invented facts", () => {
    const messages = mergeSummaryMessages(left, right, "Pricing");
    expect(messages[0].role).toBe("system");
    expect(String(messages[0].content)).toContain("Never invent facts");
    const user = String(messages[1].content);
    expect(user).toContain("Amara");
    expect(user).toContain("Tunde");
    expect(user).toContain("Research area: Pricing");
  });
});
