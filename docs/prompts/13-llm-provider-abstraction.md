# Prompt #13 — LLM provider abstraction

**Status:** DONE

> **Reconstructed summary** (from `src/services/llm/`, `config/env.ts`, `LlmCall` migration, CHANGELOG).

Added `LLMProvider` interface and request/response types; `OpenAICompatibleProvider` (OpenAI/OpenRouter/Groq/Ollama via baseUrl), fetch-based `AnthropicProvider` and `GeminiProvider`, deterministic scriptable `MockProvider`; `LLMError` with retryable classification; `withResilience` wrapper (retryable-only retries, exponential backoff + jitter, concurrency limiter, timeout, JSON schema validation with one repair retry, markdown fence stripping, `LlmCall` logging); `createProvider`/`getDefaultProvider`; zod-validated LLM env vars; `LlmCall` Prisma model + migration; mock-provider tests (live smoke test skipped without env flag).
