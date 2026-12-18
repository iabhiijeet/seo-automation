import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { Prisma } from "@prisma/client";
import { hashPassword } from "../lib/auth";
import { prisma } from "../lib/db";
import { FakeConnector } from "../connectors/__tests__/fake-connector.js";
import crypto from "crypto";
import { _resetEnvForTest } from "../config/env";
import type { NormalizedItem } from "@siteseo/shared";

const TEST_MASTER_KEY = crypto.randomBytes(32).toString("base64");
const ORIGINAL_ENV = { ...process.env };

function setTestEnv() {
  process.env.NODE_ENV = "test";
  process.env.PORT = "0";
  process.env.DATABASE_URL = "postgresql://siteseo:siteseo@localhost:5434/siteseo";
  process.env.ADMIN_EMAIL = "admin@test.com";
  process.env.ADMIN_PASSWORD = "LongEnoughPass1!";
  process.env.JWT_SECRET = "thisisatestsecretthirtytwochars!!";
  process.env.MASTER_KEY = TEST_MASTER_KEY;
  process.env.COOKIE_SECURE = "false";
  process.env.JWT_EXPIRES_IN = "12h";
}

async function createAuthenticatedUser() {
  await prisma.user.deleteMany({ where: { email: "importowner@test.com" } });
  await prisma.workspace.deleteMany({ where: { name: "Import Test Workspace" } });

  const workspace = await prisma.workspace.create({
    data: { name: "Import Test Workspace" },
  });

  const hash = await hashPassword("ImportOwnerPass123!");
  const user = await prisma.user.create({
    data: {
      email: "importowner@test.com",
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
    name: "Import Test Store",
    baseUrl: "https://example.com",
    platform: "WOOCOMMERCE" as const,
    ...overrides,
  };
}

function makeItem(externalId: string, title: string = "Product"): NormalizedItem {
  return {
    externalId,
    contentType: "product",
    title,
    slug: `product-${externalId}`,
    url: `https://example.com/product/${externalId}`,
    descriptionHtml: "<p>desc</p>",
    shortDescription: "short",
    category: ["cat1"],
    brand: null,
    sku: null,
    attributes: [],
    images: [{ ref: `img-${externalId}`, url: `https://example.com/img-${externalId}.jpg`, alt: "", position: 1 }],
    seo: { title: "", description: "", focusKeyword: "" },
    extra: {},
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

describe("Import and Snapshots", () => {
  beforeEach(() => {
    setTestEnv();
    _resetEnvForTest();
  });

  afterEach(async () => {
    await prisma.generatedContent.deleteMany({});
    await prisma.publishingLog.deleteMany({});
    await prisma.snapshot.deleteMany({});
    await prisma.item.deleteMany({});
    await prisma.importRun.deleteMany({});
    await prisma.site.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.workspace.deleteMany({});
    await prisma.$disconnect();
    process.env = { ...ORIGINAL_ENV };
    _resetEnvForTest();
    vi.resetModules();
  });

  describe("ImportService - upsertItemRef", () => {
    it("creates a new item with status PENDING", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const site = await prisma.site.create({
        data: {
          workspaceId: (await prisma.workspace.create({ data: { name: "WS" } })).id,
          name: "Test Site",
          baseUrl: "https://example.com",
          platform: "WOOCOMMERCE",
        },
      });

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {}
      );
      const service = new ImportService(site.id, site, connector, {});

      const ref = { externalId: "ext-1", title: "Product 1", slug: "product-1", url: "https://example.com/product/1", imageUrl: "" };
      const result = await service.upsertItemRef(ref, "product");

      expect(result.created).toBe(true);
      expect(result.item.status).toBe("PENDING");
      expect(result.item.externalId).toBe("ext-1");
      expect(result.item.title).toBe("Product 1");
    });

    it("updates existing item without changing status or snapshots", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      // Create an existing item with status APPROVED
      const existing = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Old Title",
          slug: "old-slug",
          url: "https://example.com/old",
          imageUrl: "",
          status: "APPROVED",
        },
      });

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {}
      );
      const service = new ImportService(site.id, site, connector, {});

      const ref = { externalId: "ext-1", title: "New Title", slug: "new-slug", url: "https://example.com/new", imageUrl: "https://example.com/img.jpg" };
      const result = await service.upsertItemRef(ref, "product");

      expect(result.created).toBe(false);
      expect(result.item.title).toBe("New Title");
      expect(result.item.slug).toBe("new-slug");
      expect(result.item.url).toBe("https://example.com/new");
      expect(result.item.imageUrl).toBe("https://example.com/img.jpg");
      // Status should NOT be changed
      expect(result.item.status).toBe("APPROVED");
    });

    it("unique constraint holds for (siteId, externalId, contentType)", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {}
      );
      const service = new ImportService(site.id, site, connector, {});

      const ref = { externalId: "ext-1", title: "Product 1", slug: "product-1", url: "https://example.com/product/1", imageUrl: "" };
      await service.upsertItemRef(ref, "product");
      await service.upsertItemRef(ref, "product"); // Should update, not create duplicate

      const count = await prisma.item.count({ where: { siteId: site.id, externalId: "ext-1", contentType: "product" } });
      expect(count).toBe(1);
    });
  });

  describe("ImportService - importFromListing", () => {
    it("pages through items and saves cursor after each page", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      const items = new Map<string, NormalizedItem>();
      for (let i = 1; i <= 250; i++) {
        items.set(`ext-${i}`, makeItem(`ext-${i}`, `Product ${i}`));
      }

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new ImportService(site.id, site, connector, {});

      const result = await service.importFromListing({ limit: 150 });

      expect(result.imported).toBe(150);
      expect(result.cursor).toBe("100"); // stopped mid-page 2, cursor stays at page 2 (item-count "100")
      expect(result.status).toBe("COMPLETED");

      // Check ImportRun was created with cursor
      const run = await prisma.importRun.findUnique({ where: { id: result.importRunId } });
      expect(run).toBeDefined();
      expect(run!.cursor).toBe("100");
      expect(run!.status).toBe("COMPLETED");
    });

    it("resumes from last cursor of unfinished run", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      const items = new Map<string, NormalizedItem>();
      for (let i = 1; i <= 15; i++) {
        items.set(`ext-${i}`, makeItem(`ext-${i}`, `Product ${i}`));
      }

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new ImportService(site.id, site, connector, {});

      // First run with limit 5 (stops mid-page on page 1)
      const result1 = await service.importFromListing({ limit: 5 });
      expect(result1.imported).toBe(5);
      expect(result1.cursor).toBeNull(); // page 1 not advanced

      // Leave the run in RUNNING state to simulate an interrupted import
      await prisma.importRun.update({
        where: { id: result1.importRunId },
        data: { status: "RUNNING" },
      });

      // Resume continues from cursor null (page 1), upsert skips items 1-5
      const result2 = await service.importFromListing({ resume: true });
      expect(result2.status).toBe("COMPLETED");
      expect(result2.imported).toBe(10); // items 6-15 newly created
      expect(result2.updated).toBe(5); // items 1-5 already existed

      // Verify exactly 15 items exist (no skips, no repeats)
      const count = await prisma.item.count({ where: { siteId: site.id } });
      expect(count).toBe(15);
    });

    it("marks CANCELLED and keeps cursor when cancelled", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      const items = new Map<string, NormalizedItem>();
      for (let i = 1; i <= 150; i++) {
        items.set(`ext-${i}`, makeItem(`ext-${i}`, `Product ${i}`));
      }

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new ImportService(site.id, site, connector, {});

      const importPromise = service.importFromListing({ limit: 1000 });
      // Wait for page 1 cursor to be saved, then cancel before page 2 starts
      for (let i = 0; i < 200; i++) {
        const run = await prisma.importRun.findFirst({
          where: { siteId: site.id, status: "RUNNING" },
          orderBy: { startedAt: "desc" },
        });
        if (run && run.cursor != null) break;
        await new Promise(r => setTimeout(r, 5));
      }
      service.cancel();
      const result = await importPromise;

      expect(result.status).toBe("CANCELLED");
      expect(result.cursor).not.toBeNull();
      expect(result.imported).toBeGreaterThanOrEqual(100); // at least page 1 completed

      const run = await prisma.importRun.findUnique({ where: { id: result.importRunId } });
      expect(run!.status).toBe("CANCELLED");
      expect(run!.cursor).not.toBeNull();

      // Resume continues from the cancelled cursor (new service instance - cancelled flag resets)
      const resumeService = new ImportService(site.id, site, connector, {});
      const resumeResult = await resumeService.importFromListing({ resume: true });
      expect(resumeResult.status).toBe("COMPLETED");
      const remainingCount = await prisma.item.count({ where: { siteId: site.id } });
      expect(remainingCount).toBe(150);
    });

    it("cursor mid-page limit does not skip or repeat items on resume (page-number cursor)", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      // 250 items so resume has work after the mid-page limit stop
      const items = new Map<string, NormalizedItem>();
      for (let i = 1; i <= 250; i++) {
        items.set(`ext-${i}`, makeItem(`ext-${i}`, `Product ${i}`));
      }

      // Page-number cursor connector: cursor is a 1-indexed page number
      class PageNumberConnector extends FakeConnector {
        protected async doListItems(cursor?: string, pageSize = 100) {
          this.listItemsCalls.push({ cursor, pageSize });
          const page = cursor ? Number(cursor) : 1;
          const start = (page - 1) * pageSize;
          const end = start + pageSize;
          const all = Array.from(this.items.values());
          const pageItems = all.slice(start, end);
          return {
            items: pageItems.map((item) => ({
              externalId: item.externalId,
              title: item.title,
              slug: item.slug,
              url: item.url,
              imageUrl: item.images[0]?.url ?? "",
            })),
            nextCursor: end < all.length ? String(page + 1) : undefined,
          };
        }
      }

      const connector = new PageNumberConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new ImportService(site.id, site, connector, {});

      // First import with limit=150 (stops mid-page 2)
      const result1 = await service.importFromListing({ limit: 150 });
      expect(result1.imported).toBe(150);
      expect(result1.cursor).toBe("2"); // current page, not advanced

      // Leave the run in RUNNING state to simulate an interrupted import
      await prisma.importRun.update({
        where: { id: result1.importRunId },
        data: { status: "RUNNING" },
      });

      // Resume continues from cursor="2", upsert skips items 101-150
      const result2 = await service.importFromListing({ resume: true });
      expect(result2.status).toBe("COMPLETED");
      expect(result2.imported).toBe(100); // items 151-250 newly imported
      expect(result2.updated).toBe(50); // items 101-150 already existed

      // Verify exactly 250 items exist (no skips, no repeats)
      const count = await prisma.item.count({ where: { siteId: site.id } });
      expect(count).toBe(250);
    });

    it("marks FAILED with cursor kept when connector throws", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      const items = new Map<string, NormalizedItem>();
      for (let i = 1; i <= 15; i++) {
        items.set(`ext-${i}`, makeItem(`ext-${i}`, `Product ${i}`));
      }

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items, failOnListItems: true }
      );
      const service = new ImportService(site.id, site, connector, {});

      await expect(service.importFromListing({ limit: 100 })).rejects.toThrow();

      const run = await prisma.importRun.findFirst({ where: { siteId: site.id }, orderBy: { startedAt: "desc" } });
      expect(run!.status).toBe("FAILED");
      expect(run!.lastError).toContain("List items failed");
      expect(run!.cursor).toBeNull(); // No cursor saved since first page failed
    });

    it("does not call any write methods of the connector", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      const items = new Map<string, NormalizedItem>();
      for (let i = 1; i <= 5; i++) {
        items.set(`ext-${i}`, makeItem(`ext-${i}`, `Product ${i}`));
      }

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new ImportService(site.id, site, connector, {});

      await service.importFromListing({ limit: 100 });

      expect(connector.updateCalls.length).toBe(0);
      expect(connector.updateImageAltCalls.length).toBe(0);
    });
  });

  describe("ImportService - importFromRows", () => {
    it("imports mixed IDs, URLs, and slugs", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Product One"));
      items.set("ext-2", makeItem("ext-2", "Product Two"));

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new ImportService(site.id, site, connector, {});

      const result = await service.importFromRows([
        { value: "ext-1", row: 1 },
        { value: "ext-2", row: 2 },
        { value: "https://example.com/product/ext-1", row: 3 }, // URL that matches existing
        { value: "product-ext-2", row: 4 }, // Slug that matches existing
      ]);

      expect(result.imported).toBe(2); // ext-1 and ext-2 are new
      expect(result.duplicate).toBe(2); // URL and slug match existing items
      expect(result.unresolved).toBe(0);
    });

    it("handles blank lines and duplicates in file", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Product One"));

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new ImportService(site.id, site, connector, {});

      const result = await service.importFromRows([
        { value: "ext-1", row: 1 },
        { value: "", row: 2 }, // blank
        { value: "   ", row: 3 }, // whitespace
        { value: "ext-1", row: 4 }, // duplicate in file
        { value: "ext-2", row: 5 }, // new item but not in FakeConnector items map - will fail resolve
      ]);

      // ext-1 is imported, "" is skipped, "   " is skipped, "ext-1" again is duplicate in file
      // ext-2 will fail resolveItem since it's not in the map
      expect(result.imported).toBe(1);
      expect(result.duplicate).toBe(1); // ext-1 duplicate in file
      expect(result.unresolved).toBe(1); // ext-2 not found
    });

    it("handles duplicates already in DB", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Product One"));

      // Pre-create item in DB
      await prisma.item.create({
        data: { siteId: site.id, externalId: "ext-1", contentType: "product", title: "Existing", slug: "existing", url: "https://example.com/existing", imageUrl: "", status: "PENDING" },
      });

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new ImportService(site.id, site, connector, {});

      const result = await service.importFromRows([
        { value: "ext-1", row: 1 },
      ]);

      expect(result.imported).toBe(0);
      expect(result.duplicate).toBe(1); // Already in DB
      expect(result.unresolved).toBe(0);
    });

    it("never aborts on bad row - returns unresolved with reason", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { ImportService } = await import("../services/import.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE" },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Product One"));

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new ImportService(site.id, site, connector, {});

      const result = await service.importFromRows([
        { value: "ext-1", row: 1 }, // imported
        { value: "nonexistent", row: 2 }, // not found
        { value: "ext-2", row: 3 }, // not in FakeConnector items
      ]);

      expect(result.imported).toBe(1);
      expect(result.unresolved).toBe(2);
      expect(result.unresolvedRows.some((r) => r.reason.includes("not found"))).toBe(true);
    });
  });

  describe("SnapshotService - fetchAndSnapshot", () => {
    it("stores original snapshot once and is idempotent", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { SnapshotService, fetchAndSnapshot } = await import("../services/snapshot.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE", encryptedCredentials: "v1:abc:def:ghi" },
      });

      // Need credentials for SnapshotService.build
      // Since site has encryptedCredentials, build will try to decrypt. Let's not set encryptedCredentials.
      await prisma.site.update({
        where: { id: site.id },
        data: { encryptedCredentials: null },
      });

      const item = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/original",
          imageUrl: "",
          status: "PENDING",
        },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Fetched Title"));

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new SnapshotService(item.id, item, site, connector, {});

      const result1 = await service.fetchAndSnapshot();
      expect(result1.isOriginal).toBe(true);

      const result2 = await service.fetchAndSnapshot();
      expect(result2.isOriginal).toBe(false);

      const snapshots = await prisma.snapshot.findMany({ where: { itemId: item.id } });
      expect(snapshots.length).toBe(1); // Only one original snapshot
    });

    it("refresh adds a new snapshot without touching the first", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { SnapshotService } = await import("../services/snapshot.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE", encryptedCredentials: null },
      });

      const item = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/original",
          imageUrl: "",
          status: "PENDING",
        },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Fetched Title"));

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new SnapshotService(item.id, item, site, connector, {});

      await service.fetchAndSnapshot();
      const firstSnapshot = await prisma.snapshot.findFirst({ where: { itemId: item.id }, orderBy: { capturedAt: "asc" } });
      const firstId = firstSnapshot!.id;
      const firstCapturedAt = firstSnapshot!.capturedAt;

      // Refresh with different item data
      const items2 = new Map<string, NormalizedItem>();
      items2.set("ext-1", { ...makeItem("ext-1", "Refreshed Title"), title: "Refreshed Title" });
      const connector2 = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items: items2 }
      );
      const service2 = new SnapshotService(item.id, item, site, connector2, {});
      await service2.fetchAndSnapshot({ refresh: true });

      const snapshots = await prisma.snapshot.findMany({ where: { itemId: item.id }, orderBy: { capturedAt: "asc" } });
      expect(snapshots.length).toBe(2);
      expect(snapshots[0].id).toBe(firstId); // First snapshot untouched
      expect(snapshots[0].capturedAt.getTime()).toBe(firstCapturedAt.getTime());
      expect(snapshots[1].id).not.toBe(firstId);
    });

    it("does not change status of AWAITING_APPROVAL item", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { SnapshotService } = await import("../services/snapshot.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE", encryptedCredentials: null },
      });

      const item = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/original",
          imageUrl: "",
          status: "AWAITING_APPROVAL",
        },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Fetched Title"));

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new SnapshotService(item.id, item, site, connector, {});

      const result = await service.fetchAndSnapshot();

      // Item status should remain AWAITING_APPROVAL
      const updatedItem = await prisma.item.findUnique({ where: { id: item.id } });
      expect(updatedItem!.status).toBe("AWAITING_APPROVAL");
      expect(result.item.status).toBe("AWAITING_APPROVAL");
    });

    it("sets FAILED with safe lastError when connector throws", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { SnapshotService } = await import("../services/snapshot.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE", encryptedCredentials: null },
      });

      const item = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/original",
          imageUrl: "",
          status: "PENDING",
        },
      });

      const items = new Map<string, NormalizedItem>();
      // Don't add ext-1 so getItem will throw "Not found"

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items, failOnGetItem: "ext-1" }
      );
      const service = new SnapshotService(item.id, item, site, connector, {});

      await expect(service.fetchAndSnapshot()).rejects.toThrow();

      const updatedItem = await prisma.item.findUnique({ where: { id: item.id } });
      expect(updatedItem!.status).toBe("FAILED");
      expect(updatedItem!.lastError).toBeDefined();
      expect(updatedItem!.lastError).not.toContain("secret");
      expect(updatedItem!.lastError).not.toContain("password");
    });

    it("scrubs secret-like keys from raw JSON", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { SnapshotService } = await import("../services/snapshot.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE", encryptedCredentials: null },
      });

      const item = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/original",
          imageUrl: "",
          status: "PENDING",
        },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Fetched Title"));

      // Custom connector that returns raw with secrets
      class SecretConnector extends FakeConnector {
        protected async doGetItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }> {
          const item = this.items.get(externalId);
          if (!item) throw new Error("Not found");
          return {
            item,
            raw: { consumerKey: "ck_secret_12345", consumerSecret: "cs_secret_67890", title: "safe" },
          };
        }
      }

      const connector = new SecretConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new SnapshotService(item.id, item, site, connector, {});

      await service.fetchAndSnapshot();

      const snapshot = await prisma.snapshot.findFirst({ where: { itemId: item.id } });
      const rawJson = JSON.stringify(snapshot!.raw);
      expect(rawJson).not.toContain("ck_secret_12345");
      expect(rawJson).not.toContain("cs_secret_67890");
      expect(rawJson).toContain("[REDACTED]");
    });

    it("truncates oversized raw JSON and records truncation", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials);
      });

      const { SnapshotService } = await import("../services/snapshot.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE", encryptedCredentials: null },
      });

      const item = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/original",
          imageUrl: "",
          status: "PENDING",
        },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Fetched Title"));

      class LargeRawConnector extends FakeConnector {
        protected async doGetItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }> {
          const item = this.items.get(externalId);
          if (!item) throw new Error("Not found");
          const largeData: Record<string, string> = {};
          for (let i = 0; i < 5000; i++) {
            largeData[`field_${i}`] = "x".repeat(100);
          }
          return { item, raw: largeData };
        }
      }

      const connector = new LargeRawConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new SnapshotService(item.id, item, site, connector, {});

      const result = await service.fetchAndSnapshot();
      expect(result.truncated).toBe(true);
      expect(result.rawSize).toBeGreaterThan(256 * 1024);
    });

    it("scrubs secret-like keys: consumerKey, consumerSecret, wpAppPassword, nested, arrays", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { SnapshotService } = await import("../services/snapshot.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE", encryptedCredentials: null },
      });

      const item = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/original",
          imageUrl: "",
          status: "PENDING",
        },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Fetched Title"));

      class DeepSecretConnector extends FakeConnector {
        protected async doGetItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }> {
          const item = this.items.get(externalId);
          if (!item) throw new Error("Not found");
          return {
            item,
            raw: {
              consumerKey: "ck_secret_12345",
              consumerSecret: "cs_secret_67890",
              wpAppPassword: "lzSt V6Ii N8yE r67B okEn yhgk",
              nested: {
                secret_key: "should_be_redacted",
                api_token: "tok_12345",
                safe: "visible",
              },
              items: [
                { id: 1, access_token: "at_secret", name: "safe item" },
                { id: 2, password: "pw_secret", title: "also safe" },
              ],
              regularField: "visible too",
            },
          };
        }
      }

      const connector = new DeepSecretConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new SnapshotService(item.id, item, site, connector, {});

      await service.fetchAndSnapshot();

      const snapshot = await prisma.snapshot.findFirst({ where: { itemId: item.id } });
      const rawJson = JSON.stringify(snapshot!.raw);
      expect(rawJson).not.toContain("ck_secret_12345");
      expect(rawJson).not.toContain("cs_secret_67890");
      expect(rawJson).not.toContain("lzSt V6Ii");
      expect(rawJson).not.toContain("should_be_redacted");
      expect(rawJson).not.toContain("tok_12345");
      expect(rawJson).not.toContain("at_secret");
      expect(rawJson).not.toContain("pw_secret");
      expect(rawJson).toContain("[REDACTED]");
      expect(rawJson).toContain("visible");
      expect(rawJson).toContain("regularField");
    });

    it("truncated raw JSON is always valid JSON", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { SnapshotService } = await import("../services/snapshot.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE", encryptedCredentials: null },
      });

      const item = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/original",
          imageUrl: "",
          status: "PENDING",
        },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Fetched Title"));

      class LargeRawConnector extends FakeConnector {
        protected async doGetItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }> {
          const item = this.items.get(externalId);
          if (!item) throw new Error("Not found");
          const largeData: Record<string, string> = {};
          for (let i = 0; i < 5000; i++) {
            largeData[`field_${i}`] = "x".repeat(100);
          }
          return { item, raw: largeData };
        }
      }

      const connector = new LargeRawConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new SnapshotService(item.id, item, site, connector, {});

      const result = await service.fetchAndSnapshot();
      expect(result.truncated).toBe(true);

      const snapshot = await prisma.snapshot.findFirst({ where: { itemId: item.id } });
      // Stored JSON must always be valid
      const parsed = JSON.parse(JSON.stringify(snapshot!.raw));
      expect(parsed._truncated).toBe(true);
      expect(typeof parsed.originalBytes).toBe("number");
      expect(parsed.originalBytes).toBeGreaterThan(256 * 1024);
      expect(Array.isArray(parsed.keptKeys)).toBe(true);
      expect(parsed.keptKeys.length).toBeGreaterThan(0);
      expect(typeof parsed.data).toBe("object");
      expect(parsed.data).not.toBeNull();
      expect(result.keptKeys).toEqual(parsed.keptKeys);
      expect(result.originalBytes).toBe(parsed.originalBytes);
    });

    it("small raw payloads are stored unchanged", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { SnapshotService } = await import("../services/snapshot.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE", encryptedCredentials: null },
      });

      const item = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/original",
          imageUrl: "",
          status: "PENDING",
        },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Fetched Title"));

      const connector = new FakeConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new SnapshotService(item.id, item, site, connector, {});

      const result = await service.fetchAndSnapshot();
      expect(result.truncated).toBe(false);
      expect(result.originalBytes).toBeUndefined();

      const snapshot = await prisma.snapshot.findFirst({ where: { itemId: item.id } });
      expect(snapshot!.raw).toEqual({ externalId: "ext-1", source: "fake" });
    });

    it("normalized data exceeding limit throws clear error", async () => {
      const app = await createAppWithFakeConnector();
      await createAuthenticatedUser();

      const { SnapshotService } = await import("../services/snapshot.js");

      const workspace = await prisma.workspace.create({ data: { name: "WS" } });
      const site = await prisma.site.create({
        data: { workspaceId: workspace.id, name: "Test Site", baseUrl: "https://example.com", platform: "WOOCOMMERCE", encryptedCredentials: null },
      });

      const item = await prisma.item.create({
        data: {
          siteId: site.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/original",
          imageUrl: "",
          status: "PENDING",
        },
      });

      const items = new Map<string, NormalizedItem>();
      items.set("ext-1", makeItem("ext-1", "Fetched Title"));

      class HugeNormalizedConnector extends FakeConnector {
        protected async doGetItem(externalId: string): Promise<{ item: NormalizedItem; raw: unknown }> {
          const item = this.items.get(externalId);
          if (!item) throw new Error("Not found");
          return {
            item: { ...item, descriptionHtml: "x".repeat(300 * 1024) },
            raw: { small: "data" },
          };
        }
      }

      const connector = new HugeNormalizedConnector(
        { id: site.id, baseUrl: site.baseUrl, rateLimitPerMin: 30, concurrency: 2 },
        {},
        { items }
      );
      const service = new SnapshotService(item.id, item, site, connector, {});

      await expect(service.fetchAndSnapshot()).rejects.toThrow(/exceeds/);
    });
  });

  describe("Routes - GET /api/items", () => {
    let app: any;
    let cookie: string[];
    let siteId: string;

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "importowner@test.com", "ImportOwnerPass123!");

      const createRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");
      siteId = createRes.body.id;

      // Create items
      await request(app)
        .post("/api/items")
        .send({}) // This route doesn't exist for POST, use prisma directly
        .set("Cookie", cookie);

      await prisma.item.createMany({
        data: [
          { siteId, externalId: "ext-1", contentType: "product", title: "Alpha Product", slug: "alpha-product", url: "https://example.com/1", status: "PENDING" },
          { siteId, externalId: "ext-2", contentType: "product", title: "Beta Product", slug: "beta-product", url: "https://example.com/2", status: "APPROVED" },
          { siteId, externalId: "ext-3", contentType: "product", title: "Gamma Product", slug: "gamma-product", url: "https://example.com/3", status: "PUBLISHED" },
        ],
      });
    });

    it("returns paginated items with total count", async () => {
      const res = await request(app)
        .get("/api/items")
        .query({ siteId, page: 1, pageSize: 2 })
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.total).toBe(3);
      expect(res.body.page).toBe(1);
      expect(res.body.pageSize).toBe(2);
      expect(res.body.totalPages).toBe(2);
    });

    it("filters by status", async () => {
      const res = await request(app)
        .get("/api/items")
        .query({ siteId, status: "PENDING" })
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].status).toBe("PENDING");
    });

    it("filters by multiple statuses", async () => {
      const res = await request(app)
        .get("/api/items")
        .query({ siteId, status: "PENDING,APPROVED" })
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(2);
    });

    it("searches by title, slug, and externalId", async () => {
      const res = await request(app)
        .get("/api/items")
        .query({ siteId, search: "alpha" })
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].title).toBe("Alpha Product");
    });

    it("filters by contentType", async () => {
      const res = await request(app)
        .get("/api/items")
        .query({ siteId, contentType: "product" })
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(3);
    });

    it("does not return snapshots or raw JSON in list", async () => {
      const res = await request(app)
        .get("/api/items")
        .query({ siteId })
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      for (const item of res.body.items) {
        expect(item.snapshots).toBeUndefined();
        expect(item.raw).toBeUndefined();
        expect(item.normalized).toBeUndefined();
      }
    });

    it("returns 404 for another workspace's site", async () => {
      // Create another workspace and site
      const otherWorkspace = await prisma.workspace.create({ data: { name: "Other Workspace" } });
      const otherHash = await hashPassword("OtherPass123!");
      await prisma.user.create({
        data: { email: "other@test.com", passwordHash: otherHash, role: "admin", isActive: true, workspaceId: otherWorkspace.id },
      });
      const otherCookie = await loginAs(app, "other@test.com", "OtherPass123!");

      const res = await request(app)
        .get("/api/items")
        .query({ siteId })
        .set("Cookie", otherCookie);

      expect(res.status).toBe(404);
    });

    it("requires siteId parameter", async () => {
      const res = await request(app)
        .get("/api/items")
        .set("Cookie", cookie);

      expect(res.status).toBe(400);
    });
  });

  describe("Routes - GET /api/items/:id", () => {
    let app: any;
    let cookie: string[];
    let itemId: string;

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "importowner@test.com", "ImportOwnerPass123!");

      const siteRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      const item = await prisma.item.create({
        data: {
          siteId: siteRes.body.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Test Item",
          slug: "test-item",
          url: "https://example.com/1",
          status: "PENDING",
        },
      });
      itemId = item.id;
    });

    it("returns item with snapshot summary", async () => {
      // Create a snapshot
      await prisma.snapshot.create({
        data: {
          itemId,
          normalized: { title: "Snapshot Title" },
          raw: { raw: "data" },
          capturedAt: new Date(),
        },
      });

      const res = await request(app)
        .get(`/api/items/${itemId}`)
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(itemId);
      expect(res.body.latestSnapshot).toBeDefined();
      expect(res.body.latestSnapshot!.id).toBeDefined();
      expect(res.body.latestSnapshot!.capturedAt).toBeDefined();
      expect(res.body.snapshotCount).toBe(1);
    });

    it("returns 404 for another workspace's item", async () => {
      const otherWorkspace = await prisma.workspace.create({ data: { name: "Other Workspace" } });
      const otherHash = await hashPassword("OtherPass123!");
      await prisma.user.create({
        data: { email: "other2@test.com", passwordHash: otherHash, role: "admin", isActive: true, workspaceId: otherWorkspace.id },
      });
      const otherCookie = await loginAs(app, "other2@test.com", "OtherPass123!");

      const res = await request(app)
        .get(`/api/items/${itemId}`)
        .set("Cookie", otherCookie);

      expect(res.status).toBe(404);
    });
  });

  describe("Routes - GET /api/items/:id/snapshot", () => {
    let app: any;
    let cookie: string[];
    let itemId: string;

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "importowner@test.com", "ImportOwnerPass123!");

      const siteRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      const item = await prisma.item.create({
        data: {
          siteId: siteRes.body.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Test Item",
          slug: "test-item",
          url: "https://example.com/1",
          status: "PENDING",
        },
      });
      itemId = item.id;

      await prisma.snapshot.create({
        data: {
          itemId,
          normalized: { title: "Normalized Data" },
          raw: { raw: "Secret Data" },
          capturedAt: new Date(),
        },
      });
    });

    it("returns original snapshot normalized JSON", async () => {
      const res = await request(app)
        .get(`/api/items/${itemId}/snapshot`)
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.data.title).toBe("Normalized Data");
    });

    it("returns raw JSON with ?raw=true", async () => {
      const res = await request(app)
        .get(`/api/items/${itemId}/snapshot?raw=true`)
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.data.raw).toBe("Secret Data");
    });

    it("returns 404 when no snapshot exists", async () => {
      const item2 = await prisma.item.create({
        data: {
          siteId: (await request(app).post("/api/sites").send(makeSiteInput({ baseUrl: "https://example-other.com" })).set("Cookie", cookie).set("X-Requested-With", "ssa")).body.id,
          externalId: "ext-2",
          contentType: "product",
          title: "No Snapshot",
          slug: "no-snapshot",
          url: "https://example.com/2",
          status: "PENDING",
        },
      });

      const res = await request(app)
        .get(`/api/items/${item2.id}/snapshot`)
        .set("Cookie", cookie);

      expect(res.status).toBe(404);
    });
  });

  describe("Routes - POST /api/items/:id/fetch", () => {
    let app: any;
    let cookie: string[];
    let itemId: string;

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "importowner@test.com", "ImportOwnerPass123!");

      const siteRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      const item = await prisma.item.create({
        data: {
          siteId: siteRes.body.id,
          externalId: "ext-1",
          contentType: "product",
          title: "Original",
          slug: "original",
          url: "https://example.com/1",
          imageUrl: "",
          status: "PENDING",
        },
      });
      itemId = item.id;
    });

    it("fetches and snapshots an item", async () => {
      // Register fake connector with items
      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        const items = new Map<string, NormalizedItem>();
        items.set("ext-1", makeItem("ext-1", "Fetched Title"));
        return new FakeConnector(config, credentials, { items });
      });

      const res = await request(app)
        .post(`/api/items/${itemId}/fetch`)
        .send({ refresh: false })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa")
        .set("Content-Type", "application/json");

      expect(res.status).toBe(200);
      expect(res.body.snapshotId).toBeDefined();
      expect(res.body.isOriginal).toBe(true);

      // Item status should return to PENDING
      const item = await prisma.item.findUnique({ where: { id: itemId } });
      expect(item!.status).toBe("PENDING");
    });

    it("returns 404 for another workspace's item", async () => {
      const otherWorkspace = await prisma.workspace.create({ data: { name: "Other Workspace2" } });
      const otherHash = await hashPassword("OtherPass123!");
      await prisma.user.create({
        data: { email: "other3@test.com", passwordHash: otherHash, role: "admin", isActive: true, workspaceId: otherWorkspace.id },
      });
      const otherCookie = await loginAs(app, "other3@test.com", "OtherPass123!");

      const res = await request(app)
        .post(`/api/items/${itemId}/fetch`)
        .send({})
        .set("Cookie", otherCookie)
        .set("X-Requested-With", "ssa")
        .set("Content-Type", "application/json");

      expect(res.status).toBe(404);
    });
  });

  describe("Routes - POST /api/sites/:id/import/listing", () => {
    let app: any;
    let cookie: string[];
    let siteId: string;

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "importowner@test.com", "ImportOwnerPass123!");

      const siteRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");
      siteId = siteRes.body.id;
    });

    it("imports with limit parameter (max 100)", async () => {
      // Need to register fake connector with items for this app instance
      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        const items = new Map<string, NormalizedItem>();
        for (let i = 1; i <= 5; i++) {
          items.set(`ext-${i}`, makeItem(`ext-${i}`, `Product ${i}`));
        }
        return new FakeConnector(config, credentials, { items });
      });

      const res = await request(app)
        .post(`/api/sites/${siteId}/import/listing`)
        .query({ limit: 3 })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(200);
      expect(res.body.imported).toBe(3);
      expect(res.body.status).toBe("COMPLETED");
    });

    it("rejects limit above 100", async () => {
      const res = await request(app)
        .post(`/api/sites/${siteId}/import/listing`)
        .query({ limit: 200 })
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(400);
    });

    it("returns 404 for another workspace's site", async () => {
      const otherWorkspace = await prisma.workspace.create({ data: { name: "Other Workspace3" } });
      const otherHash = await hashPassword("OtherPass123!");
      await prisma.user.create({
        data: { email: "other4@test.com", passwordHash: otherHash, role: "admin", isActive: true, workspaceId: otherWorkspace.id },
      });
      const otherCookie = await loginAs(app, "other4@test.com", "OtherPass123!");

      const res = await request(app)
        .post(`/api/sites/${siteId}/import/listing`)
        .query({ limit: 5 })
        .set("Cookie", otherCookie)
        .set("X-Requested-With", "ssa");

      expect(res.status).toBe(404);
    });
  });

  describe("Routes - GET /api/sites/:id/counts", () => {
    let app: any;
    let cookie: string[];
    let siteId: string;

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "importowner@test.com", "ImportOwnerPass123!");

      const siteRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");
      siteId = siteRes.body.id;
    });

    it("returns counts for WOOCOMMERCE platform", async () => {
      // Register fake connector with totals
      const { createApp: createAppFresh } = await import("../app.js");
      const freshApp = createAppFresh();
      const { defaultRegistry: reg } = await import("../connectors/registry.js");
      reg.register("WOOCOMMERCE", (config: any, credentials: any) => {
        return new FakeConnector(config, credentials, { totals: { publish: 100, draft: 10, private: 5, pending: 3 } });
      });

      const res = await request(app)
        .get(`/api/sites/${siteId}/counts`)
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.siteId).toBe(siteId);
      expect(res.body.counts).toEqual({ publish: 100, draft: 10, private: 5, pending: 3 });
    });

    it("returns 404 for another workspace's site", async () => {
      const otherWorkspace = await prisma.workspace.create({ data: { name: "Other Workspace4" } });
      const otherHash = await hashPassword("OtherPass123!");
      await prisma.user.create({
        data: { email: "other5@test.com", passwordHash: otherHash, role: "admin", isActive: true, workspaceId: otherWorkspace.id },
      });
      const otherCookie = await loginAs(app, "other5@test.com", "OtherPass123!");

      const res = await request(app)
        .get(`/api/sites/${siteId}/counts`)
        .set("Cookie", otherCookie);

      expect(res.status).toBe(404);
    });
  });

  describe("Routes - GET /api/sites/:id/import/runs", () => {
    let app: any;
    let cookie: string[];
    let siteId: string;

    beforeEach(async () => {
      app = await createAppWithFakeConnector();
      await createAuthenticatedUser();
      cookie = await loginAs(app, "importowner@test.com", "ImportOwnerPass123!");

      const siteRes = await request(app)
        .post("/api/sites")
        .send(makeSiteInput())
        .set("Cookie", cookie)
        .set("X-Requested-With", "ssa");
      siteId = siteRes.body.id;
    });

    it("returns latest ImportRun records", async () => {
      await prisma.importRun.create({
        data: {
          siteId,
          source: "LISTING",
          status: "COMPLETED",
          cursor: null,
          totals: Prisma.JsonNull,
          startedAt: new Date("2026-01-01"),
          finishedAt: new Date("2026-01-01T01:00:00Z"),
        },
      });
      await prisma.importRun.create({
        data: {
          siteId,
          source: "CSV",
          status: "RUNNING",
          cursor: "5",
          totals: Prisma.JsonNull,
          startedAt: new Date("2026-01-02"),
        },
      });

      const res = await request(app)
        .get(`/api/sites/${siteId}/import/runs`)
        .set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body.runs).toHaveLength(2);
      expect(res.body.runs[0].source).toBe("CSV");
      expect(res.body.runs[1].source).toBe("LISTING");
    });

    it("returns 404 for another workspace's site", async () => {
      const otherWorkspace = await prisma.workspace.create({ data: { name: "Other Workspace5" } });
      const otherHash = await hashPassword("OtherPass123!");
      await prisma.user.create({
        data: { email: "other6@test.com", passwordHash: otherHash, role: "admin", isActive: true, workspaceId: otherWorkspace.id },
      });
      const otherCookie = await loginAs(app, "other6@test.com", "OtherPass123!");

      const res = await request(app)
        .get(`/api/sites/${siteId}/import/runs`)
        .set("Cookie", otherCookie);

      expect(res.status).toBe(404);
    });
  });

  describe("Live test (skipped unless LIVE_WOO_TEST=1)", () => {
    it.skip("imports from real WooCommerce site", async () => {
      if (!process.env.LIVE_WOO_TEST) return;
      // Live test implementation
    }, { skip: !process.env.LIVE_WOO_TEST });
  });
});
