import { describe, it, expect, afterEach } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { prisma } from "../lib/db";
import { hashPassword } from "../lib/auth";
import { _resetEnvForTest } from "../config/env";
import { getGenerationStats, percentile, summarize } from "../services/estimates";
import { estimateCost } from "../ai/cost";
import { createBatch } from "../queue/batches";

const app = createApp();
let seq = 0;

async function createUser(): Promise<{ cookie: string[]; workspaceId: string }> {
  seq += 1;
  const email = `est${seq}@test.com`;
  const password = `EstPass${seq}!`;
  const workspace = await prisma.workspace.create({ data: { name: `Estimates Workspace ${seq}` } });
  await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(password),
      role: "admin",
      isActive: true,
      workspaceId: workspace.id,
    },
  });
  const res = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .set("X-Requested-With", "ssa");
  expect(res.status).toBe(200);
  const sc = res.headers["set-cookie"];
  return { cookie: Array.isArray(sc) ? sc : [sc], workspaceId: workspace.id };
}

let siteSeq = 0;
async function createSite(workspaceId: string, concurrency = 2, rateLimitPerMin = 60) {
  siteSeq += 1;
  return prisma.site.create({
    data: {
      workspaceId,
      name: `Est Site ${siteSeq}`,
      baseUrl: `https://est-${siteSeq}.example.com`,
      platform: "GENERIC",
      seoPlugin: "NONE",
      concurrency,
      rateLimitPerMin,
    },
  });
}

async function createItem(siteId: string, externalId: string, status: any = "PENDING") {
  return prisma.item.create({
    data: { siteId, externalId, contentType: "product", title: externalId, status },
  });
}

async function createGeneratedSample(
  itemId: string,
  opts: {
    provider: string;
    model: string;
    tokensIn?: number;
    tokensOut?: number;
    seconds?: number;
    createdAt?: Date;
  }
) {
  const createdAt = opts.createdAt ?? new Date("2026-12-01T00:00:00.000Z");
  const updatedAt = new Date(createdAt.getTime() + (opts.seconds ?? 2) * 1000);
  return prisma.generatedContent.create({
    data: {
      itemId,
      version: 1,
      fields: { seoTitle: "t" },
      provider: opts.provider,
      model: opts.model,
      promptVersion: 1,
      tokensIn: opts.tokensIn ?? 1000,
      tokensOut: opts.tokensOut ?? 500,
      status: "VALID",
      createdAt,
      updatedAt,
    } as any,
  });
}

afterEach(() => {
  _resetEnvForTest();
});

describe("Cost and time statistics maths", () => {
  it("computes interpolated p50/p90 and averages", () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([10, 20, 30, 40], 50)).toBe(25);
    expect(percentile([10, 20, 30, 40], 90)).toBe(37);
    expect(percentile([42], 90)).toBe(42);
    expect(summarize([])).toEqual({ avg: null, p50: null, p90: null });
    expect(summarize([2, 4, 6])).toEqual({ avg: 4, p50: 4, p90: 5.6 });
  });

  it("is null-safe with no data and when the price table lacks the model", async () => {
    const { workspaceId } = await createUser();
    const site = await createSite(workspaceId);
    const empty = await getGenerationStats(site.id);
    expect(empty).toMatchObject({ siteId: site.id, samples: 0, models: [], combined: null });

    const item = await createItem(site.id, "unknown-model-item", "AWAITING_APPROVAL");
    await createGeneratedSample(item.id, { provider: "openai", model: "no-such-model" });

    const stats = await getGenerationStats(site.id);
    expect(stats.samples).toBe(1);
    expect(stats.models[0]).toMatchObject({ provider: "openai", model: "no-such-model", priceKnown: false });
    expect(stats.models[0].costUsd).toEqual({ avg: null, p50: null, p90: null });
    expect(stats.models[0].inputTokens.p50).toBe(1000);
    expect(stats.models[0].seconds.p50).toBe(2);
  });

  it("computes per-site and per-model stats from GeneratedContent and LlmCall records", async () => {
    const { workspaceId } = await createUser();
    const siteA = await createSite(workspaceId, 2, 60);
    const siteB = await createSite(workspaceId, 2, 60);
    const itemA = await createItem(siteA.id, "a1", "AWAITING_APPROVAL");
    const itemB = await createItem(siteB.id, "b1", "AWAITING_APPROVAL");

    await createGeneratedSample(itemA.id, { provider: "openai", model: "gpt-4o", tokensIn: 1000, tokensOut: 500, seconds: 2 });
    await prisma.llmCall.create({
      data: {
        provider: "openai",
        model: "gpt-4o",
        purpose: `ai:generate:item=${itemA.id}`,
        inputTokens: 2000,
        outputTokens: 1000,
        latencyMs: 4000,
        success: true,
      },
    });
    await prisma.llmCall.create({
      data: {
        provider: "openai",
        model: "gpt-4o",
        purpose: `ai:generate:item=${itemB.id}`,
        inputTokens: 9000,
        outputTokens: 9000,
        latencyMs: 9000,
        success: true,
      },
    });

    const statsA = await getGenerationStats(siteA.id);
    expect(statsA.samples).toBe(2);
    expect(statsA.models[0]).toMatchObject({ provider: "openai", model: "gpt-4o", samples: 2, priceKnown: true });
    expect(statsA.models[0].inputTokens.p50).toBe(1500);
    expect(statsA.models[0].seconds.p50).toBe(3);
    expect(statsA.models[0].costUsd.p50).toBe(0.01125); // 1.5k*0.0025 + 0.75k*0.01

    const statsB = await getGenerationStats(siteB.id);
    expect(statsB.samples).toBe(1);
    expect(statsB.models[0].seconds.p50).toBe(9);
  });
});

describe("GET /api/sites/:id/projection", () => {
  it("returns insufficient data with the number of samples needed (< 5)", async () => {
    process.env.LLM_PROVIDER = "openai";
    process.env.LLM_MODEL = "gpt-4o";
    const { cookie, workspaceId } = await createUser();
    const site = await createSite(workspaceId);
    await createItem(site.id, "pending-1");
    for (let i = 0; i < 4; i++) {
      const item = await createItem(site.id, `sample-${i}`, "AWAITING_APPROVAL");
      await createGeneratedSample(item.id, { provider: "openai", model: "gpt-4o" });
    }

    const res = await request(app).get(`/api/sites/${site.id}/projection`).set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      siteId: site.id,
      status: "insufficient_data",
      insufficientData: true,
      remainingItems: 1,
      samplesUsed: 4,
      samplesNeeded: 1,
      estimate: null,
      isMock: false,
      mockWarning: null,
    });
    expect(res.body.message).toContain("insufficient data");
    expect(res.body.message).toContain("1 more needed");
  });

  // Heavy I/O test: creates a user (bcrypt), site, 11 items and 5 generated
  // samples through sequential Prisma writes before querying the projection.
  it("returns low/expected/high cost and time ranges using concurrency and rate limit", async () => {
    process.env.LLM_PROVIDER = "openai";
    process.env.LLM_MODEL = "gpt-4o";
    const { cookie, workspaceId } = await createUser();
    const site = await createSite(workspaceId, 2, 60);
    for (let i = 0; i < 6; i++) await createItem(site.id, `pending-${i}`);
    for (let i = 0; i < 5; i++) {
      const item = await createItem(site.id, `sample-${i}`, "AWAITING_APPROVAL");
      await createGeneratedSample(item.id, {
        provider: "openai",
        model: "gpt-4o",
        tokensIn: 1000 + (i === 4 ? 1000 : 0),
        tokensOut: 500 + (i === 4 ? 500 : 0),
        seconds: i === 4 ? 6 : 2,
      });
    }

    const res = await request(app).get(`/api/sites/${site.id}/projection`).set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.remainingItems).toBe(6);
    expect(res.body.samplesUsed).toBe(5);
    expect(res.body.samplesNeeded).toBe(0);
    expect(res.body.insufficientData).toBe(false);
    expect(res.body.assumptions).toMatchObject({
      provider: "openai",
      model: "gpt-4o",
      concurrency: 2,
      rateLimitPerMin: 60,
    });
    expect(res.body.assumptions.priceTable).toContain("cost.ts");
    // p50 per item: 1000 in + 500 out => $0.0075; p90 (linear interpolation over 5 samples) => $0.012
    expect(res.body.estimate.costUsd.low).toBe(0.045);
    expect(res.body.estimate.costUsd.high).toBe(0.072);
    expect(res.body.estimate.costUsd.expected).toBeGreaterThanOrEqual(res.body.estimate.costUsd.low);
    expect(res.body.estimate.costUsd.expected).toBeLessThanOrEqual(res.body.estimate.costUsd.high);
    // throughput = min(concurrency / seconds, rateLimitPerMin / 60) = min(2/2, 1) = 1 item/s => 6s for 6 items
    expect(res.body.estimate.seconds.low).toBe(6);
    expect(res.body.estimate.seconds.high).toBeGreaterThan(res.body.estimate.seconds.low);
    // effectiveRatePerSec uses the expected (average) seconds per item: min(2/2.8, 1) = 0.7143
    expect(res.body.estimate.effectiveRatePerSec).toBe(0.7143);

    // Tighter rate limit dominates the time estimate.
    await prisma.site.update({ where: { id: site.id }, data: { rateLimitPerMin: 6 } });
    const limited = await request(app).get(`/api/sites/${site.id}/projection`).set("Cookie", cookie);
    expect(limited.body.estimate.seconds.low).toBe(60);
    expect(limited.body.assumptions.rateLimitPerMin).toBe(6);
  }, 20_000);

  it("flags mock data as not real", async () => {
    process.env.LLM_PROVIDER = "mock";
    process.env.LLM_MODEL = "mock-model";
    const { cookie, workspaceId } = await createUser();
    const site = await createSite(workspaceId);
    await createItem(site.id, "pending-1");
    for (let i = 0; i < 5; i++) {
      const item = await createItem(site.id, `sample-${i}`, "AWAITING_APPROVAL");
      await createGeneratedSample(item.id, { provider: "mock", model: "mock-model", seconds: 1 });
    }

    const res = await request(app).get(`/api/sites/${site.id}/projection`).set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.isMock).toBe(true);
    expect(res.body.mockWarning).toBe("mock data, not real");
    expect(res.body.message).toBe("mock data, not real");
    expect(res.body.estimate.costUsd.expected).toBe(0);
  });

  it("refuses to quote a cost when the price table lacks the model", async () => {
    process.env.LLM_PROVIDER = "openai";
    process.env.LLM_MODEL = "priced-away-model";
    const { cookie, workspaceId } = await createUser();
    const site = await createSite(workspaceId);
    await createItem(site.id, "pending-1");
    for (let i = 0; i < 5; i++) {
      const item = await createItem(site.id, `sample-${i}`, "AWAITING_APPROVAL");
      await createGeneratedSample(item.id, { provider: "openai", model: "priced-away-model" });
    }

    const res = await request(app).get(`/api/sites/${site.id}/projection`).set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("cost_unknown");
    expect(res.body.samplesUsed).toBe(5);
    expect(res.body.estimate).toBeNull();
    expect(res.body.message).toContain("price table");
  });

  it("reports unknown (never $0) cost in GENERATE batch dry runs for unpriced models", async () => {
    process.env.LLM_PROVIDER = "openai";
    process.env.LLM_MODEL = "priced-away-model";
    const { workspaceId } = await createUser();
    const site = await createSite(workspaceId);
    await createItem(site.id, "pending-1");
    for (let i = 0; i < 5; i++) {
      const item = await createItem(site.id, `sample-${i}`, "AWAITING_APPROVAL");
      await createGeneratedSample(item.id, { provider: "openai", model: "priced-away-model" });
    }

    const dry = await createBatch(workspaceId, { siteId: site.id, step: "GENERATE", dryRun: true });
    expect(dry.dryRun).toBe(true);
    if (!dry.dryRun) throw new Error("expected dry run");
    expect(dry.costEstimate).toBeNull();
    expect(dry.costUnknown).toBe(true);
    expect(dry.projection?.status).toBe("cost_unknown");
    expect(dry.projection?.estimate).toBeNull();
    expect(estimateCost("openai", "priced-away-model", 1000, 1000)).toBeNull();
  });

  it("enforces auth and workspace isolation", async () => {
    const { cookie, workspaceId } = await createUser();
    const site = await createSite(workspaceId);
    expect((await request(app).get(`/api/sites/${site.id}/projection`)).status).toBe(401);

    const other = await createUser();
    expect((await request(app).get(`/api/sites/${site.id}/projection`).set("Cookie", other.cookie)).status).toBe(404);
    expect((await request(app).get(`/api/sites/${site.id}/projection`).set("Cookie", cookie)).status).toBe(200);
  });

  it("includes the projection in GENERATE batch dry runs without changing cap guards", async () => {
    process.env.LLM_PROVIDER = "openai";
    process.env.LLM_MODEL = "gpt-4o";
    const { workspaceId } = await createUser();
    const site = await createSite(workspaceId);
    for (let i = 0; i < 6; i++) await createItem(site.id, `pending-${i}`);
    for (let i = 0; i < 5; i++) {
      const item = await createItem(site.id, `sample-${i}`, "AWAITING_APPROVAL");
      await createGeneratedSample(item.id, { provider: "openai", model: "gpt-4o" });
    }

    const dry = await createBatch(workspaceId, { siteId: site.id, step: "GENERATE", dryRun: true });
    expect(dry.dryRun).toBe(true);
    if (!dry.dryRun) throw new Error("expected dry run");
    expect(dry.projection?.status).toBe("ok");
    expect(dry.costEstimate).toBe(dry.projection?.estimate?.costUsd.expected);

    // Existing guard still refuses to create a batch when the estimate exceeds the cap.
    await expect(
      createBatch(workspaceId, { siteId: site.id, step: "GENERATE", costCap: 0.001 })
    ).rejects.toThrow(/Estimated cost .* exceeds cap/);
  });
});
