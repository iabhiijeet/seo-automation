import { z } from "zod";

const faqSchema = z.object({
  question: z.string().min(1, "question is required"),
  answer: z.string().min(1, "answer is required"),
});

export const linkExcludedSchema = z.object({
  url: z.string().url("linksExcluded url must be a valid URL"),
  reason: z.string().min(1, "reason is required"),
});

export const qaSchema = z.object({
  category: z.string().min(1, "category is required"),
  searchIntent: z.string().min(1, "searchIntent is required"),
  sourcesUsed: z.array(z.string().url()).default([]),
  linksUsed: z.array(z.string().url()).default([]),
  linksExcluded: z.array(linkExcludedSchema).default([]),
  unverified: z.array(z.string()).default([]),
  needsHumanReview: z.array(z.string()).default([]),
});

export const aiGenerationOutputSchema = z.object({
  seoTitle: z.string().max(60, "seoTitle must be at most 60 characters"),
  metaDescription: z.string().max(155, "metaDescription must be at most 155 characters"),
  primaryKeyword: z.string().min(1, "primaryKeyword is required"),
  secondaryKeywords: z.array(z.string().min(1)).default([]),
  longTailQueries: z.array(z.string().min(1)).default([]),
  descriptionHtml: z.string().optional(),
  shortDescriptionHtml: z.string().optional(),
  imageAlt: z
    .union([
      z.string().min(1),
      z.array(z.object({ ref: z.string().min(1), alt: z.string().min(1) })),
    ])
    .optional(),
  faqs: z.array(faqSchema).default([]),
  qa: qaSchema.default({
    category: "",
    searchIntent: "",
    sourcesUsed: [],
    linksUsed: [],
    linksExcluded: [],
    unverified: [],
    needsHumanReview: [],
  }),
});

export type AiGenerationOutput = z.infer<typeof aiGenerationOutputSchema>;

export function validateAiGenerationOutput(output: unknown): AiGenerationOutput {
  return aiGenerationOutputSchema.parse(output);
}
