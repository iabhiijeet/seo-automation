export class LLMError extends Error {
  readonly retryable: boolean;
  readonly statusCode?: number;
  /** Scrubbed, truncated raw output for FAILED-item debug history (never public logs). */
  readonly debugOutput?: string | null;
  readonly validationErrors?: string[];
  /** Combined tokens spent (initial + repair call) when validation failed after calls ran. */
  readonly usage?: { inputTokens: number; outputTokens: number };
  readonly provider?: string;
  readonly model?: string;
  /** Internal: per-call LlmCall rows already written; outer catch must not log a duplicate. */
  readonly loggedToDb?: boolean;

  constructor(
    message: string,
    opts?: {
      retryable?: boolean;
      statusCode?: number;
      cause?: Error;
      debugOutput?: string | null;
      validationErrors?: string[];
      usage?: { inputTokens: number; outputTokens: number };
      provider?: string;
      model?: string;
      loggedToDb?: boolean;
    }
  ) {
    super(message, { cause: opts?.cause });
    this.name = "LLMError";
    this.retryable = opts?.retryable ?? false;
    this.statusCode = opts?.statusCode;
    this.debugOutput = opts?.debugOutput;
    this.validationErrors = opts?.validationErrors;
    this.usage = opts?.usage;
    this.provider = opts?.provider;
    this.model = opts?.model;
    this.loggedToDb = opts?.loggedToDb;
  }
}

export function isRetryableError(err: unknown): boolean {
  if (err instanceof LLMError) return err.retryable;
  return false;
}

export function classifyHttpError(statusCode: number): { retryable: boolean } {
  if (statusCode === 429 || statusCode >= 500) {
    return { retryable: true };
  }
  return { retryable: false };
}
