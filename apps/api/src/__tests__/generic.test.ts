import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import http from "http";
import crypto from "crypto";
import request from "supertest";
import { prisma } from "../lib/db";
import { hashPassword } from "../lib/auth";
import { _resetEnvForTest } from "../config/env";
import { GenericConnector } from "../connectors/generic";
import { setSsrfLookup } from "../lib/ssrf";
import { createApp } from "../app";
import { buildGenericConnectorWithWebhook } from "../connectors/registry";

const SECRET = "test-webhook-secret-0123456789";

function hmac(secret: string, timestamp: string, body: string): string {
  return crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

type ServerMode = { status?: number; delayMs?: number; hang?: boolean };

function startWebhookServer(mode: ServerMode = {}) {
  const calls: Array<{ body: any; headers: Record<string, string> }> = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      calls.push({ body: JSON.parse(raw || "{}"), headers: req.headers as Record<string, string> });
      if (mode.hang) {
        // never respond
        return;
      }
      if (mode.delayMs) setTimeout(() => res.writeHead(mode.status ?? 200, { "Content-Type": "application/json" }).end("{}"), mode.delayMs);
      else res.writeHead(mode.status ?? 200, { "Content-Type": "application/json" }).end("{}");
    });
  });
  return { server, calls };
}

function listen(server: http.Server): Promise<string> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    const addr = server.address() as any;
    resolve(`http://127.0.0.1:${addr.port}`);
  }));
}

function makeConnector(webhookUrl: string, opts: any = {}) {
  return new GenericConnector(
    { id: "s1", baseUrl: "https://example.com", platform: "GENERIC", rateLimitPerMin: 100, concurrency: 5 },
    {},
    { items: new Map(), webhookUrl, webhookSecret: SECRET, ...opts }
  );
}

async function makeWorkspaceUserSite(opts: { webhookUrl?: string } = {}) {
  await prisma.user.deleteMany({ where: { email: "genowner@test.com" } });
  await prisma.workspace.deleteMany({ where: { name: "Generic Test Workspace" } });
  const workspace = await prisma.workspace.create({ data: { name: "Generic Test Workspace" } });
  const hash = await hashPassword("GenericOwnerPass123!");
  const user = await prisma.user.create({
    data: { email: "genowner@test.com", passwordHash: hash, role: "admin", isActive: true, workspaceId: workspace.id },
  });
  const site = await prisma.site.create({
    data: {
      name: "Generic Store",
      baseUrl: "https://example.com",
      platform: "GENERIC",
      seoPlugin: "NONE",
      rateLimitPerMin: 100,
      concurrency: 5,
      workspaceId: workspace.id,
      ...(opts.webhookUrl ? { webhookUrl: opts.webhookUrl } : {}),
    },
  });
  return { workspace, user, site };
}

async function login(app: any) {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email: "genowner@test.com", password: "GenericOwnerPass123!" })
    .set("X-Requested-With", "ssa")
    .set("Content-Type", "application/json");
  expect(res.status).toBe(200);
  const setCookie = res.headers["set-cookie"];
  return Array.isArray(setCookie) ? setCookie : [setCookie!];
}

describe("GenericConnector webhook", () => {
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    const s = startWebhookServer();
    server = s.server;
    base = await listen(server);
  });

  afterAll(async () => {
    await new Promise((r) => server.close(r));
  });

  it("sends HMAC-signed webhook with idempotency key (independently verified)", async () => {
    const s = startWebhookServer();
    const url = await listen(s.server);
    const c = makeConnector(url);
    await c.updateItem("p1", { seoTitle: "New Title", seoDescription: "meta" });

    expect(s.calls).toHaveLength(1);
    const { body, headers } = s.calls[0];
    expect(body.externalId).toBe("p1");
    expect(body.seoTitle).toBe("New Title");
    expect(headers["x-ssa-idempotency-key"]).toMatch(/^p1:/);
    const ts = headers["x-ssa-timestamp"];
    expect(ts).toBeTruthy();
    const expected = hmac(SECRET, ts, JSON.stringify(body));
    expect(headers["x-ssa-signature"]).toBe(expected);
    // secret never appears in headers/body
    expect(JSON.stringify(headers)).not.toContain(SECRET);
    expect(JSON.stringify(body)).not.toContain(SECRET);
    await new Promise((r) => s.server.close(r));
  });

  it("retries on 5xx and succeeds", async () => {
    let attempts = 0;
    const s = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        attempts++;
        if (attempts < 3) res.writeHead(500).end();
        else res.writeHead(200).end("{}");
      });
    });
    const url = await listen(s);
    const c = makeConnector(url);
    await c.updateItem("p1", { seoTitle: "x" });
    expect(attempts).toBe(3);
    expect(c.webhookCalls).toHaveLength(1);
    await new Promise((r) => s.close(r));
  });

  it("does not retry on 4xx and rejects", async () => {
    let attempts = 0;
    const s = http.createServer((req, res) => {
      attempts++;
      res.writeHead(400).end("bad");
    });
    const url = await listen(s);
    const c = makeConnector(url);
    await expect(c.updateItem("p1", { seoTitle: "x" })).rejects.toThrow(/400/);
    expect(attempts).toBe(1);
    expect(c.webhookFailures).toContainEqual({ status: 400 });
    await new Promise((r) => s.close(r));
  });

  it("times out and retries then fails", async () => {
    const s = http.createServer(() => {
      // hang
    });
    const url = await listen(s);
    const c = makeConnector(url, { timeoutMs: 200 });
    await expect(c.updateItem("p1", { seoTitle: "x" })).rejects.toThrow();
    await new Promise((r) => s.close(r));
  }, 20000);

  it("rewrites imageAlt via webhook when enabled", async () => {
    const s = startWebhookServer();
    const url = await listen(s.server);
    const c = makeConnector(url);
    await c.updateImageAlt({ ref: "img1", url: "https://example.com/i.jpg", alt: "old" }, "New alt");
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].body.imageAlt).toBe("New alt");
    await new Promise((r) => s.server.close(r));
  });

  it("dry-run without webhook does not send", async () => {
    const c = new GenericConnector(
      { id: "s1", baseUrl: "https://example.com", platform: "GENERIC", rateLimitPerMin: 100, concurrency: 5 },
      {},
      { items: new Map(), dryRun: true }
    );
    await expect(c.updateItem("p1", { seoTitle: "x" })).resolves.toBeTruthy();
    expect(c.webhookCalls).toHaveLength(0);
  });

  it("throws without webhook when not dry-run", async () => {
    const c = new GenericConnector(
      { id: "s1", baseUrl: "https://example.com", platform: "GENERIC", rateLimitPerMin: 100, concurrency: 5 },
      {},
      { items: new Map() }
    );
    await expect(c.updateItem("p1", { seoTitle: "x" })).rejects.toThrow(/no direct write/i);
  });
});

describe("GenericConnector SSRF", () => {
  it("rejects metadata IP (https)", async () => {
    const c = makeConnector("https://169.254.169.254/latest/meta-data/");
    await expect(c.updateItem("p1", { seoTitle: "x" })).rejects.toThrow(/private|invalid|resolve/i);
  });

  it("rejects private IP over http (non-localhost)", async () => {
    const c = makeConnector("http://10.0.0.5/hook");
    await expect(c.updateItem("p1", { seoTitle: "x" })).rejects.toThrow(/private|https|invalid/i);
  });

  it("rejects URL credentials", async () => {
    const c = makeConnector("https://user:pass@example.com/hook");
    await expect(c.updateItem("p1", { seoTitle: "x" })).rejects.toThrow(/credentials/i);
  });

  it("rejects hostname resolving to private address", async () => {
    setSsrfLookup(async () => ["127.0.0.1"]);
    const c = makeConnector("https://evil.test/hook");
    await expect(c.updateItem("p1", { seoTitle: "x" })).rejects.toThrow(/private/);
    setSsrfLookup(null);
  });
});

describe("Generic import/export routes", () => {
  let app: any;
  let cookies: string[];
  let siteId: string;

  beforeEach(async () => {
    _resetEnvForTest();
    const { workspace, user, site } = await makeWorkspaceUserSite({ webhookUrl: "https://hooks.example.com/hook" });
    siteId = site.id;
    app = createApp();
    cookies = await login(app);
  });

  afterEach(async () => {
    await prisma.publishingLog.deleteMany({ where: { item: { siteId } } });
    await prisma.generatedContent.deleteMany({ where: { item: { siteId } } });
    await prisma.item.deleteMany({ where: { siteId } });
    await prisma.site.deleteMany({ where: { id: siteId } });
    await prisma.user.deleteMany({ where: { email: "genowner@test.com" } });
    await prisma.workspace.deleteMany({ where: { name: "Generic Test Workspace" } });
  });

  it("imports CSV with column mapping and stores link targets", async () => {
    const csv = [
      "url,title,links",
      "https://example.com/a,Product A,https://example.com/b",
      "https://example.com/b,Product B,",
    ].join("\n");
    const res = await request(app)
      .post(`/api/sites/${siteId}/import/generic`)
      .set("Cookie", cookies)
      .set("X-Requested-With", "ssa")
      .set("Content-Type", "application/json")
      .send({ content: csv, urlCol: "url", linksCols: ["links"], header: true });
    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(2);
    expect(res.body.linksStored).toBeGreaterThan(0);
  });

  it("exports CSV with formula-injection escaping and multi-line cells", async () => {
    await prisma.item.create({
      data: {
        siteId,
        contentType: "product",
        externalId: "p1",
        title: '=SUM(A1)',
        slug: "p1",
        url: "https://example.com/p1",
      },
    } as any);
    const item = await prisma.item.findFirstOrThrow({ where: { siteId, externalId: "p1" } });
    await prisma.generatedContent.create({
      data: {
        itemId: item.id,
        version: 1,
        fields: {
          seoTitle: "=cmd|' /C calc'!A0",
          metaDescription: 'a,b"c',
          descriptionHtml: "<p>line1\nline2</p>",
          shortDescriptionHtml: "short",
          imageAlt: "@helloworld",
        },
        provider: "mock",
        model: "mock",
        promptVersion: 1,
        status: "APPROVED" as any,
      },
    } as any);

    const res = await request(app)
      .get(`/api/sites/${siteId}/export?format=csv&status=APPROVED`)
      .set("Cookie", cookies);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    const csv = res.text;
    // formula-prefixed values escaped with leading apostrophe
    expect(csv).toContain("'=SUM(A1)");
    expect(csv).toContain("'=cmd|' /C calc'!A0");
    expect(csv).toContain("'@helloworld");
    expect(csv).toContain("line1\nline2");
    // quoted because of comma/quote
    expect(csv).toMatch(/"a,b""c"/);
    // PublishingLog export
    const logs = await prisma.publishingLog.findMany({ where: { item: { siteId }, action: "export" } });
    expect(logs.length).toBeGreaterThan(0);
  });

  it("exports JSON and supports markPublished", async () => {
    await prisma.item.create({
      data: { siteId, contentType: "product", externalId: "p2", title: "P2", slug: "p2", url: "https://example.com/p2" },
    } as any);
    const item = await prisma.item.findFirstOrThrow({ where: { siteId, externalId: "p2" } });
    await prisma.generatedContent.create({
      data: {
        itemId: item.id,
        version: 1,
        fields: { seoTitle: "P2 SEO", metaDescription: "meta", descriptionHtml: "<p>d</p>", shortDescriptionHtml: "s", imageAlt: "alt" },
        provider: "mock",
        model: "mock",
        promptVersion: 1,
        status: "APPROVED" as any,
      },
    } as any);

    const res = await request(app)
      .get(`/api/sites/${siteId}/export?format=json&status=APPROVED&markPublished=1`)
      .set("Cookie", cookies);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    const logs = await prisma.publishingLog.findMany({ where: { item: { siteId }, action: "export-publish" } });
    expect(logs.length).toBeGreaterThan(0);
    const updated = await prisma.generatedContent.findFirst({ where: { item: { siteId }, status: "PUBLISHED" } });
    expect(updated).toBeTruthy();
  });

  it("builds a generic connector with webhook from site config", async () => {
    const c = await buildGenericConnectorWithWebhook(siteId);
    expect(c).toBeTruthy();
    expect(c).toBeInstanceOf(GenericConnector);
  });
});
