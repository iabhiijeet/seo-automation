import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { prisma } from "../lib/db";
import { hashPassword } from "../lib/auth";
import { _resetEnvForTest } from "../config/env";
import { getQueue } from "../queue/queues";

async function setupUser(email = "api-batch-owner@test.com") {
  await prisma.user.deleteMany({ where: { email } });
  const workspace = await prisma.workspace.create({ data: { name: `API Batch ${Math.random()}` } });
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword("ApiBatchPass123!"),
      role: "admin",
      isActive: true,
      workspaceId: workspace.id,
    },
  });
  return { workspace, user };
}

async function login(app: any, email: string): Promise<string[]> {
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password: "ApiBatchPass123!" })
    .set("X-Requested-With", "ssa");
  expect(res.status).toBe(200);
  const cookies = res.headers["set-cookie"];
  return Array.isArray(cookies) ? cookies : [cookies!];
}

describe("Batch & queue API", () => {
  let app: any;
  let cookies: string[];
  let workspaceId: string;
  let siteId: string;
  let itemId: string;

  // Heavy I/O hook: bcrypt hash + login compare, dynamic module import and
  // several sequential Prisma writes on the shared test DB.
  beforeEach(async () => {
    vi.resetModules();
    _resetEnvForTest();
    process.env.ALLOW_LIVE_PUBLISH = "true";
    const { createApp } = await import("../app.js");
    app = createApp();
    const { workspace } = await setupUser();
    workspaceId = workspace.id;
    cookies = await login(app, "api-batch-owner@test.com");
    const site = await prisma.site.create({
      data: {
        workspaceId,
        name: "API Batch Store",
        baseUrl: `https://api-batch-${Math.random().toString(36).slice(2)}.example.com`,
        platform: "WOOCOMMERCE",
        rateLimitPerMin: 1000,
        concurrency: 10,
      },
    });
    siteId = site.id;
    const item = await prisma.item.create({
      data: { siteId, externalId: "api-1", contentType: "product", status: "PENDING" },
    });
    itemId = item.id;
  }, 30_000);

  afterEach(() => {
    delete process.env.ALLOW_LIVE_PUBLISH;
    _resetEnvForTest();
    vi.resetModules();
  });

  it("requires authentication", async () => {
    expect((await request(app).get("/api/batches")).status).toBe(401);
    expect((await request(app).get("/api/queues/status")).status).toBe(401);
    expect((await request(app).post("/api/batches").send({})).status).toBe(401);
  });

  it("enforces CSRF on state-changing requests", async () => {
    const res = await request(app)
      .post("/api/batches")
      .set("Cookie", cookies)
      .set("Content-Type", "text/plain")
      .send("not-json");
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/CSRF/);
  });

  it("validates the create body with zod", async () => {
    const missing = await request(app)
      .post("/api/batches")
      .set("Cookie", cookies)
      .set("X-Requested-With", "ssa")
      .send({ siteId });
    expect(missing.status).toBe(400);

    const badStep = await request(app)
      .post("/api/batches")
      .set("Cookie", cookies)
      .set("X-Requested-With", "ssa")
      .send({ siteId, step: "DELETE" });
    expect(badStep.status).toBe(400);
  });

  it("creates a dryRun batch without jobs and reports eligibility", async () => {
    const res = await request(app)
      .post("/api/batches")
      .set("Cookie", cookies)
      .set("X-Requested-With", "ssa")
      .send({ siteId, step: "FETCH", dryRun: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ dryRun: true, eligible: 1 });
    expect(await prisma.batch.count()).toBe(0);
    expect(await getQueue("fetch").getJobCountByTypes("waiting", "delayed")).toBe(0);
  });

  it("creates a batch and supports list/detail/pause/resume/cancel/retry", async () => {
    const create = await request(app)
      .post("/api/batches")
      .set("Cookie", cookies)
      .set("X-Requested-With", "ssa")
      .send({ siteId, step: "FETCH" });
    expect(create.status).toBe(201);
    const batchId = create.body.batch.id;

    const list = await request(app).get("/api/batches").set("Cookie", cookies);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);

    const detail = await request(app).get(`/api/batches/${batchId}`).set("Cookie", cookies);
    expect(detail.status).toBe(200);
    expect(detail.body.counts.QUEUED).toBe(1);
    expect(detail.body.items.items).toHaveLength(1);

    const paused = await request(app).post(`/api/batches/${batchId}/pause`).set("Cookie", cookies).set("X-Requested-With", "ssa");
    expect(paused.body.status).toBe("PAUSED");
    const resumed = await request(app).post(`/api/batches/${batchId}/resume`).set("Cookie", cookies).set("X-Requested-With", "ssa");
    expect(resumed.body.status).toBe("RUNNING");

    // A running batch cannot be retried; make it failed with one failed item first.
    const runningRetry = await request(app).post(`/api/batches/${batchId}/retry-failed`).set("Cookie", cookies).set("X-Requested-With", "ssa");
    expect(runningRetry.status).toBe(409);

    const bi = await prisma.batchItem.findFirst({ where: { batchId } });
    await prisma.batchItem.update({ where: { id: bi!.id }, data: { status: "FAILED", error: "boom" } });
    await prisma.batch.update({ where: { id: batchId }, data: { status: "FAILED" } });
    const retry = await request(app).post(`/api/batches/${batchId}/retry-failed`).set("Cookie", cookies).set("X-Requested-With", "ssa");
    expect(retry.status).toBe(200);
    expect(retry.body.retried).toBe(1);

    const cancelled = await request(app).post(`/api/batches/${batchId}/cancel`).set("Cookie", cookies).set("X-Requested-With", "ssa");
    expect(cancelled.body.status).toBe("CANCELLED");
  });

  it("filters the batch list by step server-side", async () => {
    await request(app).post("/api/batches").set("Cookie", cookies).set("X-Requested-With", "ssa").send({ siteId, step: "FETCH" });
    await request(app).post("/api/batches").set("Cookie", cookies).set("X-Requested-With", "ssa").send({ siteId, step: "GENERATE", maxItems: 1 });

    const fetchOnly = await request(app).get("/api/batches?step=FETCH").set("Cookie", cookies);
    expect(fetchOnly.status).toBe(200);
    expect(fetchOnly.body.items.length).toBeGreaterThan(0);
    expect(fetchOnly.body.items.every((b: any) => b.step === "FETCH")).toBe(true);

    const generateOnly = await request(app).get("/api/batches?step=GENERATE").set("Cookie", cookies);
    expect(generateOnly.body.items.every((b: any) => b.step === "GENERATE")).toBe(true);
  });

  it("reports queue depths and no active worker", async () => {
    const res = await request(app).get("/api/queues/status").set("Cookie", cookies);
    expect(res.status).toBe(200);
    expect(res.body.queues).toHaveLength(3);
    expect(res.body.hasActiveWorker).toBe(false);
    expect(res.body.checkedAt).toBeTruthy();
  });

  it("is workspace isolated", async () => {
    const otherEmail = "api-batch-other@test.com";
    await prisma.user.deleteMany({ where: { email: otherEmail } });
    await prisma.workspace.create({ data: { name: "Other API Workspace" } });
    const otherWorkspace = await prisma.workspace.findFirst({ where: { name: "Other API Workspace" } });
    await prisma.user.create({
      data: {
        email: otherEmail,
        passwordHash: await hashPassword("ApiBatchPass123!"),
        role: "admin",
        isActive: true,
        workspaceId: otherWorkspace!.id,
      },
    });
    const otherCookies = await login(app, otherEmail);

    const create = await request(app)
      .post("/api/batches")
      .set("Cookie", cookies)
      .set("X-Requested-With", "ssa")
      .send({ siteId, step: "FETCH" });
    const batchId = create.body.batch.id;

    expect((await request(app).get(`/api/batches/${batchId}`).set("Cookie", otherCookies)).status).toBe(404);
    expect((await request(app).get("/api/batches").set("Cookie", otherCookies)).body.items).toHaveLength(0);
    expect((await request(app).post("/api/batches").set("Cookie", otherCookies).set("X-Requested-With", "ssa").send({ siteId, step: "FETCH" })).status).toBe(404);
    expect(itemId).toBeTruthy();
    expect(workspaceId).toBeTruthy();
  });

  it("never leaks a canary secret in API responses", async () => {
    await prisma.site.update({ where: { id: siteId }, data: { encryptedCredentials: "CANARY_SECRET_DO_NOT_LEAK" } });
    const create = await request(app)
      .post("/api/batches")
      .set("Cookie", cookies)
      .set("X-Requested-With", "ssa")
      .send({ siteId, step: "FETCH", dryRun: true });
    const detail = await request(app).get("/api/batches").set("Cookie", cookies);
    const body = JSON.stringify({ create: create.body, detail: detail.body });
    expect(body).not.toContain("CANARY_SECRET_DO_NOT_LEAK");
  });
});
