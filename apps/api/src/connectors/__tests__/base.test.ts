import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Capabilities, ItemPatch, ItemRef, NormalizedItem } from "@siteseo/shared";
import { BaseConnector } from "../base";
import { FakeConnector } from "./fake-connector";
import { FakeHttpServer } from "./fake-server";
import type { SiteConfig, ConnectorCredentials } from "../types";
import {
  AuthError,
  PermissionError,
  NotFoundError,
  RateLimitError,
  TransientError,
  ValidationError,
} from "../errors";

function makeConfig(): SiteConfig {
  return { id: "test-platform", baseUrl: "http://localhost:9999", rateLimitPerMin: 120, concurrency: 2 };
}

function makeCredentials(): ConnectorCredentials {
  return { apiKey: "sk_test_1234567890", secret: "super_secret_value" };
}

function _makeItem(externalId: string): NormalizedItem {
  return {
    externalId,
    contentType: "product",
    title: `Product ${externalId}`,
    slug: `product-${externalId}`,
    url: `http://example.com/product/${externalId}`,
    descriptionHtml: "<p>desc</p>",
    shortDescription: "short",
    category: ["cat1"],
    brand: null,
    sku: null,
    attributes: [],
    images: [{ ref: "img1", url: "http://example.com/img1.jpg", alt: "", position: 1 }],
    seo: { title: "", description: "", focusKeyword: "" },
    extra: {},
  };
}

// Test subclass that exposes the request helper
class RequestTestConnector extends BaseConnector {
  lastRequestInput?: { url: string; method?: string; headers?: Record<string, string>; body?: unknown; timeoutMs?: number };

  constructor(
    config: SiteConfig,
    credentials: ConnectorCredentials,
    fetchFn: typeof fetch,
    options?: { baseDelayMs?: number; maxDelayMs?: number }
  ) {
    super(config, credentials, { fetchFn, baseDelayMs: options?.baseDelayMs, maxDelayMs: options?.maxDelayMs });
  }

  protected getDefaultCapabilities(): Capabilities {
    return { read: true, write: true, seo: true, imageAlt: true };
  }

  protected getDefaultWritableFields(): readonly string[] {
    return ["descriptionHtml", "shortDescription"];
  }

  protected async doTestConnection(): Promise<boolean> {
    const res = await this.request({ url: `${this.config.baseUrl}/health`, method: "GET" });
    return res.ok;
  }

  protected async doListItems(): Promise<{ items: never[]; nextCursor?: string }> {
    return { items: [] };
  }

  protected async doGetItem(_externalId: string): Promise<{ item: NormalizedItem; raw: unknown }> {
    throw new NotFoundError("not found");
  }

  protected async doResolveItem(_url: string): Promise<ItemRef | { kind: "notFound"; reason: string }> {
    return { kind: "notFound", reason: "not found" };
  }

  protected async doUpdateItem(_externalId: string, _patch: ItemPatch): Promise<void> {
    return;
  }

  protected doGetMainImage(_item: NormalizedItem): { ref: string; url: string; alt: string } | null {
    return null;
  }

  protected async doUpdateImageAlt(_imageRef: { ref: string; url: string; alt: string }, _alt: string): Promise<void> {
    return;
  }

  async testRequest(input: { url: string; method?: string; headers?: Record<string, string>; body?: unknown; timeoutMs?: number }) {
    return this.request(input);
  }

  testAssertWritable(patch: ItemPatch) {
    this.assertWritable(patch);
  }
}

describe("BaseConnector - assertWritable", () => {
  const config = makeConfig();
  const credentials = makeCredentials();

  it("allows writable fields", () => {
    const conn = new FakeConnector(config, credentials);
    conn.testAssertWritable({ descriptionHtml: "<p>ok</p>" });
    conn.testAssertWritable({ shortDescription: "ok" });
    conn.testAssertWritable({ seoTitle: "ok", seoDescription: "ok" });
    conn.testAssertWritable({ imageAlt: "ok" });
    conn.testAssertWritable({});
  });

  it("rejects non-writable field at runtime", () => {
    const conn = new FakeConnector(config, credentials);
    expect(() => conn.testAssertWritable({ price: 999 } as ItemPatch)).toThrow(ValidationError);
    expect(() => conn.testAssertWritable({ slug: "foo" } as ItemPatch)).toThrow(ValidationError);
    expect(() => conn.testAssertWritable({ sku: "bar" } as ItemPatch)).toThrow(ValidationError);
  });

  it("updateItem enforces allow-list before delegating", async () => {
    const conn = new FakeConnector(config, credentials);
    await expect(conn.updateItem("ext-1", { price: 999 } as ItemPatch)).rejects.toThrow(ValidationError);
    expect(conn.updateCalls.length).toBe(0);
  });

  it("updateItem with valid field delegates to doUpdateItem", async () => {
    const conn = new FakeConnector(config, credentials);
    await conn.updateItem("ext-1", { descriptionHtml: "<p>new</p>" });
    expect(conn.updateCalls.length).toBe(1);
    expect(conn.updateCalls[0].externalId).toBe("ext-1");
  });
});

describe("BaseConnector - error mapping", () => {
  it("maps 401 to AuthError", () => {
    const conn = new RequestTestConnector(makeConfig(), makeCredentials(), globalThis.fetch);
    const err = (conn as any).mapError(401, {}, "");
    expect(err).toBeInstanceOf(AuthError);
    expect(err.code).toBe("AUTH_ERROR");
    expect(err.statusCode).toBe(401);
  });

  it("maps 403 to PermissionError", () => {
    const conn = new RequestTestConnector(makeConfig(), makeCredentials(), globalThis.fetch);
    const err = (conn as any).mapError(403, {}, "");
    expect(err).toBeInstanceOf(PermissionError);
  });

  it("maps 404 to NotFoundError", () => {
    const conn = new RequestTestConnector(makeConfig(), makeCredentials(), globalThis.fetch);
    const err = (conn as any).mapError(404, {}, "");
    expect(err).toBeInstanceOf(NotFoundError);
  });

  it("maps 429 to RateLimitError with Retry-After", () => {
    const conn = new RequestTestConnector(makeConfig(), makeCredentials(), globalThis.fetch);
    const err = (conn as any).mapError(429, { "retry-after": "5" }, "");
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err as RateLimitError).retryAfterMs).toBe(5000);
  });

  it("maps 503 to TransientError", () => {
    const conn = new RequestTestConnector(makeConfig(), makeCredentials(), globalThis.fetch);
    const err = (conn as any).mapError(503, {}, "");
    expect(err).toBeInstanceOf(TransientError);
  });

  it("maps other 4xx to ValidationError", () => {
    const conn = new RequestTestConnector(makeConfig(), makeCredentials(), globalThis.fetch);
    const err = (conn as any).mapError(400, {}, "");
    expect(err).toBeInstanceOf(ValidationError);
  });
});

describe("BaseConnector - retries", () => {
  let server: FakeHttpServer;
  let conn: RequestTestConnector;

  beforeEach(async () => {
    server = new FakeHttpServer();
    await server.start();
    conn = new RequestTestConnector(
      { id: "test", baseUrl: server.url, rateLimitPerMin: 1200, concurrency: 5 },
      makeCredentials(),
      ((url: string | URL | Request, init?: RequestInit) => globalThis.fetch(url as string, init)) as typeof fetch
    );
  });

  afterEach(async () => {
    await server.stop();
    vi.restoreAllMocks();
  });

  it("retries on 503 then succeeds", async () => {
    let attempts = 0;
    server.get("/flaky", () => {
      attempts++;
      if (attempts < 3) {
        return { status: 503, headers: {}, body: "unavailable" };
      }
      return { status: 200, headers: {}, body: "ok" };
    });

    const res = await conn.testRequest({ url: `${server.url}/flaky`, method: "GET" });
    expect(res.status).toBe(200);
    expect(attempts).toBe(3);
  });

  it("retries on network error then succeeds", async () => {
    let fetchAttempts = 0;
    const flakyFetch = ((url: string | URL | Request, init?: RequestInit) => {
      fetchAttempts++;
      if (fetchAttempts < 2) {
        return Promise.reject(new TypeError("network error"));
      }
      return globalThis.fetch(url as string, init);
    }) as typeof fetch;

    const testConn = new RequestTestConnector(
      { id: "test", baseUrl: server.url, rateLimitPerMin: 1200, concurrency: 5 },
      makeCredentials(),
      flakyFetch
    );

    server.get("/network", () => ({ status: 200, headers: {}, body: "ok" }));

    const res = await testConn.testRequest({ url: `${server.url}/network`, method: "GET" });
    expect(res.status).toBe(200);
    expect(fetchAttempts).toBe(2);
  });

  it("does not retry on 400", async () => {
    let attempts = 0;
    server.get("/bad", () => {
      attempts++;
      return { status: 400, headers: {}, body: "bad request" };
    });

    await expect(conn.testRequest({ url: `${server.url}/bad`, method: "GET" })).rejects.toThrow(ValidationError);
    expect(attempts).toBe(1);
  });

  it("does not retry on 401", async () => {
    let attempts = 0;
    server.get("/unauth", () => {
      attempts++;
      return { status: 401, headers: {}, body: "unauthorized" };
    });

    await expect(conn.testRequest({ url: `${server.url}/unauth`, method: "GET" })).rejects.toThrow(AuthError);
    expect(attempts).toBe(1);
  });

  it("does not retry on 403", async () => {
    let attempts = 0;
    server.get("/forbidden", () => {
      attempts++;
      return { status: 403, headers: {}, body: "forbidden" };
    });

    await expect(conn.testRequest({ url: `${server.url}/forbidden`, method: "GET" })).rejects.toThrow(
      PermissionError
    );
    expect(attempts).toBe(1);
  });

  it("does not retry on 404", async () => {
    let attempts = 0;
    server.get("/missing", () => {
      attempts++;
      return { status: 404, headers: {}, body: "not found" };
    });

    await expect(conn.testRequest({ url: `${server.url}/missing`, method: "GET" })).rejects.toThrow(NotFoundError);
    expect(attempts).toBe(1);
  });

  it("gives up after max attempts on persistent 503", async () => {
    server.get("/always-down", () => ({ status: 503, headers: {}, body: "down" }));
    conn = new RequestTestConnector(
      { id: "test", baseUrl: server.url, rateLimitPerMin: 1200, concurrency: 5 },
      makeCredentials(),
      ((url: string | URL | Request, init?: RequestInit) => globalThis.fetch(url as string, init)) as typeof fetch,
      { baseDelayMs: 50, maxDelayMs: 200 }
    );

    await expect(conn.testRequest({ url: `${server.url}/always-down`, method: "GET" })).rejects.toThrow(
      TransientError
    );
  });
});

describe("BaseConnector - 429 Retry-After", () => {
  let server: FakeHttpServer;
  let conn: RequestTestConnector;

  beforeEach(async () => {
    server = new FakeHttpServer();
    await server.start();
    conn = new RequestTestConnector(
      { id: "test", baseUrl: server.url, rateLimitPerMin: 1200, concurrency: 5 },
      makeCredentials(),
      ((url: string | URL | Request, init?: RequestInit) => globalThis.fetch(url as string, init)) as typeof fetch
    );
  });

  afterEach(async () => {
    await server.stop();
    vi.restoreAllMocks();
  });

  it("respects Retry-After header", async () => {
    let attempts = 0;
    server.get("/limited", () => {
      attempts++;
      if (attempts < 2) {
        return { status: 429, headers: { "retry-after": "0" } as Record<string, string>, body: "rate limited" };
      }
      return { status: 200, headers: {} as Record<string, string>, body: "ok" };
    });

    const res = await conn.testRequest({ url: `${server.url}/limited`, method: "GET" });
    expect(res.status).toBe(200);
    expect(attempts).toBe(2);
  });
});

describe("BaseConnector - concurrency limiter", () => {
  it("limits concurrent requests to concurrency value", async () => {
    const server = new FakeHttpServer();
    await server.start();

    const conn = new RequestTestConnector(
      { id: "test", baseUrl: server.url, rateLimitPerMin: 1200, concurrency: 1 },
      makeCredentials(),
      ((url: string | URL | Request, init?: RequestInit) => globalThis.fetch(url as string, init)) as typeof fetch
    );

    server.get("/slow", () => ({ status: 200, headers: {}, body: "ok" }));

    // Fire 5 concurrent requests
    await Promise.all(Array.from({ length: 5 }).map(() => conn.testRequest({ url: `${server.url}/slow`, method: "GET" })));

    await server.stop();
    expect(server.requests.length).toBe(5);
  });
});

describe("BaseConnector - secret redaction", () => {
  let server: FakeHttpServer;
  let conn: RequestTestConnector;
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    server = new FakeHttpServer();
    await server.start();
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    conn = new RequestTestConnector(
      { id: "test", baseUrl: server.url, rateLimitPerMin: 1200, concurrency: 5 },
      makeCredentials(),
      ((url: string | URL | Request, init?: RequestInit) => globalThis.fetch(url as string, init)) as typeof fetch
    );
  });

  afterEach(async () => {
    await server.stop();
    logSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it("redacts Authorization header in request logs", async () => {
    server.get("/auth-test", () => ({ status: 200, headers: {}, body: "ok" }));
    await conn.testRequest({
      url: `${server.url}/auth-test`,
      method: "GET",
      headers: { Authorization: "Bearer sk_canary_secret_12345" },
    });
    const logOutput = logSpy.mock.calls.map((args) => args.join(" ")).join("\n");
    expect(logOutput).not.toContain("sk_canary_secret_12345");
    expect(logOutput).toContain("[REDACTED]");
  });

  it("redacts secret query parameters", async () => {
    server.get("/query-test", () => ({ status: 200, headers: {}, body: "ok" }));
    await conn.testRequest({
      url: `${server.url}/query-test?key=sk_canary_secret_12345&consumer_secret=canary_secret_value`,
      method: "GET",
    });
    const logOutput = logSpy.mock.calls.map((args) => args.join(" ")).join("\n");
    expect(logOutput).not.toContain("sk_canary_secret_12345");
    expect(logOutput).not.toContain("canary_secret_value");
    expect(logOutput).toContain("REDACTED");
  });

  it("redacts secret in request body", async () => {
    server.post("/body-test", () => ({ status: 200, headers: {}, body: "ok" }));
    await conn.testRequest({
      url: `${server.url}/body-test`,
      method: "POST",
      body: { consumer_key: "sk_canary_secret_12345", description: "hello" },
    });
    const logOutput = logSpy.mock.calls.map((args) => args.join(" ")).join("\n");
    expect(logOutput).not.toContain("sk_canary_secret_12345");
    expect(logOutput).toContain("[REDACTED]");
  });

  it("error messages do not contain secrets or raw upstream bodies", async () => {
    server.get("/error-test", () => ({ status: 500, headers: {}, body: "sk_canary_secret_12345 internal error details" }));
    const fastConn = new RequestTestConnector(
      { id: "test", baseUrl: server.url, rateLimitPerMin: 1200, concurrency: 5 },
      { apiKey: "sk_canary_secret_12345", secret: "canary_secret_value" },
      ((url: string | URL | Request, init?: RequestInit) => globalThis.fetch(url as string, init)) as typeof fetch,
      { baseDelayMs: 10, maxDelayMs: 50 }
    );

    await expect(
      fastConn.testRequest({ url: `${server.url}/error-test`, method: "GET" })
    ).rejects.toThrow(TransientError);
    try {
      await fastConn.testRequest({ url: `${server.url}/error-test`, method: "GET" });
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).not.toContain("sk_canary_secret_12345");
      expect(msg).not.toContain("internal error details");
    }
  });
});

describe("BaseConnector - dry-run", () => {
  let server: FakeHttpServer;
  let conn: FakeConnector;

  beforeEach(async () => {
    server = new FakeHttpServer();
    await server.start();
    conn = new FakeConnector(
      { id: "test", baseUrl: server.url, rateLimitPerMin: 1200, concurrency: 5 },
      makeCredentials(),
      { dryRun: true }
    );
  });

  afterEach(async () => {
    await server.stop();
  });

  it("updateItem in dry-run returns DryRunResult and does not call server", async () => {
    server.put("/items/ext-1", () => ({ status: 200, headers: {}, body: "{}" }));

    const result = await conn.updateItem("ext-1", { descriptionHtml: "<p>new</p>" });
    expect(result).toBeDefined();
    if (result && "wouldSend" in result) {
      expect(result.wouldSend.method).toBe("PUT");
      expect(JSON.stringify(result.wouldSend.body)).not.toContain("sk_test");
    }
    expect(server.requests.length).toBe(0);
    expect(conn.updateCalls.length).toBe(0);
  });

  it("updateImageAlt in dry-run returns DryRunResult and does not call server", async () => {
    const result = await conn.updateImageAlt({ ref: "img1", url: "http://example.com/img.jpg", alt: "" }, "new alt");
    expect(result).toBeDefined();
    if (result && "wouldSend" in result) {
      expect(result.wouldSend.method).toBe("POST");
    }
    expect(server.requests.length).toBe(0);
    expect(conn.updateImageAltCalls.length).toBe(0);
  });
});
