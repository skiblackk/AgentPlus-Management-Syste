/**
 * Turns a pasted paragraph or list into separate to-do titles.
 *
 * The rules are deterministic and dependency-free so the result is easy to
 * predict and easy to test:
 *  - one item per line, with any bullet, number or checkbox marker removed;
 *  - sentence enders, semicolons and joining words ("then", "also", "next")
 *    start a new item;
 *  - a single sentence with several commas is treated as a comma-separated list;
 *  - polite or leading filler ("please", "I need to", "remember to") is removed;
 *  - duplicates (ignoring case) are dropped.
 */

const MAX_ITEMS = 50;
const MAX_TITLE_LENGTH = 240;

/** A bullet, number or checkbox at the start of a line. */
const LEADING_MARKER = /^\s*(?:[-*•·–—]|\(?\d+[.)\]]|\[[\s xX]?\])\s*/;

/** Leading words that do not describe the work itself. */
const LEADING_FILLER =
  /^(?:please\s+|kindly\s+|i\s+(?:need|have|want)\s+to\s+|we\s+(?:need|have|want)\s+to\s+|remember\s+to\s+|don'?t\s+forget\s+to\s+|make\s+sure\s+to\s+|(?:to-?do|task)s?\s*[:\-]\s*)/i;

/**
 * Sentence enders, semicolons and joining words that separate two tasks.
 *
 * A one-word connector ("then", "also", "next", "finally") needs a comma in
 * front, or a sentence end, so that ordinary words such as "next week" or
 * "the client also asked" stay inside one to-do.
 */
const PIECE_BREAK =
  /(?<=[.!?])\s+|\s*;\s*|\s+(?:and\s+then|and\s+also|after\s+that)\s+|\s*,\s*(?:then|also|next|finally)\s+/i;

function stripMarkers(value: string): string {
  let text = value.trim();
  // A line can carry a bullet and then a number, so peel the marker more than once.
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(LEADING_MARKER, "").trim();
    if (next === text) break;
    text = next;
  }
  return text;
}

function cleanPiece(value: string): string {
  let text = stripMarkers(value);
  // Filler can repeat ("please remember to …"), so remove it until it stops changing.
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(LEADING_FILLER, "").trim();
    if (next === text) break;
    text = next;
  }
  text = stripMarkers(text);
  // Drop a leftover joining word left by a comma split.
  text = text.replace(/^(?:and|then|also|plus)\s+/i, "").trim();
  // Remove wrapping quotes and a trailing separator.
  text = text.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
  text = text.replace(/[.,;:!?]+$/g, "").trim();
  text = text.replace(/\s+/g, " ");
  if (text.length > MAX_TITLE_LENGTH) text = text.slice(0, MAX_TITLE_LENGTH).trim();
  if (text.length > 0) text = text[0].toUpperCase() + text.slice(1);
  return text;
}

function splitLine(line: string): string[] {
  return line
    .split(PIECE_BREAK)
    .map(piece => piece.trim())
    .filter(Boolean);
}

/** Split raw pasted text into cleaned, de-duplicated to-do titles. */
export function splitTodoText(raw: string): string[] {
  const text = String(raw ?? "").replace(/\r\n?/g, "\n").trim();
  if (!text) return [];

  const lines = text
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean);

  const pieces: string[] = [];

  if (lines.length > 1) {
    // A pasted list: each line is one or more items.
    for (const line of lines) pieces.push(...splitLine(stripMarkers(line)));
  } else {
    // A pasted paragraph: split on sentence enders and joining words first.
    const single = stripMarkers(lines[0].replace(/^(?:then|also|next|finally)\s*,\s*/i, ""));
    const sentencePieces = splitLine(single);
    if (sentencePieces.length > 1) {
      pieces.push(...sentencePieces);
    } else if ((single.match(/,/g) ?? []).length >= 2) {
      // "buy milk, call mom, finish the report" is a list written with commas.
      pieces.push(...single.split(/,/g));
    } else {
      pieces.push(single);
    }
  }

  const seen = new Set<string>();
  const titles: string[] = [];
  for (const piece of pieces) {
    const title = cleanPiece(piece);
    if (title.length < 2) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    titles.push(title);
    if (titles.length >= MAX_ITEMS) break;
  }
  return titles;
}
