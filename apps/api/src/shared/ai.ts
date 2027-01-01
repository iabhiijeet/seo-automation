import { z } from "zod";

/**
 * Single source of truth for AI generation output.
 * Every field carries a description with its type, limits, meaning and whether
 * it may be empty; JSON Schema and the prompt example are generated from this
 * schema by ai/schemaContract.ts.
 */
const faqSchema = z.strictObject({
  question: z.string().min(1, "question is required").describe("string (required, non-empty): a real customer FAQ question"),
  answer: z.string().min(1, "answer is required").describe("string (required, non-empty): a grounded answer using only supplied product data"),
});

export const linkExcludedSchema = z.strictObject({
  url: z.string().url("linksExcluded url must be a valid URL").describe("string (required, valid URL): an excluded internal-link URL"),
  reason: z.string().min(1, "reason is required").describe("string (required, non-empty): why that link was not used"),
});

export const qaSchema = z.strictObject({
  category: z.string().min(1, "category is required").describe("string (required, non-empty): classified product category"),
  searchIntent: z.string().min(1, "searchIntent is required").describe("string (required, non-empty): primary search intent (e.g. transactional)"),
  sourcesUsed: z.array(z.string().url()).default([]).describe("array of URL strings; may be empty [] — sources consulted from supplied product data"),
  linksUsed: z.array(z.string().url()).default([]).describe("array of URL strings; may be empty [] — exact supplied internal-link URLs used in the HTML"),
  linksExcluded: z.array(linkExcludedSchema).default([]).describe("array of { url: string (valid URL), reason: string (non-empty) }; may be empty [] — supplied links not used, with reasons"),
  unverified: z.array(z.string()).default([]).describe("array of strings; may be empty [] — facts or numbers that could not be verified from the input"),
  needsHumanReview: z.array(z.string()).default([]).describe("array of strings; may be empty [] — reasons a human must review the content"),
});

export const aiGenerationOutputSchema = z.strictObject({
  seoTitle: z.string().max(60, "seoTitle must be at most 60 characters").describe("string (required, max 60 characters; may be empty only if no product name is available): SEO title containing primaryKeyword exactly once"),
  metaDescription: z.string().max(155, "metaDescription must be at most 155 characters").describe("string (required, max 155 characters; may be empty): search snippet summarizing the product"),
  primaryKeyword: z.string().min(1, "primaryKeyword is required").describe("string (required, non-empty): main keyword, must appear exactly once in seoTitle"),
  secondaryKeywords: z.array(z.string().min(1)).default([]).describe("array of non-empty strings; may be empty [] — related keywords"),
  longTailQueries: z.array(z.string().min(1)).default([]).describe("array of non-empty strings; may be empty [] — long-tail search queries"),
  descriptionHtml: z.string().optional().describe("string (optional; may be empty): main product description as HTML using p/h2/h3/ul/ol/li/table/strong/em/a/br only, never h1"),
  shortDescriptionHtml: z.string().optional().describe("string (optional; may be empty): short product description as HTML using the same allowed tags, never h1"),
  imageAlt: z.string().min(1, "imageAlt must be ONE string for the MAIN image").optional().describe("ONE string (optional; may be omitted) for the MAIN image alt text — NOT an array"),
  faqs: z.array(faqSchema).default([]).describe("array of { question: string (non-empty), answer: string (non-empty) }; may be empty [] — customer FAQs"),
  qa: qaSchema.default({
    category: "",
    searchIntent: "",
    sourcesUsed: [],
    linksUsed: [],
    linksExcluded: [],
    unverified: [],
    needsHumanReview: [],
  }).describe("object (required): quality-assurance report; its array fields may all be empty []"),
});

export type AiGenerationOutput = z.infer<typeof aiGenerationOutputSchema>;

export function validateAiGenerationOutput(output: unknown): AiGenerationOutput {
  return aiGenerationOutputSchema.parse(output);
}
