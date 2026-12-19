import { describe, it, expect } from "vitest";
import { parseLinkCell, normalizeLinkUrl, buildLinkTargets, MAX_LINKS_PER_ITEM } from "../links";
import { planCsvColumns } from "../../services/csvColumns";

const BASE = "https://shop.test";

describe("parseLinkCell", () => {
  it("splits on newlines, commas and whitespace", () => {
    expect(parseLinkCell("https://a.test/x https://b.test/y\nhttps://c.test/z")).toEqual([
      "https://a.test/x",
      "https://b.test/y",
      "https://c.test/z",
    ]);
  });

  it("splits on commas and trims", () => {
    expect(parseLinkCell(" https://a.test/x , https://b.test/y ,https://c.test/z ")).toEqual([
      "https://a.test/x",
      "https://b.test/y",
      "https://c.test/z",
    ]);
  });

  it("keeps only http(s) URLs, drops other text", () => {
    expect(parseLinkCell("https://a.test/x mailto:a@b.test /relative/ not a url")).toEqual([
      "https://a.test/x",
    ]);
  });

  it("returns empty for null/empty", () => {
    expect(parseLinkCell(null)).toEqual([]);
    expect(parseLinkCell("")).toEqual([]);
  });

  it("supports multi-line quoted cells (newlines preserved as separators)", () => {
    expect(parseLinkCell("line1\nhttps://a.test/x\nline2\nhttps://b.test/y")).toEqual([
      "https://a.test/x",
      "https://b.test/y",
    ]);
  });
});

describe("normalizeLinkUrl", () => {
  it("lowercases host and strips query/hash", () => {
    expect(normalizeLinkUrl("https://SHOP.Test/Product/X/?utm=1#frag", BASE)).toBe(
      "https://shop.test/Product/X"
    );
  });

  it("normalizes trailing slash", () => {
    expect(normalizeLinkUrl("https://shop.test/foo/", BASE)).toBe("https://shop.test/foo");
    expect(normalizeLinkUrl("https://shop.test/foo/bar", BASE)).toBe("https://shop.test/foo/bar");
  });

  it("returns null for different host", () => {
    expect(normalizeLinkUrl("https://other.test/x", BASE)).toBeNull();
  });

  it("returns null for non-http schemes", () => {
    expect(normalizeLinkUrl("mailto:a@b.test", BASE)).toBeNull();
    expect(normalizeLinkUrl("javascript:alert(1)", BASE)).toBeNull();
  });

  it("returns null for invalid URL", () => {
    expect(normalizeLinkUrl("not a url", BASE)).toBeNull();
  });

  it("does not hardcode /product/ path", () => {
    expect(normalizeLinkUrl("https://shop.test/collection/shoes/", BASE)).toBe(
      "https://shop.test/collection/shoes"
    );
  });
});

describe("planCsvColumns", () => {
  it("fails with a clear message when no header and multiple columns and no explicit options", () => {
    const lines = [
      ["1", "https://a.test/x", "extra"],
      ["2", "https://b.test/y", "extra2"],
    ];
    const { plan, error } = planCsvColumns(lines, {
      urlCol: undefined,
      linksCols: [],
      header: true,
      headerExplicit: false,
    });
    expect(plan).toBeNull();
    expect(error).toContain("--url-col and --links-col explicitly");
  });

  it("accepts explicit columns with no header", () => {
    const lines = [
      ["1", "https://a.test/x"],
      ["2", "https://b.test/y"],
    ];
    const { plan, error } = planCsvColumns(lines, {
      urlCol: "1",
      linksCols: ["2"],
      header: false,
      headerExplicit: true,
    });
    expect(error).toBeNull();
    expect(plan?.identifierCol).toBe(0);
    expect(plan?.linksCols).toEqual([[1]]);
  });

  it("detects identifier column from header", () => {
    const lines = [["id", "url", "links"], ["1", "https://a.test/x", "https://b.test/y"]];
    const { plan, error } = planCsvColumns(lines, {
      urlCol: undefined,
      linksCols: ["links"],
      header: true,
      headerExplicit: false,
    });
    expect(error).toBeNull();
    expect(plan?.identifierCol).toBe(0);
    expect(plan?.linksCols).toEqual([[2]]);
  });
});

describe("buildLinkTargets", () => {
  it("dedupes and removes self links", () => {
    const itemUrl = "https://shop.test/self/";
    const { links, dropped } = buildLinkTargets(
      "https://shop.test/a/ https://SHOP.test/a/ https://shop.test/self/ https://other.test/x",
      BASE,
      itemUrl
    );
    expect(links).toEqual(["https://shop.test/a"]);
    expect(dropped).toBeGreaterThanOrEqual(2); // dup + self + other host
  });

  it("caps at MAX_LINKS_PER_ITEM and reports dropped", () => {
    const many = Array.from({ length: MAX_LINKS_PER_ITEM + 5 }, (_, i) => `https://shop.test/p${i}`).join(" ");
    const { links, dropped } = buildLinkTargets(many, BASE, null);
    expect(links).toHaveLength(MAX_LINKS_PER_ITEM);
    expect(dropped).toBe(5);
  });

  it("drops self link when itemUrl equals target", () => {
    const { links } = buildLinkTargets("https://shop.test/self/ https://shop.test/other/", BASE, "https://shop.test/self/");
    expect(links).toEqual(["https://shop.test/other"]);
  });

  it("returns empty for no valid links", () => {
    expect(buildLinkTargets("nothing here", BASE, null).links).toEqual([]);
  });
});
