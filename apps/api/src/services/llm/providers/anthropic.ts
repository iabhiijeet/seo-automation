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

export class AnthropicProvider implements LLMProvider {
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
      const body: any = {
        model: this.model,
        max_tokens: req.maxTokens ?? 1024,
        temperature: req.temperature ?? 0.7,
        system: req.system,
        messages: [
          {
            role: "user",
            content: [{ type: "text", text: req.prompt }],
          },
        ],
        stream: false,
      };

      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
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
          `Anthropic API error (${res.status}): ${errorBody.slice(0, 200)}`,
          { retryable, statusCode: res.status }
        );
      }

      const data = await res.json();
      const text = data.content?.[0]?.text ?? "";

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
      return {
        text,
        parsed,
        usage: {
          inputTokens: usage.input_tokens ?? countTokens(req.prompt + (req.system ?? "")),
          outputTokens: usage.output_tokens ?? countTokens(text),
        },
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
