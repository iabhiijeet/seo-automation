import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/db";
import { defaultRegistry } from "../connectors/registry";
import type { SiteConfig, ConnectorCredentials } from "../connectors/types";
import { getDecryptedCredentials } from "./siteCredentials";
import { upsertLinkTargets } from "./linkTargets";
import type { ItemRef } from "@siteseo/shared";

const MAX_CSV_ROWS = 500;
const MAX_CSV_FILE_SIZE = 2 * 1024 * 1024;
const MAX_UNRESOLVED_DETAIL = 1000;
const LISTING_PAGE_SIZE = 100;

const CSV_IDENTIFIER_HEADERS = new Set([
  "url",
  "slug",
  "id",
  "product_id",
  "product_url",
  "permalink",
]);

const SECRET_LIKE_KEYS = new Set([
  "key",
  "secret",
  "token",
  "password",
  "consumer_key",
  "consumer_secret",
  "api_key",
  "access_token",
]);

function isSecretLikeKey(key: string): boolean {
  const lk = key.toLowerCase();
  return SECRET_LIKE_KEYS.has(lk)
    || lk.endsWith("_key") || lk.endsWith("key")
    || lk.endsWith("_secret") || lk.endsWith("secret")
    || lk.endsWith("_token") || lk.endsWith("token")
    || lk.endsWith("_password") || lk.endsWith("password");
}

function scrubRaw(raw: unknown): unknown {
  if (raw === null || raw === undefined) return raw;
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    return raw.map((v) => scrubRaw(v));
  }
  if (typeof raw === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (isSecretLikeKey(k)) {
        out[k] = "[REDACTED]";
      } else if (typeof v === "object" && v !== null) {
        out[k] = scrubRaw(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  }
  return raw;
}

const MAX_RAW_SIZE = 256 * 1024;

export interface ImportRunResult {
  importRunId: string;
  status: string;
  source: string;
  imported: number;
  updated: number;
  cursor?: string | null;
}

export interface ImportFromRowsResult {
  imported: number;
  duplicate: number;
  unresolved: number;
  total: number;
  truncated: boolean;
  unresolvedRows: Array<{
    row?: number | null;
    value: string;
    reason: string;
  }>;
}

export class ImportService {
  private siteId: string;
  private site: NonNullable<Awaited<ReturnType<typeof prisma.site.findUnique>>>;
  private connector: any;
  private config: SiteConfig;
  private credentials: ConnectorCredentials;
  private importRunId: string | null = null;
  private cancelled = false;

  constructor(siteId: string, site: any, connector: any, credentials: ConnectorCredentials) {
    this.siteId = siteId;
    this.site = site;
    this.connector = connector;
    this.credentials = credentials;
    this.config = {
      id: site.id,
      baseUrl: site.baseUrl,
      rateLimitPerMin: site.rateLimitPerMin,
      concurrency: site.concurrency,
      seoPlugin: site.seoPlugin,
    };
  }

  static async build(siteId: string): Promise<ImportService> {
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

    return new ImportService(siteId, site, connector, credentials);
  }

  async upsertItemRef(ref: ItemRef, contentType: string): Promise<{ created: boolean; item: any }> {
    const existing = await prisma.item.findFirst({
      where: { siteId: this.siteId, externalId: ref.externalId, contentType },
    });

    if (existing) {
      const updated = await prisma.item.update({
        where: { id: existing.id },
        data: {
          title: ref.title ?? existing.title,
          slug: ref.slug ?? existing.slug,
          url: ref.url ?? existing.url,
          imageUrl: ref.imageUrl ?? existing.imageUrl,
        },
      });
      return { created: false, item: updated };
    }

    const created = await prisma.item.create({
      data: {
        siteId: this.siteId,
        externalId: ref.externalId,
        contentType,
        title: ref.title,
        slug: ref.slug,
        url: ref.url,
        imageUrl: ref.imageUrl,
        status: "PENDING",
      },
    });
    return { created: true, item: created };
  }

  async importFromListing(options: { status?: string; resume?: boolean; limit?: number }): Promise<ImportRunResult> {
    const { resume = false, limit, status: statusFilter } = options;

    let importRun: any;
    let startCursor: string | null = null;

    if (resume) {
      const unfinished = await prisma.importRun.findFirst({
        where: { siteId: this.siteId, status: { in: ["RUNNING", "CANCELLED"] } },
        orderBy: { startedAt: "desc" },
      });
      if (unfinished) {
        importRun = unfinished;
        startCursor = unfinished.cursor ?? null;
      }
    }

    if (!importRun) {
      importRun = await prisma.importRun.create({
        data: {
          siteId: this.siteId,
          source: "LISTING",
          status: "RUNNING",
          cursor: null,
          totals: Prisma.JsonNull,
          startedAt: new Date(),
        },
      });
    }

    this.importRunId = importRun.id;
    let cursor = startCursor;
    let imported = 0;
    let updated = 0;
    let processed = 0;

    try {
      while (!this.cancelled) {
        const page = await this.connector.listItems(
          cursor,
          LISTING_PAGE_SIZE,
          statusFilter ? { status: statusFilter } : undefined
        );
        const connectorNextCursor = page.nextCursor;

        let pageProcessed = 0;
        for (const ref of page.items) {
          if (this.cancelled) break;
          if (limit !== undefined && processed >= limit) break;
          processed++;
          pageProcessed++;
          const result = await this.upsertItemRef(ref, "product");
          if (result.created) imported++; else updated++;
        }

        const limitHit = limit !== undefined && processed >= limit;
        const stoppedMidPage = limitHit && pageProcessed < page.items.length;

        // Only advance cursor when we did not stop mid-page and are not cancelled.
        // If limit stopped us mid-page, keep cursor at the current page so resume
        // re-reads it and upsert skips already-imported items.
        // If cancelled, keep cursor unchanged so resume re-reads the current page.
        if (!this.cancelled && (!stoppedMidPage || !connectorNextCursor)) {
          cursor = connectorNextCursor ?? null;
        }

        await prisma.importRun.update({
          where: { id: importRun.id },
          data: { cursor },
        });
        if (!connectorNextCursor) break;
        if (limitHit) break;
      }

      const runStatus = this.cancelled ? "CANCELLED" : "COMPLETED";
      await prisma.importRun.update({
        where: { id: importRun.id },
        data: { status: runStatus, finishedAt: new Date(), cursor },
      });

      return {
        importRunId: importRun.id,
        status: runStatus,
        source: "LISTING",
        imported,
        updated,
        cursor,
      };
    } catch (err) {
      await prisma.importRun.update({
        where: { id: importRun.id },
        data: {
          status: "FAILED",
          finishedAt: new Date(),
          cursor,
          lastError: err instanceof Error ? err.message : String(err),
        },
      });
      throw err;
    }
  }

  cancel(): void {
    this.cancelled = true;
  }

  async importFromRows(rows: Array<{ value: string; row?: number }>): Promise<ImportFromRowsResult> {
    let imported = 0;
    let duplicate = 0;
    let unresolved = 0;
    const unresolvedRows: Array<{ row?: number | null; value: string; reason: string }> = [];
    const seenInFile = new Set<string>();

    for (const row of rows) {
      const { value, row: rowNum } = row;
      if (!value || value.trim().length === 0) continue;

      const trimmed = value.trim();

      if (seenInFile.has(trimmed)) {
        duplicate++;
        unresolvedRows.push({ row: rowNum ?? null, value: trimmed, reason: "duplicate in file" });
        if (unresolvedRows.length > MAX_UNRESOLVED_DETAIL) break;
        continue;
      }
      seenInFile.add(trimmed);

      let ref: ItemRef | { kind: "notFound"; reason: string };
      try {
        ref = await this.connector.resolveItem(trimmed);
      } catch (err) {
        duplicate++;
        unresolvedRows.push({ row: rowNum ?? null, value: trimmed, reason: `upstream error: ${err instanceof Error ? err.message : String(err)}` });
        if (unresolvedRows.length > MAX_UNRESOLVED_DETAIL) break;
        continue;
      }

      if ("kind" in ref && ref.kind === "notFound") {
        unresolved++;
        unresolvedRows.push({ row: rowNum ?? null, value: trimmed, reason: ref.reason });
        if (unresolvedRows.length > MAX_UNRESOLVED_DETAIL) break;
        continue;
      }

      const resolvedRef = ref as ItemRef;

      const existing = await prisma.item.findFirst({
        where: { siteId: this.siteId, externalId: resolvedRef.externalId },
      });
      if (existing) {
        duplicate++;
        continue;
      }

      try {
        await this.upsertItemRef(resolvedRef, "product");
        imported++;
      } catch (err) {
        unresolved++;
        unresolvedRows.push({ row: rowNum ?? null, value: trimmed, reason: `import failed: ${err instanceof Error ? err.message : String(err)}` });
        if (unresolvedRows.length > MAX_UNRESOLVED_DETAIL) break;
      }
    }

    const truncated = unresolvedRows.length > MAX_UNRESOLVED_DETAIL;
    const limited = unresolvedRows.slice(0, MAX_UNRESOLVED_DETAIL);

    return {
      imported,
      duplicate,
      unresolved,
      total: rows.length,
      truncated,
      unresolvedRows: limited,
    };
  }

  /**
   * Import rows that also carry per-row link targets and extra columns.
   * Reuses the same resolution + upsert logic as importFromRows, then stores
   * ItemLinkTarget rows (PENDING) and raw extra columns in Item.sourceMeta.
   * Re-import is idempotent: new targets added, removed ones marked EXCLUDED.
   */
  async importFromRowsMapped(rows: Array<{
    identifier: string;
    linksRaw?: string;
    extraColumns?: Record<string, string>;
    row?: number;
  }>): Promise<ImportFromRowsResult & { linksStored: number }> {
    let imported = 0;
    let duplicate = 0;
    let unresolved = 0;
    let linksStored = 0;
    const unresolvedRows: Array<{ row?: number | null; value: string; reason: string }> = [];
    const seenInFile = new Set<string>();

    for (const row of rows) {
      const { identifier, linksRaw, extraColumns, row: rowNum } = row;
      if (!identifier || identifier.trim().length === 0) continue;

      const trimmed = identifier.trim();
      if (seenInFile.has(trimmed)) {
        duplicate++;
        continue;
      }
      seenInFile.add(trimmed);

      let ref: ItemRef | { kind: "notFound"; reason: string };
      try {
        ref = await this.connector.resolveItem(trimmed);
      } catch (err) {
        duplicate++;
        unresolvedRows.push({ row: rowNum ?? null, value: trimmed, reason: `upstream error: ${err instanceof Error ? err.message : String(err)}` });
        continue;
      }

      if ("kind" in ref && (ref.kind === "notFound" || ref.kind === "ambiguous")) {
        unresolved++;
        unresolvedRows.push({ row: rowNum ?? null, value: trimmed, reason: ref.kind === "notFound" ? ref.reason : ref.reason });
        continue;
      }

      const resolvedRef = ref as ItemRef;

      const existing = await prisma.item.findFirst({
        where: { siteId: this.siteId, externalId: resolvedRef.externalId },
      });

      let item: any;
      if (existing) {
        duplicate++;
        item = existing;
      } else {
        try {
          const r = await this.upsertItemRef(resolvedRef, "product");
          item = r.item;
          imported++;
        } catch (err) {
          unresolved++;
          unresolvedRows.push({ row: rowNum ?? null, value: trimmed, reason: `import failed: ${err instanceof Error ? err.message : String(err)}` });
          continue;
        }
      }

      // Store link targets + extra columns (idempotent).
      const linksRawCombined = [linksRaw, extraColumns?.["_links"]].filter(Boolean).join("\n") || null;
      const extraOnly = extraColumns ? { ...extraColumns } : null;
      if (extraOnly) delete extraOnly["_links"];
      try {
        const res = await upsertLinkTargets({
          itemId: item.id,
          siteId: this.siteId,
          rawLinks: linksRawCombined,
          source: "import:csv",
          itemUrl: item.url ?? resolvedRef.url,
          extraColumns: extraOnly ?? null,
        });
        linksStored += res.stored;
      } catch (err) {
        // Non-fatal: record but continue importing the item.
        unresolvedRows.push({ row: rowNum ?? null, value: trimmed, reason: `links error: ${err instanceof Error ? err.message : String(err)}` });
      }
    }

    const truncated = unresolvedRows.length > MAX_UNRESOLVED_DETAIL;
    const limited = unresolvedRows.slice(0, MAX_UNRESOLVED_DETAIL);

    return {
      imported,
      duplicate,
      unresolved,
      total: rows.length,
      truncated,
      unresolvedRows: limited,
      linksStored,
    };
  }

  async countByStatus(): Promise<Record<string, number>> {
    if (this.site.platform !== "WOOCOMMERCE") {
      return {};
    }

    const statuses = ["publish", "draft", "private", "pending"];
    const result: Record<string, number> = {};

    if (typeof this.connector.getTotals === "function") {
      const totals = await Promise.resolve(this.connector.getTotals());
      for (const status of statuses) {
        result[status] = Number(totals?.[status] ?? 0);
      }
      return result;
    }

    for (const status of statuses) {
      try {
        await this.connector.listItems(undefined, 1);
        result[status] = 0;
      } catch {
        result[status] = 0;
      }
    }

    return result;
  }
}

export async function countByStatus(siteId: string): Promise<Record<string, number>> {
  const service = await ImportService.build(siteId);
  return service.countByStatus();
}

export { scrubRaw, MAX_RAW_SIZE };
