import type { Message } from "./_core/llm";

/**
 * Line diffing for merged research. A merge never rewrites either entry: it produces a unified
 * diff in its own record, so the originals stay exactly as their authors left them.
 */

export type DiffLineKind = "context" | "add" | "remove";

export type DiffLine = { kind: DiffLineKind; text: string };

export type DiffHunk = {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
};

export type DiffSource = {
  id: number;
  title: string;
  author: string;
  body: string;
};

/** Beyond this, a cell-by-cell alignment costs more than it is worth; fall back to a block swap. */
const MAX_ALIGNMENT_CELLS = 4_000_000;
const HUNK_CONTEXT = 3;

const lines = (value: string): string[] => value.replace(/\r\n?/g, "\n").split("\n");

/** Longest-common-subsequence walk over the middle of two line lists. */
function align(a: string[], b: string[]): DiffLine[] {
  if (a.length === 0) return b.map(text => ({ kind: "add" as const, text }));
  if (b.length === 0) return a.map(text => ({ kind: "remove" as const, text }));

  if ((a.length + 1) * (b.length + 1) > MAX_ALIGNMENT_CELLS) {
    return [
      ...a.map(text => ({ kind: "remove" as const, text })),
      ...b.map(text => ({ kind: "add" as const, text })),
    ];
  }

  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + (j + 1)] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + (j + 1)]);
    }
  }

  const output: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      output.push({ kind: "context", text: a[i] });
      i++;
      j++;
    } else if (table[(i + 1) * width + j] >= table[i * width + (j + 1)]) {
      output.push({ kind: "remove", text: a[i] });
      i++;
    } else {
      output.push({ kind: "add", text: b[j] });
      j++;
    }
  }
  while (i < a.length) output.push({ kind: "remove", text: a[i++] });
  while (j < b.length) output.push({ kind: "add", text: b[j++] });
  return output;
}

/** Full diff, with the unchanged head and tail kept as context rather than compared again. */
export function diffLines(left: string, right: string): DiffLine[] {
  const a = lines(left);
  const b = lines(right);

  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;

  let tailA = a.length;
  let tailB = b.length;
  while (tailA > head && tailB > head && a[tailA - 1] === b[tailB - 1]) {
    tailA--;
    tailB--;
  }

  return [
    ...a.slice(0, head).map(text => ({ kind: "context" as const, text })),
    ...align(a.slice(head, tailA), b.slice(head, tailB)),
    ...a.slice(tailA).map(text => ({ kind: "context" as const, text })),
  ];
}

/** Groups changed lines into hunks with a few lines of context, as `diff -u` does. */
export function buildHunks(operations: DiffLine[], context = HUNK_CONTEXT): DiffHunk[] {
  const changed: number[] = [];
  operations.forEach((operation, index) => {
    if (operation.kind !== "context") changed.push(index);
  });
  if (changed.length === 0) return [];

  const clusters: { start: number; end: number }[] = [];
  for (const index of changed) {
    const last = clusters[clusters.length - 1];
    if (last && index - last.end <= context * 2) last.end = index;
    else clusters.push({ start: index, end: index });
  }

  const oldLineAt: number[] = [];
  const newLineAt: number[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const operation of operations) {
    oldLineAt.push(oldLine);
    newLineAt.push(newLine);
    if (operation.kind !== "add") oldLine++;
    if (operation.kind !== "remove") newLine++;
  }

  return clusters.map(cluster => {
    const from = Math.max(0, cluster.start - context);
    const to = Math.min(operations.length - 1, cluster.end + context);
    const slice = operations.slice(from, to + 1);
    const oldCount = slice.filter(operation => operation.kind !== "add").length;
    const newCount = slice.filter(operation => operation.kind !== "remove").length;
    // An empty side sits between lines: unified diff points at the line before it.
    const oldStart = oldCount === 0 ? Math.max(0, oldLineAt[from] - 1) : oldLineAt[from];
    const newStart = newCount === 0 ? Math.max(0, newLineAt[from] - 1) : newLineAt[from];
    return { oldStart, oldCount, newStart, newCount, lines: slice };
  });
}

function slug(title: string): string {
  const value = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return value || "research";
}

/**
 * A unified diff between two research entries, as a downloadable `.diff` file. The header says
 * where each side came from; neither original is modified.
 */
export function unifiedDiff(left: DiffSource, right: DiffSource, context = HUNK_CONTEXT): string {
  const operations = diffLines(left.body, right.body);
  const hunks = buildHunks(operations, context);
  const header = [
    "# AgentPlus merged research",
    `# A: #${left.id} ${left.title} — ${left.author}`,
    `# B: #${right.id} ${right.title} — ${right.author}`,
    "# Both originals are unchanged. This file is a combined copy.",
    `--- a/${slug(left.title)}`,
    `+++ b/${slug(right.title)}`,
  ];

  if (hunks.length === 0) {
    return [...header, "# Nothing differs between the two entries.", ""].join("\n");
  }

  const body: string[] = [];
  for (const hunk of hunks) {
    body.push(`@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`);
    for (const line of hunk.lines) {
      body.push(`${line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " "}${line.text}`);
    }
  }

  return [...header, ...body, ""].join("\n");
}

/** Counts for the library badges: how much each side added and removed. */
export function diffStats(diff: string): { added: number; removed: number; hunks: number } {
  let added = 0;
  let removed = 0;
  let hunks = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) hunks++;
    else if (line.startsWith("+++") || line.startsWith("---")) continue;
    else if (line.startsWith("+")) added++;
    else if (line.startsWith("-")) removed++;
  }
  return { added, removed, hunks };
}

/**
 * The prompt that turns a pair of notes into one write-up worth reading: both voices kept,
 * conflicts named instead of smoothed over, and nothing invented.
 */
export function mergeSummaryMessages(left: DiffSource, right: DiffSource, topic: string): Message[] {
  const source = (side: DiffSource) =>
    `ENTRY ${side.id} — "${side.title}" by ${side.author}\n${side.body.slice(0, 12_000)}`;

  return [
    {
      role: "system",
      content: [
        "You are the research editor for a small agency's workspace.",
        "You are given two research notes on the same area. Write the single best version of the two.",
        "Rules:",
        "- Keep every claim that appears in either note; drop repetition, filler and hedging.",
        "- Never invent facts, numbers, clients or sources that are not in the notes.",
        "- Where the notes disagree, say so plainly in one bullet starting \"Conflict:\".",
        "- Prefer concrete detail (numbers, tools, prices, steps) over generalities.",
        "- Plain text only, no Markdown headings, no code fences.",
        "",
        "Use exactly these sections:",
        "SUMMARY",
        "One paragraph, at most 90 words, that a busy owner could read instead of both notes.",
        "",
        "KEY POINTS",
        "4-8 bullets, each one line, strongest first, merged across both notes.",
        "",
        "COVERED BY ONE NOTE ONLY",
        "1-4 bullets naming what only one side explored, prefixed with the author's name.",
        "",
        "RECOMMENDATION",
        "2-3 sentences on what the team should do next with this.",
        "",
        "Stay under 500 words in total.",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        topic ? `Research area: ${topic}` : "Research area: not set",
        "",
        source(left),
        "",
        "-----",
        "",
        source(right),
      ].join("\n"),
    },
  ];
}

/** Reads the assistant's text out of an LLM reply, tolerating both content shapes. */
export function llmText(content: string | { type: string; text?: string }[]): string {
  if (typeof content === "string") return content.trim();
  return content
    .map(part => (part.type === "text" ? part.text ?? "" : ""))
    .join("\n")
    .trim();
}
