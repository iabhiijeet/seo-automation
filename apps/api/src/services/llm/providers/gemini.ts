import { LLMProvider, LLMRequest, LLMResponse, LLMProviderConfig } from "../types";
import { LLMError, classifyHttpError } from "../errors";
import { scrubSecrets } from "../redact";
import { stripJsonSchemaExtras, zodToJsonSchema } from "../../../ai/schemaContract";

function countTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

interface GeminiContent {
  role: string;
  parts: GeminiPart[];
}

export class GeminiProvider implements LLMProvider {
  readonly name: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly defaultTimeoutMs: number;

  constructor(config: LLMProviderConfig) {
    this.name = config.provider;
    this.apiKey = config.apiKey ?? "";
    this.model = config.model;
    this.defaultTimeoutMs = config.timeoutMs ?? 30000;
  }

  async generate(req: LLMRequest): Promise<LLMResponse> {
    const timeoutMs = req.timeoutMs ?? this.defaultTimeoutMs;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const contents: GeminiContent[] = [
        {
          role: "user",
          parts: [{ text: (req.system ? `${req.system}\n\n` : "") + req.prompt }],
        },
      ];

      if (req.images && req.images.length > 0) {
        for (const img of req.images) {
          if (img.base64 && img.mime) {
            contents[0].parts.push({
              inlineData: { mimeType: img.mime, data: img.base64 },
            });
          }
        }
      }

      const generationConfig: any = {
        temperature: req.temperature ?? 0.7,
        maxOutputTokens: req.maxTokens,
      };
      if (req.jsonSchema) {
        generationConfig.responseMimeType = "application/json";
        generationConfig.responseSchema = stripJsonSchemaExtras(zodToJsonSchema(req.jsonSchema));
      }

      const body: any = { contents, generationConfig };

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: controller.signal,
        }
      );

      if (!res.ok) {
        const { retryable } = classifyHttpError(res.status);
        let errorBody = "";
        try {
          errorBody = await res.text();
        } catch {
          // ignore
        }
        throw new LLMError(
          `Gemini API error (${res.status}): ${scrubSecrets(errorBody).slice(0, 200)}`,
          { retryable, statusCode: res.status }
        );
      }

      const data = await res.json();
      // Return raw text even when invalid JSON / schema-invalid; validation is centralized.
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";

      const usage = data.usageMetadata ?? {};
      return {
        text,
        usage: {
          inputTokens: usage.promptTokenCount ?? countTokens(req.prompt + (req.system ?? "")),
          outputTokens: usage.candidatesTokenCount ?? countTokens(text),
        },
        model: this.model,
        provider: this.name,
        latencyMs: 0,
        format: req.jsonSchema ? "responseSchema" : undefined,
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
