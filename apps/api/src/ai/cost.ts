/**
 * Cost table: USD per 1K tokens (input and output) by provider/model.
 * Used to estimate generation cost. Prices are indicative and should be refreshed
 * against the provider's pricing page; the value is stored on GeneratedContent.issues.
 */

export interface CostTier {
  provider: string;
  model: string;
  inputPer1k: number;
  outputPer1k: number;
}

// Fallback tiers for unknown providers/models.
const FALLBACK: CostTier = { provider: "*", model: "*", inputPer1k: 0.0, outputPer1k: 0.0 };

const COST_TABLE: CostTier[] = [
  { provider: "openai", model: "gpt-4o", inputPer1k: 0.0025, outputPer1k: 0.01 },
  { provider: "openai", model: "gpt-4o-mini", inputPer1k: 0.00015, outputPer1k: 0.0006 },
  { provider: "openai", model: "gpt-4o-mini-2024-07-18", inputPer1k: 0.00015, outputPer1k: 0.0006 },
  { provider: "anthropic", model: "claude-3-5-sonnet", inputPer1k: 0.003, outputPer1k: 0.015 },
  { provider: "anthropic", model: "claude-3-5-haiku", inputPer1k: 0.001, outputPer1k: 0.005 },
  { provider: "google", model: "gemini-1.5-pro", inputPer1k: 0.00125, outputPer1k: 0.005 },
  { provider: "google", model: "gemini-1.5-flash", inputPer1k: 0.000075, outputPer1k: 0.0003 },
  { provider: "mock", model: "*", inputPer1k: 0, outputPer1k: 0 },
];

export function getCostTier(provider: string, model: string): CostTier {
  const exact = COST_TABLE.find(
    (t) => t.provider === provider && (t.model === model || t.model === "*")
  );
  if (exact) return exact;
  return FALLBACK;
}

/** False when the price table has no entry for this provider/model. */
export function hasPriceTier(provider: string, model: string): boolean {
  return getCostTier(provider, model) !== FALLBACK;
}

/**
 * Estimate cost in USD for a generation.
 */
export function estimateCost(
  provider: string,
  model: string,
  inputTokens: number,
  outputTokens: number
): number {
  const tier = getCostTier(provider, model);
  const inputCost = (inputTokens / 1000) * tier.inputPer1k;
  const outputCost = (outputTokens / 1000) * tier.outputPer1k;
  return Math.round((inputCost + outputCost) * 1e6) / 1e6;
}
