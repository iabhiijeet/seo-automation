import type { Response } from "express";
import { z } from "zod";
import multer from "multer";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/db";
import { defaultRegistry } from "../connectors/registry";
import type { SiteConfig, ConnectorCredentials } from "../connectors/types";
import { ImportService, countByStatus as countByStatusHelper } from "../services/import";
import { SnapshotService, fetchAndSnapshot } from "../services/snapshot";
import { getDecryptedCredentials } from "../services/siteCredentials";
import { writeAuditLog } from "../services/auditLog";

const upload = multer({
  dest: "/tmp",
  limits: { fileSize: 2 * 1024 * 1024 },
});

const CSV_IDENTIFIER_HEADERS = new Set([
  "url", "slug", "id", "product_id", "product_url", "permalink",
]);

export function parseCsvContent(content: string): string[][] {
  const lines: string[][] = [];
  let i = 0;
  const len = content.length;

  while (i < len) {
    const fields: string[] = [];
    let field = "";
    let inQuotes = false;
    let broke = false;

    while (i < len) {
      const ch = content[i];

      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < len && content[i + 1] === '"') {
            field += '"';
            i += 2;
          } else {
            inQuotes = false;
            i++;
          }
        } else {
          field += ch;
          i++;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
          i++;
        } else if (ch === ",") {
          fields.push(field);
          field = "";
          i++;
        } else if (ch === "\r") {
          i++;
          if (i < len && content[i] === "\n") i++;
          fields.push(field);
          lines.push(fields);
          field = "";
          broke = true;
          break;
        } else if (ch === "\n") {
          fields.push(field);
          lines.push(fields);
          field = "";
          broke = true;
          i++;
          break;
        } else {
          field += ch;
          i++;
        }
      }
    }

    if (!broke && (field !== "" || fields.length > 0)) {
      fields.push(field);
      lines.push(fields);
    }

    if (i >= len) break;
  }

  return lines;
}

export function stripBom(str: string): string {
  if (str.charCodeAt(0) === 0xFEFF) return str.slice(1);
  return str;
}

export function detectIdentifierColumn(headers: string[]): number | null {
  const normalized = headers.map((h) => h.trim().toLowerCase());
  for (let i = 0; i < normalized.length; i++) {
    if (CSV_IDENTIFIER_HEADERS.has(normalized[i])) return i;
  }
  return null;
}

export function looksLikeHeader(firstLine: string[]): boolean {
  if (firstLine.length === 0) return true;
  const joined = firstLine.join(" ").toLowerCase();
  const identifierWords = ["url", "slug", "id", "product", "permalink"];
  return identifierWords.some((w) => joined.includes(w));
}

async function buildConnectorForSite(siteId: string): Promise<{ site: any; connector: any; credentials: ConnectorCredentials }> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: {
      id: true, workspaceId: true, name: true, baseUrl: true, platform: true,
      seoPlugin: true, rateLimitPerMin: true, concurrency: true,
      encryptedCredentials: true, status: true,
    },
  });
  if (!site) {
    throw new Error(`Site not found: ${siteId}`);
  }

  if (!defaultRegistry.isRegistered(site.platform)) {
    throw new Error(`Connector not implemented for platform "${site.platform}"`);
  }

  let credentials: ConnectorCredentials = {};
  if (site.encryptedCredentials) {
    credentials = (await getDecryptedCredentials(siteId)) as ConnectorCredentials;
  }

  const connector = defaultRegistry.build(site.platform, {
    id: site.id,
    baseUrl: site.baseUrl,
    rateLimitPerMin: site.rateLimitPerMin,
    concurrency: site.concurrency,
    seoPlugin: site.seoPlugin,
  }, credentials);

  return { site, connector, credentials };
}

function requireWorkspace(siteWorkspaceId: string, userWorkspaceId: string): boolean {
  return siteWorkspaceId === userWorkspaceId;
}

export async function importCsvHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { id } = req.params;

  let site: any;
  try {
    site = await prisma.site.findUnique({
      where: { id },
      select: { id: true, workspaceId: true, platform: true, encryptedCredentials: true },
    });
  } catch {
    return res.status(404).json({ error: "Site not found" });
  }
  if (!site || !requireWorkspace(site.workspaceId, user.workspaceId)) {
    return res.status(404).json({ error: "Site not found" });
  }

  upload.single("file")(req, res, async (err: any) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({
          error: "File too large. Maximum 2 MB. Use `npm run import:csv -- <siteId> <file.csv>` for larger files.",
        });
      }
      return res.status(400).json({ error: err.message || "Upload failed" });
    }

    const file = req.file;
    if (!file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const fs = await import("fs");
    let content: string;
    try {
      content = fs.readFileSync(file.path, "utf8");
    } catch {
      return res.status(500).json({ error: "Failed to read uploaded file" });
    } finally {
      try { fs.unlinkSync(file.path); } catch {}
    }

    content = stripBom(content);
    const lines = parseCsvContent(content);
    if (lines.length === 0) {
      return res.json({ imported: 0, duplicate: 0, unresolved: 0, total: 0, truncated: false, unresolvedRows: [] });
    }

    let dataLines: string[][];
    let identifierCol: number | null = null;

    const headerCol: number | null = detectIdentifierColumn(lines[0]);
    if (headerCol !== null) {
      dataLines = lines.slice(1);
      identifierCol = headerCol;
    } else if (lines.length === 1 && lines[0].length === 1 && !looksLikeHeader(lines[0])) {
      dataLines = lines;
      identifierCol = 0;
    } else if (lines[0].length === 1 && !looksLikeHeader(lines[0])) {
      dataLines = lines;
      identifierCol = 0;
    } else {
      return res.status(400).json({
        error: "No identifiable column found. Use a header named url, slug, id, product_id, product_url, or permalink.",
      });
    }

    if (dataLines.length > 500) {
      return res.status(400).json({
        error: `Too many rows: ${dataLines.length}. Maximum 500 data rows per request. Use the CLI for larger files.`,
      });
    }

    const rows = dataLines.map((fields, idx) => {
      const val = fields[identifierCol!] ?? "";
      return { value: val, row: idx + 2 };
    }).filter((r) => r.value.trim().length > 0);

    let connector: any;
    try {
      const result = await buildConnectorForSite(id);
      connector = result.connector;
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }

    const service = new ImportService(id, site, connector, ({} as any));
    const result = await service.importFromRows(rows);

    await writeAuditLog(
      user.workspaceId,
      user.id,
      "site.import.csv",
      "Site",
      id,
      { imported: result.imported, duplicate: result.duplicate, unresolved: result.unresolved, total: result.total },
      req.ip
    );

    return res.json(result);
  });
}

export async function importListingHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { id } = req.params;

  const parseResult = z.object({ limit: z.coerce.number().int().min(1).max(100).optional() }).safeParse(req.query);
  if (!parseResult.success) {
    return res.status(400).json({ error: "Invalid limit", issues: parseResult.error.flatten().fieldErrors });
  }
  const { limit } = parseResult.data;

  let site: any;
  try {
    site = await prisma.site.findUnique({
      where: { id },
      select: { id: true, workspaceId: true, platform: true, seoPlugin: true, encryptedCredentials: true, rateLimitPerMin: true, concurrency: true, baseUrl: true },
    });
  } catch {
    return res.status(404).json({ error: "Site not found" });
  }
  if (!site || !requireWorkspace(site.workspaceId, user.workspaceId)) {
    return res.status(404).json({ error: "Site not found" });
  }

  let connector: any;
  let credentials: ConnectorCredentials = {};
  try {
    const result = await buildConnectorForSite(id);
    connector = result.connector;
    credentials = result.credentials;
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }

  const service = new ImportService(id, site, connector, credentials);
  const result = await service.importFromListing({ limit });

  await writeAuditLog(
    user.workspaceId,
    user.id,
    "site.import.listing",
    "Site",
    id,
    { imported: result.imported, updated: result.updated, status: result.status, limit },
    req.ip
  );

  return res.json(result);
}

export async function importRunsHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { id } = req.params;

  const site = await prisma.site.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: { id: true },
  });
  if (!site) {
    return res.status(404).json({ error: "Site not found" });
  }

  const runs = await prisma.importRun.findMany({
    where: { siteId: id },
    orderBy: { startedAt: "desc" },
    take: 10,
    select: {
      id: true, source: true, status: true, cursor: true, totals: true,
      startedAt: true, finishedAt: true, lastError: true,
    },
  });

  return res.json({ runs });
}

export async function siteCountsHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { id } = req.params;

  const site = await prisma.site.findFirst({
    where: { id, workspaceId: user.workspaceId },
    select: { id: true, platform: true },
  });
  if (!site) {
    return res.status(404).json({ error: "Site not found" });
  }

  try {
    const counts = await countByStatusHelper(id);
    return res.json({ siteId: id, platform: site.platform, counts });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

const itemListSchema = z.object({
  siteId: z.string(),
  status: z.string().optional(),
  search: z.string().optional(),
  contentType: z.string().optional(),
  sort: z.enum(["updatedAt", "title", "id"]).default("updatedAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export async function listItemsHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const parseResult = itemListSchema.safeParse(req.query);
  if (!parseResult.success) {
    return res.status(400).json({ error: "Invalid query", issues: parseResult.error.flatten().fieldErrors });
  }

  const { siteId, status, search, contentType, sort, order, page, pageSize } = parseResult.data;

  const site = await prisma.site.findFirst({
    where: { id: siteId, workspaceId: user.workspaceId },
    select: { id: true },
  });
  if (!site) {
    return res.status(404).json({ error: "Site not found" });
  }

  const where: Record<string, unknown> = { siteId };
  if (status) {
    const statuses = status.split(",").map((s) => s.trim()).filter(Boolean);
    if (statuses.length > 0) {
      where.status = { in: statuses };
    }
  }
  if (contentType) {
    where.contentType = contentType;
  }
  if (search) {
    where.OR = [
      { title: { contains: search, mode: "insensitive" } },
      { slug: { contains: search, mode: "insensitive" } },
      { externalId: { contains: search, mode: "insensitive" } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.item.findMany({
      where,
      orderBy: { [sort]: order },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, externalId: true, contentType: true, title: true, slug: true,
        url: true, imageUrl: true, status: true, lastError: true, lastProcessedAt: true,
        createdAt: true, updatedAt: true,
      },
    }),
    prisma.item.count({ where }),
  ]);

  return res.json({
    items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  });
}

export async function getItemHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { id } = req.params;

  const item = await prisma.item.findFirst({
    where: { id },
    include: {
      site: { select: { id: true, workspaceId: true } },
      _count: { select: { snapshots: true, generatedContent: true } },
    },
  });
  if (!item || !requireWorkspace(item.site.workspaceId, user.workspaceId)) {
    return res.status(404).json({ error: "Item not found" });
  }

  const latestSnapshot = await prisma.snapshot.findFirst({
    where: { itemId: id },
    orderBy: { capturedAt: "desc" },
    select: { id: true, capturedAt: true },
  });

  const latestGenerated = await prisma.generatedContent.findFirst({
    where: { itemId: id },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true, version: true, createdAt: true },
  });

  return res.json({
    id: item.id,
    externalId: item.externalId,
    contentType: item.contentType,
    title: item.title,
    slug: item.slug,
    url: item.url,
    imageUrl: item.imageUrl,
    status: item.status,
    lastError: item.lastError,
    lastProcessedAt: item.lastProcessedAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    snapshotCount: item._count.snapshots,
    latestSnapshot: latestSnapshot ? { id: latestSnapshot.id, capturedAt: latestSnapshot.capturedAt } : null,
    latestGeneratedContent: latestGenerated ? { id: latestGenerated.id, status: latestGenerated.status, version: latestGenerated.version, createdAt: latestGenerated.createdAt } : null,
  });
}

export async function getItemSnapshotHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { id } = req.params;
  const raw = req.query.raw === "true";

  const item = await prisma.item.findFirst({
    where: { id },
    include: { site: { select: { id: true, workspaceId: true } } },
  });
  if (!item || !requireWorkspace(item.site.workspaceId, user.workspaceId)) {
    return res.status(404).json({ error: "Item not found" });
  }

  const snapshot = await prisma.snapshot.findFirst({
    where: { itemId: id },
    orderBy: { capturedAt: "asc" },
  });
  if (!snapshot) {
    return res.status(404).json({ error: "No snapshot found for this item" });
  }

  const data = raw ? snapshot.raw : snapshot.normalized;
  return res.json({ itemId: id, capturedAt: snapshot.capturedAt, data });
}

export async function fetchItemHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { id } = req.params;

  const parseResult = z.object({ refresh: z.coerce.boolean().optional() }).safeParse(req.body);
  if (!parseResult.success) {
    return res.status(400).json({ error: "Invalid body", issues: parseResult.error.flatten().fieldErrors });
  }
  const { refresh } = parseResult.data;

  const item = await prisma.item.findFirst({
    where: { id },
    include: { site: { select: { id: true, workspaceId: true, encryptedCredentials: true, platform: true, seoPlugin: true, rateLimitPerMin: true, concurrency: true, baseUrl: true } } },
  });
  if (!item || !requireWorkspace(item.site.workspaceId, user.workspaceId)) {
    return res.status(404).json({ error: "Item not found" });
  }

  if (!defaultRegistry.isRegistered(item.site.platform)) {
    return res.status(400).json({ error: `Connector not implemented for platform "${item.site.platform}"` });
  }

  let credentials: ConnectorCredentials = {};
  if (item.site.encryptedCredentials) {
    credentials = (await getDecryptedCredentials(item.siteId)) as ConnectorCredentials;
  }

  const connector = defaultRegistry.build(item.site.platform, {
    id: item.site.id,
    baseUrl: item.site.baseUrl,
    rateLimitPerMin: item.site.rateLimitPerMin,
    concurrency: item.site.concurrency,
    seoPlugin: item.site.seoPlugin,
  }, credentials);

  try {
    const result = await fetchAndSnapshot(id, { refresh });
    await writeAuditLog(
      user.workspaceId,
      user.id,
      "item.fetch",
      "Item",
      id,
      { snapshotId: result.snapshotId, isOriginal: result.isOriginal, truncated: result.truncated },
      req.ip
    );
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}
