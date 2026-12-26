import { Response } from "express";
import multer from "multer";
import { prisma } from "../lib/db";
import path from "node:path";
import { enqueueJob } from "../queue/queues";
import { getListBatchesWithGates, confirmListBatch } from "../services/guidedRunner";

const upload = multer({
  dest: "/tmp",
  limits: { fileSize: 25 * 1024 * 1024 },
});


export async function createListHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const { id } = req.params;
  const site = await prisma.site.findFirst({ where: { id, workspaceId: user.workspaceId } });
  if (!site) return res.status(404).json({ error: "Site not found" });

  upload.single("file")(req, res, async (err: any) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ error: "File too large. Maximum 25 MB." });
      }
      return res.status(400).json({ error: err.message || "Upload failed" });
    }
    const file = req.file;
    if (!file) return res.status(400).json({ error: "No file uploaded" });

    const name = (req.body?.name || file.originalname || "Untitled").toString().slice(0, 200);
    try {
      if (req.body?.mapping) JSON.parse(req.body.mapping);
    } catch {}
    let mappingObj: any = undefined;
    try {
      if (req.body?.mapping) mappingObj = JSON.parse(req.body.mapping);
    } catch {}
    const batchSizesRaw = req.body?.batchSizes ?? req.body?.sizes;
    const batchSizes = batchSizesRaw ? (() => { try { return JSON.parse(batchSizesRaw); } catch { return undefined; } })() : undefined;
    const cleaningRaw = req.body?.cleaningRules ?? req.body?.linkCleaning;
    const cleaningRules = cleaningRaw ? (() => { try { return JSON.parse(cleaningRaw); } catch { return undefined; } })() : undefined;

    const settings: any = {
      linkCleaning: cleaningRules,
      linkMax: req.body?.linkMax ? Number(req.body.linkMax) : undefined,
      batchSizes,
      mapping: mappingObj,
      _filePath: file.path,
    };
    // remove undefined
    for (const k of Object.keys(settings)) if (settings[k] === undefined) delete settings[k];

    const list = await prisma.processingList.create({
      data: {
        workspaceId: user.workspaceId,
        siteId: site.id,
        name,
        sourceFileName: file.originalname || path.basename(file.path),
        status: "IMPORTING",
        settings,
        createdBy: user.id,
      },
    });

    try {
      await enqueueJob("fetch", {
        batchId: list.id,
        itemId: list.id,
        siteId: site.id,
        step: "fetch",
        listId: list.id,
      });
    } catch {
      // leave importing; worker will pick up? Actually enqueue failed
    }

    return res.status(201).json({ id: list.id, status: list.status });
  });
}

export async function listListsHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const siteId = req.query.siteId as string | undefined;
  const where: any = { workspaceId: user.workspaceId };
  if (siteId) where.siteId = siteId;
  const lists = await prisma.processingList.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return res.json({ lists });
}

export async function getListHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const list = await prisma.processingList.findFirst({
    where: { id: req.params.id, workspaceId: user.workspaceId },
    include: { batches: { orderBy: { number: "asc" } } },
  });
  if (!list) return res.status(404).json({ error: "Not found" });

  const counts = {
    entries: await prisma.listEntry.count({ where: { listId: list.id } }),
    ok: await prisma.listEntry.count({ where: { listId: list.id, status: "OK" } }),
    duplicate: await prisma.listEntry.count({ where: { listId: list.id, status: "DUPLICATE" } }),
    unresolved: await prisma.listEntry.count({ where: { listId: list.id, status: "UNRESOLVED" } }),
  };

  return res.json({
    ...list,
    progress: { phase: list.phase, counts, etaSeconds: null },
  });
}

export async function listEntriesHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const list = await prisma.processingList.findFirst({
    where: { id: req.params.id, workspaceId: user.workspaceId },
  });
  if (!list) return res.status(404).json({ error: "Not found" });

  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));
  const status = req.query.status as string | undefined;
  const batchNumber = req.query.batchNumber !== undefined ? Number(req.query.batchNumber) : undefined;
  const search = req.query.search as string | undefined;

  const where: any = { listId: list.id };
  if (status) where.status = status;
  if (batchNumber !== undefined && !isNaN(batchNumber)) where.batchNumber = batchNumber;
  if (search) {
    where.OR = [
      { sourceUrl: { contains: search, mode: "insensitive" } },
      { item: { title: { contains: search, mode: "insensitive" } } },
    ];
  }

  const [total, items] = await Promise.all([
    prisma.listEntry.count({ where }),
    prisma.listEntry.findMany({
      where,
      orderBy: { position: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { item: { select: { id: true, title: true, slug: true, url: true, status: true } } },
    }),
  ]);

  return res.json({ items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
}

export async function reportCsvHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const list = await prisma.processingList.findFirst({
    where: { id: req.params.id, workspaceId: user.workspaceId },
  });
  if (!list) return res.status(404).json({ error: "Not found" });

  const escape = (v: any) => {
    const s = String(v ?? "");
    // formula injection escaping
    if (/^[=+\-@]/.test(s)) return "'" + s;
    if (s.includes(",") || s.includes("\"") || s.includes("\n")) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", `attachment; filename="report-${list.id}.csv"`);
  res.write("type,row,itemId,url,reason\n");

  const unresolved = await prisma.listEntry.findMany({
    where: { listId: list.id, status: "UNRESOLVED" },
    orderBy: { position: "asc" },
  });
  for (const e of unresolved) {
    res.write([escape("unresolved"), escape(e.rowNumber), escape(e.itemId), escape(e.sourceUrl), escape(e.reason)].join(",") + "\n");
  }

  // excluded links
  const entries = await prisma.listEntry.findMany({ where: { listId: list.id, status: "OK" }, include: { item: true } });
  for (const e of entries) {
    if (!e.item) continue;
    const targets = await prisma.itemLinkTarget.findMany({ where: { itemId: e.item.id, status: "EXCLUDED" } });
    for (const t of targets) {
      res.write([escape("excluded"), escape(e.rowNumber), escape(e.item.id), escape(t.targetUrl), escape(t.reason)].join(",") + "\n");
    }
  }

  res.end();
}

export async function patchListSettingsHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const list = await prisma.processingList.findFirst({
    where: { id: req.params.id, workspaceId: user.workspaceId },
  });
  if (!list) return res.status(404).json({ error: "Not found" });

  const body = req.body || {};
  const current = (list.settings as any) || {};
  const updated = { ...current };
  const sizes = body.sizes ?? body.batchSizes;
  if (sizes) updated.batchSizes = Array.isArray(sizes) ? sizes : { ...(current.batchSizes || {}), ...sizes };
  const rules = body.cleaningRules ?? body.linkCleaning;
  if (rules) updated.linkCleaning = { ...(current.linkCleaning || {}), ...rules };
  if (body.linkMax) updated.linkMax = body.linkMax;
  if (body.gates) updated.gates = { ...(current.gates || {}), ...body.gates };

  await prisma.processingList.update({
    where: { id: list.id },
    data: { settings: updated },
  });

  // re-planning only for batches NOT_STARTED: if any started, skip
  const started = await prisma.listBatch.count({ where: { listId: list.id, status: { in: ["IN_PROGRESS", "DONE"] } } });
  if (started === 0) {
    // settings saved; replan not automatic unless requested
  }

  const fresh = await prisma.processingList.findUnique({ where: { id: list.id } });
  return res.json(fresh);
}

export async function replanHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const list = await prisma.processingList.findFirst({
    where: { id: req.params.id, workspaceId: user.workspaceId },
  });
  if (!list) return res.status(404).json({ error: "Not found" });

  const started = await prisma.listBatch.count({ where: { listId: list.id, status: { in: ["IN_PROGRESS", "DONE"] } } });
  if (started > 0) {
    return res.status(409).json({ error: "Cannot replan: a batch has started" });
  }

  // delete existing batches and clear batchNumber
  await prisma.listBatch.deleteMany({ where: { listId: list.id } });
  await prisma.listEntry.updateMany({ where: { listId: list.id }, data: { batchNumber: null } });

  // Re-run planning by calling runImportList? That would re-do everything. Instead, trigger a replan job? 
  // For simplicity, re-enqueue import-list job which is idempotent for matching/cleaning but resets? 
  // We'll just re-enqueue; runImportList will skip existing entries and re-plan. But it also re-runs cleaning (idempotent). OK.
  await enqueueJob("fetch", {
    batchId: list.id,
    itemId: list.id,
    siteId: list.siteId,
    step: "fetch",
    listId: list.id,
  });

  return res.json({ ok: true, message: "replan queued" });
}

export async function deleteListHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const list = await prisma.processingList.findFirst({
    where: { id: req.params.id, workspaceId: user.workspaceId },
  });
  if (!list) return res.status(404).json({ error: "Not found" });

  const started = await prisma.listBatch.count({ where: { listId: list.id, status: { in: ["IN_PROGRESS", "DONE"] } } });
  if (started > 0) {
    return res.status(409).json({ error: "Cannot delete: a batch has started" });
  }

  await prisma.processingList.delete({ where: { id: list.id } });
  return res.json({ ok: true });
}

export async function listListBatchesHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const list = await prisma.processingList.findFirst({ where: { id: req.params.id, workspaceId: user.workspaceId } });
  if (!list) return res.status(404).json({ error: "Not found" });
  try {
    const result = await getListBatchesWithGates(list.id);
    return res.json(result);
  } catch (err: any) {
    const status = err?.statusCode && Number.isInteger(err.statusCode) ? err.statusCode : 500;
    return res.status(status).json({ error: status >= 500 ? "Internal error" : (err?.message ?? "Request failed") });
  }
}

export async function confirmListBatchHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const list = await prisma.processingList.findFirst({ where: { id: req.params.id, workspaceId: user.workspaceId } });
  if (!list) return res.status(404).json({ error: "Not found" });
  const n = Number(req.params.number);
  if (isNaN(n)) return res.status(400).json({ error: "Invalid batch number" });
  try {
    const result = await confirmListBatch({ workspaceId: user.workspaceId, userId: user.id, listId: list.id, batchNumber: n });
    return res.json(result);
  } catch (err: any) {
    const status = err?.statusCode && Number.isInteger(err.statusCode) ? err.statusCode : 500;
    return res.status(status).json({ error: status >= 500 ? "Internal error" : (err?.message ?? "Request failed") });
  }
}

export async function pauseListHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const list = await prisma.processingList.findFirst({ where: { id: req.params.id, workspaceId: user.workspaceId } });
  if (!list) return res.status(404).json({ error: "Not found" });
  const batches = await prisma.batch.findMany({
    where: { listId: list.id, status: { in: ["QUEUED", "RUNNING", "PAUSED"] } },
    select: { id: true },
  });
  let paused = 0;
  for (const b of batches) {
    try {
      const { pauseBatch } = await import("../queue/batches.js");
      await pauseBatch(user.workspaceId, b.id);
      paused++;
    } catch {}
  }
  return res.json({ ok: true, paused });
}
