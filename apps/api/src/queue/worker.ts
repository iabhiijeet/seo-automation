import { Worker, type Job, UnrecoverableError, DelayedError } from "bullmq";
import { randomUUID } from "crypto";
import { prisma } from "../lib/db";
import { fetchAndSnapshot } from "../services/snapshot";
import { GenerationService } from "../ai/service";
import { publishItem } from "../services/publish";
import { getRedis, newRedisConnection, getQueuePrefix, QUEUE_NAMES } from "./redis";
import { acquireSiteConcurrency, acquireSiteToken, releaseSiteConcurrency, writeHeartbeat, deleteHeartbeats } from "./limiter";
import { getSettings } from "./settings";
import { getDefaultProvider } from "../services/llm";
import { estimateCost } from "../ai/cost";
import { recomputeBatchStatus, markBatchStopped } from "./batches";
import { livePublishAllowed } from "../services/publish";
import { defaultRegistry } from "../connectors/registry";
import type { JobPayload } from "./queues";

type WorkerHandles = { workers: Worker<JobPayload>[]; stop: () => Promise<void>; workerId: string };

// Track active WorkerHandles globally so test teardown can stop any worker
// (and its heartbeat timer) even if a test fails before calling stop().
const globalForWorkers = globalThis as unknown as {
  ssaWorkerHandles?: Set<WorkerHandles>;
};

function activeWorkers(): Set<WorkerHandles> {
  if (!globalForWorkers.ssaWorkerHandles) globalForWorkers.ssaWorkerHandles = new Set();
  return globalForWorkers.ssaWorkerHandles;
}

export async function stopAllWorkers(): Promise<void> {
  const handles = activeWorkers();
  for (const handle of Array.from(handles)) {
    await handle.stop();
    handles.delete(handle);
  }
}

export interface WorkerServices {
  fetchAndSnapshot: typeof fetchAndSnapshot;
  createGenerationService: () => { run: (opts: any) => Promise<any> };
  publishItem: typeof publishItem;
  livePublishAllowed: typeof livePublishAllowed;
}

const defaultServices: WorkerServices = {
  fetchAndSnapshot,
  createGenerationService: () => new GenerationService(getDefaultProvider()),
  publishItem,
  livePublishAllowed,
};

export function isValidationOrAuthOrConflict(err: unknown): boolean {
  const name = (err as any)?.name ?? "";
  const code = (err as any)?.code ?? "";
  const status = (err as any)?.statusCode ?? (err as any)?.status;
  const msg = String((err as any)?.message ?? err ?? "").toLowerCase();
  if (name === "ValidationError" || name === "AuthError" || name === "PermissionError" || name === "ConflictError") return true;
  if (code === "VALIDATION_ERROR" || code === "AUTH_ERROR" || code === "PERMISSION_ERROR" || code === "CONFLICT_ERROR") return true;
  if (status === 400 || status === 401 || status === 403 || status === 409) return true;
  if (msg.includes("must be approved") || msg.includes("cannot generate for an item in status") || msg.includes("not found")) return true;
  return false;
}

export function isRateLimit(err: unknown): { retryAfterMs?: number } | null {
  const name = (err as any)?.name ?? "";
  const code = (err as any)?.code ?? "";
  const status = (err as any)?.statusCode ?? (err as any)?.status;
  if (name === "RateLimitError" || code === "RATE_LIMIT_ERROR" || status === 429) {
    const v = (err as any)?.retryAfterMs;
    return { retryAfterMs: typeof v === "number" && v > 0 ? v : 1000 };
  }
  return null;
}

export function isAuthPauseError(err: unknown): boolean {
  const name = (err as any)?.name ?? "";
  const code = (err as any)?.code ?? "";
  const status = (err as any)?.statusCode ?? (err as any)?.status;
  return name === "AuthError" || name === "PermissionError" || code === "AUTH_ERROR" || code === "PERMISSION_ERROR" || status === 401 || status === 403;
}

async function recordSiteAuthFailure(redis: ReturnType<typeof getRedis>, siteId: string): Promise<boolean> {
  const key = `${getQueuePrefix()}site:authfail:${siteId}`;
  const n = await redis.incr(key);
  await redis.expire(key, 300);
  return n >= 3;
}

async function clearSiteAuthFailure(redis: ReturnType<typeof getRedis>, siteId: string) {
  await redis.del(`${getQueuePrefix()}site:authfail:${siteId}`);
}

async function pauseSiteQueues(siteId: string, reason: string) {
  await prisma.site.update({ where: { id: siteId }, data: { status: "ERROR" } }).catch(() => {});
  await markActiveSiteBatchesStopped(siteId, reason);
}

async function markActiveSiteBatchesStopped(siteId: string, reason: string) {
  const batches = await prisma.batch.findMany({ where: { siteId, status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true } });
  for (const b of batches) await markBatchStopped(b.id, "STOPPED_BY_GUARD", reason);
}

export async function checkCircuitBreaker(batchId: string, settings: Awaited<ReturnType<typeof getSettings>>): Promise<string | null> {
  const items = await prisma.batchItem.findMany({
    where: { batchId, status: { in: ["DONE", "FAILED", "SKIPPED"] } },
    select: { status: true, updatedAt: true },
    orderBy: { updatedAt: "desc" },
    take: 2000,
  });
  const total = items.length;
  const failed = items.filter((i) => i.status === "FAILED").length;
  let consecutive = 0;
  for (const it of items) { // desc by updatedAt = most recent first
    if (it.status === "FAILED") consecutive++; else break;
  }
  if (consecutive >= settings.circuitBreakerConsecutive) {
    return `Circuit breaker: ${consecutive} consecutive failures`;
  }
  if (total >= settings.circuitBreakerMinSamples) {
    const rate = (failed / total) * 100;
    if (rate > settings.circuitBreakerRatePct) {
      return `Circuit breaker: failure rate ${rate.toFixed(1)}% (${failed}/${total})`;
    }
  }
  return null;
}

async function ensureBatchRunnable(job: Job<JobPayload>, batchId: string): Promise<{ ok: true; batch: any } | { ok: false; reason: string }> {
  const batch = await prisma.batch.findUnique({ where: { id: batchId } });
  if (!batch) return { ok: false, reason: "batch not found" };
  if (["CANCELLED", "STOPPED_BY_GUARD", "FAILED", "COMPLETED"].includes(batch.status)) {
    return { ok: false, reason: `batch ${batch.status.toLowerCase()}` };
  }
  if (batch.status === "PAUSED") {
    await job.moveToDelayed(Date.now() + 1000, job.token);
    throw new DelayedError("batch paused");
  }
  return { ok: true, batch };
}

async function markItemRunning(batchId: string, itemId: string) {
  await prisma.batchItem.updateMany({
    where: { batchId, itemId, status: "QUEUED" },
    data: { status: "RUNNING", attempts: { increment: 1 } },
  });
  await prisma.batch.updateMany({ where: { id: batchId, status: "QUEUED" }, data: { status: "RUNNING", startedAt: new Date() } });
}

async function markItemDone(batchId: string, itemId: string, status: "DONE" | "FAILED" | "SKIPPED", error?: string | null) {
  await prisma.batchItem.updateMany({
    where: { batchId, itemId },
    data: { status, error: error ? String(error).slice(0, 1000) : null },
  });
  await recomputeBatchStatus(batchId);
}

async function handleFetch(payload: JobPayload, services: WorkerServices) {
  const item = await prisma.item.findUnique({ where: { id: payload.itemId }, select: { status: true } });
  if (!item) return { skipped: "item_not_found" };
  // Never overwrite status further along.
  if (!["PENDING", "FAILED"].includes(item.status)) return { skipped: `status_${item.status.toLowerCase()}` };
  await services.fetchAndSnapshot(payload.itemId);
  return { ok: true };
}

async function handleGenerate(payload: JobPayload, settings: Awaited<ReturnType<typeof getSettings>>, services: WorkerServices) {
  const item = await prisma.item.findUnique({
    where: { id: payload.itemId },
    select: { status: true, externalId: true, siteId: true },
  });
  if (!item) return { skipped: "item_not_found" };
  // Match batch eligibility: only PENDING/FAILED. Never regenerate an item
  // already further along (AWAITING_APPROVAL, APPROVED, PUBLISHING, PUBLISHED, ...).
  if (!["PENDING", "FAILED"].includes(item.status)) return { skipped: `status_${item.status.toLowerCase()}` };

  // Running cost cap stop.
  const batch = await prisma.batch.findUnique({ where: { id: payload.batchId } });
  if (!batch) return { skipped: "batch_not_found" };
  const cap = batch.costCap != null ? Number(batch.costCap) : settings.generateCostCapUsd;
  const spent = await computeBatchSpend(payload.batchId);
  if (spent != null && spent > cap) {
    await markBatchStopped(payload.batchId, "STOPPED_BY_GUARD", `Cost cap exceeded: $${spent.toFixed(4)} > $${cap.toFixed(4)}`);
    return { skipped: "stopped_by_cost_cap" };
  }

  const service = services.createGenerationService();
  const result = await service.run({ siteId: item.siteId, productId: item.externalId });
  return { ok: true, resultStatus: (result as any).status ?? "done" };
}

export async function computeBatchSpend(batchId: string): Promise<number | null> {
  // sum token cost of generations for items in this batch created after batch createdAt
  const batch = await prisma.batch.findUnique({ where: { id: batchId }, select: { createdAt: true } });
  if (!batch) return 0;
  const rows = await prisma.batchItem.findMany({ where: { batchId, status: "DONE" }, select: { itemId: true } });
  if (rows.length === 0) return 0;
  const itemIds = rows.map((r) => r.itemId);
  const gens = await prisma.generatedContent.findMany({
    where: { itemId: { in: itemIds }, createdAt: { gte: batch.createdAt }, tokensIn: { not: null } },
    select: { tokensIn: true, tokensOut: true, provider: true, model: true },
  });
  let sum = 0;
  for (const g of gens) {
    const cost = estimateCost(g.provider, g.model, g.tokensIn ?? 0, g.tokensOut ?? 0);
    if (cost == null) return null; // unknown price: never report $0
    sum += cost;
  }
  return sum;
}

async function handlePublish(payload: JobPayload, services: WorkerServices) {
  const item = await prisma.item.findUnique({
    where: { id: payload.itemId },
    select: { id: true, status: true, siteId: true },
  });
  if (!item) return { skipped: "item_not_found" };
  if (item.status !== "APPROVED") return { skipped: `status_${item.status.toLowerCase()}` };

  // Find the approved content version to publish (latest APPROVED).
  const content = await prisma.generatedContent.findFirst({
    where: { itemId: item.id, status: "APPROVED" },
    orderBy: { version: "desc" },
    select: { id: true, version: true },
  });
  if (!content) return { skipped: "no_approved_content" };

  // Respect ALLOW_LIVE_PUBLISH unless fake connector.
  const site = await prisma.site.findUnique({ where: { id: item.siteId } });
  if (!site) return { skipped: "site_not_found" };
  if (!services.livePublishAllowed() && defaultRegistry.isRegistered(site.platform)) {
    let isFake: boolean;
    try {
      const connector = defaultRegistry.build(site.platform, {
        id: site.id, baseUrl: site.baseUrl, platform: site.platform, seoPlugin: site.seoPlugin,
        rateLimitPerMin: site.rateLimitPerMin, concurrency: site.concurrency,
      }, {} as any);
      isFake = connector.isFake === true;
    } catch { isFake = false; }
    if (!isFake) {
      throw new UnrecoverableError("Live publishing is disabled (ALLOW_LIVE_PUBLISH is not true)");
    }
  }

  const result = await services.publishItem({
    itemId: item.id,
    contentId: content.id,
    workspaceId: (site as any).workspaceId ?? (await prisma.site.findUnique({ where: { id: site.id }, select: { workspaceId: true } }))!.workspaceId,
  });

  // Conflicts are SKIPPED with diff reason, never forced.
  if (result.status === 409) {
    const diff = (result.body as any)?.diff;
    const reason = `conflict: ${diff ? Object.keys(diff).join(",") : "live changed"}`;
    return { skipped: reason };
  }
  if (result.status >= 400) {
    const msg = (result.body as any)?.error ?? `publish failed (${result.status})`;
    throw new Error(msg);
  }
  return { ok: true, publishStatus: result.status };
}

export async function processJob(job: Job<JobPayload>, services: WorkerServices = defaultServices): Promise<any> {
  const payload = job.data;
  const redis = getRedis();

  if (payload.listId) {
    const { runImportList } = await import("../services/processingList.js");
    return runImportList(payload.listId ?? payload.batchId);
  }

  const settings = await getSettings();

  const runnable = await ensureBatchRunnable(job, payload.batchId);
  if (!runnable.ok) {
    await markItemDone(payload.batchId, payload.itemId, "SKIPPED", runnable.reason);
    return { skipped: runnable.reason };
  }
  const _batch = runnable.batch;

  // Per-site pause on repeated 401/403/429-after-retries: check site status.
  const site = await prisma.site.findUnique({ where: { id: payload.siteId }, select: { id: true, status: true, rateLimitPerMin: true, concurrency: true, platform: true } });
  if (!site) { await markItemDone(payload.batchId, payload.itemId, "SKIPPED", "site not found"); return { skipped: "site not found" }; }
  if (site.status === "ERROR") {
    await markItemDone(payload.batchId, payload.itemId, "SKIPPED", "site paused due to errors");
    return { skipped: "site_error" };
  }

  // Per-site rate limit (Redis) before taking concurrency slot.
  const rl = await acquireSiteToken(redis, payload.siteId, site.rateLimitPerMin ?? 30);
  if (!rl.allowed) {
    // Delay the job without consuming attempt? Use DelayedError.
    await job.moveToDelayed(Date.now() + Math.max(250, rl.delayMs), job.token);
    throw new DelayedError(`rate limited; delay ${rl.delayMs}ms`);
  }

  const conc = await acquireSiteConcurrency(redis, payload.siteId, site.concurrency ?? 2);
  if (!conc.allowed) {
    await job.moveToDelayed(Date.now() + 500, job.token);
    throw new DelayedError("site concurrency limit");
  }

  await markItemRunning(payload.batchId, payload.itemId);
  try {
    // Circuit breaker check before work.
    const cb = await checkCircuitBreaker(payload.batchId, settings);
    if (cb) {
      await markBatchStopped(payload.batchId, "STOPPED_BY_GUARD", cb);
      await markItemDone(payload.batchId, payload.itemId, "SKIPPED", cb);
      return { skipped: cb };
    }

    let out: any;
    if (payload.step === "fetch") out = await handleFetch(payload, services);
    else if (payload.step === "generate") out = await handleGenerate(payload, settings, services);
    else if (payload.step === "publish") out = await handlePublish(payload, services);
    else throw new UnrecoverableError(`Unknown step: ${payload.step}`);

    if (out?.skipped) {
      await markItemDone(payload.batchId, payload.itemId, "SKIPPED", String(out.skipped));
    } else {
      await markItemDone(payload.batchId, payload.itemId, "DONE", null);
    }
    await clearSiteAuthFailure(redis, payload.siteId);

    // Post-run circuit breaker (after recording result).
    const cb2 = await checkCircuitBreaker(payload.batchId, settings);
    if (cb2) await markBatchStopped(payload.batchId, "STOPPED_BY_GUARD", cb2);

    return out;
  } catch (err) {
    // RateLimitError with retryAfterMs -> delay job.
    const rlErr = isRateLimit(err);
    if (rlErr) {
      const throttled = await recordSiteAuthFailure(redis, payload.siteId);
      if (throttled) {
        await pauseSiteQueues(payload.siteId, "Site paused: repeated 429 responses after retries");
      }
      // Don't mark as failed attempt for item status beyond recording; let BullMQ retry by throwing DelayedError.
      // But we need to release our RUNNING marker back to QUEUED for retry.
      await prisma.batchItem.updateMany({ where: { batchId: payload.batchId, itemId: payload.itemId }, data: { status: "QUEUED", error: "rate limited, will retry" } });
      const delay = rlErr.retryAfterMs ?? 1000;
      await job.moveToDelayed(Date.now() + delay, job.token);
      throw new DelayedError(`Rate limited; retry after ${delay}ms`);
    }

    if (isAuthPauseError(err)) {
      const shouldPause = await recordSiteAuthFailure(redis, payload.siteId);
      if (shouldPause) {
        await pauseSiteQueues(payload.siteId, "Site paused: repeated 401/403 errors from target");
      }
    }

    const terminal = isValidationOrAuthOrConflict(err);
    const message = err instanceof Error ? err.message : String(err);

    if (terminal) {
      await markItemDone(payload.batchId, payload.itemId, "FAILED", message);
      // Circuit breaker may trigger on failures.
      const cb = await checkCircuitBreaker(payload.batchId, settings);
      if (cb) await markBatchStopped(payload.batchId, "STOPPED_BY_GUARD", cb);
      throw new UnrecoverableError(message);
    }

    // Transient: mark as QUEUED for retry visibility only on final fail? BullMQ will retry.
    // Leave as RUNNING? Better set back to QUEUED if there will be another attempt; BullMQ handles attempts.
    const attemptsMade = job.attemptsMade ?? 0;
    const maxAttempts = job.opts.attempts ?? 5;
    if (attemptsMade + 1 >= maxAttempts) {
      await markItemDone(payload.batchId, payload.itemId, "FAILED", message);
      const cb = await checkCircuitBreaker(payload.batchId, settings);
      if (cb) await markBatchStopped(payload.batchId, "STOPPED_BY_GUARD", cb);
    } else {
      await prisma.batchItem.updateMany({ where: { batchId: payload.batchId, itemId: payload.itemId }, data: { status: "QUEUED", error: `retrying: ${message}`.slice(0, 1000) } });
    }
    throw err;
  } finally {
    await releaseSiteConcurrency(redis, payload.siteId).catch(() => {});
  }
}

/** Exponential backoff with jitter (used by BullMQ for transient failures). */
export function jitteredBackoff(attemptsMade: number, _type?: string, err?: Error): number {
  if (err && isRateLimit(err)?.retryAfterMs) return isRateLimit(err)!.retryAfterMs!;
  const base = Math.min(1000 * 2 ** Math.max(0, attemptsMade - 1), 30_000);
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

export function startWorkers(opts?: { concurrency?: number; workerId?: string }): WorkerHandles {
  const workerId = opts?.workerId ?? `worker-${randomUUID()}`;
  const concurrency = opts?.concurrency ?? Number(process.env.WORKER_CONCURRENCY ?? 5);
  const workers: Worker<JobPayload>[] = [];

  for (const name of QUEUE_NAMES) {
    const worker = new Worker<JobPayload>(
      name,
      async (job) => processJob(job),
      {
        connection: newRedisConnection(),
        prefix: getQueuePrefix(),
        concurrency,
        // stalled job recovery defaults are fine; keep visibility reasonable.
        lockDuration: 60_000,
        stalledInterval: 30_000,
        maxStalledCount: 2,
        settings: {
          backoffStrategy: (attemptsMade: number, type?: string, err?: Error) => jitteredBackoff(attemptsMade, type, err),
        },
      }
    );

    worker.on("failed", (job, err) => {
      // logging is handled by pino in app; avoid secrets
      console.error(`[worker:${name}] job failed`, { jobId: job?.id, name: err?.name, message: err?.message });
    });
    worker.on("error", (err) => {
      console.error(`[worker:${name}] error`, { message: err?.message });
    });

    workers.push(worker);
  }

  // Heartbeats
  const timer = setInterval(() => {
    const redis = getRedis();
    for (const name of QUEUE_NAMES) {
      writeHeartbeat(redis, workerId, name).catch(() => {});
    }
  }, 10_000);
  // write immediately
  const redis = getRedis();
  for (const name of QUEUE_NAMES) writeHeartbeat(redis, workerId, name).catch(() => {});

  let stopping = false;
  const handles: WorkerHandles = {
    workers,
    workerId,
    stop: async () => {
      if (stopping) return;
      stopping = true;
      activeWorkers().delete(handles);
      clearInterval(timer);
      // close workers gracefully (finish current jobs)
      await Promise.all(workers.map((w) => w.close()));
      // Remove heartbeat keys so /api/queues/status immediately reports no worker.
      await deleteHeartbeats(redis, workerId).catch(() => {});
    },
  };
  activeWorkers().add(handles);

  return handles;
}
