import { LLMProvider, LLMRequest, LLMResponse, LLMProviderConfig } from "../types";
import { LLMError, classifyHttpError } from "../errors";
import { scrubSecrets } from "../redact";
import { stripJsonSchemaExtras, zodToJsonSchema } from "../../../ai/schemaContract";

function countTokens(text: string): number {
  return Math.ceil(text.length / 4);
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
        max_tokens: req.maxTokens ?? 2048,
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

      // Force JSON matching the schema through a single required tool call.
      if (req.jsonSchema) {
        body.tools = [
          {
            name: "submit_json",
            description: "Return the generated SEO content matching this exact schema.",
            input_schema: stripJsonSchemaExtras(zodToJsonSchema(req.jsonSchema)),
          },
        ];
        body.tool_choice = { type: "tool", name: "submit_json" };
      }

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
          `Anthropic API error (${res.status}): ${scrubSecrets(errorBody).slice(0, 200)}`,
          { retryable, statusCode: res.status }
        );
      }

      const data = await res.json();
      const blocks = data.content ?? [];
      const toolBlock = blocks.find((b: any) => b.type === "tool_use");
      // Return raw text even when the tool input fails schema validation.
      const text = toolBlock
        ? typeof toolBlock.input === "string"
          ? toolBlock.input
          : JSON.stringify(toolBlock.input ?? {})
        : blocks.find((b: any) => b.type === "text")?.text ?? "";

      const usage = data.usage ?? {};
      return {
        text,
        usage: {
          inputTokens: usage.input_tokens ?? countTokens(req.prompt + (req.system ?? "")),
          outputTokens: usage.output_tokens ?? countTokens(text),
        },
        model: data.model ?? this.model,
        provider: this.name,
        latencyMs: 0,
        format: req.jsonSchema ? "tool" : undefined,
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
