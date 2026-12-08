import { createHash } from "node:crypto";

/**
 * AI news intake.
 *
 * The world's AI coverage is read straight from publishiing newsrooms' own RSS and
 * Atom feeds and parsed here, without a feed library: one small parser keeps the
 * bundle (and the cold start) the size it already is, and these feeds only ever use
 * a handful of tags. Everything in this file is pure, so the shapes are tested.
 */

export type FeedSource = {
  key: string;
  label: string;
  region: string;
  url: string;
};

/**
 * Feeds that between them cover the labs, the trade press and general world news.
 * VentureBeat answers 429 to automated readers, so it is deliberately absent.
 */
export const NEWS_SOURCES: readonly FeedSource[] = [
  {
    key: "techcrunch",
    label: "TechCrunch",
    region: "United States",
    url: "https://techcrunch.com/category/artificial-intelligence/feed/",
  },
  {
    key: "theverge",
    label: "The Verge",
    region: "United States",
    url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
  },
  {
    key: "mittr",
    label: "MIT Technology Review",
    region: "United States",
    url: "https://www.technologyreview.com/topic/artificial-intelligence/feed",
  },
  {
    key: "arstechnica",
    label: "Ars Technica",
    region: "United States",
    url: "https://feeds.arstechnica.com/arstechnica/technology-lab",
  },
  {
    key: "bbc",
    label: "BBC News",
    region: "United Kingdom",
    url: "https://feeds.bbci.co.uk/news/technology/rss.xml",
  },
  {
    key: "googlenews",
    label: "Google News · AI worldwide",
    region: "Worldwide",
    url: "https://news.google.com/rss/search?q=%22artificial+intelligence%22&hl=en-US&gl=US&ceid=US:en",
  },
  {
    key: "openai",
    label: "OpenAI",
    region: "Worldwide",
    url: "https://openai.com/news/rss.xml",
  },
  {
    key: "deepmind",
    label: "Google DeepMind",
    region: "United Kingdom",
    url: "https://deepmind.google/blog/rss.xml",
  },
];

export type ParsedNewsItem = {
  /** Stable hash of the story's own identifier, so a replayed feed cannot duplicate it. */
  guid: string;
  source: string;
  sourceLabel: string;
  region: string;
  title: string;
  url: string;
  excerpt: string;
  publishedAt: Date;
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
};

/** Turns `&amp;`, `&#39;` and `&#x2014;` back into characters. */
export function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, code: string) => {
    if (code.startsWith("#")) {
      const hex = code[1]?.toLowerCase() === "x";
      const point = Number.parseInt(hex ? code.slice(2) : code.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(point) || point <= 0 || point > 0x10ffff) return whole;
      return String.fromCodePoint(point);
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** Feed bodies arrive as HTML inside CDATA; this leaves readable prose. */
export function plainText(value: string): string {
  const withoutCdata = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return decodeEntities(withoutCdata.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block: string, names: readonly string[]): string | null {
  for (const name of names) {
    const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block);
    if (match?.[1]) return match[1];
  }
  return null;
}

/** Atom carries its address in an attribute, usually on the `alternate` link. */
function atomLink(block: string): string | null {
  const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)].map(match => match[1] ?? "");
  const chosen =
    links.find(attrs => /rel=["']alternate["']/i.test(attrs)) ??
    links.find(attrs => !/rel=/i.test(attrs)) ??
    links[0];
  if (!chosen) return null;
  const href = /href=["']([^"']+)["']/i.exec(chosen)?.[1];
  return href ? decodeEntities(href) : null;
}

/**
 * Reads one feed document. Items without a usable title or address are dropped, and
 * an unparseable date falls back to "now" so the story still surfaces.
 */
export function parseFeed(xml: string, source: FeedSource, limit = 24): ParsedNewsItem[] {
  const blocks = [...xml.matchAll(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi)].map(match => match[0]);
  const items: ParsedNewsItem[] = [];

  for (const block of blocks) {
    if (items.length >= limit) break;
    const isEntry = /^<entry\b/i.test(block.trim());
    const rawTitle = tag(block, ["title"]);
    const title = rawTitle ? plainText(rawTitle).slice(0, 480) : "";
    if (!title) continue;

    const inline = tag(block, ["link"]);
    const link = (isEntry ? atomLink(block) : null) ?? (inline ? plainText(inline) : "");
    const url = /^https?:\/\//i.test(link) ? link.slice(0, 1000) : "";
    if (!url) continue;

    const identity = tag(block, ["guid", "id", "dc:identifier"]);
    const published = tag(block, ["pubDate", "published", "updated", "dc:date", "date"]);
    const at = published ? new Date(plainText(published)) : new Date(Number.NaN);
    const excerpt = plainText(tag(block, ["description", "summary", "content:encoded", "content"]) ?? "").slice(0, 700);

    items.push({
      guid: createHash("sha256").update(`${source.key}|${identity ? plainText(identity) : url}`).digest("hex").slice(0, 48),
      source: source.key,
      sourceLabel: source.label,
      region: source.region,
      title,
      url,
      excerpt,
      publishedAt: Number.isNaN(at.getTime()) ? new Date() : at,
    });
  }

  return items;
}

/** One feed, fetched the way a reader would. A feed that fails simply contributes nothing. */
export async function fetchSourceFeed(source: FeedSource, limit = 24, timeoutMs = 7000): Promise<ParsedNewsItem[]> {
  const response = await fetch(source.url, {
    headers: {
      accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      "user-agent": "AgentPlusNews/1.0 (+https://agentplussystem.vercel.app)",
    },
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`${source.label} answered ${response.status}`);
  const xml = (await response.text()).slice(0, 900_000);
  return parseFeed(xml, source, limit);
}

export type SplitAnalysis = { explanation: string; impact: string };

/**
 * The model is asked for two labelled paragraphs. Models sometimes add markdown, so
 * the labels are matched loosely and anything unlabelled is kept as the explanation
 * rather than thrown away.
 */
export function splitAnalysis(raw: string): SplitAnalysis {
  const text = raw.replace(/\r/g, "").replace(/\*\*/g, "").replace(/^#+\s*/gm, "").trim();
  const explanationAt = text.search(/explanation\s*:/i);
  const impactAt = text.search(/impact\s*:/i);

  if (explanationAt === -1 && impactAt === -1) {
    return { explanation: text.slice(0, 1800), impact: "" };
  }

  const explanation =
    explanationAt === -1
      ? text.slice(0, impactAt === -1 ? text.length : impactAt).trim()
      : text
          .slice(explanationAt, impactAt > explanationAt ? impactAt : text.length)
          .replace(/^explanation\s*:/i, "")
          .trim();

  const impact = impactAt === -1 ? "" : text.slice(impactAt).replace(/^impact\s*:/i, "").trim();

  return { explanation: explanation.slice(0, 1800), impact: impact.slice(0, 1800) };
}
