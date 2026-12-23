import type {
  Capabilities,
  DryRunResult,
  ImageRef,
  ItemPatch,
  ItemRef,
  NormalizedItem,
} from "@siteseo/shared";
import type {
  CapabilityDetail,
  CapabilityStatus,
  Connector,
  ConnectorCredentials,
  ListItemsOptions,
  ResolveResult,
  SiteConfig,
} from "./types";
import {
  AuthError,
  ConnectorError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  TransientError,
  ValidationError,
} from "./errors";

const SECRET_QUERY_KEYS = new Set([
  "key",
  "secret",
  "token",
  "password",
  "consumer_key",
  "consumer_secret",
]);

const SECRET_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
]);

export interface HttpRequestInput {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  ok: boolean;
}

function redactQuery(url: string): string {
  try {
    const u = new URL(url);
    for (const [key] of u.searchParams) {
      if (SECRET_QUERY_KEYS.has(key.toLowerCase())) {
        u.searchParams.set(key, "[REDACTED]");
      }
    }
    return u.toString();
  } catch {
    return url;
  }
}

function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    out[key] = SECRET_HEADERS.has(key.toLowerCase()) ? "[REDACTED]" : value;
  }
  return out;
}

function redactBody(body: unknown): unknown {
  if (body === null || body === undefined) return body;
  if (typeof body === "string") return body;
  if (typeof body === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
      const lk = key.toLowerCase();
      if (lk === "key" || lk === "secret" || lk === "token" || lk === "password" || lk === "consumer_key" || lk === "consumer_secret") {
        out[key] = "[REDACTED]";
      } else if (typeof value === "object" && value !== null) {
        out[key] = redactBody(value);
      } else {
        out[key] = value;
      }
    }
    return out;
  }
  return body;
}

function parseRetryAfter(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (!Number.isNaN(seconds)) return seconds * 1000;
  const date = new Date(value);
  if (!Number.isNaN(date.getTime())) return date.getTime() - Date.now();
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function exponentialBackoff(attempt: number, baseMs: number = 500, maxMs: number = 30000): number {
  const jitter = Math.random() * baseMs;
  return Math.min(baseMs * 2 ** attempt + jitter, maxMs);
}

export abstract class BaseConnector implements Connector {
  readonly platform: string;
  readonly capabilities: Capabilities;
  readonly writableFields: readonly string[];
  readonly dryRun: boolean;

  protected readonly config: SiteConfig;
  protected readonly credentials: ConnectorCredentials;
  protected capabilityEvidence: Record<
    keyof Capabilities,
    { status: CapabilityStatus; detail: string }
  > = {
    read: { status: "unverified", detail: "Not verified by a live read." },
    write: { status: "unverified", detail: "Not verified: no successful write has been observed." },
    seo: { status: "unverified", detail: "Not verified: no SEO metadata read has been observed." },
    imageAlt: { status: "unverified", detail: "Not verified: no WordPress application password check has succeeded." },
  };
  private readonly fetchFn: typeof fetch;
  private readonly maxResponseSize: number;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly rateLimiter: TokenBucket;
  private readonly concurrencyLimiter: ConcurrencyLimiter;

  protected constructor(
    config: SiteConfig,
    credentials: ConnectorCredentials,
    options: {
      fetchFn?: typeof fetch;
      maxResponseSize?: number;
      maxAttempts?: number;
      baseDelayMs?: number;
      maxDelayMs?: number;
      dryRun?: boolean;
    } = {}
  ) {
    this.platform = config.platform ?? config.id;
    this.config = config;
    this.credentials = credentials;
    this.fetchFn = options.fetchFn ?? (globalThis.fetch as typeof fetch);
    this.maxResponseSize = options.maxResponseSize ?? 10 * 1024 * 1024;
    this.maxAttempts = options.maxAttempts ?? 5;
    this.baseDelayMs = options.baseDelayMs ?? 500;
    this.maxDelayMs = options.maxDelayMs ?? 30000;
    this.dryRun = options.dryRun ?? false;
    this.capabilities = this.getDefaultCapabilities();
    this.writableFields = this.getDefaultWritableFields();
    this.rateLimiter = new TokenBucket(config.rateLimitPerMin);
    this.concurrencyLimiter = new ConcurrencyLimiter(config.concurrency);
  }

  protected abstract getDefaultCapabilities(): Capabilities;
  protected abstract getDefaultWritableFields(): readonly string[];

  protected abstract doTestConnection(): Promise<boolean>;
  protected abstract doListItems(
    cursor?: string,
    pageSize?: number,
    options?: ListItemsOptions
  ): Promise<{ items: ItemRef[]; nextCursor?: string }>;
  protected abstract doGetItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }>;
  protected abstract doResolveItem(
    urlOrSlugOrId: string
  ): Promise<ResolveResult>;
  protected abstract doUpdateItem(externalId: string, patch: ItemPatch): Promise<void>;
  protected abstract doGetMainImage(item: NormalizedItem): ImageRef | null;
  protected abstract doUpdateImageAlt(imageRef: ImageRef, alt: string): Promise<void>;

  assertWritable(patch: ItemPatch): void {
    const keys = Object.keys(patch);
    for (const key of keys) {
      if (!this.writableFields.includes(key as string)) {
        throw new ValidationError(`Field "${key}" is not writable on platform "${this.platform}"`);
      }
    }
  }

  async testConnection(): Promise<boolean> {
    return this.doTestConnection();
  }

  /** Evidence-based capability report (never claims "ok" without a live check). */
  getCapabilityDetails(): CapabilityDetail[] {
    return (["read", "write", "seo", "imageAlt"] as const).map((name) => ({
      name,
      ...this.capabilityEvidence[name],
    }));
  }

  async listItems(
    cursor?: string,
    pageSize?: number,
    options?: ListItemsOptions
  ): Promise<{ items: ItemRef[]; nextCursor?: string }> {
    return this.doListItems(cursor, pageSize, options);
  }

  async getItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }> {
    return this.doGetItem(externalId);
  }

  async resolveItem(
    urlOrSlugOrId: string
  ): Promise<ResolveResult> {
    return this.doResolveItem(urlOrSlugOrId);
  }

  async isInternalItemUrl(url: string): Promise<boolean> {
    try {
      const target = new URL(url);
      const base = new URL(this.config.baseUrl);
      return target.host === base.host;
    } catch {
      return false;
    }
  }

  async updateItem(externalId: string, patch: ItemPatch): Promise<void | DryRunResult> {
    this.assertWritable(patch);

    if (this.dryRun) {
      return {
        wouldSend: {
          method: "PUT",
          url: `${this.config.baseUrl}/items/${externalId}`,
          headers: {},
          body: redactBody(patch),
        },
      };
    }

    return this.doUpdateItem(externalId, patch);
  }

  getMainImage(item: NormalizedItem): ImageRef | null {
    return this.doGetMainImage(item);
  }

  async updateImageAlt(imageRef: ImageRef, alt: string): Promise<void | DryRunResult> {
    if (this.dryRun) {
      return {
        wouldSend: {
          method: "POST",
          url: `${this.config.baseUrl}/images/${imageRef.ref}`,
          headers: {},
          body: { alt },
        },
      };
    }

    return this.doUpdateImageAlt(imageRef, alt);
  }

  protected async request(input: HttpRequestInput): Promise<HttpResponse> {
    const { url, method = "GET", headers = {}, body, timeoutMs = 10000 } = input;

    const logUrl = redactQuery(url);
    const logHeaders = redactHeaders(headers);
    const logBody = body !== undefined ? JSON.stringify(redactBody(body as Record<string, string>)) : "";

    const startTime = Date.now();

    console.log(
      `[connector] ${method} ${logUrl} headers=${JSON.stringify(logHeaders)} body=${logBody}`
    );

    let lastError: Error | null = null;

    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      let response: Response | undefined;

      try {
        await this.rateLimiter.consume();

        response = await this.concurrencyLimiter.run(async () => {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
          try {
            return await this.fetchFn(url.toString(), {
              method,
              headers: {
                "Content-Type": "application/json",
                ...headers,
              },
              body: body !== undefined && method !== "GET" && method !== "HEAD" ? JSON.stringify(body) : undefined,
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timeoutId);
          }
        });

        const responseHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          responseHeaders[key] = value;
        });

        const contentLength = responseHeaders["content-length"];
        if (contentLength && Number.parseInt(contentLength, 10) > this.maxResponseSize) {
          throw new TransientError(`Response too large`);
        }

        const responseBody = await response.text();

        if (responseBody.length > this.maxResponseSize) {
          throw new TransientError(`Response body too large`);
        }

        const duration = Date.now() - startTime;

        if (response.ok) {
          console.log(
            `[connector] ${method} ${logUrl} -> ${response.status} ${duration}ms headers=${JSON.stringify(redactHeaders(responseHeaders))}`
          );
          return {
            status: response.status,
            headers: responseHeaders,
            body: responseBody,
            ok: true,
          };
        }

        const mappedError = this.mapError(response.status, responseHeaders, responseBody);

        if (mappedError instanceof TransientError || mappedError instanceof RateLimitError) {
          lastError = mappedError;
          const retryDelay =
            mappedError instanceof RateLimitError && mappedError.retryAfterMs
              ? Math.min(mappedError.retryAfterMs, this.maxDelayMs)
              : exponentialBackoff(attempt, this.baseDelayMs, this.maxDelayMs);

          console.warn(
            `[connector] ${method} ${logUrl} -> ${response.status} retryable, attempt ${attempt + 1}/${this.maxAttempts}, retrying in ${retryDelay}ms`
          );
          await sleep(retryDelay);
          continue;
        }

        throw mappedError;
      } catch (err) {
        if (err instanceof ConnectorError) {
          if (err instanceof TransientError || err instanceof RateLimitError) {
            lastError = err;
            const retryDelay =
              err instanceof RateLimitError && err.retryAfterMs
                ? Math.min(err.retryAfterMs, this.maxDelayMs)
                : exponentialBackoff(attempt, this.baseDelayMs, this.maxDelayMs);
            await sleep(retryDelay);
            continue;
          }
          throw err;
        }

        lastError = err as Error;
        const retryDelay = exponentialBackoff(attempt, this.baseDelayMs, this.maxDelayMs);
        console.warn(
          `[connector] ${method} ${logUrl} network error, attempt ${attempt + 1}/${this.maxAttempts}, retrying in ${retryDelay}ms`
        );
        await sleep(retryDelay);
      }
    }

    throw lastError ?? new TransientError("Request failed after max attempts");
  }

  protected mapError(statusCode: number, headers: Record<string, string>, _body: string): ConnectorError {
    switch (statusCode) {
      case 401:
        return new AuthError("Authentication failed");
      case 403:
        return new PermissionError("Permission denied");
      case 404:
        return new NotFoundError("Resource not found");
      case 429: {
        const retryAfterMs = parseRetryAfter(headers["retry-after"]);
        return new RateLimitError("Rate limited", retryAfterMs);
      }
      case 500:
      case 501:
      case 502:
      case 503:
      case 504:
      case 505:
        return new TransientError(`Server error (${statusCode})`);
      default:
        if (statusCode >= 400 && statusCode < 500) {
          return new ValidationError(`Request failed (${statusCode})`);
        }
        return new TransientError(`Unexpected error (${statusCode})`);
    }
  }
}

class TokenBucket {
  private tokens: number;
  private lastRefill: number;

  constructor(private ratePerMin: number, private capacity: number = 10) {
    this.tokens = capacity;
    this.lastRefill = Date.now();
  }

  async consume(): Promise<void> {
    while (true) {
      this.refill();
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const waitMs = ((1 - this.tokens) / this.ratePerMin) * 60000;
      await sleep(Math.max(waitMs, 10));
    }
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    const toAdd = (elapsed / 60) * this.ratePerMin;
    this.tokens = Math.min(this.capacity, this.tokens + toAdd);
    this.lastRefill = now;
  }
}

class ConcurrencyLimiter {
  private running = 0;
  private queue: Array<() => void> = [];

  constructor(private limit: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running < this.limit) {
      this.running++;
      try {
        return await fn();
      } finally {
        this.running--;
        this.processQueue();
      }
    }

    return new Promise<T>((resolve, reject) => {
      this.queue.push(async () => {
        this.running++;
        try {
          const result = await fn();
          resolve(result);
        } catch (err) {
          reject(err);
        } finally {
          this.running--;
          this.processQueue();
        }
      });
    });
  }

  private processQueue(): void {
    while (this.running < this.limit && this.queue.length > 0) {
      const next = this.queue.shift()!;
      next();
    }
  }
}
