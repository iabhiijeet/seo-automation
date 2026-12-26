import { z } from "zod";
import { createBatch, getBatch, listBatches, getBatchItems, pauseBatch, resumeBatch, cancelBatch, retryFailedBatch } from "../queue/batches";
import { getAllQueues } from "../queue/queues";
import { readHeartbeats } from "../queue/limiter";
import { getRedis } from "../queue/redis";

const createSchema = z.object({
  siteId: z.string().min(1).optional(),
  listId: z.string().min(1).optional(),
  listBatchNumber: z.number().int().nonnegative().optional(),
  step: z.enum(["FETCH", "GENERATE", "PUBLISH"]),
  itemIds: z.array(z.string().min(1)).optional(),
  filter: z.object({ status: z.array(z.string()).optional(), q: z.string().optional() }).optional(),
  maxItems: z.number().int().positive().max(10000).optional(),
  costCap: z.number().positive().optional(),
  dryRun: z.boolean().optional(),
});

function httpError(res: any, err: any) {
  const status = err?.statusCode && Number.isInteger(err.statusCode) ? err.statusCode : 500;
  const message = status >= 500 ? "Internal error" : (err?.message ?? "Request failed");
  return res.status(status).json({ error: message });
}

export async function createBatchHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid body", issues: parsed.error.flatten() });
  try {
    const result = await createBatch(user.workspaceId, { ...parsed.data, requestedBy: user.id });
    return res.status(parsed.data.dryRun ? 200 : 201).json(result);
  } catch (err) {
    return httpError(res, err);
  }
}

export async function listBatchesHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  try {
    const result = await listBatches(user.workspaceId, {
      siteId: typeof req.query.siteId === "string" ? req.query.siteId : undefined,
      status: typeof req.query.status === "string" ? (req.query.status as any) : undefined,
      step: ["FETCH", "GENERATE", "PUBLISH"].includes(req.query.step as string) ? (req.query.step as any) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
    });
    return res.json(result);
  } catch (err) { return httpError(res, err); }
}

export async function getBatchHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  try {
    const batch = await getBatch(user.workspaceId, req.params.id);
    const page = req.query.page ? Number(req.query.page) : 1;
    const pageSize = req.query.pageSize ? Number(req.query.pageSize) : 50;
    const status = typeof req.query.itemStatus === "string" ? req.query.itemStatus : undefined;
    const items = await getBatchItems(user.workspaceId, req.params.id, { page, pageSize, status });
    return res.json({ ...batch, items });
  } catch (err) { return httpError(res, err); }
}

export async function pauseBatchHandler(req: any, res: any) {
  const user = (req as any).user; if (!user) return res.status(401).json({ error: "Unauthorized" });
  try { return res.json(await pauseBatch(user.workspaceId, req.params.id)); } catch (err) { return httpError(res, err); }
}
export async function resumeBatchHandler(req: any, res: any) {
  const user = (req as any).user; if (!user) return res.status(401).json({ error: "Unauthorized" });
  try { return res.json(await resumeBatch(user.workspaceId, req.params.id)); } catch (err) { return httpError(res, err); }
}
export async function cancelBatchHandler(req: any, res: any) {
  const user = (req as any).user; if (!user) return res.status(401).json({ error: "Unauthorized" });
  try { return res.json(await cancelBatch(user.workspaceId, req.params.id)); } catch (err) { return httpError(res, err); }
}
export async function retryFailedBatchHandler(req: any, res: any) {
  const user = (req as any).user; if (!user) return res.status(401).json({ error: "Unauthorized" });
  try { return res.json(await retryFailedBatch(user.workspaceId, req.params.id)); } catch (err) { return httpError(res, err); }
}

export async function queuesStatusHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  try {
    const redis = getRedis();
    const queues = getAllQueues();
    const depths = await Promise.all(queues.map(async (q) => {
      const counts = await q.getJobCounts();
      return { name: q.name, counts };
    }));
    const heartbeats = await readHeartbeats(redis);
    const now = Date.now();
    const activeHeartbeats = heartbeats.filter((h) => now - h.ts < 30_000);
    return res.json({
      queues: depths,
      workers: activeHeartbeats,
      hasActiveWorker: activeHeartbeats.length > 0,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(200).json({
      queues: [],
      workers: [],
      hasActiveWorker: false,
      error: err instanceof Error ? err.message : "queue status unavailable",
      checkedAt: new Date().toISOString(),
    });
  }
}
