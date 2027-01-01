import { Prisma, type BatchStep, type BatchStatus } from "@prisma/client";
import { prisma } from "../lib/db";
import { enqueueJob, removeQueuedJob, type JobPayload } from "./queues";
import { getSettings, maxItemsForStep } from "./settings";
import { estimateCost } from "../ai/cost";
import { livePublishAllowed } from "../services/publish";
import { getProjection } from "../services/estimates";
import { checkBatchGateForCreate } from "../services/guidedRunner";
import { defaultRegistry } from "../connectors/registry";

export type BatchCreateInput = {
  siteId?: string;
  listId?: string;
  listBatchNumber?: number;
  step: BatchStep;
  requestedBy?: string | null;
  itemIds?: string[];
  filter?: { status?: string[]; q?: string };
  maxItems?: number;
  costCap?: number | null;
  dryRun?: boolean;
};

type Eligibility = { eligibleIds: string[]; skipped: Record<string, number>; costEstimate?: number | null; costUnknown?: boolean };

const TERMINAL_BATCH: BatchStatus[] = ["COMPLETED", "CANCELLED", "FAILED", "STOPPED_BY_GUARD"];

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function getSiteOrThrow(siteId: string, workspaceId: string) {
  const site = await prisma.site.findFirst({ where: { id: siteId, workspaceId } });
  if (!site) throw Object.assign(new Error("Site not found"), { statusCode: 404 });
  return site;
}

function eligibleWhere(step: BatchStep, siteId: string, filter?: { status?: string[]; q?: string }) {
  const base: any = { siteId };
  if (filter?.q) {
    base.OR = [
      { title: { contains: filter.q, mode: "insensitive" } },
      { externalId: { contains: filter.q, mode: "insensitive" } },
      { slug: { contains: filter.q, mode: "insensitive" } },
    ];
  }
  if (step === "FETCH") {
    base.status = { in: ["PENDING", "FAILED"] };
  } else if (step === "GENERATE") {
    // Refuse items APPROVED, PUBLISHING, PUBLISHED; batches only accept PENDING/FAILED.
    base.status = { in: ["PENDING", "FAILED"] };
  } else if (step === "PUBLISH") {
    base.status = "APPROVED";
  }
  // If user provided explicit status filter, intersect by applying AND on status when compatible.
  if (filter?.status?.length) {
    if (base.status?.in) base.status = { in: filter.status.filter((s: string) => base.status.in.includes(s)) };
    else if (typeof base.status === "string") base.status = { in: filter.status.filter((s: string) => s === base.status) };
    else base.status = { in: filter.status };
  }
  return base;
}

async function resolveEligibleIds(step: BatchStep, siteId: string, input: BatchCreateInput, maxItems: number): Promise<Eligibility> {
  const skipped: Record<string, number> = {};
  let ids: string[] = [];

  if (input.itemIds && input.itemIds.length > 0) {
    // Load in chunks to validate eligibility.
    for (const part of chunk(input.itemIds, 200)) {
      const rows = await prisma.item.findMany({
        where: { siteId, id: { in: part } },
        select: { id: true, status: true, site: { select: { allowImageAltWrite: true, platform: true } } },
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const id of part) {
        const row = byId.get(id);
        if (!row) { skipped["not_found"] = (skipped["not_found"] ?? 0) + 1; continue; }
        const reason = ineligibleReason(step, row.status);
        if (reason) { skipped[reason] = (skipped[reason] ?? 0) + 1; continue; }
        ids.push(id);
      }
    }
  } else {
    // Filter-based: page through IDs in chunks, never load everything into memory.
    let cursor: string | undefined;
    const take = 500;
    while (ids.length < maxItems) {
      const rows = await prisma.item.findMany({
        where: eligibleWhere(step, siteId, input.filter),
        select: { id: true },
        orderBy: { id: "asc" },
        take,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (rows.length === 0) break;
      for (const r of rows) {
        ids.push(r.id);
        if (ids.length >= maxItems) break;
      }
      cursor = rows[rows.length - 1].id;
      if (rows.length < take) break;
    }
    // Count skipped by reason (approx) for filter mode: count ineligible statuses.
    skipped["ineligible_or_filtered"] = 0;
  }

  if (ids.length > maxItems) {
    skipped["over_max_items"] = (skipped["over_max_items"] ?? 0) + (ids.length - maxItems);
    ids = ids.slice(0, maxItems);
  }

  let costEstimate: number | null = null;
  let costUnknown = false;
  if (step === "GENERATE" && ids.length > 0) {
    const est = await estimateGenerateCost(ids.length);
    costEstimate = est.estimate;
    costUnknown = est.unknown;
  }

  return { eligibleIds: ids, skipped, costEstimate, costUnknown };
}

function ineligibleReason(step: BatchStep, status: string): string | null {
  if (step === "FETCH") {
    if (status === "PENDING" || status === "FAILED") return null;
    return `status_${status.toLowerCase()}`;
  }
  if (step === "GENERATE") {
    if (["PENDING", "FAILED"].includes(status)) return null;
    return `status_${status.toLowerCase()}`;
  }
  if (step === "PUBLISH") {
    if (status === "APPROVED") return null;
    return `status_${status.toLowerCase()}`;
  }
  return "unknown_step";
}

async function estimateGenerateCost(itemCount: number): Promise<{ estimate: number | null; unknown: boolean }> {
  const provider = (process.env.LLM_PROVIDER ?? "mock").toLowerCase();
  const model = process.env.LLM_MODEL ?? "mock-model";
  // Average tokens from recent successful generations (issues.costEstimate not useful; use token fields).
  const recent = await prisma.generatedContent.findMany({
    where: { status: { not: "INVALID" }, tokensIn: { not: null }, tokensOut: { not: null } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { tokensIn: true, tokensOut: true },
  });
  const avgIn = recent.length ? recent.reduce((a, r) => a + (r.tokensIn ?? 0), 0) / recent.length : 1200;
  const avgOut = recent.length ? recent.reduce((a, r) => a + (r.tokensOut ?? 0), 0) / recent.length : 800;
  const perItem = estimateCost(provider, model, Math.round(avgIn), Math.round(avgOut));
  // estimateCost returns null when the model is missing from the price table.
  return { estimate: perItem == null ? null : perItem * itemCount, unknown: perItem == null };
}

export async function createBatch(workspaceId: string, input: BatchCreateInput) {
  // Resolve site and items from a guided list batch when requested.
  let resolvedSiteId = input.siteId;
  let resolvedItemIds = input.itemIds;
  if (input.listId && input.listBatchNumber === undefined) {
    throw Object.assign(new Error("listBatchNumber is required when listId is provided"), { statusCode: 400 });
  }
  if (input.listId && input.listBatchNumber !== undefined) {
    const list = await prisma.processingList.findFirst({ where: { id: input.listId, workspaceId } });
    if (!list) throw Object.assign(new Error("List not found"), { statusCode: 404 });
    if (!resolvedSiteId) resolvedSiteId = list.siteId;
    if (resolvedSiteId !== list.siteId) throw Object.assign(new Error("Site does not match list"), { statusCode: 400 });
    const lb = await prisma.listBatch.findUnique({ where: { listId_number: { listId: input.listId, number: input.listBatchNumber } } });
    if (!lb) throw Object.assign(new Error("Planned batch not found"), { statusCode: 404 });
    const gate = await checkBatchGateForCreate(input.listId, input.listBatchNumber);
    if (gate.locked) {
      throw Object.assign(new Error(gate.missing.join(" ") || "This batch is locked."), { statusCode: 409 });
    }
    const entries = await prisma.listEntry.findMany({
      where: { listId: input.listId, batchNumber: input.listBatchNumber, status: "OK" },
      select: { itemId: true },
    });
    const ids = Array.from(new Set(entries.map((e) => e.itemId).filter((v): v is string => !!v)));
    if (ids.length === 0) throw Object.assign(new Error("No eligible items in this planned batch."), { statusCode: 400 });
    resolvedItemIds = ids;
  }
  // Apply resolved values back to input so downstream logic is unchanged.
  input.siteId = resolvedSiteId;
  if (resolvedItemIds) input.itemIds = resolvedItemIds;
  if (!resolvedSiteId) throw Object.assign(new Error("siteId is required"), { statusCode: 400 });

  const site = await getSiteOrThrow(resolvedSiteId, workspaceId);
  const settings = await getSettings();
  const step = input.step;
  const stepMax = maxItemsForStep(step, settings);
  const maxItems = Math.max(1, Math.min(input.maxItems ?? stepMax, stepMax));

  if (step === "PUBLISH") {
    // Refuse to start PUBLISH batch when live publishing is off and connector is not fake.
    if (!livePublishAllowed() && defaultRegistry.isRegistered(site.platform)) {
      let isFake: boolean;
      try {
        const connector = defaultRegistry.build(site.platform, {
          id: site.id, baseUrl: site.baseUrl, platform: site.platform, seoPlugin: site.seoPlugin,
          rateLimitPerMin: site.rateLimitPerMin, concurrency: site.concurrency,
        }, {} as any);
        isFake = connector.isFake === true;
      } catch {
        isFake = false;
      }
      if (!isFake) {
        throw Object.assign(new Error("Live publishing is disabled (ALLOW_LIVE_PUBLISH is not true). Enable it to run a PUBLISH batch."), { statusCode: 409 });
      }
    }
  }

  const eligibility = await resolveEligibleIds(step, input.siteId!, input, maxItems);

  if (step === "GENERATE" && !input.dryRun) {
    const cap = input.costCap ?? settings.generateCostCapUsd;
    if (eligibility.costUnknown && !input.maxItems) {
      throw Object.assign(new Error("Cost estimate unavailable for the configured model; provide maxItems to proceed."), { statusCode: 400 });
    }
    if (eligibility.costEstimate != null && eligibility.costEstimate > cap) {
      throw Object.assign(new Error(`Estimated cost $${eligibility.costEstimate.toFixed(4)} exceeds cap $${Number(cap).toFixed(4)}. Reduce maxItems or raise the cap.`), { statusCode: 400 });
    }
  }

  if (input.dryRun) {
    // Surface the statistical projection (cost/time ranges + assumptions) in
    // GENERATE dry runs; guards above are unchanged and still use the
    // conservative per-item estimate.
    const projection = step === "GENERATE" ? await getProjection(input.siteId!) : null;
    return {
      dryRun: true,
      step,
      siteId: input.siteId!,
      eligible: eligibility.eligibleIds.length,
      skipped: eligibility.skipped,
      costEstimate: projection?.status === "cost_unknown"
        ? null
        : (projection?.estimate
          ? projection.estimate.costUsd.expected
          : (eligibility.costEstimate ?? null)),
      costUnknown: (eligibility.costUnknown ?? false) || projection?.status === "cost_unknown",
      projection,
      maxItems,
    };
  }

  const totals = { requested: eligibility.eligibleIds.length, succeeded: 0, failed: 0, skipped: Object.values(eligibility.skipped).reduce((a, b) => a + b, 0) };

  const batch = await prisma.$transaction(async (tx) => {
    const b = await tx.batch.create({
      data: {
        siteId: input.siteId!,
        step,
        status: "QUEUED",
        listId: input.listId ?? null,
        listBatchNumber: input.listBatchNumber ?? null,
        requestedBy: input.requestedBy ?? null,
        totals: totals as any,
        filter: (input.filter ?? null) as any,
        maxItems,
        costEstimate: eligibility.costEstimate != null ? new Prisma.Decimal(eligibility.costEstimate) : null,
        costCap: input.costCap != null ? new Prisma.Decimal(input.costCap) : null,
      },
    });
    for (const part of chunk(eligibility.eligibleIds, 500)) {
      await tx.batchItem.createMany({
        data: part.map((itemId) => ({ batchId: b.id, itemId, status: "QUEUED" as const })),
        skipDuplicates: true,
      });
    }
    return b;
  });

  // Enqueue jobs (after commit). Duplicates ignored by jobId.
  for (const part of chunk(eligibility.eligibleIds, 200)) {
    await Promise.all(part.map((itemId) => enqueueJob(step.toLowerCase() as any, {
      batchId: batch.id, itemId, siteId: input.siteId!, step: step.toLowerCase() as any,
    } satisfies JobPayload)));
  }

  return { dryRun: false, batch: await getBatch(workspaceId, batch.id) };
}

export async function getBatch(workspaceId: string, batchId: string) {
  const batch = await prisma.batch.findFirst({
    where: { id: batchId, site: { workspaceId } },
    include: { site: { select: { id: true, name: true } } },
  });
  if (!batch) throw Object.assign(new Error("Batch not found"), { statusCode: 404 });
  const counts = await prisma.batchItem.groupBy({ by: ["status"], where: { batchId }, _count: { _all: true } });
  const byStatus: Record<string, number> = { QUEUED: 0, RUNNING: 0, DONE: 0, FAILED: 0, SKIPPED: 0 };
  for (const c of counts) byStatus[c.status] = c._count._all;
  const done = byStatus.DONE + byStatus.FAILED + byStatus.SKIPPED;
  const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
  const elapsedMs = batch.startedAt ? Math.max(1, Date.now() - batch.startedAt.getTime()) : 0;
  const ratePerMin = elapsedMs > 0 ? (done / elapsedMs) * 60000 : 0;
  const remaining = Math.max(0, total - done);
  const etaSeconds = ratePerMin > 0 ? Math.round((remaining / ratePerMin) * 60) : null;
  return { ...batch, counts: byStatus, progress: { done, total, ratePerMin: Number(ratePerMin.toFixed(2)), etaSeconds } };
}

export async function listBatches(workspaceId: string, query: { siteId?: string; status?: BatchStatus; step?: BatchStep; limit?: number; cursor?: string }) {
  const take = Math.min(Math.max(1, query.limit ?? 20), 100);
  const where: any = { site: { workspaceId } };
  if (query.siteId) where.siteId = query.siteId;
  if (query.status) where.status = query.status;
  if (query.step) where.step = query.step;
  const rows = await prisma.batch.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: take + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    include: { site: { select: { id: true, name: true } } },
  });
  const hasMore = rows.length > take;
  const items = rows.slice(0, take);
  return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
}

export async function getBatchItems(workspaceId: string, batchId: string, query: { status?: string; page?: number; pageSize?: number }) {
  await getBatch(workspaceId, batchId); // access check
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(Math.max(1, query.pageSize ?? 50), 200);
  const where: any = { batchId };
  if (query.status) where.status = query.status;
  const [total, items] = await Promise.all([
    prisma.batchItem.count({ where }),
    prisma.batchItem.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { item: { select: { id: true, externalId: true, title: true, status: true } } },
    }),
  ]);
  return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
}

export async function pauseBatch(workspaceId: string, batchId: string) {
  const batch = await getBatch(workspaceId, batchId);
  if (TERMINAL_BATCH.includes(batch.status as BatchStatus)) {
    throw Object.assign(new Error("Batch is already finished"), { statusCode: 409 });
  }
  await prisma.batch.update({ where: { id: batchId }, data: { status: "PAUSED" } });
  return getBatch(workspaceId, batchId);
}

export async function resumeBatch(workspaceId: string, batchId: string) {
  const batch = await getBatch(workspaceId, batchId);
  if (batch.status !== "PAUSED") throw Object.assign(new Error("Batch is not paused"), { statusCode: 409 });
  await prisma.batch.update({ where: { id: batchId }, data: { status: "RUNNING", stopReason: null } });
  // Re-enqueue any QUEUED batch items in case none are in queue (idempotent by jobId).
  const queued = await prisma.batchItem.findMany({ where: { batchId, status: "QUEUED" }, select: { itemId: true } });
  for (const part of chunk(queued, 200)) {
    await Promise.all(part.map((r) => enqueueJob(batch.step.toLowerCase() as any, {
      batchId, itemId: r.itemId, siteId: batch.siteId, step: batch.step.toLowerCase() as any,
    } satisfies JobPayload)));
  }
  return getBatch(workspaceId, batchId);
}

export async function cancelBatch(workspaceId: string, batchId: string) {
  const batch = await getBatch(workspaceId, batchId);
  if (TERMINAL_BATCH.includes(batch.status as BatchStatus)) return batch;
  // Remove queued jobs; let running finish.
  const queued = await prisma.batchItem.findMany({ where: { batchId, status: "QUEUED" }, select: { itemId: true } });
  for (const part of chunk(queued, 200)) {
    await Promise.all(part.map((r) => removeQueuedJob(batch.step.toLowerCase() as any, batch.siteId, r.itemId)));
  }
  await prisma.batchItem.updateMany({ where: { batchId, status: "QUEUED" }, data: { status: "SKIPPED", error: "cancelled" } });
  await prisma.batch.update({ where: { id: batchId }, data: { status: "CANCELLED", finishedAt: new Date(), stopReason: "cancelled" } });
  return getBatch(workspaceId, batchId);
}

export async function retryFailedBatch(workspaceId: string, batchId: string) {
  const batch = await getBatch(workspaceId, batchId);
  if (["RUNNING", "QUEUED"].includes(batch.status)) throw Object.assign(new Error("Batch is still running"), { statusCode: 409 });
  const failed = await prisma.batchItem.findMany({ where: { batchId, status: "FAILED" }, select: { itemId: true } });
  if (failed.length === 0) return { retried: 0, batch: await getBatch(workspaceId, batchId) };
  await prisma.batchItem.updateMany({ where: { batchId, status: "FAILED" }, data: { status: "QUEUED", error: null } });
  await prisma.batch.update({
    where: { id: batchId },
    data: { status: "QUEUED", finishedAt: null, stopReason: null, startedAt: null },
  });
  for (const part of chunk(failed, 200)) {
    await Promise.all(part.map((r) => enqueueJob(batch.step.toLowerCase() as any, {
      batchId, itemId: r.itemId, siteId: batch.siteId, step: batch.step.toLowerCase() as any,
    } satisfies JobPayload, { attempts: 5 })));
  }
  // reset counters in totals.failed
  const b = await prisma.batch.findUnique({ where: { id: batchId } });
  if (b) {
    const totals = (b.totals as any) || {};
    totals.failed = 0;
    await prisma.batch.update({ where: { id: batchId }, data: { totals } });
  }
  return { retried: failed.length, batch: await getBatch(workspaceId, batchId) };
}

export async function markBatchStopped(batchId: string, status: BatchStatus, reason: string) {
  await prisma.batch.updateMany({
    where: { id: batchId, status: { in: ["QUEUED", "RUNNING", "PAUSED"] } },
    data: { status, stopReason: reason, finishedAt: new Date() },
  });
}

export async function recomputeBatchStatus(batchId: string) {
  const batch = await prisma.batch.findUnique({ where: { id: batchId } });
  // Never move a terminal or intentionally paused batch back to RUNNING.
  if (!batch || TERMINAL_BATCH.includes(batch.status) || batch.status === "PAUSED") return;
  const counts = await prisma.batchItem.groupBy({ by: ["status"], where: { batchId }, _count: { _all: true } });
  const by: Record<string, number> = { QUEUED: 0, RUNNING: 0, DONE: 0, FAILED: 0, SKIPPED: 0 };
  for (const c of counts) by[c.status] = c._count._all;
  const remaining = by.QUEUED + by.RUNNING;
  if (remaining === 0) {
    const status: BatchStatus = by.FAILED > 0 && by.DONE === 0 ? "FAILED" : "COMPLETED";
    await prisma.batch.update({
      where: { id: batchId },
      data: {
        status,
        finishedAt: new Date(),
        totals: { requested: by.QUEUED + by.RUNNING + by.DONE + by.FAILED + by.SKIPPED, succeeded: by.DONE, failed: by.FAILED, skipped: by.SKIPPED } as any,
      },
    });
  } else if (by.RUNNING > 0 || by.DONE > 0 || by.FAILED > 0 || by.SKIPPED > 0) {
    await prisma.batch.update({
      where: { id: batchId },
      data: {
        status: "RUNNING",
        startedAt: batch.startedAt ?? new Date(),
        totals: { requested: by.QUEUED + by.RUNNING + by.DONE + by.FAILED + by.SKIPPED, succeeded: by.DONE, failed: by.FAILED, skipped: by.SKIPPED } as any,
      },
    });
  }
}
