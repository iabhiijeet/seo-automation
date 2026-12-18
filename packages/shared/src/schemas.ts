import { z } from "zod";

export const itemPatchSchema = z.object({
  descriptionHtml: z.string().optional(),
  shortDescription: z.string().optional(),
  seoTitle: z.string().optional(),
  seoDescription: z.string().optional(),
  imageAlt: z.string().optional(),
});

export type ItemPatchInput = z.infer<typeof itemPatchSchema>;

export function validateItemPatch(patch: unknown): ItemPatchInput {
  return itemPatchSchema.parse(patch);
}
