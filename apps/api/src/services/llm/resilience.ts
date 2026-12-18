import { LLMProvider, LLMRequest, LLMResponse } from "./types";
import { LLMError, isRetryableError } from "./errors";
import { prisma } from "../../lib/db";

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

function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/);
  if (fenceMatch) return fenceMatch[1].trim();
  return trimmed;
}

function validateJsonSchema(
  text: string,
  schema: any
): { success: boolean; parsed?: unknown; error?: string } {
  try {
    const cleaned = stripCodeFences(text);
    const result = schema.safeParse(JSON.parse(cleaned));
    if (!result.success) {
      return { success: false, error: result.error.errors.map((e: any) => e.message).join(", ") };
    }
    return { success: true, parsed: result.data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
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

            // JSON schema validation
            if (req.jsonSchema) {
              const validation = validateJsonSchema(res.text, req.jsonSchema);
              if (!validation.success) {
                // Repair retry: once with validation error appended to prompt
                const repairReq: LLMRequest = {
                  ...req,
                  system: req.system ? `${req.system}\n\n` : "",
                  prompt: `${req.prompt}\n\nPrevious output failed validation: ${validation.error}. Return only valid JSON matching the schema.`,
                  jsonSchema: req.jsonSchema,
                };
                try {
                  const repaired = await withTimeout(
                    provider.generate(repairReq),
                    req.timeoutMs ?? 30000
                  );
                  const repairValidation = validateJsonSchema(repaired.text, req.jsonSchema);
                  if (!repairValidation.success) {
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
                    throw new LLMError(
                      `JSON validation failed after repair attempt: ${repairValidation.error}`,
                      { retryable: false, statusCode: 422 }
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
                    latencyMs: Date.now() - start,
                  };
                } catch (repairErr) {
                  if (repairErr instanceof LLMError && !repairErr.retryable) {
                    throw repairErr;
                  }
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
                  throw new LLMError(
                    `JSON validation failed after repair attempt: ${repairErr instanceof Error ? repairErr.message : String(repairErr)}`,
                    { retryable: false, statusCode: 422 }
                  );
                }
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

            if (err instanceof LLMError && !err.retryable) {
              throw err;
            }

            if (attempt === maxRetries) {
              throw err instanceof LLMError ? err : new LLMError(String(err), { retryable: true });
            }

            const backoffMs = Math.min(100 * 2 ** attempt, 5000) + Math.floor(Math.random() * 200);
            await sleep(backoffMs);
          }
        }

        throw lastError instanceof LLMError ? lastError : new LLMError(String(lastError), { retryable: true });
      });
    },
  };
}
