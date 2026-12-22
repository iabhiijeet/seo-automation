import type { Response } from "express";
import { prisma } from "../lib/db";
import { planCsvColumns, type CsvColumnOptions } from "../services/csvColumns";
import { parseCsvContent, stripBom } from "./import";
import { ImportService } from "../services/import";
import { GenericConnector } from "../connectors/generic";
import { patchFromGeneratedContent } from "../services/publish";
import { writeAuditLog } from "../services/auditLog";
import multer from "multer";

const genericUpload = multer({ dest: "/tmp", limits: { fileSize: 2 * 1024 * 1024 } });

const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"];

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (FORMULA_PREFIXES.some((p) => s.startsWith(p))) s = "'" + s;
  if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

const EXPORT_COLUMNS = [
  "externalId",
  "title",
  "slug",
  "url",
  "seoTitle",
  "seoDescription",
  "shortDescription",
  "descriptionHtml",
  "imageAlt",
];

interface ExportRow {
  externalId: string;
  title: string;
  slug: string;
  url: string;
  seoTitle?: string;
  seoDescription?: string;
  shortDescription?: string;
  descriptionHtml?: string;
  imageAlt?: string;
}

async function _latestApprovedContentByItem(siteId: string): Promise<Map<string, any>> {
  const contents = await prisma.generatedContent.findMany({
    where: { item: { siteId }, status: { in: ["APPROVED", "PUBLISHED"] as any } },
    orderBy: { version: "desc" },
    select: { id: true, itemId: true, version: true, fields: true, status: true },
  });
  const map = new Map<string, any>();
  for (const c of contents) {
    if (!map.has(c.itemId)) map.set(c.itemId, c);
  }
  return map;
}

export async function exportHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const { id } = req.params;
  const format = (req.query.format as string) || "csv";
  const status = (req.query.status as string) || "APPROVED";
  const markPublished = req.query.markPublished === "1" || req.query.markPublished === "true";

  if (format !== "csv" && format !== "json") {
    return res.status(400).json({ error: "format must be csv or json" });
  }
  if (!["DRAFT", "VALID", "APPROVED", "REJECTED", "PUBLISHED", "INVALID"].includes(status)) {
    return res.status(400).json({ error: "Invalid status" });
  }

  const site = await prisma.site.findUnique({ where: { id }, select: { id: true, workspaceId: true, name: true } });
  if (!site || site.workspaceId !== user.workspaceId) return res.status(404).json({ error: "Site not found" });

  const contents = await prisma.generatedContent.findMany({
    where: { item: { siteId: id }, status: status as any },
    orderBy: { version: "desc" },
    select: { id: true, itemId: true, version: true, fields: true, status: true },
  });
  const byItem = new Map<string, any>();
  for (const c of contents) if (!byItem.has(c.itemId)) byItem.set(c.itemId, c);

  const items = await prisma.item.findMany({ where: { siteId: id }, select: { id: true, externalId: true, title: true, slug: true, url: true } });
  const itemById = new Map(items.map((i) => [i.id, i]));

  const rows: ExportRow[] = [];
  for (const [itemId, content] of byItem) {
    const item = itemById.get(itemId);
    if (!item) continue;
    const patch = patchFromGeneratedContent(content.fields);
    rows.push({
      externalId: item.externalId,
      title: String(item.title ?? ""),
      slug: String(item.slug ?? ""),
      url: String(item.url ?? ""),
      seoTitle: patch.seoTitle,
      seoDescription: patch.seoDescription,
      shortDescription: patch.shortDescription,
      descriptionHtml: patch.descriptionHtml,
      imageAlt: patch.imageAlt,
    });
  }

  // Audit/mark via PublishingLog (one row per exported item).
  let marked = 0;
  for (const row of rows) {
    const item = items.find((i) => i.externalId === row.externalId);
    if (!item) continue;
    const content = byItem.get(item.id);
    await prisma.publishingLog.create({
      data: {
        itemId: item.id,
        generatedContentId: content?.id ?? null,
        action: markPublished ? "export-publish" : "export",
        requestSummary: { format, status, exported: true, markPublished },
      },
    });
    marked++;

    if (markPublished && content && content.status !== "PUBLISHED") {
      await prisma.generatedContent.update({ where: { id: content.id }, data: { status: "PUBLISHED" as any } });
    }
  }

  await writeAuditLog(
    user.workspaceId,
    user.id,
    "site.export.generic",
    "Site",
    id,
    { format, status, count: rows.length, marked, markPublished },
    req.ip
  );

  if (format === "json") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="export-${id}-${Date.now()}.json"`);
    return res.json(rows);
  }

  const header = EXPORT_COLUMNS.join(",");
  const lines = [header];
  for (const row of rows) {
    lines.push(
      EXPORT_COLUMNS.map((c) => csvCell((row as any)[c])).join(",")
    );
  }
  const csv = lines.join("\r\n") + "\r\n";
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="export-${id}-${Date.now()}.csv"`);
  res.send(csv);
}

export async function importGenericHandler(req: any, res: any) {
  genericUpload.single("file")(req, res, async (err: any) => {
    if (err) return res.status(400).json({ error: err.message || "Upload failed" });
    try {
      await runGenericImport(req, res);
    } catch (e: any) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
}

async function runGenericImport(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const { id } = req.params;

  const site = await prisma.site.findUnique({
    where: { id },
    select: { id: true, workspaceId: true, platform: true, baseUrl: true, rateLimitPerMin: true, concurrency: true, seoPlugin: true },
  });
  if (!site || site.workspaceId !== user.workspaceId) return res.status(404).json({ error: "Site not found" });
  if (site.platform !== "GENERIC") return res.status(400).json({ error: "Site is not GENERIC" });

  let content: string;
  let urlCol: string | undefined;
  let linksCols: string[] = [];
  let header: boolean | undefined;

  if (req.file) {
    content = stripBom(req.file.buffer.toString("utf8"));
  } else if (req.body && typeof req.body.content === "string") {
    content = stripBom(req.body.content);
    urlCol = req.body.urlCol;
    linksCols = req.body.linksCols ?? [];
    header = req.body.header;
  } else {
    return res.status(400).json({ error: "Provide a CSV file (multipart 'file') or JSON {content,urlCol,linksCols,header}" });
  }

  const lines = parseCsvContent(content);
  if (lines.length === 0) return res.json({ imported: 0, duplicate: 0, unresolved: 0, total: 0, linksStored: 0, unresolvedRows: [] });

  const opts: CsvColumnOptions = {
    urlCol,
    linksCols,
    header: header ?? true,
    headerExplicit: header !== undefined,
  };
  const { plan, error } = planCsvColumns(lines, opts);
  if (!plan) return res.status(400).json({ error: error ?? "Could not plan columns" });

  // Build a connector whose item store mirrors the CSV so resolveItem works.
  const items = new Map<string, any>();
  const mappedRows: Array<{ identifier: string; linksRaw?: string; extraColumns?: Record<string, string>; row?: number }> = [];

  for (let r = 0; r < plan.dataLines.length; r++) {
    const line = plan.dataLines[r];
    const identifier = (line[plan.identifierCol] ?? "").trim();
    if (!identifier) continue;

    const linkIndices = plan.linksCols.map((m) => m[1] ?? m[0]).filter((i) => i !== undefined && i !== -1) as number[];
    const linksRaw = linkIndices.map((i) => line[i]).filter((v) => v && String(v).trim()).join("\n");

    const extraColumns: Record<string, string> = {};
    const used = new Set<number>([plan.identifierCol, ...linkIndices]);
    line.forEach((val, idx) => {
      if (used.has(idx)) return;
      const key = plan.headers?.[idx] ?? `column_${idx + 1}`;
      extraColumns[key] = val;
    });

    mappedRows.push({ identifier, linksRaw: linksRaw || undefined, extraColumns, row: r + 2 });

    const urlPart = identifier.split("/").pop() ?? identifier;
    items.set(identifier, {
      externalId: identifier,
      title: extraColumns.title ?? identifier,
      slug: urlPart,
      url: identifier,
      images: [],
      descriptionHtml: "",
      shortDescription: "",
      seo: {},
      status: "publish",
      isGeneric: true,
    });
  }

  const connector = new GenericConnector(
    {
      id: site.id,
      baseUrl: site.baseUrl,
      platform: "GENERIC",
      seoPlugin: site.seoPlugin ?? "NONE",
      rateLimitPerMin: site.rateLimitPerMin,
      concurrency: site.concurrency,
    },
    {},
    { items }
  );

  const service = new ImportService(id, site as any, connector as any, ({} as any));
  const result = await service.importFromRowsMapped(mappedRows);

  await writeAuditLog(
    user.workspaceId,
    user.id,
    "site.import.generic",
    "Site",
    id,
    { imported: result.imported, duplicate: result.duplicate, unresolved: result.unresolved, linksStored: result.linksStored },
    req.ip
  );

  return res.json(result);
}
