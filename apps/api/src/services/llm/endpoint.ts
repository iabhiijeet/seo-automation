import { logger } from "../../logger";
import type { LLMProviderName } from "./types";

/**
 * Normalize LLM_BASE_URL to the provider root (without a trailing /v1 or slash).
 * OpenAI-compatible providers append /v1/chat/completions themselves, so both
 * "https://api.openai.com" and "https://api.openai.com/v1" produce the same URL.
 */
export function normalizeLlmBaseUrl(raw?: string | null): string {
  const input = (raw ?? "https://api.openai.com").trim().replace(/\/+$/, "");
  return input.replace(/\/v1$/i, "").replace(/\/+$/, "");
}

export function llmEndpointPath(config: {
  provider: LLMProviderName;
  baseUrl?: string | null;
  model?: string;
}): string | null {
  switch (config.provider) {
    case "openai":
    case "openrouter":
    case "groq":
    case "ollama":
      return `${normalizeLlmBaseUrl(config.baseUrl)}/v1/chat/completions`;
    case "anthropic":
      return "https://api.anthropic.com/v1/messages";
    case "gemini":
      return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model ?? "")}:generateContent`;
    case "mock":
      return null;
    default:
      return null;
  }
}

let logged = false;

/** Startup validation: log the final endpoint path (never credentials) once per process. */
export function logLlmEndpointOnce(config: {
  provider: LLMProviderName;
  baseUrl?: string | null;
  model?: string;
}): void {
  if (logged) return;
  logged = true;
  const endpoint = llmEndpointPath(config);
  logger.info(
    {
      provider: config.provider,
      model: config.model,
      endpoint: endpoint ?? "mock (no HTTP endpoint)",
    },
    "LLM endpoint configured"
  );
}

export function _resetEndpointLogForTest(): void {
  logged = false;
}
