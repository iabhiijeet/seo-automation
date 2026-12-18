import { LLMProvider, LLMRequest, LLMResponse, LLMProviderConfig } from "../types";
import { LLMError, classifyHttpError } from "../errors";

function countTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/);
  if (fenceMatch) return fenceMatch[1].trim();
  return trimmed;
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly name: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly defaultTimeoutMs: number;

  constructor(config: LLMProviderConfig) {
    this.name = config.provider;
    this.baseUrl = (config.baseUrl ?? "https://api.openai.com").replace(/\/$/, "");
    this.apiKey = config.apiKey ?? "";
    this.model = config.model;
    this.defaultTimeoutMs = config.timeoutMs ?? 30000;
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

      const body: any = {
        model: this.model,
        messages,
        temperature: req.temperature ?? 0.7,
        max_tokens: req.maxTokens,
        stream: false,
      };

      const res = await fetch(`${this.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const { retryable } = classifyHttpError(res.status);
        let errorBody = "";
        try {
          errorBody = await res.text();
        } catch {
          // ignore
        }
        throw new LLMError(
          `OpenAI-compatible API error (${res.status}): ${errorBody.slice(0, 200)}`,
          { retryable, statusCode: res.status }
        );
      }

      const data = await res.json();
      const text = data.choices?.[0]?.message?.content ?? "";

      let parsed: unknown;
      if (req.jsonSchema) {
        const cleaned = stripCodeFences(text);
        const result = req.jsonSchema.safeParse(JSON.parse(cleaned));
        if (!result.success) {
          throw new LLMError(
            `JSON validation failed: ${result.error.errors.map((e) => e.message).join(", ")}`,
            { retryable: true }
          );
        }
        parsed = result.data;
      }

      const usage = data.usage ?? {};
      const inputTokens = usage.prompt_tokens ?? countTokens(req.prompt + (req.system ?? ""));
      const outputTokens = usage.completion_tokens ?? countTokens(text);

      return {
        text,
        parsed,
        usage: { inputTokens, outputTokens },
        model: data.model ?? this.model,
        provider: this.name,
        latencyMs: 0,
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
      throw new LLMError(
        err instanceof Error ? err.message : String(err),
        { retryable: true, cause: err as Error }
      );
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
