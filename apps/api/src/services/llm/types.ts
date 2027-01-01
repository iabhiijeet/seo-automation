import { z } from "zod";

export type StructuredFormat = "json_schema" | "json_object" | "tool" | "responseSchema";
export type JsonMode = "auto" | "json_schema" | "json_object";

export interface LLMProvider {
  name: string;
  generate(req: LLMRequest): Promise<LLMResponse>;
}

export interface LLMRequest {
  system?: string;
  prompt: string;
  images?: Array<{ url?: string; base64?: string; mime: string }>;
  temperature?: number;
  maxTokens?: number;
  jsonSchema?: z.ZodType<any, any>;
  timeoutMs?: number;
  purpose: string;
}

export interface LLMResponse {
  text: string;
  parsed?: unknown;
  usage: { inputTokens: number; outputTokens: number };
  model: string;
  provider: string;
  latencyMs: number;
  /** Structured-output mode actually sent by the provider. */
  format?: StructuredFormat;
  /** Raw failed output (scrubbed, truncated) when schema validation failed. */
  debugOutput?: string | null;
  /** Exact field paths and messages from schema validation. */
  validationErrors?: string[];
}

export type LLMProviderName = "openai" | "openrouter" | "groq" | "ollama" | "anthropic" | "gemini" | "mock";

export interface LLMProviderConfig {
  provider: LLMProviderName;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  maxConcurrency?: number;
  /** Selects OpenAI-compatible response_format strategy; default "auto". */
  jsonMode?: JsonMode;
}
