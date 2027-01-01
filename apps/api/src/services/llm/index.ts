import { LLMProvider, LLMProviderConfig, LLMProviderName } from "./types";
import { OpenAICompatibleProvider } from "./providers/openai-compatible";
import { AnthropicProvider } from "./providers/anthropic";
import { GeminiProvider } from "./providers/gemini";
import { MockProvider } from "./providers/mock";
import { withResilience } from "./resilience";
import { logLlmEndpointOnce } from "./endpoint";

const KEY_REQUIRED_PROVIDERS = ["openai", "openrouter", "groq", "anthropic", "gemini"];

export function createProvider(config: LLMProviderConfig): LLMProvider {
  if (KEY_REQUIRED_PROVIDERS.includes(config.provider) && !config.apiKey) {
    throw new Error(`API key is required for provider "${config.provider}"`);
  }

  let provider: LLMProvider;

  switch (config.provider) {
    case "openai":
    case "openrouter":
    case "groq":
    case "ollama":
      provider = new OpenAICompatibleProvider(config);
      break;
    case "anthropic":
      provider = new AnthropicProvider(config);
      break;
    case "gemini":
      provider = new GeminiProvider(config);
      break;
    case "mock":
      provider = new MockProvider();
      break;
    default:
      throw new Error(`Unknown LLM provider: ${config.provider}`);
  }

  return withResilience(provider, config.model, {
    maxRetries: config.maxRetries,
    maxConcurrency: config.maxConcurrency,
  });
}

export function getDefaultProvider(): LLMProvider {
  const providerName = (process.env.LLM_PROVIDER as LLMProviderName) ?? "mock";
  const config = {
    provider: providerName,
    model: process.env.LLM_MODEL ?? "mock-model",
    apiKey: process.env.LLM_API_KEY ?? undefined,
    baseUrl: process.env.LLM_BASE_URL ?? undefined,
    timeoutMs: process.env.LLM_TIMEOUT_MS ? Number(process.env.LLM_TIMEOUT_MS) : undefined,
    maxRetries: process.env.LLM_MAX_RETRIES ? Number(process.env.LLM_MAX_RETRIES) : undefined,
    maxConcurrency: process.env.LLM_MAX_CONCURRENCY ? Number(process.env.LLM_MAX_CONCURRENCY) : undefined,
    jsonMode: (process.env.LLM_JSON_MODE as "auto" | "json_schema" | "json_object" | undefined) ?? "auto",
  };
  return createProvider(config);
}

/** Called once at API/worker startup to log the normalized endpoint without credentials. */
export function logStartupLlmEndpoint(): void {
  logLlmEndpointOnce({
    provider: (process.env.LLM_PROVIDER as LLMProviderName) ?? "mock",
    baseUrl: process.env.LLM_BASE_URL ?? undefined,
    model: process.env.LLM_MODEL ?? "mock-model",
  });
}

export { LLMError } from "./errors";
export type { LLMProvider, LLMRequest, LLMResponse, LLMProviderConfig, LLMProviderName, JsonMode, StructuredFormat } from "./types";
export { MockProvider } from "./providers/mock";
