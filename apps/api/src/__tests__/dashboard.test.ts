import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { prisma } from "../lib/db";
import { hashPassword } from "../lib/auth";
import { _resetEnvForTest } from "../config/env";
import { FakeConnector } from "../connectors/__tests__/fake-connector.js";
import { livePublishAllowed } from "../services/publish";
import type { NormalizedItem } from "@siteseo/shared";

const PRODUCT: NormalizedItem = {
  externalId: "p1",
  contentType: "product",
  title: "Test Product",
  slug: "test-product",
  url: "https://example.com/test-product",
  descriptionHtml: "<p>Original description</p>",
  shortDescription: "Original short",
  category: ["cat"],
  brand: null,
  sku: null,
  attributes: [],
  images: [{ ref: "img1", url: "https://example.com/img1.jpg", alt: "original alt", position: 1 }],
  seo: { title: "orig title", description: "orig meta", focusKeyword: "kw" },
  extra: {},
} as unknown as NormalizedItem;

let app: any;
let cookie: string[];
let _workspaceId: string;
let siteId: string;
let seq = 0;

async function createUserAndLogin() {
  seq += 1;
  const email = `dash${seq}@test.com`;
  const password = `DashPass${seq}!`;
  await prisma.user.deleteMany({ where: { email } });
  const workspace = await prisma.workspace.create({ data: { name: `Dash Test Workspace ${seq}` } });
  _workspaceId = workspace.id;
  const hash = await hashPassword(password);
  await prisma.user.create({
    data: { email, passwordHash: hash, role: "admin", isActive: true, workspaceId: workspace.id },
  });
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("X-Requested-With", "ssa")
    .set("Content-Type", "application/json");
  expect(res.status).toBe(200);
  const sc = res.headers["set-cookie"];
  return Array.isArray(sc) ? sc : [sc];
}

async function makeSite(platform = "GENERIC") {
  const res = await request(app)
    .post("/api/sites")
    .set("Cookie", cookie)
    .set("X-Requested-With", "ssa")
    .send({
      name: "Dash Store",
      baseUrl: `https://${platform.toLowerCase()}.example.com`,
      platform,
      seoPlugin: "NONE",
      rateLimitPerMin: 100,
      concurrency: 5,
    });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function makeItemWithSnapshot(status: string, externalId = "p1") {
  const item = await prisma.item.create({
    data: {
      siteId,
      contentType: "product",
      externalId,
      title: `Item ${externalId}`,
      slug: externalId,
      url: `https://example.com/${externalId}`,
      status: status as any,
    },
  });
  await prisma.snapshot.create({
    data: { itemId: item.id, normalized: PRODUCT as any, raw: { ok: true } },
  });
  return item;
}

// Heavy I/O hook: bcrypt hash + login compare, dynamic module imports and
// multiple Prisma writes on the shared test DB.
beforeEach(async () => {
  _resetEnvForTest();
  const { defaultRegistry } = await import("../connectors/registry.js");
  defaultRegistry.register("WOOCOMMERCE", (config: any, credentials: any) => new FakeConnector(config, credentials));
  app = await (async () => {
    const { createApp } = await import("../app.js");
    return createApp();
  })();
  cookie = await createUserAndLogin();
  siteId = await makeSite("GENERIC");
}, 30_000);

afterEach(async () => {
  // central setupCleanup truncates all tables between tests
});

describe("System status", () => {
  it("returns booleans/names only (no key value)", async () => {
    const res = await request(app).get("/api/system/status").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(typeof res.body.livePublishEnabled).toBe("boolean");
    expect(typeof res.body.llmProvider).toBe("string");
    expect(typeof res.body.hasLlmKey).toBe("boolean");
    // reflects the live guard without hardcoding the flag; key is exposed only as a boolean
    expect(res.body.livePublishEnabled).toBe(livePublishAllowed());
    expect(typeof res.body.hasLlmKey).toBe("boolean");
    expect(Object.keys(res.body).sort()).toEqual(["hasLlmKey", "livePublishEnabled", "llmProvider"]);
    expect(JSON.stringify(res.body)).not.toMatch(/sk-|apiKey/i);
  });

  it("returns 401 without auth", async () => {
    const res = await request(app).get("/api/system/status");
    expect(res.status).toBe(401);
  });
});

describe("Stats", () => {
  it("returns grouped counts and progress for a site", async () => {
    await makeItemWithSnapshot("PENDING", "a");
    await makeItemWithSnapshot("AWAITING_APPROVAL", "b");
    await makeItemWithSnapshot("APPROVED", "c");
    await makeItemWithSnapshot("PUBLISHED", "d");
    await makeItemWithSnapshot("FAILED", "e");

    const res = await request(app).get("/api/stats").query({ siteId }).set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.totals.items).toBe(5);
    expect(res.body.counts.PENDING).toBe(1);
    expect(res.body.counts.AWAITING_APPROVAL).toBe(1);
    expect(res.body.counts.APPROVED).toBe(1);
    expect(res.body.counts.PUBLISHED).toBe(1);
    expect(res.body.counts.FAILED).toBe(1);
    // approved-or-beyond = APPROVED + PUBLISHING + PUBLISHED = 2
    expect(res.body.progress.approvedOrBeyond).toBe(2);
    expect(res.body.progress.total).toBe(5);
    expect(res.body.progress.percent).toBe(40);
  });

  it("returns 404 for another workspace's site and 400 for missing siteId", async () => {
    const res = await request(app).get("/api/stats").query({ siteId: "nope" }).set("Cookie", cookie);
    expect(res.status).toBe(404);
    const bad = await request(app).get("/api/stats").set("Cookie", cookie);
    expect(bad.status).toBe(400);
  });
});

describe("Content read", () => {
  it("returns full generated content for the review screen", async () => {
    const item = await makeItemWithSnapshot("PENDING");
    const created = await request(app)
      .post(`/api/items/${item.id}/generate`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({});
    expect(created.status).toBe(200);
    const contentId = created.body.generatedContentId;
    const res = await request(app).get(`/api/content/${contentId}`).set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(contentId);
    expect(res.body.fields).toBeDefined();
    expect(res.body.fields.seoTitle).toBeDefined();
    expect(res.body.status).toBe("VALID");
    expect(res.body.item.externalId).toBe("p1");
  });

  it("returns 404 for content in another workspace", async () => {
    const item = await makeItemWithSnapshot("PENDING");
    const created = await request(app)
      .post(`/api/items/${item.id}/generate`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({});
    expect(created.status).toBe(200);
    // second workspace user
    await prisma.user.deleteMany({ where: { email: "other@test.com" } });
    const otherWorkspace = await prisma.workspace.create({ data: { name: "Other Workspace" } });
    const hash = await hashPassword("OtherPass123!");
    await prisma.user.create({
      data: { email: "other@test.com", passwordHash: hash, role: "admin", isActive: true, workspaceId: otherWorkspace.id },
    });
    const otherRes = await request(app)
      .post("/api/auth/login")
      .send({ email: "other@test.com", password: "OtherPass123!" })
      .set("X-Requested-With", "ssa")
      .set("Content-Type", "application/json");
    const otherCookie = Array.isArray(otherRes.headers["set-cookie"]) ? otherRes.headers["set-cookie"] : [otherRes.headers["set-cookie"]];
    const res = await request(app).get(`/api/content/${created.body.generatedContentId}`).set("Cookie", otherCookie);
    expect(res.status).toBe(404);
  });
});

describe("Generate", () => {
  it("generates for a PENDING item and moves it to AWAITING_APPROVAL", async () => {
    const item = await makeItemWithSnapshot("PENDING");
    const res = await request(app)
      .post(`/api/items/${item.id}/generate`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.generatedContentId).toBeDefined();
    expect(res.body.validatorResult).toBeDefined();
    const updated = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(updated.status).toBe("AWAITING_APPROVAL");
    const content = await prisma.generatedContent.findFirstOrThrow({ where: { id: res.body.generatedContentId } });
    expect(content.status).toBe("VALID");
  });

  it("refuses to generate for APPROVED/PUBLISHING/PUBLISHED items", async () => {
    for (const status of ["APPROVED", "PUBLISHING", "PUBLISHED"]) {
      const item = await makeItemWithSnapshot(status, `p-${status}`);
      const res = await request(app)
        .post(`/api/items/${item.id}/generate`)
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa")
        .send({});
      expect(res.status).toBe(409);
      expect(res.body.error).toContain("Cannot generate");
    }
  });

  it("allows generate for FAILED (retry/regenerate) but not APPROVED", async () => {
    const failed = await makeItemWithSnapshot("FAILED", "pf");
    const ok = await request(app)
      .post(`/api/items/${failed.id}/generate`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({});
    expect(ok.status).toBe(200);
  });

  it("dry run does not create content or change status", async () => {
    const item = await makeItemWithSnapshot("PENDING", "pd");
    const before = await prisma.generatedContent.count({ where: { itemId: item.id } });
    const res = await request(app)
      .post(`/api/items/${item.id}/generate`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({ dryRun: true });
    expect(res.status).toBe(200);
    expect(res.body.dryRun).toBe(true);
    const after = await prisma.generatedContent.count({ where: { itemId: item.id } });
    expect(after).toBe(before);
    const updated = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(updated.status).toBe("PENDING");
  });

  it("returns 404 for another workspace's item and 400 when no snapshot", async () => {
    // cross-workspace 404 on generate
    const item = await makeItemWithSnapshot("PENDING", "px");
    await prisma.user.deleteMany({ where: { email: "other@test.com" } });
    const otherWorkspace = await prisma.workspace.create({ data: { name: "Other Workspace 2" } });
    const hash = await hashPassword("OtherPass123!");
    await prisma.user.create({
      data: { email: "other@test.com", passwordHash: hash, role: "admin", isActive: true, workspaceId: otherWorkspace.id },
    });
    const otherRes = await request(app)
      .post("/api/auth/login")
      .send({ email: "other@test.com", password: "OtherPass123!" })
      .set("X-Requested-With", "ssa")
      .set("Content-Type", "application/json");
    const otherCookie = Array.isArray(otherRes.headers["set-cookie"]) ? otherRes.headers["set-cookie"] : [otherRes.headers["set-cookie"]];
    const cross = await request(app)
      .post(`/api/items/${item.id}/generate`)
      .set("Cookie", otherCookie)
      .set("X-Requested-With", "ssa")
      .send({});
    expect(cross.status).toBe(404);

    // no snapshot -> 400
    const noSnap = await prisma.item.create({
      data: { siteId, contentType: "product", externalId: "ns", title: "No Snap", slug: "ns", status: "PENDING" },
    });
    const res = await request(app)
      .post(`/api/items/${noSnap.id}/generate`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({});
    expect(res.status).toBe(400);
  });
});

describe("Retry", () => {
  it("retries a FAILED item to PENDING, keeps history, writes AuditLog", async () => {
    const item = await makeItemWithSnapshot("FAILED", "pr");
    await prisma.generatedContent.create({
      data: {
        itemId: item.id,
        version: 1,
        fields: { seoTitle: "x" } as any,
        provider: "mock",
        model: "mock",
        promptVersion: 1,
        status: "INVALID",
      },
    });
    const contentCountBefore = await prisma.generatedContent.count({ where: { itemId: item.id } });
    const res = await request(app)
      .post(`/api/items/${item.id}/retry`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("PENDING");
    expect(res.body.previousStatus).toBe("FAILED");
    const updated = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(updated.status).toBe("PENDING");
    expect(updated.lastError).toBeNull();
    // history kept
    expect(await prisma.generatedContent.count({ where: { itemId: item.id } })).toBe(contentCountBefore);
    const audit = await prisma.auditLog.findFirst({ where: { action: "item.retry", entityId: item.id } });
    expect(audit).toBeTruthy();
  });

  it("only allows retry for FAILED items", async () => {
    const pending = await makeItemWithSnapshot("PENDING", "pp");
    const res = await request(app)
      .post(`/api/items/${pending.id}/retry`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("only allowed for FAILED");

    const missing = await request(app)
      .post("/api/items/nope/retry")
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({});
    expect(missing.status).toBe(404);
  });
});

describe("Test connection capability detail", () => {
  it("returns per-capability ok/unverified/failed/skipped detail", async () => {
    const res = await request(app)
      .post("/api/sites")
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .send({
        name: "Cap Store",
        baseUrl: "https://cap-example.com",
        platform: "WOOCOMMERCE",
        seoPlugin: "RANKMATH",
        credentials: { consumerKey: "ck_cap", consumerSecret: "cs_cap" },
      });
    expect(res.status).toBe(201);
    const testRes = await request(app)
      .post(`/api/sites/${res.body.id}/test`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa");
    expect(testRes.status).toBe(200);
    expect(Array.isArray(testRes.body.capabilitiesDetail)).toBe(true);
    expect(testRes.body.capabilitiesDetail.map((d: any) => d.name).sort()).toEqual(["imageAlt", "read", "seo", "write"]);
    for (const d of testRes.body.capabilitiesDetail) {
      expect(["ok", "unverified", "failed", "skipped"]).toContain(d.status);
      expect(typeof d.detail).toBe("string");
    }
  });
});
