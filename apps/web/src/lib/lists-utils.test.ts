import { describe, it, expect } from "vitest";
import { buildPreview, parseCsvText, DEFAULT_BATCH_SIZES, DEFAULT_CLEANING_RULES, CLEANING_RULE_LABELS } from "./lists-utils";

describe("sheet preview detection", () => {
  it("detects a header when the first cell is not a URL", () => {
    const csv = "url,num,ts,links\nhttps://example.com/product/a,1,2026,https://example.com/product/b\n";
    const p = buildPreview(csv, "example.com");
    expect(p.header).toBe(true);
    expect(p.headers?.[0]).toBe("url");
    expect(p.rows).toHaveLength(1);
    expect(p.urlCol).toBe(0);
    expect(p.linkCols).toEqual([3]);
  });

  it("detects no header when the first cell is a URL", () => {
    const csv = "https://example.com/product/a,1,2026,https://example.com/product/b\n";
    const p = buildPreview(csv, "example.com");
    expect(p.header).toBe(false);
    expect(p.headers).toBeNull();
    expect(p.rows).toHaveLength(1);
    expect(p.urlCol).toBe(0);
  });

  it("handles BOM, CRLF, quoted commas and multi-line cells", () => {
    const csv = '\uFEFFurl,links\r\n"https://example.com/product/a","https://example.com/x\r\nhttps://example.com/y"\r\n';
    const rows = parseCsvText(csv);
    expect(rows[0][0]).toBe("url");
    expect(rows[1][1]).toContain("https://example.com/x");
    const p = buildPreview(csv, "example.com");
    expect(p.rows[0][0]).toBe("https://example.com/product/a");
    expect(p.linkCols).toEqual([1]);
  });

  it("merges several link columns", () => {
    const csv = "url,l1,l2\nhttps://example.com/a,https://example.com/b,https://example.com/c\n";
    const p = buildPreview(csv, "example.com");
    expect(p.linkCols).toEqual([1, 2]);
  });

  it("exposes default batch sizes and cleaning rules for the dialog", () => {
    expect(DEFAULT_BATCH_SIZES).toEqual({ pilot: 10, small: 50, medium: 200, large: 500 });
    expect(DEFAULT_CLEANING_RULES.excludeSelf).toBe(true);
    expect(CLEANING_RULE_LABELS.length).toBeGreaterThan(5);
  });
});
