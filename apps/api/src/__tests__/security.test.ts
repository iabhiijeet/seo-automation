import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { prisma } from "../lib/db";
import { hashPassword } from "../lib/auth";
import { assertSafeWebhookUrl, setSsrfLookup } from "../lib/ssrf";
import { defaultRegistry } from "../connectors/registry";
import { FakeConnector } from "../connectors/__tests__/fake-connector";

interface EnumeratedRoute {
  method: string;
  path: string;
}

function enumerateRoutes(app: any): EnumeratedRoute[] {
  const stack = app._router?.stack ?? app.router?.stack ?? [];
  const routes: EnumeratedRoute[] = [];
  for (const layer of stack) {
    if (!layer.route) continue;
    for (const [method, enabled] of Object.entries(layer.route.methods ?? {})) {
      if (!enabled) continue;
      const path = layer.route.path as string;
      routes.push({ method: method.toUpperCase(), path });
    }
  }
  return routes;
}

let app: any;
let routes: EnumeratedRoute[] = [];

beforeAll(() => {
  defaultRegistry.register("WOOCOMMERCE", (config: any, credentials: any) => new FakeConnector(config, credentials));
  app = createApp();
  routes = enumerateRoutes(app);
});

describe("Security hardening (Prompt #26)", () => {
  it("enumerates the Express routes at test time", () => {
    expect(routes.length).toBeGreaterThanOrEqual(40);
    expect(routes).toContainEqual({ method: "GET", path: "/api/sites/:id/projection" });
    expect(routes).toContainEqual({ method: "PATCH", path: "/api/settings" });
  });

  it("returns 401 without a session for every route except GET /health and POST /api/auth/login", async () => {
    const publicRoutes = new Set(["GET /health", "POST /api/auth/login"]);
    const checked: string[] = [];
    for (const r of routes) {
      const key = `${r.method} ${r.path}`;
      if (publicRoutes.has(key)) continue;
      const url = r.path.replace(/:[A-Za-z0-9_]+/g, "nonexistent-id");
      const req = (request(app) as any)[r.method.toLowerCase()](url);
      if (["POST", "PUT", "PATCH", "DELETE"].includes(r.method)) {
        req.set("X-Requested-With", "ssa").send({});
      }
      const res = await req;
      expect(res.status, `${key} should require auth`).toBe(401);
      checked.push(key);
    }
    expect(checked.length).toBe(routes.length - publicRoutes.size);
  });

  it("rejects missing X-Requested-With on every state-changing /api route", async () => {
    let checked = 0;
    for (const r of routes) {
      if (!["POST", "PUT", "PATCH", "DELETE"].includes(r.method) || !r.path.startsWith("/api")) continue;
      const url = r.path.replace(/:[A-Za-z0-9_]+/g, "nonexistent-id");
      // No X-Requested-With and no application/json content type.
      const res = await (request(app) as any)[r.method.toLowerCase()](url).set("Content-Type", "text/plain");
      expect(res.status, `${r.method} ${r.path} should reject missing CSRF header`).toBe(403);
      expect(res.body.error).toMatch(/CSRF/i);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(20);
  });

  it("rejects non-admin users on admin-only routes", async () => {
    const tag = `sec-admin-${Date.now()}-${Math.random()}`;
    const workspace = await prisma.workspace.create({ data: { name: tag } });
    const email = `${tag}@test.com`;
    const password = "SecPass123!";
    await prisma.user.create({
      data: { email, passwordHash: await hashPassword(password), role: "member", isActive: true, workspaceId: workspace.id },
    });
    const login = await request(app).post("/api/auth/login").send({ email, password }).set("X-Requested-With", "ssa");
    expect(login.status).toBe(200);
    const cookie = login.headers["set-cookie"];

    const res = await request(app)
      .patch("/api/settings")
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({ generateCostCapUsd: 100 });
    expect(res.status).toBe(403);
  });

  it("returns 404 for every cross-workspace parameterized id route", async () => {
    const tag = `sec-iso-${Date.now()}-${Math.random()}`;
    const wsA = await prisma.workspace.create({ data: { name: `${tag}-A` } });
    const wsB = await prisma.workspace.create({ data: { name: `${tag}-B` } });
    const email = `${tag}@test.com`;
    const password = "SecPass123!";
    await prisma.user.create({
      data: { email, passwordHash: await hashPassword(password), role: "admin", isActive: true, workspaceId: wsA.id },
    });
    const login = await request(app).post("/api/auth/login").send({ email, password }).set("X-Requested-With", "ssa");
    const cookie = login.headers["set-cookie"];

    // Resources belonging to workspace B.
    const siteB = await prisma.site.create({
      data: { workspaceId: wsB.id, name: `${tag}-site`, baseUrl: "https://iso-b.example", platform: "WOOCOMMERCE", seoPlugin: "RANKMATH" },
    });
    const itemB = await prisma.item.create({
      data: { siteId: siteB.id, externalId: `${tag}-item`, contentType: "product", title: "B", status: "AWAITING_APPROVAL" },
    });
    const contentB = await prisma.generatedContent.create({
      data: {
        itemId: itemB.id,
        version: 1,
        fields: { seoTitle: "B", seoDescription: "B", descriptionHtml: "<p>B</p>" },
        provider: "mock",
        model: "mock-model",
        promptVersion: 1,
        status: "VALID",
      },
    });
    const batchB = await prisma.batch.create({
      data: { siteId: siteB.id, step: "GENERATE", status: "QUEUED", requestedBy: null, totals: {}, maxItems: 10 },
    });
    const linkB = await prisma.itemLinkTarget.create({
      data: { itemId: itemB.id, targetUrl: "https://iso-b.example/other", position: 1, status: "PENDING", source: "manual" },
    });

    const ids: Record<string, string> = {
      siteId: siteB.id,
      itemId: itemB.id,
      contentId: contentB.id,
      linkId: linkB.id,
      id: "",
    };

    const bodyFor = (path: string) => {
      if (path.endsWith("/publish")) return { contentId: contentB.id };
      if (path.endsWith("/links")) return { links: [] };
      if (path.includes("/links/")) return { status: "EXCLUDED" };
      if (path.startsWith("/api/content/") && path !== "/api/content/pending") return { fields: { seoTitle: "x" } };
      return {};
    };

    let checked = 0;
    for (const r of routes) {
      if (!r.path.includes(":")) continue;
      const url = r.path.replace(/:([A-Za-z0-9_]+)/g, (_m, name: string) => {
        if (name === "id") {
          if (r.path.startsWith("/api/sites")) return ids.siteId;
          if (r.path.startsWith("/api/items")) return ids.itemId;
          if (r.path.startsWith("/api/content")) return ids.contentId;
          if (r.path.startsWith("/api/batches")) return batchB.id;
          return "nonexistent-id";
        }
        return ids[name] ?? "nonexistent-id";
      });
      const req = (request(app) as any)[r.method.toLowerCase()](url).set("Cookie", cookie);
      if (["POST", "PUT", "PATCH", "DELETE"].includes(r.method)) {
        req.set("X-Requested-With", "ssa").send(bodyFor(r.path));
      }
      const res = await req;
      expect(res.status, `${r.method} ${r.path} should be workspace-isolated`).toBe(404);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(20);
  });

  it("sets helmet headers and httpOnly + SameSite session cookies", async () => {
    const health = await request(app).get("/health");
    expect(health.status).toBe(200);
    expect(health.headers["x-content-type-options"]).toBe("nosniff");
    expect(health.headers["content-security-policy"]).toBeTruthy();
    expect(health.headers["referrer-policy"]).toBeTruthy();
    expect(health.headers["x-powered-by"]).toBeUndefined();

    const tag = `sec-cookie-${Date.now()}-${Math.random()}`;
    const workspace = await prisma.workspace.create({ data: { name: tag } });
    const email = `${tag}@test.com`;
    const password = "SecPass123!";
    await prisma.user.create({
      data: { email, passwordHash: await hashPassword(password), role: "admin", isActive: true, workspaceId: workspace.id },
    });
    const login = await request(app).post("/api/auth/login").send({ email, password }).set("X-Requested-With", "ssa");
    expect(login.status).toBe(200);
    const sc: string[] = Array.isArray(login.headers["set-cookie"])
      ? login.headers["set-cookie"]
      : [login.headers["set-cookie"]];
    expect(sc.some((c) => /HttpOnly/i.test(c) && /SameSite=Lax/i.test(c))).toBe(true);
  });

  it("keeps the SSRF protections green", async () => {
    await expect(assertSafeWebhookUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow();
    await expect(assertSafeWebhookUrl("http://10.0.0.5/hook")).rejects.toThrow();
    await expect(assertSafeWebhookUrl("https://user:pass@evil.example/hook")).rejects.toThrow();
    setSsrfLookup(async () => ["127.0.0.1"]);
    try {
      await expect(assertSafeWebhookUrl("https://evil.example/hook")).rejects.toThrow();
    } finally {
      setSsrfLookup(null);
    }
  });
});
