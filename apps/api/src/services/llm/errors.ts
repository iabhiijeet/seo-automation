export class LLMError extends Error {
  readonly retryable: boolean;
  readonly statusCode?: number;

  constructor(
    message: string,
    opts?: { retryable?: boolean; statusCode?: number; cause?: Error }
  ) {
    super(message, { cause: opts?.cause });
    this.name = "LLMError";
    this.retryable = opts?.retryable ?? false;
    this.statusCode = opts?.statusCode;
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
