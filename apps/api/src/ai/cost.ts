/**
 * Cost table: USD per 1K tokens (input and output) by provider/model.
 * Used to estimate generation cost. Prices are indicative and should be refreshed
 * against the provider's pricing page; the value is stored on GeneratedContent.issues.
 *
 * Last updated: 2026-12-31. Indicative only — prices change; ALWAYS check the
 * provider's current pricing page before making billing or cap decisions.
 * Models absent from this table have NO price (estimateCost returns null, UI shows "unknown").
 */

export interface CostTier {
  provider: string;
  model: string;
  inputPer1k: number;
  outputPer1k: number;
}

const COST_TABLE: CostTier[] = [
  // OpenAI (check https://openai.com/api/pricing/)
  { provider: "openai", model: "gpt-4o", inputPer1k: 0.0025, outputPer1k: 0.01 },
  { provider: "openai", model: "gpt-4o-2024-08-06", inputPer1k: 0.0025, outputPer1k: 0.01 },
  { provider: "openai", model: "gpt-4o-mini", inputPer1k: 0.00015, outputPer1k: 0.0006 },
  { provider: "openai", model: "gpt-4o-mini-2024-07-18", inputPer1k: 0.00015, outputPer1k: 0.0006 },
  { provider: "openai", model: "gpt-4.1", inputPer1k: 0.002, outputPer1k: 0.008 },
  { provider: "openai", model: "gpt-4.1-mini", inputPer1k: 0.0004, outputPer1k: 0.0016 },
  { provider: "openai", model: "gpt-4.1-nano", inputPer1k: 0.0001, outputPer1k: 0.0004 },
  { provider: "openai", model: "o3-mini", inputPer1k: 0.0011, outputPer1k: 0.0044 },
  // Anthropic (check https://www.anthropic.com/pricing)
  { provider: "anthropic", model: "claude-3-5-sonnet", inputPer1k: 0.003, outputPer1k: 0.015 },
  { provider: "anthropic", model: "claude-3-5-sonnet-20241022", inputPer1k: 0.003, outputPer1k: 0.015 },
  { provider: "anthropic", model: "claude-3-5-haiku", inputPer1k: 0.001, outputPer1k: 0.005 },
  { provider: "anthropic", model: "claude-3-7-sonnet", inputPer1k: 0.003, outputPer1k: 0.015 },
  { provider: "anthropic", model: "claude-sonnet-4", inputPer1k: 0.003, outputPer1k: 0.015 },
  // Google / Gemini (check https://ai.google.dev/pricing)
  { provider: "google", model: "gemini-1.5-pro", inputPer1k: 0.00125, outputPer1k: 0.005 },
  { provider: "google", model: "gemini-1.5-flash", inputPer1k: 0.000075, outputPer1k: 0.0003 },
  { provider: "google", model: "gemini-2.0-flash", inputPer1k: 0.0001, outputPer1k: 0.0004 },
  { provider: "google", model: "gemini-2.5-flash", inputPer1k: 0.0003, outputPer1k: 0.0025 },
  { provider: "gemini", model: "gemini-1.5-pro", inputPer1k: 0.00125, outputPer1k: 0.005 },
  { provider: "gemini", model: "gemini-1.5-flash", inputPer1k: 0.000075, outputPer1k: 0.0003 },
  { provider: "gemini", model: "gemini-2.0-flash", inputPer1k: 0.0001, outputPer1k: 0.0004 },
  { provider: "gemini", model: "gemini-2.5-flash", inputPer1k: 0.0003, outputPer1k: 0.0025 },
  // Groq (check https://groq.com/pricing/)
  { provider: "groq", model: "llama-3.3-70b-versatile", inputPer1k: 0.00059, outputPer1k: 0.00099 },
  { provider: "groq", model: "llama-3.1-8b-instant", inputPer1k: 0.00005, outputPer1k: 0.00008 },
  // Mock is explicitly free (not "unknown").
  { provider: "mock", model: "*", inputPer1k: 0, outputPer1k: 0 },
];

export function getCostTier(provider: string, model: string): CostTier | null {
  const exact = COST_TABLE.find(
    (t) => t.provider === provider && (t.model === model || t.model === "*")
  );
  return exact ?? null;
}

/** True when the price table has an explicit entry for this provider/model (mock included). */
export function hasPriceTier(provider: string, model: string): boolean {
  return getCostTier(provider, model) !== null;
}

/** Estimate cost in USD for a generation; null when the model has no price entry. */
export function estimateCost(
  provider: string,
  model: string,
  inputTokens: number,
  outputTokens: number
): number | null {
  const tier = getCostTier(provider, model);
  if (!tier) return null;
  const inputCost = (inputTokens / 1000) * tier.inputPer1k;
  const outputCost = (outputTokens / 1000) * tier.outputPer1k;
  return Math.round((inputCost + outputCost) * 1e6) / 1e6;
}

export function formatCostUsd(cost: number | null | undefined): string {
  return cost == null ? "unknown" : `$${cost.toFixed(4)}`;
}
