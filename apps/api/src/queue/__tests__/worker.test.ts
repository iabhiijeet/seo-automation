import { describe, it, expect, afterEach, vi } from "vitest";
import { prisma } from "../../lib/db";
import {
  processJob,
  checkCircuitBreaker,
  computeBatchSpend,
  isRateLimit,
  isAuthPauseError,
  isValidationOrAuthOrConflict,
  jitteredBackoff,
  startWorkers,
  type WorkerServices,
} from "../worker";
import { getSettings } from "../settings";
import { getRedis } from "../redis";
import { readHeartbeats } from "../limiter";
import { defaultRegistry } from "../../connectors/registry";
import { FakeConnector } from "../../connectors/__tests__/fake-connector.js";
import {
  createWorkspaceWithUser,
  createSite,
  createItem,
  createSnapshot,
  createApprovedContent,
  fakeJob,
} from "./helpers";

const originalLivePublish = process.env.ALLOW_LIVE_PUBLISH;
afterEach(() => {
  if (originalLivePublish === undefined) delete process.env.ALLOW_LIVE_PUBLISH;
  else process.env.ALLOW_LIVE_PUBLISH = originalLivePublish;
  vi.restoreAllMocks();
});

function okServices(overrides: Partial<WorkerServices> = {}): WorkerServices {
  return {
    fetchAndSnapshot: vi.fn(async () => undefined) as any,
    createGenerationService: vi.fn(() => ({ run: vi.fn(async () => ({ status: "done" })) })),
    publishItem: vi.fn(async () => ({ status: 200, body: {} })) as any,
    livePublishAllowed: () => true,
    ...overrides,
  };
}

async function makeBatch(siteId: string, step: "fetch" | "generate" | "publish", items: Array<{ itemId: string; status?: any }>, costCap?: number) {
  const batch = await prisma.batch.create({
    data: {
      siteId,
      step: step.toUpperCase() as any,
      status: "QUEUED",
      totals: { requested: items.length, succeeded: 0, failed: 0, skipped: 0 } as any,
      maxItems: items.length,
      costCap: costCap != null ? costCap as any : null,
    },
  });
  for (const it of items) {
    await prisma.batchItem.create({
      data: { batchId: batch.id, itemId: it.itemId, status: (it.status ?? "QUEUED") as any },
    });
  }
  return batch;
}

describe("Error classification and backoff", () => {
  it("classifies validation/auth/conflict as non-retryable", () => {
    expect(isValidationOrAuthOrConflict(Object.assign(new Error("bad"), { name: "ValidationError" }))).toBe(true);
    expect(isValidationOrAuthOrConflict(Object.assign(new Error("no"), { statusCode: 403 }))).toBe(true);
    expect(isValidationOrAuthOrConflict(Object.assign(new Error("clash"), { code: "CONFLICT_ERROR" }))).toBe(true);
    expect(isValidationOrAuthOrConflict(new Error("network blip"))).toBe(false);
  });

  it("detects rate limits and auth-pause errors", () => {
    expect(isRateLimit(Object.assign(new Error("slow"), { name: "RateLimitError", retryAfterMs: 1234 }))).toEqual({ retryAfterMs: 1234 });
    expect(isRateLimit(Object.assign(new Error("slow"), { statusCode: 429 }))).toEqual({ retryAfterMs: 1000 });
    expect(isRateLimit(new Error("other"))).toBeNull();
    expect(isAuthPauseError(Object.assign(new Error("no"), { statusCode: 401 }))).toBe(true);
    expect(isAuthPauseError(new Error("other"))).toBe(false);
  });

  it("uses retryAfterMs and jittered exponential backoff within bounds", () => {
    expect(jitteredBackoff(2, "exponential", Object.assign(new Error("r"), { name: "RateLimitError", retryAfterMs: 4321 }))).toBe(4321);
    for (const attempt of [1, 2, 3, 4]) {
      const d = jitteredBackoff(attempt, "exponential");
      expect(d).toBeGreaterThanOrEqual(800 * 2 ** (attempt - 1));
      expect(d).toBeLessThanOrEqual(Math.min(30_000, 1200 * 2 ** (attempt - 1)));
    }
  });
});

describe("processJob", () => {
  it("runs a FETCH job through the existing service and marks it DONE", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const item = await createItem(site.id, "fetch-1", "PENDING");
    const batch = await makeBatch(site.id, "fetch", [{ itemId: item.id }]);
    const services = okServices();

    const out = await processJob(fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "fetch" }), services);

    expect(out).toEqual({ ok: true });
    expect(services.fetchAndSnapshot).toHaveBeenCalledWith(item.id);
    const bi = await prisma.batchItem.findFirst({ where: { batchId: batch.id, itemId: item.id } });
    expect(bi?.status).toBe("DONE");
  });

  it("never downgrades an item further along (skips instead of running)", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const item = await createItem(site.id, "approved-fetch", "APPROVED");
    const batch = await makeBatch(site.id, "fetch", [{ itemId: item.id }]);
    const services = okServices();

    const out = await processJob(fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "fetch" }), services);

    expect(out).toMatchObject({ skipped: "status_approved" });
    expect(services.fetchAndSnapshot).not.toHaveBeenCalled();
    const bi = await prisma.batchItem.findFirst({ where: { batchId: batch.id, itemId: item.id } });
    expect(bi?.status).toBe("SKIPPED");
    expect((await prisma.item.findUnique({ where: { id: item.id } }))?.status).toBe("APPROVED");
  });

  it("retries transient errors (item back to QUEUED) and throws a retryable error", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const item = await createItem(site.id, "transient", "PENDING");
    const batch = await makeBatch(site.id, "fetch", [{ itemId: item.id }]);
    const services = okServices({ fetchAndSnapshot: vi.fn(async () => { throw new Error("network blip"); }) as any });

    await expect(
      processJob(fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "fetch" }), services)
    ).rejects.toThrow("network blip");

    const bi = await prisma.batchItem.findFirst({ where: { batchId: batch.id, itemId: item.id } });
    expect(bi?.status).toBe("QUEUED");
    expect(bi?.error).toContain("retrying:");
  });

  it("marks FAILED on the final transient attempt", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const item = await createItem(site.id, "final-fail", "PENDING");
    const batch = await makeBatch(site.id, "fetch", [{ itemId: item.id }]);
    const services = okServices({ fetchAndSnapshot: vi.fn(async () => { throw new Error("still down"); }) as any });

    await expect(
      processJob(
        fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "fetch" }, { attempts: 4, maxAttempts: 5 }),
        services
      )
    ).rejects.toThrow("still down");
    const bi = await prisma.batchItem.findFirst({ where: { batchId: batch.id, itemId: item.id } });
    expect(bi?.status).toBe("FAILED");
  });

  it("does not retry validation/auth/conflict errors (UnrecoverableError, item FAILED)", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const item = await createItem(site.id, "validation", "PENDING");
    const batch = await makeBatch(site.id, "fetch", [{ itemId: item.id }]);
    const err = Object.assign(new Error("invalid input"), { name: "ValidationError" });
    const services = okServices({ fetchAndSnapshot: vi.fn(async () => { throw err; }) as any });

    let thrown: any;
    try {
      await processJob(fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "fetch" }), services);
    } catch (e) { thrown = e; }
    expect(thrown?.name).toBe("UnrecoverableError");
    const bi = await prisma.batchItem.findFirst({ where: { batchId: batch.id, itemId: item.id } });
    expect(bi?.status).toBe("FAILED");
  });

  it("delays the job by retryAfterMs on RateLimitError", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const item = await createItem(site.id, "ratelimited", "PENDING");
    const batch = await makeBatch(site.id, "fetch", [{ itemId: item.id }]);
    const err = Object.assign(new Error("slow down"), { name: "RateLimitError", retryAfterMs: 5000 });
    const services = okServices({ fetchAndSnapshot: vi.fn(async () => { throw err; }) as any });
    const job = fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "fetch" });

    let thrown: any;
    try { await processJob(job, services); } catch (e) { thrown = e; }
    expect(thrown?.name).toBe("DelayedError");
    expect(job.delayed).toHaveLength(1);
    expect(job.delayed[0].ts).toBeGreaterThanOrEqual(Date.now() + 4500);
    const bi = await prisma.batchItem.findFirst({ where: { batchId: batch.id, itemId: item.id } });
    expect(bi?.status).toBe("QUEUED");
  });

  it("pauses the whole site after repeated 429 responses", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const batch = await makeBatch(site.id, "fetch", []);
    const err = Object.assign(new Error("slow down"), { name: "RateLimitError", retryAfterMs: 10 });
    const services = okServices({ fetchAndSnapshot: vi.fn(async () => { throw err; }) as any });

    for (let i = 0; i < 3; i++) {
      const item = await createItem(site.id, `throttle-${i}`, "PENDING");
      await prisma.batchItem.create({ data: { batchId: batch.id, itemId: item.id, status: "QUEUED" } });
      await expect(
        processJob(fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "fetch" }), services)
      ).rejects.toThrow();
    }

    expect((await prisma.site.findUnique({ where: { id: site.id } }))?.status).toBe("ERROR");
    expect((await prisma.batch.findUnique({ where: { id: batch.id } }))?.status).toBe("STOPPED_BY_GUARD");
  });

  it("pauses the whole site after repeated 401 errors", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const batch = await makeBatch(site.id, "fetch", []);
    const services = okServices({
      fetchAndSnapshot: vi.fn(async () => { throw Object.assign(new Error("unauthorized"), { statusCode: 401 }); }) as any,
    });
    const items = [];
    for (let i = 0; i < 3; i++) {
      const item = await createItem(site.id, `auth-${i}`, "PENDING");
      await prisma.batchItem.create({ data: { batchId: batch.id, itemId: item.id, status: "QUEUED" } });
      items.push(item);
    }

    for (const item of items) {
      await expect(
        processJob(fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "fetch" }), services)
      ).rejects.toThrow();
    }
    expect((await prisma.site.findUnique({ where: { id: site.id } }))?.status).toBe("ERROR");
  });

  it("stops the site's other queued jobs after a pause", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id, { status: "ERROR" });
    const item = await createItem(site.id, "paused-site", "PENDING");
    const batch = await makeBatch(site.id, "fetch", [{ itemId: item.id }]);
    const services = okServices();

    const out = await processJob(fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "fetch" }), services);
    expect(out).toMatchObject({ skipped: "site_error" });
    expect(services.fetchAndSnapshot).not.toHaveBeenCalled();
  });
});

describe("Circuit breaker and cost caps", () => {
  it("trips after N consecutive failures", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const batch = await makeBatch(site.id, "fetch", []);
    const now = Date.now();
    for (let i = 0; i < 5; i++) {
      const item = await createItem(site.id, `cb-con-${i}`, "PENDING");
      await prisma.batchItem.create({
        data: { batchId: batch.id, itemId: item.id, status: "FAILED", updatedAt: new Date(now + i * 1000) },
      });
    }
    const reason = await checkCircuitBreaker(batch.id, await getSettings());
    expect(reason).toMatch(/consecutive failures/);
  });

  it("trips when the failure rate exceeds 30% after at least 10 items", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const batch = await makeBatch(site.id, "fetch", []);
    const base = Date.now();
    for (let i = 0; i < 10; i++) {
      const item = await createItem(site.id, `cb-rate-${i}`, "PENDING");
      // DONE items are the most recent so the consecutive check does not trip first.
      await prisma.batchItem.create({
        data: {
          batchId: batch.id,
          itemId: item.id,
          status: i < 4 ? "FAILED" : "DONE",
          updatedAt: new Date(base + i * 1000),
        },
      });
    }
    const reason = await checkCircuitBreaker(batch.id, await getSettings());
    expect(reason).toMatch(/failure rate/);
  });

  it("stops a GENERATE batch mid-run when accumulated cost passes the cap", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const done = await createItem(site.id, "done-item", "PENDING");
    const pending = await createItem(site.id, "pending-item", "PENDING");
    const batch = await makeBatch(site.id, "generate", [
      { itemId: done.id, status: "DONE" },
      { itemId: pending.id },
    ], 0.001);
    // 100k input tokens at openai/gpt-4o prices (~$0.25) already exceed the cap.
    await prisma.generatedContent.create({
      data: {
        itemId: done.id, version: 1, fields: {} as any,
        provider: "openai", model: "gpt-4o", promptVersion: 1,
        tokensIn: 100000, tokensOut: 1000, status: "VALID",
      },
    });
    expect(await computeBatchSpend(batch.id)).toBeGreaterThan(0.001);
    const services = okServices();

    const out = await processJob(
      fakeJob({ batchId: batch.id, itemId: pending.id, siteId: site.id, step: "generate" }),
      services
    );
    expect(out).toMatchObject({ skipped: "stopped_by_cost_cap" });
    expect(services.createGenerationService).not.toHaveBeenCalled();
    expect((await prisma.batch.findUnique({ where: { id: batch.id } }))?.status).toBe("STOPPED_BY_GUARD");
  });
});

describe("Publish safety", () => {
  it("publishes only APPROVED items using the latest approved version, without force", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const approved = await createItem(site.id, "approve-me", "APPROVED");
    const pending = await createItem(site.id, "not-approved", "PENDING");
    await createSnapshot(approved.id);
    const v1 = await createApprovedContent(approved.id, 1);
    const v2 = await createApprovedContent(approved.id, 2);
    const batch = await makeBatch(site.id, "publish", [
      { itemId: approved.id }, { itemId: pending.id },
    ]);
    const publishSpy = vi.fn(async (_opts: any) => ({ status: 200, body: {} }));
    const services = okServices({ publishItem: publishSpy as any });

    await processJob(fakeJob({ batchId: batch.id, itemId: approved.id, siteId: site.id, step: "publish" }), services);
    expect(publishSpy).toHaveBeenCalledTimes(1);
    const opts = publishSpy.mock.calls[0][0] as any;
    expect(opts.contentId).toBe(v2.id);
    expect(opts.itemId).toBe(approved.id);
    expect(opts.force).toBeUndefined();
    expect(v1.id).not.toBe(opts.contentId);

    const out2 = await processJob(fakeJob({ batchId: batch.id, itemId: pending.id, siteId: site.id, step: "publish" }), services);
    expect(out2).toMatchObject({ skipped: "status_pending" });
    expect(publishSpy).toHaveBeenCalledTimes(1);
  });

  it("skips conflicts with the diff reason and never forces", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id);
    const item = await createItem(site.id, "conflict", "APPROVED");
    await createSnapshot(item.id);
    await createApprovedContent(item.id);
    const batch = await makeBatch(site.id, "publish", [{ itemId: item.id }]);
    const publishSpy = vi.fn(async (_opts: any) => ({
      status: 409,
      body: { diff: { seoTitle: { original: "a", live: "b" } } },
    }));
    const services = okServices({ publishItem: publishSpy as any });

    const out = await processJob(fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "publish" }), services);
    expect(out).toMatchObject({ skipped: "conflict: seoTitle" });
    expect((publishSpy.mock.calls[0][0] as any).force).toBeUndefined();
    const bi = await prisma.batchItem.findFirst({ where: { batchId: batch.id, itemId: item.id } });
    expect(bi?.status).toBe("SKIPPED");
  });

  it("refuses a publish batch job when live publishing is off for a non-fake connector", async () => {
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id, { platform: "WOOCOMMERCE" });
    const item = await createItem(site.id, "no-live", "APPROVED");
    await createSnapshot(item.id);
    await createApprovedContent(item.id);
    const batch = await makeBatch(site.id, "publish", [{ itemId: item.id }]);
    const services = okServices({ livePublishAllowed: () => false });
    // Default registry (WooCommerce) is a real connector, not the test fake.

    let thrown: any;
    try {
      await processJob(fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "publish" }), services);
    } catch (e) { thrown = e; }
    expect(thrown?.name).toBe("UnrecoverableError");
    expect(thrown?.message).toMatch(/ALLOW_LIVE_PUBLISH/);
    expect(services.publishItem).not.toHaveBeenCalled();
  });

  it("allows a publish job with the fake connector even when live publishing is off", async () => {
    defaultRegistry.register("WOOCOMMERCE", (config: any, creds: any) => new FakeConnector(config, creds));
    const { workspace } = await createWorkspaceWithUser();
    const site = await createSite(workspace.id, { platform: "WOOCOMMERCE" });
    const item = await createItem(site.id, "fake-ok", "APPROVED");
    await createSnapshot(item.id);
    await createApprovedContent(item.id);
    const batch = await makeBatch(site.id, "publish", [{ itemId: item.id }]);
    const services = okServices({ livePublishAllowed: () => false });

    const out = await processJob(fakeJob({ batchId: batch.id, itemId: item.id, siteId: site.id, step: "publish" }), services);
    expect(out).toMatchObject({ ok: true });
    expect(services.publishItem).toHaveBeenCalled();
  });
});

describe("Worker lifecycle", () => {
  it("writes heartbeats and removes them on graceful shutdown", async () => {
    const handles = startWorkers({ workerId: "graceful-worker" });
    try {
      // Heartbeats are written immediately on start.
      await new Promise((r) => setTimeout(r, 100));
      const during = await readHeartbeats(getRedis());
      expect(during.some((h) => h.workerId === "graceful-worker")).toBe(true);
    } finally {
      await handles.stop();
    }
    const after = await readHeartbeats(getRedis());
    expect(after.some((h) => h.workerId === "graceful-worker")).toBe(false);
  });
});
