import { describe, expect, it } from "vitest";
import { base64Bytes, parseVideoLink } from "./research";
import { defaultAccess, effectiveAccess, has, readOverrides, withOverride } from "./access";

describe("research video links", () => {
  it("recognises the YouTube forms staff paste", () => {
    const watch = parseVideoLink("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s");
    expect(watch?.provider).toBe("youtube");
    expect(watch?.embedUrl).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(watch?.thumbnailUrl).toContain("dQw4w9WgXcQ");

    expect(parseVideoLink("https://youtu.be/dQw4w9WgXcQ?si=abc")?.embedUrl).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(parseVideoLink("https://www.youtube.com/shorts/dQw4w9WgXcQ")?.provider).toBe("youtube");
    expect(parseVideoLink("https://m.youtube.com/watch?v=dQw4w9WgXcQ")?.provider).toBe("youtube");
    expect(parseVideoLink("https://www.youtube.com/watch?v=too-short")?.provider).toBe("web");
  });

  it("recognises TikTok, Vimeo, Instagram and Facebook", () => {
    const tiktok = parseVideoLink("https://www.tiktok.com/@studio/video/7234567890123456789");
    expect(tiktok?.provider).toBe("tiktok");
    expect(tiktok?.embedUrl).toBe("https://www.tiktok.com/embed/v2/7234567890123456789");

    expect(parseVideoLink("https://vm.tiktok.com/ZMabcdef/")?.provider).toBe("tiktok");
    expect(parseVideoLink("https://vimeo.com/76979871")?.embedUrl).toBe("https://player.vimeo.com/video/76979871");
    expect(parseVideoLink("https://www.instagram.com/reel/Cxyz123/")?.embedUrl).toBe("https://www.instagram.com/reel/Cxyz123/embed");
    expect(parseVideoLink("https://www.facebook.com/watch/?v=1234567890")?.provider).toBe("facebook");
  });

  it("keeps a direct video file playable and other links as plain web links", () => {
    const file = parseVideoLink("https://cdn.example.com/clip.mp4?token=1");
    expect(file?.provider).toBe("file");
    expect(file?.embedUrl).toBe("https://cdn.example.com/clip.mp4?token=1");

    const article = parseVideoLink("https://example.com/blog/ai-pricing");
    expect(article?.provider).toBe("web");
    expect(article?.embedUrl).toBeNull();
  });

  it("rejects addresses that are not web links", () => {
    expect(parseVideoLink("javascript:alert(1)")).toBeNull();
    expect(parseVideoLink("not a link")).toBeNull();
    expect(parseVideoLink("")).toBeNull();
  });

  it("measures base64 payloads for the upload caps", () => {
    const raw = Buffer.alloc(1500, 7).toString("base64");
    expect(base64Bytes(raw)).toBe(1500);
    expect(base64Bytes(`data:image/jpeg;base64,${raw}`)).toBe(1500);
    expect(base64Bytes("")).toBe(0);
  });
});

describe("module access", () => {
  it("gives an owner every module and a staff member the working set only", () => {
    expect(Object.values(defaultAccess("owner")).every(Boolean)).toBe(true);
    const staff = defaultAccess("staff");
    expect(has(staff, "people")).toBe(true);
    expect(has(staff, "research")).toBe(true);
    expect(has(staff, "finance")).toBe(false);
    expect(has(staff, "team")).toBe(false);
  });

  it("applies a granted or revoked module on top of the role defaults", () => {
    const granted = effectiveAccess("staff", { finance: true });
    expect(has(granted, "finance")).toBe(true);
    expect(has(granted, "crm")).toBe(false);

    const revoked = effectiveAccess("finance", { finance: false });
    expect(has(revoked, "finance")).toBe(false);
    expect(has(revoked, "crm")).toBe(true);
  });

  it("ignores unknown keys and non-boolean values, and never narrows an owner", () => {
    const junk = effectiveAccess("staff", { finance: "yes", superuser: true, team: 1 });
    expect(has(junk, "finance")).toBe(false);
    expect(Object.keys(junk)).not.toContain("superuser");

    const owner = effectiveAccess("owner", { team: false, finance: false });
    expect(Object.values(owner).every(Boolean)).toBe(true);
  });

  it("reads overrides stored as text, as MariaDB does", () => {
    const text = '{"research":false,"finance":true}';
    expect(readOverrides(text)).toEqual({ research: false, finance: true });
    const staff = effectiveAccess("staff", text);
    expect(has(staff, "research")).toBe(false);
    expect(has(staff, "finance")).toBe(true);
    expect(withOverride(text, "research", true)).toEqual({ research: true, finance: true });
    expect(readOverrides("not json")).toBeNull();
  });

  it("merges a single toggle into a stored override row", () => {
    const first = withOverride(null, "finance", true);
    expect(first).toEqual({ finance: true });
    const second = withOverride(first, "crm", true);
    expect(second).toEqual({ finance: true, crm: true });
    const cleaned = withOverride({ ...second, bogus: true }, "finance", false);
    expect(cleaned).toEqual({ finance: false, crm: true });
  });
});
