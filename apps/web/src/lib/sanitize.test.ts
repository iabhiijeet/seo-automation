import { describe, it, expect } from "vitest";
import { sanitizeHtml, stripHtml, CONTENT_LIMITS } from "./sanitize";

describe("sanitizeHtml", () => {
  it("keeps allowed tags and drops scripts", () => {
    const out = sanitizeHtml('<p>hello <strong>world</strong></p><script>alert(1)</script>');
    expect(out).toContain("<p>");
    expect(out).toContain("<strong>");
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("alert");
  });

  it("forces links to _blank with nofollow rel and drops javascript href", () => {
    const out = sanitizeHtml('<a href="https://example.com" target="_self" rel="nofollow">link</a><a href="javascript:alert(1)">x</a>');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
    expect(out).toContain("https://example.com");
    expect(out).not.toContain("javascript:");
  });

  it("escapes text content", () => {
    expect(sanitizeHtml("<p>a < b & c</p>")).toContain("a &lt; b &amp; c");
  });

  it("keeps table structure", () => {
    const out = sanitizeHtml("<table><thead><tr><th>h</th></tr></thead><tbody><tr><td>c</td></tr></tbody></table>");
    expect(out).toContain("<table>");
    expect(out).toContain("<th>");
    expect(out).toContain("<td>");
  });

  it("handles empty input", () => {
    expect(sanitizeHtml("")).toBe("");
    expect(sanitizeHtml("")).toBe("");
  });
});

describe("stripHtml", () => {
  it("returns text content", () => {
    expect(stripHtml("<p>hello <strong>world</strong></p>")).toBe("hello world");
  });
});

describe("CONTENT_LIMITS", () => {
  it("has title 60 and meta 155", () => {
    expect(CONTENT_LIMITS.seoTitle).toBe(60);
    expect(CONTENT_LIMITS.metaDescription).toBe(155);
  });
});
