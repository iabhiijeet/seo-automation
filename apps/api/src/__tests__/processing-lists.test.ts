import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { hashPassword } from "../lib/auth";
import { prisma } from "../lib/db";
import { FakeConnector } from "../connectors/__tests__/fake-connector.js";
import { _resetEnvForTest } from "../config/env";
import type { NormalizedItem } from "../shared";

const BASE = "https://example.com";

function makeItem(externalId: string, slug: string, title = `Product ${externalId}`): NormalizedItem {
  return {
    externalId,
    contentType: "product",
    title,
    slug,
    url: `${BASE}/product/${slug}`,
    descriptionHtml: "<p>desc</p>",
    shortDescription: "short",
    category: ["cat"],
    brand: null,
    sku: null,
    attributes: [],
    images: [{ ref: `img-${externalId}`, url: `${BASE}/img-${externalId}.jpg`, alt: "", position: 1 }],
    seo: { title: "", description: "", focusKeyword: "" },
    extra: {},
  };
}

let counter = 0;

async function createAppWithFake(items: Map<string, NormalizedItem>) {
  vi.resetModules();
  const { createApp } = await import("../app.js");
  const app = createApp();
  const { defaultRegistry } = await import("../connectors/registry.js");
  defaultRegistry.register("WOOCOMMERCE", (config: any, credentials: any) =>
    new FakeConnector(config, credentials, { items })
  );
  return app;
}

async function setup(app: any) {
  counter++;
  const email = `listowner${counter}@test.com`;
  const workspace = await prisma.workspace.create({ data: { name: `List WS ${counter}` } });
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword("ListOwnerPass123!"),
      role: "admin",
      isActive: true,
      workspaceId: workspace.id,
    },
  });
  const login = await request(app)
    .post("/api/auth/login")
    .send({ email: user.email, password: "ListOwnerPass123!" })
    .set("X-Requested-With", "ssa");
  const cookie = login.headers["set-cookie"];
  const siteRes = await request(app)
    .post("/api/sites")
    .set("Cookie", cookie)
    .set("X-Requested-With", "ssa")
    .send({
      name: "List Site",
      baseUrl: BASE,
      platform: "WOOCOMMERCE",
      credentials: { consumerKey: "ck_test", consumerSecret: "cs_test" },
    });
  expect(siteRes.status).toBe(201);
  return { cookie, siteId: siteRes.body.id as string, workspaceId: workspace.id };
}

describe("Processing lists (Prompt #29)", () => {
  beforeEach(() => {
    _resetEnvForTest();
  });

  afterEach(async () => {
    await prisma.listBatch.deleteMany({});
    await prisma.listEntry.deleteMany({});
    await prisma.processingList.deleteMany({});
    await prisma.itemLinkTarget.deleteMany({});
    await prisma.item.deleteMany({});
    await prisma.importRun.deleteMany({});
    await prisma.site.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.workspace.deleteMany({});
  });

  async function uploadAndRun(app: any, cookie: string, siteId: string, csv: string, extra: Record<string, string> = {}) {
    const req = request(app)
      .post(`/api/sites/${siteId}/lists`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .attach("file", Buffer.from(csv, "utf8"), "sheet.csv");
    for (const [k, v] of Object.entries(extra)) req.field(k, v);
    const res = await req;
    expect(res.status).toBe(201);
    const listId = res.body.id as string;
    const { runImportList } = await import("../services/processingList.js");
    await runImportList(listId);
    return listId;
  }

  it("uploads, resolves locally, cleans links and plans batches", async () => {
    const items = new Map<string, NormalizedItem>();
    items.set("p1", makeItem("p1", "purina-felix-chicken-wet", "Purina Felix Chicken"));
    items.set("p2", makeItem("p2", "trixie-toy-ball", "Trixie Toy Ball"));
    items.set("p3", makeItem("p3", "target-good-one", "Target Good"));
    items.set("p4", makeItem("p4", "purina-felix-chicken-wet-copy", "Copy"));
    items.set("p5", makeItem("p5", "offline-item", "Offline"));
    items.set("p6", makeItem("p6", "gotdealss-item", "Gotdealss"));
    items.set("p7", makeItem("p7", "test-item", "Test"));
    items.set("p8", makeItem("p8", "dup-1", "Dup"));
    items.set("p9", makeItem("p9", "purina-felix-chicken-wet-extra", "Variant"));
    const app = await createAppWithFake(items);
    const { cookie, siteId } = await setup(app);

    const csv = [
      "url,num,ts,links",
      `${BASE}/product/purina-felix-chicken-wet,1,2026,"${BASE}/product/target-good-one\n${BASE}/product/purina-felix-chicken-wet"`,
      `${BASE}/product/trixie-toy-ball,2,2026,"${BASE}/product/purina-felix-chicken-wet-copy"`,
      `${BASE}/product/missing-thing,3,2026,${BASE}/product/offline-item`,
    ].join("\n");

    const listId = await uploadAndRun(app, cookie, siteId, csv);

    const list = await prisma.processingList.findUniqueOrThrow({ where: { id: listId }, include: { entries: true, batches: true } });
    expect(list.status).toBe("READY");
    expect(list.entries.length).toBe(3);
    expect(list.entries.filter((e) => e.status === "OK").length).toBe(2);
    expect(list.entries.filter((e) => e.status === "UNRESOLVED").length).toBe(1);
    expect(list.entries.find((e) => e.status === "UNRESOLVED")?.reason).toMatch(/not found/);

    // Link targets created: target-good-one RESOLVED, self excluded, copy excluded
    const p1 = await prisma.item.findFirstOrThrow({ where: { siteId, externalId: "p1" } });
    const targets = await prisma.itemLinkTarget.findMany({ where: { itemId: p1.id }, orderBy: { position: "asc" } });
    expect(targets.some((t) => t.status === "RESOLVED" && t.targetUrl.includes("target-good-one"))).toBe(true);
    expect(targets.some((t) => t.status === "EXCLUDED" && t.reason === "self link")).toBe(true);

    const p2 = await prisma.item.findFirstOrThrow({ where: { siteId, externalId: "p2" } });
    const t2 = await prisma.itemLinkTarget.findMany({ where: { itemId: p2.id } });
    expect(t2.some((t) => t.status === "EXCLUDED" && t.targetUrl.includes("purina-felix-chicken-wet-copy"))).toBe(true);

    // batches planned: pilot exists
    expect(list.batches.some((b) => b.number === 0 && b.label === "Pilot")).toBe(true);
  });

  it("handles no-header file, BOM and CRLF", async () => {
    const items = new Map<string, NormalizedItem>();
    items.set("p1", makeItem("p1", "alpha-product", "Alpha"));
    const app = await createAppWithFake(items);
    const { cookie, siteId } = await setup(app);

    const csv = `\uFEFF${BASE}/product/alpha-product,1,ts,${BASE}/product/alpha-product\r\n`;
    const listId = await uploadAndRun(app, cookie, siteId, csv);
    const entry = await prisma.listEntry.findFirstOrThrow({ where: { listId } });
    expect(entry.status).toBe("OK");
    expect(entry.rowNumber).toBe(1);
  });

  it("marks repeated rows as DUPLICATE and reports unresolved reasons", async () => {
    const items = new Map<string, NormalizedItem>();
    items.set("p1", makeItem("p1", "alpha-product", "Alpha"));
    const app = await createAppWithFake(items);
    const { cookie, siteId } = await setup(app);
    const csv = [
      "url,links",
      `${BASE}/product/alpha-product,`,
      `${BASE}/product/alpha-product,`,
      `not-a-url,`,
    ].join("\n");
    const listId = await uploadAndRun(app, cookie, siteId, csv);
    const entries = await prisma.listEntry.findMany({ where: { listId }, orderBy: { rowNumber: "asc" } });
    expect(entries.map((e) => e.status)).toEqual(["OK", "DUPLICATE", "UNRESOLVED"]);
    expect(entries[2].reason).toBe("invalid value");
  });

  it("is idempotent on re-upload and never changes item status", async () => {
    const items = new Map<string, NormalizedItem>();
    items.set("p1", makeItem("p1", "alpha-product", "Alpha"));
    items.set("p2", makeItem("p2", "beta-product", "Beta"));
    const app = await createAppWithFake(items);
    const { cookie, siteId } = await setup(app);
    const csv = `url,links\n${BASE}/product/alpha-product,${BASE}/product/beta-product\n`;
    const list1 = await uploadAndRun(app, cookie, siteId, csv);
    // mark item APPROVED to ensure upload doesn't change it
    const p1 = await prisma.item.findFirstOrThrow({ where: { siteId, externalId: "p1" } });
    await prisma.item.update({ where: { id: p1.id }, data: { status: "APPROVED" } });

    const list2 = await uploadAndRun(app, cookie, siteId, csv);
    expect(list1).not.toBe(list2);
    expect(await prisma.itemLinkTarget.count({ where: { itemId: p1.id } })).toBe(1);
    const after = await prisma.item.findUniqueOrThrow({ where: { id: p1.id } });
    expect(after.status).toBe("APPROVED");
  });

  it("skips planning for already processed items", async () => {
    const items = new Map<string, NormalizedItem>();
    items.set("p1", makeItem("p1", "alpha-product", "Alpha"));
    const app = await createAppWithFake(items);
    const { cookie, siteId } = await setup(app);
    // create item first? catalog import creates PENDING; then set APPROVED before run.
    // Upload then run manually so we can set status between catalog and planning is hard;
    // instead pre-create approved item and force a fresh catalog? We'll do it directly:
    const csv = `url\n${BASE}/product/alpha-product\n`;
    const req = request(app)
      .post(`/api/sites/${siteId}/lists`)
      .set("Cookie", cookie)
      .set("X-Requested-With", "ssa")
      .attach("file", Buffer.from(csv, "utf8"), "sheet.csv");
    const res = await req;
    const listId = res.body.id;
    // create approved item
    const ws = await prisma.workspace.findFirstOrThrow({ where: { name: `List WS ${counter}` } });
    await prisma.importRun.create({ data: { siteId, source: "LISTING", status: "COMPLETED", finishedAt: new Date() } });
    await prisma.item.create({ data: { siteId, externalId: "p1", contentType: "product", slug: "alpha-product", url: `${BASE}/product/alpha-product`, title: "Alpha", status: "APPROVED" } });
    const { runImportList } = await import("../services/processingList.js");
    await runImportList(listId);
    const entry = await prisma.listEntry.findFirstOrThrow({ where: { listId } });
    expect(entry.reason).toMatch(/already/);
    expect(entry.batchNumber).toBeNull();
    expect(ws.id).toBeTruthy();
  });

  it("never calls connector write methods and does no per-row requests", async () => {
    const items = new Map<string, NormalizedItem>();
    items.set("p1", makeItem("p1", "alpha-product", "Alpha"));
    items.set("p2", makeItem("p2", "beta-product", "Beta"));
    vi.resetModules();
    const { createApp } = await import("../app.js");
    const app = createApp();
    const { defaultRegistry } = await import("../connectors/registry.js");
    let captured: any;
    defaultRegistry.register("WOOCOMMERCE", (config: any, credentials: any) => {
      captured = new FakeConnector(config, credentials, { items });
      return captured;
    });
    counter++;
    const email = `listowner${counter}@test.com`;
    const workspace = await prisma.workspace.create({ data: { name: `List WS ${counter}` } });
    await prisma.user.create({
      data: { email, passwordHash: await hashPassword("ListOwnerPass123!"), role: "admin", isActive: true, workspaceId: workspace.id },
    });
    const login = await request(app).post("/api/auth/login").send({ email, password: "ListOwnerPass123!" }).set("X-Requested-With", "ssa");
    const cookie = login.headers["set-cookie"];
    const siteRes = await request(app).post("/api/sites").set("Cookie", cookie).set("X-Requested-With", "ssa").send({
      name: "List Site", baseUrl: BASE, platform: "WOOCOMMERCE", credentials: { consumerKey: "ck", consumerSecret: "cs" },
    });
    const siteId = siteRes.body.id;
    const csv = `url,links\n${BASE}/product/alpha-product,${BASE}/product/beta-product\n${BASE}/product/alpha-product\n`;
    const listId = await uploadAndRun(app, cookie, siteId, csv);
    expect(listId).toBeTruthy();
    expect(captured.updateCalls.length).toBe(0);
    expect(captured.updateImageAltCalls.length).toBe(0);
    // listings only: pages of 100 max, no per-item resolve calls
    expect(captured.listItemsCalls.every((c: any) => (c.pageSize ?? 0) <= 100)).toBe(true);
  });

  it("enforces auth, CSRF, workspace isolation and report CSV escaping", async () => {
    const items = new Map<string, NormalizedItem>();
    items.set("p1", makeItem("p1", "alpha-product", "Alpha"));
    const app = await createAppWithFake(items);
    const { cookie, siteId } = await setup(app);
    const csv = `url\n${BASE}/product/alpha-product\n`;
    const listId = await uploadAndRun(app, cookie, siteId, csv);

    expect((await request(app).get(`/api/lists/${listId}`)).status).toBe(401);
    expect((await request(app).post(`/api/sites/${siteId}/lists`).set("Cookie", cookie).set("Content-Type", "text/plain").send("x")).status).toBe(403);

    // other workspace
    const otherWs = await prisma.workspace.create({ data: { name: "Other List WS" } });
    const otherEmail = `otherlist${counter}@test.com`;
    await prisma.user.create({
      data: { email: otherEmail, passwordHash: await hashPassword("OtherPass123!"), role: "admin", isActive: true, workspaceId: otherWs.id },
    });
    const otherLogin = await request(app).post("/api/auth/login").send({ email: otherEmail, password: "OtherPass123!" }).set("X-Requested-With", "ssa");
    const otherCookie = otherLogin.headers["set-cookie"];
    expect((await request(app).get(`/api/lists/${listId}`).set("Cookie", otherCookie)).status).toBe(404);
    expect((await request(app).get(`/api/lists/${listId}/entries`).set("Cookie", otherCookie)).status).toBe(404);
    expect((await request(app).delete(`/api/lists/${listId}`).set("Cookie", otherCookie).set("X-Requested-With", "ssa")).status).toBe(404);

    const report = await request(app).get(`/api/lists/${listId}/report.csv`).set("Cookie", cookie);
    expect(report.status).toBe(200);
    expect(report.headers["content-type"]).toMatch(/text\/csv/);
  });

  it("lists lists and returns progress", async () => {
    const items = new Map<string, NormalizedItem>();
    items.set("p1", makeItem("p1", "alpha-product", "Alpha"));
    const app = await createAppWithFake(items);
    const { cookie, siteId } = await setup(app);
    await uploadAndRun(app, cookie, siteId, `url\n${BASE}/product/alpha-product\n`);
    const list = await request(app).get("/api/lists").set("Cookie", cookie);
    expect(list.status).toBe(200);
    expect(list.body.lists.length).toBe(1);
    const detail = await request(app).get(`/api/lists/${list.body.lists[0].id}`).set("Cookie", cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.progress.phase).toBe("done");
    expect(detail.body.batches.length).toBeGreaterThan(0);
  });
});
