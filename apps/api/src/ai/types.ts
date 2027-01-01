import type { AiGenerationOutput } from "../shared";

export type GenerationStatus = "QUEUED" | "RUNNING" | "NEEDS_REVIEW" | "FAILED";

export interface SiteAIConfig {
  language?: string | null;
  tone?: string | null;
  currency?: string | null;
  storeName?: string | null;
  brandVoice?: string | null;
}

export interface ProductSnapshotData {
  name?: string | null;
  brand?: string | null;
  categories?: string[];
  attributes?: Array<{ name: string; values: string[] }>;
  variants?: Array<Record<string, unknown>>;
  descriptionHtml?: string | null;
  shortDescription?: string | null;
  seo?: { title: string; description: string; focusKeyword: string };
  images?: Array<{ ref: string; url: string; alt: string; position: number }>;
  sku?: string | null;
  externalId: string;
}

export interface InternalLink {
  url: string;
  title?: string | null;
}

export interface BuildInputResult {
  system: string;
  user: string;
  links: InternalLink[];
  product: ProductSnapshotData;
}

export interface GenerationResult {
  output: AiGenerationOutput;
  usage: { inputTokens: number; outputTokens: number };
  model: string;
  provider: string;
  latencyMs: number;
  validatorResult: {
    passed: boolean;
    errors: string[];
    warnings: string[];
    qa: AiGenerationOutput["qa"];
  };
  costEstimate: number | null;
  generatedContentId: string;
}

export interface DryRunResult {
  system: string;
  user: string;
  links: InternalLink[];
  schema: AiGenerationOutput;
}
