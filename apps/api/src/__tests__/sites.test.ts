import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { hashPassword } from "../lib/auth";
import { prisma } from "../lib/db";
import { FakeConnector } from "../connectors/__tests__/fake-connector.js";
import { _resetEnvForTest } from "../config/env";

async function createAuthenticatedUser() {
  await prisma.user.deleteMany({ where: { email: "siteowner@test.com" } });
  await prisma.workspace.deleteMany({ where: { name: "Site Test Workspace" } });

  const workspace = await prisma.workspace.create({
    data: { name: "Site Test Workspace" },
  });

  const hash = await hashPassword("SiteOwnerPass123!");
  const user = await prisma.user.create({
    data: {
      email: "siteowner@test.com",
      passwordHash: hash,
      role: "admin",
      isActive: true,
      workspaceId: workspace.id,
    },
  });

  return { workspace, user };
}

async function loginAs(app: any, email: string, password: string): Promise<string[]> {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("X-Requested-With", "ssa")
    .set("Content-Type", "application/json");
  expect(res.status).toBe(200);
  const setCookie = res.headers["set-cookie"];
  return Array.isArray(setCookie) ? setCookie : [setCookie!];
}

function makeSiteInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "Test Store",
    baseUrl: "https://example.com",
    platform: "WOOCOMMERCE" as const,
    ...overrides,
  };
}

async function createAppWithFakeConnector(): Promise<any> {
  vi.resetModules();
  const { createApp: createAppFresh } = await import("../app.js");
  const app = createAppFresh();
  const { defaultRegistry: reg } = await import("../connectors/registry.js");
  reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
    return new FakeConnector(config, credentials);
  });
  return app;
}

describe("Sites API", () => {
  beforeEach(() => {
    _resetEnvForTest();
  });

  afterEach(async () => {
    await prisma.item.deleteMany({});
    await prisma.site.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.workspace.deleteMany({});
    await prisma.$disconnect();
    _resetEnvForTest();
    vi.resetModules();
  });

  describe("Authentication", () => {
    it("returns 401 without login", async () => {
      const app = await createAppWithFakeConnector();
      const res = await request(app).get("/api/sites");
      expect(res.status).toBe(401);
    });
  });

  describe("CRUD", () => {
    let app: any;
    let cookie: string[];

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "siteowner@test.com", "SiteOwnerPass123!");
    });

    it("creates a site without credentials", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      expect(res.body.name).toBe("Test Store");
      expect(res.body.baseUrl).toBe("https://example.com");
      expect(res.body.platform).toBe("WOOCOMMERCE");
      expect(res.body.seoPlugin).toBe("RANKMATH");
      expect(res.body.status).toBe("ACTIVE");
      expect(res.body.encryptedCredentials).toBeUndefined();
      const bodyStr = JSON.stringify(res.body);
      expect(bodyStr).not.toContain("canary");
    });

    it("creates a site with credentials and never exposes them", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({
          ...makeSiteInput(),
          credentials: {
            consumerKey: "ck_canary_key_12345",
            consumerSecret: "cs_canary_secret_67890",
          },
        })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(201);
      expect(res.body.encryptedCredentials).toBeUndefined();
      const bodyStr = JSON.stringify(res.body);
      expect(bodyStr).not.toContain("ck_canary_key_12345");
      expect(bodyStr).not.toContain("cs_canary_secret_67890");
    });

    it("lists sites with credentialStatus and item counts", async () => {
      await request(app)
        .post("/api/sites")
        .send({
          ...makeSiteInput(),
          credentials: { consumerKey: "ck_key", consumerSecret: "cs_secret" },
        })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      const res = await request(app)
        .get("/api/sites")
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.sites).toHaveLength(1);
      const site = res.body.sites[0];
      expect(site.credentialStatus).toEqual({
        consumerKey: true,
        consumerSecret: true,
        wpUsername: false,
        wpAppPassword: false,
      });
      expect(site.itemCount).toBe(0);
      expect(site.itemCountByStatus).toEqual({});
      expect(site.encryptedCredentials).toBeUndefined();
    });

    it("gets site detail with credentialStatus", async () => {
      const createRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      const res = await request(app)
        .get(`/api/sites/${createRes.body.id}`)
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(createRes.body.id);
      expect(res.body.encryptedCredentials).toBeUndefined();
      expect(res.body.credentialStatus).toEqual({
        consumerKey: false,
        consumerSecret: false,
        wpUsername: false,
        wpAppPassword: false,
      });
    });

    it("returns 404 for another workspace's site", async () => {
      const createRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      await prisma.user.deleteMany({ where: { email: "other@test.com" } });
      await prisma.workspace.deleteMany({ where: { name: "Other Workspace" } });
      const otherWorkspace = await prisma.workspace.create({ data: { name: "Other Workspace" } });
      const otherHash = await hashPassword("OtherPass123!");
      await prisma.user.create({
        data: {
          email: "other@test.com",
          passwordHash: otherHash,
          role: "admin",
          isActive: true,
          workspaceId: otherWorkspace.id,
        },
      });

      const otherCookie = await loginAs(app, "other@test.com", "OtherPass123!");

      const res = await request(app)
        .get(`/api/sites/${createRes.body.id}`)
        .set("Cookie", otherCookie);

      expect(res.status).toBe(404);
    });

    it("updates site settings", async () => {
      const createRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      const res = await request(app)
        .patch(`/api/sites/${createRes.body.id}`)
        .send({ name: "Updated Store", concurrency: 5 })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(200);
      expect(res.body.name).toBe("Updated Store");
      expect(res.body.concurrency).toBe(5);
    });

    it("updates credentials partially (merge)", async () => {
      const createRes = await request(app)
        .post("/api/sites")
        .send({
          ...makeSiteInput(),
          credentials: { consumerKey: "ck_initial", consumerSecret: "cs_initial" },
        })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      const res = await request(app)
        .patch(`/api/sites/${createRes.body.id}`)
        .send({ credentials: { wpUsername: "wp_user", wpAppPassword: "wp_pass" } })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(200);

      const detail = await request(app)
        .get(`/api/sites/${createRes.body.id}`)
        .set("Cookie", cookie);

      expect(detail.body.credentialStatus.consumerKey).toBe(true);
      expect(detail.body.credentialStatus.consumerSecret).toBe(true);
      expect(detail.body.credentialStatus.wpUsername).toBe(true);
      expect(detail.body.credentialStatus.wpAppPassword).toBe(true);
    });

    it("null removes a credential field", async () => {
      const createRes = await request(app)
        .post("/api/sites")
        .send({
          ...makeSiteInput(),
          credentials: {
            consumerKey: "ck_key",
            consumerSecret: "cs_secret",
            wpUsername: "wp_user",
            wpAppPassword: "wp_pass",
          },
        })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      await request(app)
        .patch(`/api/sites/${createRes.body.id}`)
        .send({ credentials: { wpAppPassword: null, wpUsername: null } })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      const detail = await request(app)
        .get(`/api/sites/${createRes.body.id}`)
        .set("Cookie", cookie);

      expect(detail.body.credentialStatus.wpAppPassword).toBe(false);
      expect(detail.body.credentialStatus.wpUsername).toBe(false);
    });

    it("deletes site with no items", async () => {
      const createRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      const res = await request(app)
        .delete(`/api/sites/${createRes.body.id}`)
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);

      const getRes = await request(app)
        .get(`/api/sites/${createRes.body.id}`)
        .set("Cookie", cookie);
      expect(getRes.status).toBe(404);
    });

    it("refuses delete when items exist (409)", async () => {
      const createRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      await prisma.item.create({
        data: {
          siteId: createRes.body.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Test Product",
          slug: "test-product",
          url: "https://example.com/product/1",
        },
      });

      const res = await request(app)
        .delete(`/api/sites/${createRes.body.id}`)
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(409);
    });
  });

  describe("Validation", () => {
    let app: any;
    let cookie: string[];

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "siteowner@test.com", "SiteOwnerPass123!");
    });

    it("rejects http URL for non-localhost", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({ ...makeSiteInput(), baseUrl: "http://example.com" })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(400);
    });

    it("rejects URL with path", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({ ...makeSiteInput(), baseUrl: "https://example.com/shop" })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(400);
    });

    it("rejects URL with embedded credentials", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({ ...makeSiteInput(), baseUrl: "https://user:pass@example.com" })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(400);
    });

    it("rejects bad rateLimitPerMin range", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({ ...makeSiteInput(), rateLimitPerMin: 0 })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(400);
    });

    it("rejects bad concurrency range", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({ ...makeSiteInput(), concurrency: 11 })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(400);
    });

    it("rejects wpUsername without wpAppPassword", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({
          ...makeSiteInput(),
          credentials: { consumerKey: "ck", consumerSecret: "cs", wpUsername: "user" },
        })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(400);
    });

    it("normalizes trailing slash", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({ ...makeSiteInput(), baseUrl: "https://example.com/" })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(201);
      expect(res.body.baseUrl).toBe("https://example.com");
    });

    it("allows localhost http", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({ ...makeSiteInput(), baseUrl: "http://localhost:3000" })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(201);
      expect(res.body.baseUrl).toBe("http://localhost:3000");
    });
  });

  describe("Database ciphertext", () => {
    let app: any;
    let cookie: string[];
    let siteId: string;

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "siteowner@test.com", "SiteOwnerPass123!");

      const res = await request(app)
        .post("/api/sites")
        .send({
          ...makeSiteInput(),
          credentials: { consumerKey: "ck_canary_ciphertext_key", consumerSecret: "cs_canary_ciphertext_secret" },
        })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      siteId = res.body.id;
    });

    it("database column holds ciphertext that does not contain the canary", async () => {
      const site = await prisma.site.findUnique({ where: { id: siteId } });
      expect(site).toBeDefined();
      expect(site!.encryptedCredentials).toBeDefined();
      const ciphertext = site!.encryptedCredentials!;
      expect(ciphertext).not.toContain("ck_canary_ciphertext_key");
      expect(ciphertext).not.toContain("cs_canary_ciphertext_secret");
    });
  });

  describe("Test connection", () => {
    let app: any;
    let cookie: string[];
    let siteId: string;

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "siteowner@test.com", "SiteOwnerPass123!");

      const res = await request(app)
        .post("/api/sites")
        .send({
          ...makeSiteInput(),
          credentials: { consumerKey: "ck_test", consumerSecret: "cs_test" },
        })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      siteId = res.body.id;
    });

    it("returns capability report and updates status", async () => {
      const res = await request(app)
        .post(`/api/sites/${siteId}/test`)
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.status).toBe("ACTIVE");
      expect(res.body.capabilities).toEqual({
        read: true,
        write: false,
        seo: true,
        imageAlt: false,
      });
      const detailByName = Object.fromEntries(
        res.body.capabilitiesDetail.map((d: any) => [d.name, d])
      );
      expect(detailByName.read.status).toBe("ok");
      expect(detailByName.write.status).toBe("unverified");
      expect(detailByName.seo.status).toBe("ok");
      expect(detailByName.imageAlt.status).toBe("unverified");
      expect(res.body.writableFields).toContain("descriptionHtml");
      const bodyStr = JSON.stringify(res.body);
      expect(bodyStr).not.toContain("ck_test");
      expect(bodyStr).not.toContain("cs_test");

      const site = await prisma.site.findUnique({ where: { id: siteId } });
      expect(site!.status).toBe("ACTIVE");
    });

    it("reports capability detail with write unverified until a write succeeds", async () => {
      const res = await request(app)
        .post(`/api/sites/${siteId}/test`)
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(200);
      expect(res.body.capabilitiesDetail).toEqual([
        {
          name: "read",
          status: "ok",
          detail: "Fake connector read check succeeded.",
        },
        {
          name: "write",
          status: "unverified",
          detail: expect.stringContaining("read-only"),
        },
        {
          name: "seo",
          status: "ok",
          detail: "Fake connector SEO adapter active.",
        },
        {
          name: "imageAlt",
          status: "unverified",
          detail: expect.stringContaining("users/me"),
        },
      ]);
    });

    it("rejects test for unregistered platform", async () => {
      const wpRes = await request(app)
        .post("/api/sites")
        .send({ ...makeSiteInput(), platform: "WORDPRESS" })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(wpRes.status).toBe(400);
      expect(wpRes.body.error).toContain("not implemented yet");
    });

    it("rate limit triggers after 6 requests per minute", async () => {
      for (let i = 0; i < 6; i++) {
        const res = await request(app)
          .post(`/api/sites/${siteId}/test`)
          .set("Cookie", cookie)
          .set("X-Requested-With", "ssa");
        expect(res.status).toBe(200);
      }

      const res = await request(app)
        .post(`/api/sites/${siteId}/test`)
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(429);
      expect(res.body.error).toContain("Too many test requests");
    });

    it("returns 400 when no credentials configured", async () => {
      const noCredRes = await request(app)
        .post("/api/sites")
        .send({ ...makeSiteInput(), baseUrl: "https://no-creds-example.com" })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(noCredRes.status).toBe(201);
      const noCredSiteId = noCredRes.body.id;

      const res = await request(app)
        .post(`/api/sites/${noCredSiteId}/test`)
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(400);
      expect(res.body.error).toContain("No credentials");
    });
  });

  describe("CSRF", () => {
    let app: any;
    let cookie: string[];

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "siteowner@test.com", "SiteOwnerPass123!");
    });

    it("requires CSRF header on POST /api/sites", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send("name=Test&baseUrl=https%3A%2F%2Fexample.com&platform=WOOCOMMERCE")
        .set("Cookie", cookie)
        .set("Content-Type", "application/x-www-form-urlencoded");

      expect(res.status).toBe(403);
    });

    it("accepts CSRF with X-Requested-With: ssa", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa")
        .set("Content-Type", "application/json");

      expect(res.status).toBe(201);
    });
  });

  describe("GENERIC platform", () => {
    let app: any;
    let cookie: string[];

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "siteowner@test.com", "SiteOwnerPass123!");
    });

    it("allows GENERIC site with empty credentials", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({
          ...makeSiteInput(),
          platform: "GENERIC",
          baseUrl: "https://generic-example.com",
          credentials: {},
        })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(201);
      expect(res.body.platform).toBe("GENERIC");
      expect(res.body.seoPlugin).toBe("NONE");
    });

    it("allows GENERIC site without credentials", async () => {
      const res = await request(app)
        .post("/api/sites")
        .send({
          ...makeSiteInput(),
          platform: "GENERIC",
          baseUrl: "https://generic-example2.com",
        })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(201);
      expect(res.body.platform).toBe("GENERIC");
    });
  });
});

describe("Site webhook + alt-write fields", () => {
  let app: any;
  let cookie: string[];

  beforeEach(async () => {
    app = await createAppWithFakeConnector();
    await createAuthenticatedUser();
    cookie = await loginAs(app, "siteowner@test.com", "SiteOwnerPass123!");
  });

  it("creates GENERIC site exposing webhookUrl + allowImageAltWrite but not the secret", async () => {
    const res = await request(app)
      .post("/api/sites")
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({
        ...makeSiteInput(),
        platform: "GENERIC",
        baseUrl: "https://generic-webhook.com",
        seoPlugin: "NONE",
        allowImageAltWrite: true,
        webhookUrl: "https://hooks.example.com/hook",
        webhookSecret: "super-secret-hook-value",
      });
    expect(res.status).toBe(201);
    expect(res.body.platform).toBe("GENERIC");
    expect(res.body.allowImageAltWrite).toBe(true);
    expect(res.body.webhookUrl).toBe("https://hooks.example.com/hook");
    const body = JSON.stringify(res.body);
    expect(body).not.toContain("super-secret-hook-value");
    expect(res.body.encryptedCredentials).toBeUndefined();
  });

  it("updates allowImageAltWrite and webhookUrl, and nulling webhookSecret clears it", async () => {
    const created = await request(app)
      .post("/api/sites")
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({
        ...makeSiteInput(),
        platform: "GENERIC",
        baseUrl: "https://generic-webhook2.com",
        allowImageAltWrite: false,
        webhookUrl: "https://hooks.example.com/hook",
      });
    expect(created.status).toBe(201);

    const siteId = created.body.id;
    const upd = await request(app)
      .patch(`/api/sites/${siteId}`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({ allowImageAltWrite: true, webhookSecret: null });
    expect(upd.status).toBe(200);
    expect(upd.body.allowImageAltWrite).toBe(true);
    expect(upd.body.webhookUrl).toBe("https://hooks.example.com/hook");
    expect(JSON.stringify(upd.body)).not.toContain("super-secret-hook-value");
  });

  it("rejects an invalid webhookUrl", async () => {
    const res = await request(app)
      .post("/api/sites")
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({
        ...makeSiteInput(),
        platform: "GENERIC",
        baseUrl: "https://generic-bad.com",
        webhookUrl: "not-a-url",
      });
    expect(res.status).toBe(400);
  });
});
