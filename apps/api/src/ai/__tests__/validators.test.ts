import { describe, it, expect } from "vitest";
import { validateGeneration } from "../validators";
import type { AiGenerationOutput } from "@siteseo/shared";
import type { InternalLink, ProductSnapshotData } from "../types";

const baseOutput: AiGenerationOutput = {
  seoTitle: "Drools Kitten Food",
  metaDescription: "A short meta description for the product page.",
  primaryKeyword: "drools kitten food",
  secondaryKeywords: ["kitten food", "cat food"],
  longTailQueries: ["buy drools kitten food online"],
  descriptionHtml: "<p>Great <strong>food</strong> for kittens.</p>",
  shortDescriptionHtml: "<p>Short desc.</p>",
  imageAlt: "Kitten food image",
  faqs: [{ question: "Is it good?", answer: "Yes." }],
  qa: {
    category: "food",
    searchIntent: "transactional",
    sourcesUsed: [],
    linksUsed: [],
    linksExcluded: [],
    unverified: [],
    needsHumanReview: [],
  },
};

const baseProduct: ProductSnapshotData = {
  externalId: "1001",
  name: "Drools Kitten Food",
  brand: "Drools",
  categories: ["Cat Food"],
  attributes: [],
  descriptionHtml: "Drools Kitten Food is great.",
  shortDescription: "Great food.",
  seo: { title: "Old", description: "Old", focusKeyword: "drools kitten food" },
};

const baseLinks: InternalLink[] = [{ url: "https://example.com/related", title: "Related" }];

describe("validateGeneration", () => {
  it("passes for a clean, valid output", () => {
    const result = validateGeneration({ output: baseOutput, links: baseLinks, product: baseProduct });
    expect(result.passed).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("fails when seoTitle is too long", () => {
    const output: AiGenerationOutput = { ...baseOutput, seoTitle: "A".repeat(61) };
    const result = validateGeneration({ output, links: [], product: baseProduct });
    expect(result.passed).toBe(false);
    expect(result.errors.some((e) => e.includes("seoTitle exceeds 60"))).toBe(true);
  });

  it("fails when metaDescription is too long", () => {
    const output: AiGenerationOutput = { ...baseOutput, metaDescription: "A".repeat(156) };
    const result = validateGeneration({ output, links: [], product: baseProduct });
    expect(result.passed).toBe(false);
    expect(result.errors.some((e) => e.includes("metaDescription exceeds 155"))).toBe(true);
  });

  it("fails when primaryKeyword missing from seoTitle", () => {
    const output: AiGenerationOutput = { ...baseOutput, seoTitle: "Unrelated Title" };
    const result = validateGeneration({ output, links: [], product: baseProduct });
    expect(result.passed).toBe(false);
    expect(result.errors.some((e) => e.includes("primaryKeyword must appear in seoTitle"))).toBe(true);
  });

  it("fails when disallowed HTML tag used", () => {
    const output: AiGenerationOutput = { ...baseOutput, descriptionHtml: "<h1>Bad Heading</h1>" };
    const result = validateGeneration({ output, links: [], product: baseProduct });
    expect(result.passed).toBe(false);
    expect(result.errors.some((e) => e.includes("H1 heading not allowed"))).toBe(true);
  });

  it("fails when script tag present", () => {
    const output: AiGenerationOutput = { ...baseOutput, descriptionHtml: "<p>hi</p><script>alert(1)</script>" };
    const result = validateGeneration({ output, links: [], product: baseProduct });
    expect(result.passed).toBe(false);
    expect(result.errors.some((e) => e.includes("Script tags not allowed"))).toBe(true);
  });

  it("fails when link not in allowlist", () => {
    const output: AiGenerationOutput = {
      ...baseOutput,
      descriptionHtml: '<a href="https://evil.com">evil</a>',
    };
    const result = validateGeneration({ output, links: baseLinks, product: baseProduct });
    expect(result.passed).toBe(false);
    expect(result.errors.some((e) => e.includes("Link not in supplied list"))).toBe(true);
  });

  it("warns on risky claim patterns", () => {
    const output: AiGenerationOutput = { ...baseOutput, descriptionHtml: "<p>This cures everything.</p>" };
    const result = validateGeneration({ output, links: [], product: baseProduct });
    expect(result.passed).toBe(true);
    expect(result.warnings.some((e) => e.includes("Risky claim pattern matched"))).toBe(true);
  });

  it("warns when number/measure not present in input", () => {
    const output: AiGenerationOutput = { ...baseOutput, descriptionHtml: "<p>Contains 500g of fish.</p>" };
    const result = validateGeneration({ output, links: [], product: baseProduct });
    expect(result.passed).toBe(true);
    expect(result.warnings.some((e) => e.includes("not present in input"))).toBe(true);
  });
});
