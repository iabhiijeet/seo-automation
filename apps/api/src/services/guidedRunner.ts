import { prisma } from "../lib/db";
import { estimateCost } from "../ai/cost";
import { writeAuditLog } from "./auditLog";

export interface GateSettings {
  pilotReviewPct: number;
  reviewPct: number;
  reviewMin: number;
  failureRatePct: number;
}

export const DEFAULT_GATES: GateSettings = {
  pilotReviewPct: 100,
  reviewPct: 20,
  reviewMin: 10,
  failureRatePct: 20,
};

export function getGateSettings(listSettings: any): GateSettings {
  const g = listSettings?.gates || {};
  return {
    pilotReviewPct: typeof g.pilotReviewPct === "number" ? g.pilotReviewPct : DEFAULT_GATES.pilotReviewPct,
    reviewPct: typeof g.reviewPct === "number" ? g.reviewPct : DEFAULT_GATES.reviewPct,
    reviewMin: typeof g.reviewMin === "number" ? g.reviewMin : DEFAULT_GATES.reviewMin,
    failureRatePct: typeof g.failureRatePct === "number" ? g.failureRatePct : DEFAULT_GATES.failureRatePct,
  };
}

export interface BatchCounts {
  fetched: number;
  generated: number;
  flaggedForReview: number;
  approved: number;
  rejected: number;
  published: number;
  failed: number;
}

export interface BatchGate {
  locked: boolean;
  missing: string[];
  reviewedCount: number;
  requiredReview: number;
  flaggedTotal: number;
  flaggedReviewed: number;
  failureRatePct: number;
  reviewConfirmed: boolean;
}

export interface SampleSuggestion {
  size: number;
  itemIds: string[];
  flaggedItemIds: string[];
}

function contentFlagged(content: any): boolean {
  if (!content) return false;
  const issues: any = content.issues || {};
  const unverified = Array.isArray(issues.unverified) ? issues.unverified : [];
  const qaNeeds = content.fields?.qa?.needsHumanReview;
  return unverified.length > 0 || (Array.isArray(qaNeeds) && qaNeeds.length > 0);
}

export function computeSampleSize(batchNumber: number, size: number, gates: GateSettings): number {
  if (size <= 0) return 0;
  if (batchNumber === 0) {
    return Math.min(size, Math.ceil((size * gates.pilotReviewPct) / 100));
  }
  const pct = Math.ceil((size * gates.reviewPct) / 100);
  return Math.min(size, Math.max(gates.reviewMin, pct));
}

async function loadBatchItemState(listId: string, batchNumber: number) {
  const entries = await prisma.listEntry.findMany({
    where: { listId, batchNumber, status: "OK" },
    select: { itemId: true },
  });
  const itemIds = Array.from(new Set(entries.map((e) => e.itemId).filter((v): v is string => !!v)));
  if (itemIds.length === 0) {
    return {
      itemIds,
      items: [] as any[],
      latestContentByItem: new Map<string, any>(),
      fetchedItemIds: new Set<string>(),
    };
  }
  const [items, snapshots, contents] = await Promise.all([
    prisma.item.findMany({
      where: { id: { in: itemIds } },
      select: { id: true, status: true },
    }),
    prisma.snapshot.findMany({
      where: { itemId: { in: itemIds } },
      select: { itemId: true },
      distinct: ["itemId"],
    }),
    prisma.generatedContent.findMany({
      where: { itemId: { in: itemIds } },
      orderBy: { version: "desc" },
      select: {
        itemId: true,
        version: true,
        status: true,
        fields: true,
        issues: true,
        provider: true,
        model: true,
        tokensIn: true,
        tokensOut: true,
      },
    }),
  ]);
  const latestContentByItem = new Map<string, any>();
  for (const c of contents) {
    if (!latestContentByItem.has(c.itemId)) latestContentByItem.set(c.itemId, c);
  }
  return {
    itemIds,
    items,
    latestContentByItem,
    fetchedItemIds: new Set(snapshots.map((s) => s.itemId)),
  };
}

function buildMissing(
  batchNumber: number,
  size: number,
  counts: BatchCounts,
  gates: GateSettings,
  requiredReview: number,
  reviewedCount: number,
  flaggedTotal: number,
  flaggedReviewed: number,
  failureRate: number
): string[] {
  const missing: string[] = [];
  const label = `Batch ${batchNumber}`;
  if (counts.generated < size) {
    missing.push(`${label}: ${size - counts.generated} of ${size} items are not generated yet.`);
  }
  if (reviewedCount < requiredReview) {
    missing.push(`${label}: ${reviewedCount} of ${requiredReview} required review sample items are reviewed.`);
  }
  if (flaggedReviewed < flaggedTotal) {
    missing.push(`${label}: ${flaggedTotal - flaggedReviewed} flagged items still need a decision.`);
  }
  if (size > 0 && failureRate >= gates.failureRatePct) {
    missing.push(`${label}: failure rate ${failureRate.toFixed(1)}% is at or above the ${gates.failureRatePct}% threshold.`);
  }
  return missing;
}

export async function getListBatchConfirmation(listId: string, batchNumber: number): Promise<{ confirmed: boolean; at: string | null; by: string | null }> {
  const row = await prisma.listBatch.findUnique({ where: { listId_number: { listId, number: batchNumber } } });
  const gate: any = row?.gate || {};
  return {
    confirmed: gate.reviewConfirmed === true,
    at: gate.reviewedAt ?? null,
    by: gate.reviewedBy ?? null,
  };
}

export async function getListBatchesWithGates(listId: string) {
  const list = await prisma.processingList.findUnique({ where: { id: listId } });
  if (!list) throw Object.assign(new Error("List not found"), { statusCode: 404 });
  const gates = getGateSettings(list.settings);
  const listBatches = await prisma.listBatch.findMany({ where: { listId }, orderBy: { number: "asc" } });

  // created batches per list batch
  const createdBatches = await prisma.batch.findMany({
    where: { listId },
    orderBy: { createdAt: "desc" },
  });
  const byNumber = new Map<number, any[]>();
  for (const b of createdBatches) {
    if (b.listBatchNumber === null || b.listBatchNumber === undefined) continue;
    if (!byNumber.has(b.listBatchNumber)) byNumber.set(b.listBatchNumber, []);
    byNumber.get(b.listBatchNumber)!.push(b);
  }

  // compute stats for each batch in ascending number order
  const result: any[] = [];
  let prevMissing: string[] = [];
  const ordered = [...listBatches].sort((a, b) => a.number - b.number);
  for (const lb of ordered) {
    const gatesForList = gates;
    const { itemIds, items, latestContentByItem, fetchedItemIds } = await loadBatchItemState(listId, lb.number);
    const size = itemIds.length;
    const counts: BatchCounts = {
      fetched: 0,
      generated: 0,
      flaggedForReview: 0,
      approved: 0,
      rejected: 0,
      published: 0,
      failed: 0,
    };
    let flaggedTotal = 0;
    let flaggedReviewed = 0;
    let reviewedCount = 0;
    let costSoFar = 0;
    let costUnknown = false;
    const flaggedItemIds: string[] = [];
    const itemById = new Map(items.map((i: any) => [i.id, i]));
    for (const id of itemIds) {
      const item = itemById.get(id);
      const content = latestContentByItem.get(id);
      if (fetchedItemIds.has(id)) counts.fetched++;
      if (item?.status === "FAILED") counts.failed++;
      const generated =
        (!!content && !["INVALID", "DRAFT"].includes(content.status)) ||
        (!!item && ["AWAITING_APPROVAL", "APPROVED", "PUBLISHING", "PUBLISHED"].includes(item.status));
      if (generated) counts.generated++;
      const flagged = contentFlagged(content);
      if (flagged) {
        counts.flaggedForReview++;
        flaggedTotal++;
        flaggedItemIds.push(id);
      }
      const approved =
        content?.status === "APPROVED" ||
        content?.status === "PUBLISHED" ||
        (!!item && ["APPROVED", "PUBLISHING", "PUBLISHED"].includes(item.status));
      if (approved) counts.approved++;
      const rejected = content?.status === "REJECTED";
      if (rejected) counts.rejected++;
      const published = content?.status === "PUBLISHED" || item?.status === "PUBLISHED";
      if (published) counts.published++;
      if (approved || rejected) reviewedCount++;
      if (flagged && (approved || rejected)) flaggedReviewed++;
      if (content && content.tokensIn != null && content.tokensOut != null) {
        const cost = estimateCost(content.provider, content.model, content.tokensIn, content.tokensOut);
        if (cost != null) costSoFar += cost;
        else costUnknown = true;
      }
    }
    const requiredReview = computeSampleSize(lb.number, size, gatesForList);
    const failureRate = size > 0 ? (counts.failed / size) * 100 : 0;
    const confirmation = await getListBatchConfirmation(listId, lb.number);

    // missing for NEXT gate based on this batch
    const thisMissing = buildMissing(lb.number, size, counts, gatesForList, requiredReview, reviewedCount, flaggedTotal, flaggedReviewed, failureRate);
    if (!confirmation.confirmed) {
      thisMissing.push(`Batch ${lb.number}: review confirmation is missing ("I reviewed this batch").`);
    }

    // lock for this batch is previous batch's missing set
    const locked = lb.number === 0 ? false : prevMissing.length > 0;
    const missingForThis = lb.number === 0 ? [] : [...prevMissing];

    // sample suggestion
    const sampleSize = requiredReview;
    const sampleSet = new Set<string>(flaggedItemIds);
    const others = itemIds.filter((id) => !sampleSet.has(id));
    // deterministic-ish shuffle using Math.random
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j], others[i]];
    }
    for (const id of others) {
      if (sampleSet.size >= sampleSize) break;
      sampleSet.add(id);
    }
    const sample: SampleSuggestion = {
      size: sampleSize,
      itemIds: Array.from(sampleSet),
      flaggedItemIds,
    };

    // latest created batch per step
    const stepBatches: Record<string, any> = {};
    for (const b of byNumber.get(lb.number) || []) {
      if (!stepBatches[b.step]) {
        stepBatches[b.step] = {
          id: b.id,
          status: b.status,
          step: b.step,
          counts: b.totals,
          createdAt: b.createdAt,
        };
      }
    }

    // derive status
    let status = lb.status;
    const batchList = byNumber.get(lb.number) || [];
    if (batchList.length > 0) {
      const active = batchList.some((b) => ["QUEUED", "RUNNING", "PAUSED"].includes(b.status));
      status = active ? "IN_PROGRESS" : status;
    }

    result.push({
      number: lb.number,
      label: lb.label,
      size,
      status,
      counts,
      costSoFar: costUnknown ? null : Math.round(costSoFar * 1e6) / 1e6,
      costUnknown,
      gate: {
        locked,
        missing: missingForThis,
        reviewedCount,
        requiredReview,
        flaggedTotal,
        flaggedReviewed,
        failureRatePct: Math.round(failureRate * 100) / 100,
        reviewConfirmed: confirmation.confirmed,
        reviewedAt: confirmation.at,
        reviewedBy: confirmation.by,
      },
      sample,
      stepBatches,
    });

    prevMissing = thisMissing;
  }

  return { batches: result, gates };
}

export async function confirmListBatch(opts: {
  workspaceId: string;
  userId: string | null;
  listId: string;
  batchNumber: number;
}): Promise<{ ok: true; number: number; confirmedAt: string }> {
  const list = await prisma.processingList.findFirst({ where: { id: opts.listId, workspaceId: opts.workspaceId } });
  if (!list) throw Object.assign(new Error("List not found"), { statusCode: 404 });
  const lb = await prisma.listBatch.findUnique({ where: { listId_number: { listId: opts.listId, number: opts.batchNumber } } });
  if (!lb) throw Object.assign(new Error("Planned batch not found"), { statusCode: 404 });

  const now = new Date();
  const gate = { ...(lb.gate as any || {}), reviewConfirmed: true, reviewedAt: now.toISOString(), reviewedBy: opts.userId };
  await prisma.listBatch.update({ where: { id: lb.id }, data: { gate } });

  await writeAuditLog(opts.workspaceId, opts.userId, "list.batch.reviewed", "ListBatch", lb.id, {
    listId: opts.listId,
    listBatchNumber: opts.batchNumber,
    confirmedAt: now.toISOString(),
    confirmedBy: opts.userId,
  });

  return { ok: true, number: opts.batchNumber, confirmedAt: now.toISOString() };
}

export async function checkBatchGateForCreate(listId: string, batchNumber: number): Promise<{ locked: boolean; missing: string[] }> {
  const { batches } = await getListBatchesWithGates(listId);
  const batch = batches.find((b: any) => b.number === batchNumber);
  if (!batch) return { locked: true, missing: [`Planned batch ${batchNumber} was not found.`] };
  return { locked: batch.gate.locked, missing: batch.gate.missing };
}
