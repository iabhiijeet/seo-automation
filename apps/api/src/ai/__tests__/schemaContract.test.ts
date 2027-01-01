import { describe, it, expect } from "vitest";
import { aiGenerationOutputSchema } from "../../shared/ai";
import { buildInput } from "../inputBuilder";
import {
  aiGenerationOutputExample,
  aiGenerationOutputJsonSchema,
  formatSchemaContract,
  zodToJsonSchema,
} from "../schemaContract";
import type { NormalizedItem } from "../../shared";

const item: NormalizedItem = {
  externalId: "1001",
  contentType: "product",
  title: "Sample Puppy Food",
  slug: "sample-puppy-food",
  url: "https://example.com/p/1001",
  descriptionHtml: "<p>Grounded description.</p>",
  shortDescription: "Short.",
  category: ["Dog Food"],
  brand: "Example",
  sku: "SKU-1",
  attributes: [],
  images: [{ ref: "img1", url: "https://example.com/img.png", alt: "", position: 1 }],
  seo: { title: "Old", description: "Old", focusKeyword: "puppy food" },
  extra: {},
};

describe("Generation schema contract", () => {
  it("derives a strict JSON Schema from the zod schema with all keys, limits and item types", () => {
    const schema = aiGenerationOutputJsonSchema;
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(Object.keys(schema.properties));

    expect(schema.properties.seoTitle.maxLength).toBe(60);
    expect(schema.properties.metaDescription.maxLength).toBe(155);
    expect(schema.properties.imageAlt.type).toBe("string");
    expect(schema.properties.imageAlt.description).toMatch(/ONE string.*MAIN image.*NOT an array/i);

    // Every array field and the type of its items is explicit.
    const arrays = Object.entries(schema.properties).filter(([, p]) => p.type === "array");
    expect(arrays.map(([k]) => k).sort()).toEqual([
      "faqs", "longTailQueries", "secondaryKeywords",
    ]);
    for (const [, p] of arrays) expect(p.items?.type).toBeDefined();

    const qa = schema.properties.qa;
    expect(qa.type).toBe("object");
    expect(qa.required).toEqual(Object.keys(qa.properties!));
    expect(qa.properties!.sourcesUsed.type).toBe("array");
    expect(qa.properties!.linksExcluded.type).toBe("array");
    expect(qa.properties!.linksExcluded.items?.properties?.reason.type).toBe("string");
    expect(qa.properties!.needsHumanReview.items?.type).toBe("string");
    expect(zodToJsonSchema(aiGenerationOutputSchema)).toEqual(schema);
  });

  it("derives a concrete example object that passes the zod schema", () => {
    expect(aiGenerationOutputExample.imageAlt).toBeTypeOf("string");
    expect(() => aiGenerationOutputSchema.parse(aiGenerationOutputExample)).not.toThrow();
    expect(aiGenerationOutputExample.qa).toBeDefined();
  });

  it("puts the exact-keys instruction, JSON Schema and example into the prompt while keeping safety rules", () => {
    const { system } = buildInput(item, { storeName: "example.com" }, []);
    expect(system).toContain("AI prompt version: 2");
    expect(system).toContain("Return ONLY a JSON object with exactly these keys");
    expect(system).toContain(JSON.stringify(aiGenerationOutputJsonSchema, null, 2));
    expect(system).toContain(JSON.stringify(aiGenerationOutputExample, null, 2));
    expect(system).toContain("Array fields (and their item types):");
    expect(system).toContain("Fields that may be empty:");
    expect(system).toContain("imageAlt is ONE string for the MAIN image (not an array).");
    // Safety rules unchanged.
    expect(system).toContain("Never invent ingredients, specifications, benefits, certifications, dosage, or medical claims.");
    expect(system).toContain("Use H2/H3 headings only. Never emit an H1 (the theme renders it).");
    expect(formatSchemaContract()).toContain("seoTitle:");
  });
});
