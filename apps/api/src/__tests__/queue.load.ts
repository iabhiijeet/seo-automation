import { describe, it, expect } from "vitest";
import { prisma } from "../lib/db";
import { defaultRegistry } from "../connectors/registry";
import { FakeConnector } from "../connectors/__tests__/fake-connector";
import { getRedis, closeRedis } from "../queue/redis";
import { getQueue, closeQueues } from "../queue/queues";
import { startWorkers } from "../queue/worker";
import { setCredentials } from "../services/siteCredentials";
import type { NormalizedItem } from "@siteseo/shared";

const ITEMS_PER_SITE = 1000;
const SITE_COUNT = 2;
const TOTAL_ITEMS = ITEMS_PER_SITE * SITE_COUNT;
const SITE_RATE_PER_MIN = 1800; // 30/s per site
const SITE_CONCURRENCY = 3;
const WORKER_CONCURRENCY = 12;
const MAX_DURATION_MS = 3 * 60 * 1000;

interface LimitObservation {
  allowedTokens: Record<string, number[]>;
  rateDenied: Record<string, number>;
  concurrencyActive: Record<string, number>;
  concurrencyPeak: Record<string, number>;
  concurrencyDenied: Record<string, number>;
}

function observeLimiter(): LimitObservation {
  const obs: LimitObservation = {
    allowedTokens: {},
    rateDenied: {},
    concurrencyActive: {},
    concurrencyPeak: {},
    concurrencyDenied: {},
  };
  const redis = getRedis();
  const originalEval: (...args: any[]) => Promise<any> = redis.eval.bind(redis);
  (redis as any).eval = async (...args: any[]) => {
    const result = await originalEval(...args);
    // ioredis eval(lua, numKeys, key, ...arg) -> key is args[2]
    const key = args[2];
    if (typeof key !== "string") return result;
    const rl = key.match(/:ratelimit:site:(.+)$/);
    if (rl) {
      const siteId = rl[1];
      (obs.allowedTokens[siteId] ??= []);
      if (Array.isArray(result) && result[0] === 1) obs.allowedTokens[siteId].push(Date.now());
      else obs.rateDenied[siteId] = (obs.rateDenied[siteId] ?? 0) + 1;
      return result;
    }
    const conc = key.match(/:concurrency:site:(.+)$/);
    if (conc) {
      const siteId = conc[1];
      (obs.concurrencyActive[siteId] ??= 0);
      (obs.concurrencyPeak[siteId] ??= 0);
      if (Array.isArray(result)) {
        // acquireSiteConcurrency returns [1, current] or [0, current]
        if (result[0] === 1) {
          obs.concurrencyActive[siteId] = Number(result[1]);
          obs.concurrencyPeak[siteId] = Math.max(obs.concurrencyPeak[siteId], Number(result[1]));
        } else {
          obs.concurrencyDenied[siteId] = (obs.concurrencyDenied[siteId] ?? 0) + 1;
        }
      } else {
        // releaseSiteConcurrency returns scalar 1
        obs.concurrencyActive[siteId] = Math.max(0, obs.concurrencyActive[siteId] - 1);
      }
      return result;
    }
    return result;
  };
  return obs;
}

function makeNormalized(externalId: string): NormalizedItem {
  return {
    externalId,
    contentType: "product",
    title: `Load product ${externalId}`,
    slug: `load-${externalId}`,
    url: `https://load.example/p/${externalId}`,
    descriptionHtml: "<p>Load test body.</p>",
    shortDescription: "Load test short",
    category: ["load"],
    brand: null,
    sku: null,
    attributes: [],
    images: [{ ref: "img", url: "https://load.example/img.jpg", alt: "", position: 1 }],
    seo: { title: "", description: "", focusKeyword: "" },
    extra: {},
  } as unknown as NormalizedItem;
}

async function waitForCondition(label: string, check: () => Promise<boolean>, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

describe("Queue load test (Prompt #26; npm run test:load only)", () => {
  it(
    "processes 2,000 items across 2 sites with FakeConnector + Mock provider, enforces per-site limits, avoids duplicates, survives worker restart, and stays bounded under 3 minutes",
    async () => {
      const startedAt = Date.now();
      const rssAtStart = process.memoryUsage().rss;
      const obs = observeLimiter();

      // FakeConnector shared across both sites; no real HTTP requests.
      const itemsById = new Map<string, NormalizedItem>();
      defaultRegistry.register("WOOCOMMERCE", (config: any, credentials: any) =>
        new FakeConnector(config, credentials, { items: itemsById })
      );

      const workspace = await prisma.workspace.create({ data: { name: "Load Workspace" } });
      const siteIds: string[] = [];
      const itemIdsBySite: Record<string, string[]> = {};
      const batchIds: Record<string, string> = {};

      for (let s = 0; s < SITE_COUNT; s++) {
        const site = await prisma.site.create({
          data: {
            workspaceId: workspace.id,
            name: `Load Site ${s}`,
            baseUrl: `https://load-${s}.example`,
            platform: "WOOCOMMERCE",
            seoPlugin: "RANKMATH",
            status: "ACTIVE",
            rateLimitPerMin: SITE_RATE_PER_MIN,
            concurrency: SITE_CONCURRENCY,
          },
        });
        siteIds.push(site.id);
        await setCredentials({
          siteId: site.id,
          platform: "WOOCOMMERCE",
          credentials: { consumerKey: "ck_load_test_only", consumerSecret: "cs_load_test_only" },
        });

        const rows: any[] = [];
        for (let i = 0; i < ITEMS_PER_SITE; i++) {
          const externalId = `load-s${s}-${i}`;
          itemsById.set(externalId, makeNormalized(externalId));
          rows.push({ siteId: site.id, externalId, contentType: "product", title: `Load product ${externalId}`, status: "PENDING" });
        }
        await prisma.item.createMany({ data: rows });
        const created = await prisma.item.findMany({
          where: { siteId: site.id },
          select: { id: true },
          orderBy: { externalId: "asc" },
        });
        itemIdsBySite[site.id] = created.map((r) => r.id);
      }

      async function createBatch(siteId: string, step: "FETCH" | "GENERATE") {
        const batch = await prisma.batch.create({
          data: {
            siteId,
            step,
            status: "QUEUED",
            totals: { requested: ITEMS_PER_SITE, succeeded: 0, failed: 0, skipped: 0 } as any,
            maxItems: ITEMS_PER_SITE,
          },
        });
        batchIds[`${siteId}:${step}`] = batch.id;
        await prisma.batchItem.createMany({
          data: itemIdsBySite[siteId].map((itemId) => ({ batchId: batch.id, itemId, status: "QUEUED" })),
        });
        return batch;
      }

      async function enqueuePhase(step: "fetch" | "generate") {
        const q = getQueue(step);
        for (const siteId of siteIds) {
          const batchId = batchIds[`${siteId}:${step.toUpperCase()}`];
          const jobs = itemIdsBySite[siteId].map((itemId) => ({
            name: step,
            data: { batchId, itemId, siteId, step },
            opts: { jobId: `${siteId}:${step}:${itemId}`, attempts: 5 },
          }));
          for (let i = 0; i < jobs.length; i += 500) {
            await q.addBulk(jobs.slice(i, i + 500));
          }
        }
      }

      let handles: Awaited<ReturnType<typeof startWorkers>> | null = null;
      try {
        // Phase 1: fetch + snapshot all 2,000 items through FakeConnector.
        for (const siteId of siteIds) await createBatch(siteId, "FETCH");
        handles = startWorkers({ concurrency: WORKER_CONCURRENCY, workerId: "load-worker-1" });
        await enqueuePhase("fetch");
        await waitForCondition(
          "all 2,000 fetch jobs to finish",
          async () => (await prisma.batchItem.count({ where: { status: "DONE" } })) === TOTAL_ITEMS,
          MAX_DURATION_MS - (Date.now() - startedAt)
        );

        // Phase 2: generate all 2,000 items through the Mock provider.
        for (const siteId of siteIds) await createBatch(siteId, "GENERATE");
        await enqueuePhase("generate");
        // Simulate a killed/restarted worker mid-batch.
        await waitForCondition(
          "at least 200 generate jobs to start",
          async () => (await prisma.batchItem.count({ where: { status: "DONE" } })) >= TOTAL_ITEMS + 200,
          MAX_DURATION_MS - (Date.now() - startedAt)
        );
        await handles.stop();
        handles = null;
        const doneBeforeRestart = await prisma.batchItem.count({ where: { status: "DONE" } });
        expect(doneBeforeRestart).toBeLessThan(TOTAL_ITEMS * 2);

        handles = startWorkers({ concurrency: WORKER_CONCURRENCY, workerId: "load-worker-2" });
        await waitForCondition(
          "all 2,000 generate jobs to finish after worker restart",
          async () => (await prisma.batchItem.count({ where: { status: "DONE" } })) === TOTAL_ITEMS * 2,
          MAX_DURATION_MS - (Date.now() - startedAt)
        );

        const elapsedMs = Date.now() - startedAt;
        expect(elapsedMs, "load test must finish in under 3 minutes").toBeLessThan(MAX_DURATION_MS);

        // Per-site concurrency and rate limits never exceeded, and were actually exercised.
        for (const siteId of siteIds) {
          expect(obs.concurrencyPeak[siteId], `site ${siteId} concurrency peak`).toBeLessThanOrEqual(SITE_CONCURRENCY);
          expect(obs.concurrencyPeak[siteId], `site ${siteId} concurrency limit exercised`).toBeGreaterThanOrEqual(2);
          expect(obs.concurrencyActive[siteId], `site ${siteId} concurrency released`).toBe(0);

          const stamps = (obs.allowedTokens[siteId] ?? []).slice().sort((a, b) => a - b);
          let maxWindow = 0;
          for (let i = 0; i < stamps.length; i++) {
            let j = i;
            while (j < stamps.length && stamps[j] - stamps[i] <= 60_000) j++;
            maxWindow = Math.max(maxWindow, j - i);
          }
          // Token bucket: initial burst capacity = rate, plus at most rate refills per 60s.
          expect(maxWindow, `site ${siteId} token bucket bound`).toBeLessThanOrEqual(2 * SITE_RATE_PER_MIN);
          expect((obs.rateDenied[siteId] ?? 0) + (obs.concurrencyDenied[siteId] ?? 0), `site ${siteId} limits exercised`).toBeGreaterThan(0);
        }

        // Nothing processed twice.
        expect(await prisma.batchItem.count({ where: { status: "DONE" } })).toBe(TOTAL_ITEMS * 2);
        expect(await prisma.batchItem.count({ where: { status: { not: "DONE" } } })).toBe(0);
        expect(await prisma.batchItem.count({ where: { attempts: { gt: 1 } } })).toBe(0);
        expect(await prisma.snapshot.count()).toBe(TOTAL_ITEMS);
        expect(await prisma.generatedContent.count()).toBe(TOTAL_ITEMS);
        expect(await prisma.batch.count({ where: { status: "COMPLETED" } })).toBe(4);

        // Bounded memory.
        const memory = process.memoryUsage();
        expect(memory.rss - rssAtStart, "RSS growth must be bounded").toBeLessThan(400 * 1024 * 1024);
        expect(memory.heapUsed, "heapUsed must be bounded").toBeLessThan(400 * 1024 * 1024);

        console.log(
          `[load] ${TOTAL_ITEMS} items / 2 sites, 2 phases, ${elapsedMs}ms, ` +
          `rss=${Math.round(memory.rss / 1024 / 1024)}MB, ` +
          `concPeak=${siteIds.map((s) => obs.concurrencyPeak[s]).join(",")}, ` +
          `rateDenied=${siteIds.map((s) => obs.rateDenied[s] ?? 0).join(",")}, ` +
          `concDenied=${siteIds.map((s) => obs.concurrencyDenied[s] ?? 0).join(",")}`
        );
      } finally {
        if (handles) await handles.stop();
        await closeQueues();
        await closeRedis();
      }
    },
    MAX_DURATION_MS + 60_000
  );
});
