import { describe, expect, it } from "vitest";
import { decodeEntities, parseFeed, plainText, splitAnalysis, type FeedSource } from "./newsFeed";

const SOURCE: FeedSource = { key: "test", label: "Test Wire", region: "Worldwide", url: "https://example.com/feed" };

const RSS = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Test</title>
  <item>
    <title>Model ships with &amp; new pricing</title>
    <link>https://example.com/a</link>
    <guid isPermaLink="false">post-1</guid>
    <pubDate>Mon, 08 Dec 2026 09:30:00 +0000</pubDate>
    <description><![CDATA[<p>First <b>paragraph</b> here.</p>]]></description>
  </item>
  <item>
    <title>No link here</title>
    <pubDate>Tue, 09 Dec 2026 09:30:00 +0000</pubDate>
  </item>
</channel></rss>`;

const ATOM = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>Regulators open an inquiry</title>
    <link rel="alternate" href="https://example.com/atom-1" />
    <id>urn:atom:1</id>
    <updated>2026-12-07T11:00:00Z</updated>
    <summary>Short summary.</summary>
  </entry>
</feed>`;

describe("decodeEntities", () => {
  it("restores named and numeric entities", () => {
    expect(decodeEntities("A &amp; B &#39;c&#39; &#x2014; d")).toBe("A & B 'c' — d");
  });

  it("leaves unknown entities alone", () => {
    expect(decodeEntities("a &unknown; b")).toBe("a &unknown; b");
  });
});

describe("plainText", () => {
  it("unwraps CDATA and strips markup", () => {
    expect(plainText("<![CDATA[<p>Hello <b>there</b></p>]]>")).toBe("Hello there");
  });
});

describe("parseFeed", () => {
  it("reads RSS items and skips ones without an address", () => {
    const items = parseFeed(RSS, SOURCE);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Model ships with & new pricing");
    expect(items[0].url).toBe("https://example.com/a");
    expect(items[0].excerpt).toBe("First paragraph here.");
    expect(items[0].sourceLabel).toBe("Test Wire");
    expect(items[0].publishedAt.toISOString()).toBe("2026-12-08T09:30:00.000Z");
  });

  it("reads Atom entries, preferring the alternate link", () => {
    const items = parseFeed(ATOM, SOURCE);
    expect(items).toHaveLength(1);
    expect(items[0].url).toBe("https://example.com/atom-1");
    expect(items[0].publishedAt.toISOString()).toBe("2026-12-07T11:00:00.000Z");
  });

  it("gives the same story the same guid on every read", () => {
    expect(parseFeed(RSS, SOURCE)[0].guid).toBe(parseFeed(RSS, SOURCE)[0].guid);
  });

  it("respects the per-feed limit", () => {
    expect(parseFeed(RSS, SOURCE, 0)).toHaveLength(0);
  });
});

describe("splitAnalysis", () => {
  it("splits the two labelled paragraphs", () => {
    const result = splitAnalysis("EXPLANATION: Something happened.\n\nIMPACT: It may change pricing.");
    expect(result.explanation).toBe("Something happened.");
    expect(result.impact).toBe("It may change pricing.");
  });

  it("strips markdown the model added", () => {
    const result = splitAnalysis("**EXPLANATION:** A thing.\n\n**IMPACT:** A consequence.");
    expect(result.explanation).toBe("A thing.");
    expect(result.impact).toBe("A consequence.");
  });

  it("keeps unlabelled text rather than losing it", () => {
    const result = splitAnalysis("Just one plain paragraph.");
    expect(result.explanation).toBe("Just one plain paragraph.");
    expect(result.impact).toBe("");
  });
});
