import { LLMProvider, LLMRequest, LLMResponse, LLMProviderConfig, StructuredFormat } from "../types";
import { LLMError, classifyHttpError } from "../errors";
import { normalizeLlmBaseUrl } from "../endpoint";
import { scrubSecrets } from "../redact";
import { zodToJsonSchema } from "../../../ai/schemaContract";

function countTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Models/endpoints whose 400 rejected response_format=json_schema, remembered once per provider+model. */
const JSON_SCHEMA_UNSUPPORTED = new Set<string>();

export function _resetJsonSchemaFallbackForTest(): void {
  JSON_SCHEMA_UNSUPPORTED.clear();
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly name: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly defaultTimeoutMs: number;
  private readonly jsonMode: "auto" | "json_schema" | "json_object";

  constructor(config: LLMProviderConfig) {
    this.name = config.provider;
    this.baseUrl = normalizeLlmBaseUrl(config.baseUrl);
    this.apiKey = config.apiKey ?? "";
    this.model = config.model;
    this.defaultTimeoutMs = config.timeoutMs ?? 30000;
    this.jsonMode = config.jsonMode ?? "auto";
  }

  private unsupportedKey(): string {
    return `${this.name}:${this.model}`;
  }

  private chooseFormat(req: LLMRequest): StructuredFormat | undefined {
    if (!req.jsonSchema) return undefined;
    if (this.jsonMode === "json_object") return "json_object";
    if (JSON_SCHEMA_UNSUPPORTED.has(this.unsupportedKey())) return "json_object";
    return "json_schema";
  }

  private responseFormat(format: StructuredFormat | undefined, req: LLMRequest): any {
    if (format === "json_schema" && req.jsonSchema) {
      return {
        type: "json_schema",
        json_schema: {
          name: "ai_generation_output",
          strict: true,
          schema: zodToJsonSchema(req.jsonSchema),
        },
      };
    }
    if (format === "json_object") return { type: "json_object" };
    return undefined;
  }

  async generate(req: LLMRequest): Promise<LLMResponse> {
    const timeoutMs = req.timeoutMs ?? this.defaultTimeoutMs;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const messages: Array<{ role: string; content: any }> = [];
      if (req.system) {
        messages.push({ role: "system", content: req.system });
      }

      const content: Array<{ type: string; text?: string; image_url?: { url: string } }> = [
        { type: "text", text: req.prompt },
      ];
      if (req.images && req.images.length > 0) {
        for (const img of req.images) {
          if (img.url) {
            content.push({ type: "image_url", image_url: { url: img.url } });
          } else if (img.base64 && img.mime) {
            content.push({
              type: "image_url",
              image_url: { url: `data:${img.mime};base64,${img.base64}` },
            });
          }
        }
      }
      messages.push({ role: "user", content });

      let format = this.chooseFormat(req);
      const makeBody = (f: StructuredFormat | undefined): any => {
        const body: any = {
          model: this.model,
          messages,
          temperature: req.temperature ?? 0.7,
          max_tokens: req.maxTokens,
          stream: false,
        };
        const responseFormat = this.responseFormat(f, req);
        if (responseFormat) body.response_format = responseFormat;
        return body;
      };

      const url = `${this.baseUrl}/v1/chat/completions`;
      const post = async (body: any) =>
        fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

      let res = await post(makeBody(format));
      if (!res.ok && res.status === 400 && format === "json_schema") {
        // Endpoint rejected strict json_schema: remember once per provider+model and fall back.
        JSON_SCHEMA_UNSUPPORTED.add(this.unsupportedKey());
        format = "json_object";
        res = await post(makeBody(format));
      }

      if (!res.ok) {
        const { retryable } = classifyHttpError(res.status);
        let errorBody = "";
        try {
          errorBody = await res.text();
        } catch {
          // ignore
        }
        throw new LLMError(
          `OpenAI-compatible API error (${res.status}): ${scrubSecrets(errorBody).slice(0, 200)}`,
          { retryable, statusCode: res.status }
        );
      }

      const data = await res.json();
      // Providers must return raw text + usage even when invalid JSON / schema-invalid;
      // schema validation happens in one place (withResilience).
      const text = data.choices?.[0]?.message?.content ?? "";

      const usage = data.usage ?? {};
      const inputTokens = usage.prompt_tokens ?? countTokens(req.prompt + (req.system ?? ""));
      const outputTokens = usage.completion_tokens ?? countTokens(text);

      return {
        text,
        usage: { inputTokens, outputTokens },
        model: data.model ?? this.model,
        provider: this.name,
        latencyMs: 0,
        format,
      };
    } catch (err) {
      if (err instanceof LLMError) throw err;
      if (err instanceof DOMException || (err as Error).name === "AbortError") {
        throw new LLMError(`Request timed out after ${timeoutMs}ms`, {
          retryable: true,
          statusCode: 408,
          cause: err as Error,
        });
      }
      throw new LLMError(scrubSecrets(err instanceof Error ? err.message : String(err)), {
        retryable: true,
        cause: err as Error,
      });
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
