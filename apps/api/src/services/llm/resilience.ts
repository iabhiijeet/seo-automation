import { z } from "zod";
import { LLMProvider, LLMRequest, LLMResponse } from "./types";
import { LLMError } from "./errors";
import { prisma } from "../../lib/db";
import { exampleFromZod, zodToJsonSchema } from "../../ai/schemaContract";
import { scrubSecrets, toDebugOutput } from "./redact";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new LLMError(`Request timed out after ${ms}ms`, { retryable: true, statusCode: 408 })),
      ms
    );
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

class ConcurrencyLimiter {
  private running = 0;
  private queue: Array<() => void> = [];

  constructor(private maxConcurrency: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.maxConcurrency) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

export function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```\s*$/);
  if (fenceMatch) return fenceMatch[1].trim();
  return trimmed;
}

/** The single place where raw provider text is parsed and checked against the zod schema. */
export function validateStructuredText(
  text: string,
  schema: z.ZodType<any, any>
): { success: boolean; parsed?: unknown; errors: string[] } {
  try {
    const cleaned = stripCodeFences(text);
    const result = schema.safeParse(JSON.parse(cleaned));
    if (!result.success) {
      return {
        success: false,
        errors: result.error.errors.map((e) => `${e.path.join(".") || "(root)"}: ${e.message}`),
      };
    }
    return { success: true, parsed: result.data, errors: [] };
  } catch (err) {
    return {
      success: false,
      errors: [`(root): ${err instanceof Error ? err.message : String(err)}`],
    };
  }
}

function buildRepairPrompt(req: LLMRequest, errors: string[], previousText: string): string {
  const schemaJson = JSON.stringify(zodToJsonSchema(req.jsonSchema!), null, 2);
  const exampleJson = JSON.stringify(exampleFromZod(req.jsonSchema!), null, 2);
  return [
    "Your previous output failed schema validation.",
    "Exact validation errors (field path: message):",
    ...errors.map((e) => `- ${e}`),
    "",
    "Previous output:",
    scrubSecrets(previousText).slice(0, 20 * 1024),
    "",
    "JSON Schema (return ONLY a JSON object with exactly these keys):",
    schemaJson,
    "",
    "Concrete example:",
    exampleJson,
    "",
    "Return ONLY the corrected JSON object now (no code fences, no commentary).",
  ].join("\n");
}

function safeReason(errors: string[], prefix: string): string {
  // Zod messages are schema-defined, but JSON.parse SyntaxError text can quote raw model output.
  return scrubSecrets(`${prefix}: ${errors.slice(0, 8).join("; ")}`).slice(0, 1500);
}

async function logCall(
  provider: string,
  model: string,
  purpose: string,
  inputTokens: number,
  outputTokens: number,
  latencyMs: number,
  success: boolean,
  errorCode?: string | number
) {
  try {
    await prisma.llmCall.create({
      data: {
        provider,
        model,
        purpose,
        inputTokens,
        outputTokens,
        latencyMs,
        success,
        errorCode: errorCode != null ? String(errorCode) : null,
      },
    });
  } catch {
    // Logging failures must not break the caller
  }
}

export function withResilience(
  provider: LLMProvider,
  model: string,
  opts: { maxRetries?: number; maxConcurrency?: number } = {}
): LLMProvider {
  const maxRetries = opts.maxRetries ?? 3;
  const limiter = new ConcurrencyLimiter(opts.maxConcurrency ?? 2);

  return {
    name: provider.name,
    async generate(req: LLMRequest): Promise<LLMResponse> {
      return limiter.run(async () => {
        let lastError: unknown = null;

        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          const start = Date.now();
          try {
            const res = await withTimeout(provider.generate(req), req.timeoutMs ?? 30000);

            if (req.jsonSchema) {
              const validation = validateStructuredText(res.text, req.jsonSchema);
              if (!validation.success) {
                // Count the initial (invalid) call, then make exactly one repair attempt.
                await logCall(
                  provider.name,
                  model,
                  req.purpose,
                  res.usage.inputTokens,
                  res.usage.outputTokens,
                  res.latencyMs,
                  false,
                  "json_validation"
                );

                const repairReq: LLMRequest = {
                  ...req,
                  prompt: buildRepairPrompt(req, validation.errors, res.text),
                };
                const repairStart = Date.now();
                let repaired: LLMResponse;
                try {
                  repaired = await withTimeout(provider.generate(repairReq), req.timeoutMs ?? 30000);
                } catch (repairErr) {
                  await logCall(
                    provider.name,
                    model,
                    req.purpose,
                    0,
                    0,
                    Date.now() - repairStart,
                    false,
                    String((repairErr as any)?.statusCode ?? 0)
                  );
                  const message = repairErr instanceof Error ? repairErr.message : String(repairErr);
                  const reason = safeReason(validation.errors, "JSON validation failed after repair attempt");
                  throw new LLMError(`${reason} (repair error: ${scrubSecrets(message).slice(0, 200)})`, {
                    retryable: false,
                    statusCode: 422,
                    debugOutput: toDebugOutput(res.text),
                    validationErrors: validation.errors,
                    usage: { inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens },
                    provider: provider.name,
                    model,
                    loggedToDb: true,
                  });
                }

                const repairValidation = validateStructuredText(repaired.text, req.jsonSchema);
                if (!repairValidation.success) {
                  await logCall(
                    provider.name,
                    model,
                    req.purpose,
                    repaired.usage.inputTokens,
                    repaired.usage.outputTokens,
                    repaired.latencyMs,
                    false,
                    "json_validation"
                  );
                  throw new LLMError(
                    safeReason([...validation.errors, ...repairValidation.errors], "JSON validation failed after repair attempt"),
                    {
                      retryable: false,
                      statusCode: 422,
                      debugOutput: toDebugOutput(repaired.text),
                      validationErrors: repairValidation.errors,
                      usage: {
                        inputTokens: res.usage.inputTokens + repaired.usage.inputTokens,
                        outputTokens: res.usage.outputTokens + repaired.usage.outputTokens,
                      },
                      provider: provider.name,
                      model,
                      loggedToDb: true,
                    }
                  );
                }

                await logCall(
                  provider.name,
                  model,
                  req.purpose,
                  repaired.usage.inputTokens,
                  repaired.usage.outputTokens,
                  repaired.latencyMs,
                  true
                );
                return {
                  ...repaired,
                  parsed: repairValidation.parsed,
                  // Count both the initial call and the repair call in tokens / cost.
                  usage: {
                    inputTokens: res.usage.inputTokens + repaired.usage.inputTokens,
                    outputTokens: res.usage.outputTokens + repaired.usage.outputTokens,
                  },
                  latencyMs: Date.now() - start,
                };
              }
              res.parsed = validation.parsed;
            }

            await logCall(
              provider.name,
              model,
              req.purpose,
              res.usage.inputTokens,
              res.usage.outputTokens,
              res.latencyMs,
              true
            );
            return { ...res, latencyMs: Date.now() - start };
          } catch (err) {
            lastError = err;

            const code = err instanceof LLMError ? err.statusCode : undefined;
            if (!(err instanceof LLMError && err.loggedToDb)) {
              await logCall(
                provider.name,
                model,
                req.purpose,
                0,
                0,
                Date.now() - start,
                false,
                String(code ?? 0)
              );
            }

            if (err instanceof LLMError && !err.retryable) {
              throw err;
            }

            if (attempt === maxRetries) {
              throw err instanceof LLMError ? err : new LLMError(scrubSecrets(String(err)), { retryable: true });
            }

            const backoffMs = Math.min(100 * 2 ** attempt, 5000) + Math.floor(Math.random() * 200);
            await sleep(backoffMs);
          }
        }

        throw lastError instanceof LLMError ? lastError : new LLMError(scrubSecrets(String(lastError)), { retryable: true });
      });
    },
  };
}
