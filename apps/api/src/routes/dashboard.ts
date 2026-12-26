import { z } from "zod";
import { prisma } from "../lib/db";
import { GeneratedContentStatus } from "@prisma/client";
import { livePublishAllowed } from "../services/publish";
import { GenerationService } from "../ai/service";
import { writeAuditLog } from "../services/auditLog";

const ITEM_STATUSES = [
  "PENDING",
  "FETCHING",
  "GENERATING",
  "VALIDATING",
  "AWAITING_APPROVAL",
  "APPROVED",
  "PUBLISHING",
  "PUBLISHED",
  "FAILED",
] as const;


// GET /api/system/status — booleans/names only; never values.
export async function systemStatusHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  return res.json({
    livePublishEnabled: livePublishAllowed(),
    llmProvider: process.env.LLM_PROVIDER ?? "mock",
    hasLlmKey: Boolean(process.env.LLM_API_KEY),
  });
}

const statsQuery = z.object({
  siteId: z.string().min(1),
});

// GET /api/stats?siteId=<id> — one grouped query: counts by item status + totals + progress.
export async function statsHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const parsed = statsQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Invalid siteId" });

  const { siteId } = parsed.data;
  const site = await prisma.site.findFirst({ where: { id: siteId, workspaceId: user.workspaceId }, select: { id: true } });
  if (!site) return res.status(404).json({ error: "Site not found" });

  const grouped = await prisma.item.groupBy({
    by: ["status"],
    where: { siteId },
    _count: { id: true },
  });
  const counts: Record<string, number> = {};
  let total = 0;
  for (const g of grouped) {
    counts[g.status] = g._count.id;
    total += g._count.id;
  }
  for (const s of ITEM_STATUSES) if (counts[s] === undefined) counts[s] = 0;

  const approvedOrBeyond = counts.APPROVED + counts.PUBLISHING + counts.PUBLISHED;
  const percent = total === 0 ? 0 : Math.round((approvedOrBeyond / total) * 100);
  const generated = counts.AWAITING_APPROVAL + counts.APPROVED + counts.PUBLISHING + counts.PUBLISHED;

  return res.json({
    siteId,
    totals: { items: total, generated, approvedOrBeyond, failed: counts.FAILED, awaitingApproval: counts.AWAITING_APPROVAL },
    counts,
    progress: { percent, approvedOrBeyond, total },
  });
}

// GET /api/content/:id — full generated content (fields, issues, status, version) for review.
export async function contentHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const { id } = req.params;
  const content = await prisma.generatedContent.findFirst({
    where: { id, item: { site: { workspaceId: user.workspaceId } } },
    select: {
      id: true, itemId: true, version: true, fields: true, provider: true, model: true,
      promptVersion: true, tokensIn: true, tokensOut: true, issues: true, status: true, createdAt: true,
      item: { select: { id: true, externalId: true, title: true, status: true } },
    },
  });
  if (!content) return res.status(404).json({ error: "Content not found" });
  return res.json(content);
}

export async function contentPendingHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const { siteId, listId, listBatchNumber } = req.query;
  if (!siteId) return res.status(400).json({ error: "siteId is required" });
  const listFilter: any = {};
  if (listId) {
    listFilter.listEntries = { some: { listId, ...(listBatchNumber !== undefined ? { batchNumber: Number(listBatchNumber) } : {}) } };
  }
  const contents = await prisma.generatedContent.findMany({
    where: {
      status: GeneratedContentStatus.VALID,
      item: { siteId, site: { workspaceId: user.workspaceId }, ...listFilter },
    },
    select: {
      id: true, itemId: true, version: true, provider: true, model: true, fields: true,
      status: true, createdAt: true,
      item: { select: { id: true, externalId: true, title: true, status: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return res.json(contents);
}

const generateBody = z.object({
  dryRun: z.boolean().optional(),
  force: z.boolean().optional(),
});

const REFUSE_STATUSES = new Set(["APPROVED", "PUBLISHING", "PUBLISHED"]);

// POST /api/items/:id/generate — thin wrapper over GenerationService. Refuses APPROVED/PUBLISHING/PUBLISHED.
export async function generateHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const parsed = generateBody.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid body", issues: parsed.error.flatten() });

  const item = await prisma.item.findFirst({
    where: { id: req.params.id, site: { workspaceId: user.workspaceId } },
    select: { id: true, siteId: true, externalId: true, status: true },
  });
  if (!item) return res.status(404).json({ error: "Item not found" });
  if (REFUSE_STATUSES.has(item.status)) {
    return res.status(409).json({
      error: `Cannot generate for an item in status ${item.status}. Only PENDING/FETCHING/GENERATING/VALIDATING/AWAITING_APPROVAL/FAILED items can be generated.`,
    });
  }

  const service = new GenerationService();
  try {
    const result = await service.run({
      siteId: item.siteId,
      productId: item.externalId,
      dryRun: parsed.data.dryRun,
      force: parsed.data.force,
    });
    return res.status(200).json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return res.status(400).json({ error: message });
  }
}

const retryBody = z.object({ force: z.boolean().optional() }).default({});

// POST /api/items/:id/retry — only FAILED items; resets to PENDING, keeps history, writes AuditLog.
export async function retryHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const parsed = retryBody.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });

  const item = await prisma.item.findFirst({
    where: { id: req.params.id, site: { workspaceId: user.workspaceId } },
    select: { id: true, siteId: true, status: true, lastError: true },
  });
  if (!item) return res.status(404).json({ error: "Item not found" });
  if (item.status !== "FAILED") {
    return res.status(400).json({ error: `Retry is only allowed for FAILED items (current: ${item.status})` });
  }

  await prisma.item.update({
    where: { id: item.id },
    data: { status: "PENDING", lastError: null },
  });

  await writeAuditLog(user.workspaceId, user.id, "item.retry", "Item", item.id, {
    previousStatus: "FAILED",
    newStatus: "PENDING",
    lastError: item.lastError,
  });

  return res.json({ id: item.id, status: "PENDING", previousStatus: "FAILED" });
}

export { ITEM_STATUSES };
