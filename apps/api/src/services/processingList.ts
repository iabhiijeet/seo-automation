import { prisma } from "../lib/db";
import { parseCsv } from "./csv";
import { parseLinkCell, normalizeLinkUrl } from "../ai/links";
import { ImportService } from "./import";

import { defaultRegistry } from "../connectors/registry";
import type { ConnectorCredentials } from "../connectors/types";
import { getDecryptedCredentials } from "./siteCredentials";

import fs from "node:fs";

const DEFAULT_CLEANING: Record<string, boolean> = {
  excludeSelf: true,
  excludeVariants: true,
  excludeCopy: true,
  excludeOffline: true,
  excludeGotdealss: true,
  excludeTest: true,
  excludeCopyNumber: true,
  excludeSuspectedDuplicate: true,
  excludeNotFound: true,
};

const KEYWORD_BUCKETS: string[][] = [
  ["wet"],
  ["dry"],
  ["treat"],
  ["toy"],
  ["bowl"],
  ["collar", "harness", "leash"],
  ["tablet", "vitamin", "supplement", "medicine"],
  ["shampoo", "spray"],
  ["litter"],
];

function defaultSettings() {
  return {
    linkCleaning: { ...DEFAULT_CLEANING },
    linkMax: 50,
    batchSizes: { pilot: 10, small: 50, medium: 200, large: 500 },
    catalogFreshnessHours: 24,
  };
}

function normalizeBatchSizes(input: any, base: any) {
  if (!input) return { ...base };
  if (Array.isArray(input)) {
    const nums = input.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0);
    return {
      pilot: nums[0] ?? base.pilot,
      small: nums[1] ?? base.small,
      medium: nums[2] ?? base.medium,
      large: nums[3] ?? base.large,
    };
  }
  return { ...base, ...input };
}

function mergeSettings(user?: any) {
  const base = defaultSettings();
  if (!user || typeof user !== "object") return base;
  return {
    linkCleaning: { ...base.linkCleaning, ...(user.linkCleaning || user.cleaningRules || {}) },
    linkMax: typeof user.linkMax === "number" ? user.linkMax : (user.linkMax ?? base.linkMax),
    batchSizes: normalizeBatchSizes(user.batchSizes ?? user.sizes ?? user.batches, base.batchSizes),
    catalogFreshnessHours: user.catalogFreshnessHours ?? base.catalogFreshnessHours,
  };
}

function cleanRules(siteRules: any, settings: any) {
  const base = { ...DEFAULT_CLEANING, ...(siteRules || {}) };
  const fromSettings = settings?.linkCleaning;
  if (fromSettings && typeof fromSettings === "object") {
    for (const k of Object.keys(fromSettings)) base[k] = fromSettings[k];
  }
  return base;
}

function isUrlOnHost(val: string, host: string): boolean {
  try {
    const u = new URL(val.trim());
    return /^https?:$/i.test(u.protocol) && u.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function detectColumns(rows: any[], host: string) {
  // rows: CsvRow[]
  if (rows.length === 0) return { header: false, urlCol: 0, linkCols: [] as number[], headers: null as string[] | null };

  const firstCell = (rows[0].fields[0] ?? "").trim();
  const header = !/^https?:\/\//i.test(firstCell);

  const dataRows = header ? rows.slice(1) : rows;
  const headers = header ? rows[0].fields : null;

  // URL column: first column whose values are mostly URLs on host
  const colCount = Math.max(...rows.map((r) => r.fields.length), 0);
  let urlCol = -1;
  for (let c = 0; c < colCount; c++) {
    const vals = dataRows.map((r) => (r.fields[c] ?? "").trim()).filter(Boolean);
    if (vals.length === 0) continue;
    const urlCount = vals.filter((v) => isUrlOnHost(v, host)).length;
    if (urlCount / vals.length >= 0.5) {
      urlCol = c;
      break;
    }
  }
  if (urlCol === -1) urlCol = 0;

  // Link columns: later columns containing URLs
  const linkCols: number[] = [];
  for (let c = urlCol + 1; c < colCount; c++) {
    const hasUrl = dataRows.some((r) => {
      const cell = r.fields[c] ?? "";
      return parseLinkCell(cell).length > 0;
    });
    if (hasUrl) linkCols.push(c);
  }

  return { header, urlCol, linkCols, headers, dataRows };
}

function slugFromUrl(u: string): string {
  try {
    const url = new URL(u);
    const parts = url.pathname.split("/").filter(Boolean);
    return parts.length ? parts[parts.length - 1].toLowerCase() : "";
  } catch {
    return "";
  }
}

function normPath(u: string): string {
  try {
    const url = new URL(u);
    let p = url.pathname;
    if (p.length > 1 && p.endsWith("/")) p = p.replace(/\/+$/, "");
    return p.toLowerCase();
  } catch {
    return u.toLowerCase();
  }
}

function buildCatalogIndex(items: any[]) {
  const bySlug = new Map<string, any[]>();
  const byPath = new Map<string, any[]>();
  for (const it of items) {
    if (it.slug) {
      const k = String(it.slug).toLowerCase();
      if (!bySlug.has(k)) bySlug.set(k, []);
      bySlug.get(k)!.push(it);
    }
    if (it.url) {
      const p = normPath(it.url);
      if (!byPath.has(p)) byPath.set(p, []);
      byPath.get(p)!.push(it);
    }
    // also index by last path segment of url as slug
    if (it.url) {
      const s = slugFromUrl(it.url);
      if (s && !bySlug.has(s)) {
        // don't overwrite exact slug, but add if missing
      }
      if (s) {
        if (!bySlug.has(s)) bySlug.set(s, []);
        if (!bySlug.get(s)!.some((x) => x.id === it.id)) bySlug.get(s)!.push(it);
      }
    }
  }
  return { bySlug, byPath };
}

function matchCatalog(index: any, sourceUrl: string, host: string) {
  let url: URL;
  try {
    url = new URL(sourceUrl.trim());
  } catch {
    return { item: null, reason: "invalid value" };
  }
  if (!/^https?:$/i.test(url.protocol)) return { item: null, reason: "invalid value" };
  if (url.host.toLowerCase() !== host.toLowerCase()) return { item: null, reason: "invalid value" };

  const path = normPath(sourceUrl);
  const slug = slugFromUrl(sourceUrl);

  const candidates: any[] = [];
  if (slug && index.bySlug.has(slug)) candidates.push(...index.bySlug.get(slug));
  if (index.byPath.has(path)) {
    for (const it of index.byPath.get(path)) {
      if (!candidates.some((c) => c.id === it.id)) candidates.push(it);
    }
  }

  if (candidates.length === 0) return { item: null, reason: "not found in published catalog" };
  if (candidates.length > 1) return { item: null, reason: "ambiguous" };
  return { item: candidates[0], reason: null };
}

function cleanSuffix(slug: string, rules: any): { excluded: boolean; reason: string | null; suspected: boolean } {
  const s = slug.toLowerCase();
  // trailing -copy-<n>
  if (rules.excludeCopyNumber && /-copy-\d+$/.test(s)) return { excluded: true, reason: "copy variant", suspected: false };
  if (rules.excludeCopy && s.endsWith("copy")) return { excluded: true, reason: "copy variant", suspected: false };
  if (rules.excludeOffline && s.endsWith("offline")) return { excluded: true, reason: "offline variant", suspected: false };
  if (rules.excludeGotdealss && s.endsWith("gotdealss")) return { excluded: true, reason: "gotdealss variant", suspected: false };
  if (rules.excludeTest && s.endsWith("test")) return { excluded: true, reason: "test variant", suspected: false };
  // bare -<digit>
  if (/-\d+$/.test(s) && !/-copy-\d+$/.test(s)) {
    return { excluded: !!rules.excludeSuspectedDuplicate, reason: "SUSPECTED_DUPLICATE", suspected: true };
  }
  return { excluded: false, reason: null, suspected: false };
}

async function getSiteAndConnector(siteId: string) {
  const site = await prisma.site.findUnique({ where: { id: siteId } });
  if (!site) throw new Error("Site not found");
  let credentials: ConnectorCredentials = {};
  if (site.encryptedCredentials) {
    credentials = (await getDecryptedCredentials(siteId)) as ConnectorCredentials;
  }
  const connector = defaultRegistry.isRegistered(site.platform)
    ? defaultRegistry.build(site.platform, {
        id: site.id,
        baseUrl: site.baseUrl,
        platform: site.platform,
        seoPlugin: site.seoPlugin,
        rateLimitPerMin: site.rateLimitPerMin,
        concurrency: site.concurrency,
      }, credentials)
    : null;
  return { site, connector, credentials };
}

export async function runImportList(listId: string): Promise<any> {
  const list = await prisma.processingList.findUnique({ where: { id: listId } });
  if (!list) throw new Error("List not found");

  const { site, connector, credentials } = await getSiteAndConnector(list.siteId);
  const settings = mergeSettings(list.settings);
  const host = new URL(site.baseUrl).host;

  // store path
  const filePath = (list.settings as any)?._filePath;
  let content = "";
  if (filePath && fs.existsSync(filePath)) {
    content = fs.readFileSync(filePath, "utf8");
  }

  // parse
  const parsed = parseCsv(content);
  const detection = detectColumns(parsed, host);
  const rawSettings = (list.settings as any) || {};
  const mapping = rawSettings.mapping || {};
  if (typeof mapping.header === "boolean") detection.header = mapping.header;
  if (mapping.urlCol !== undefined) detection.urlCol = Number(mapping.urlCol);
  if (Array.isArray(mapping.linkCols)) detection.linkCols = mapping.linkCols.map((n: any) => Number(n));
  const dataRows = detection.header ? parsed.slice(1) : parsed;

  // update settings with detected? keep

  await prisma.processingList.update({
    where: { id: listId },
    data: { phase: "indexing", status: "IMPORTING" },
  });

  // Phase A: catalog index
  const lastRun = await prisma.importRun.findFirst({
    where: { siteId: site.id, source: "LISTING", status: "COMPLETED" },
    orderBy: { finishedAt: "desc" },
  });
  const freshHours = settings.catalogFreshnessHours ?? 24;
  const stale = !lastRun || !lastRun.finishedAt || (Date.now() - lastRun.finishedAt.getTime()) > freshHours * 3600000;
  if (stale && connector) {
    try {
      const svc = new ImportService(site.id, site, connector, credentials);
      await svc.importFromListing({ status: "publish" });
    } catch {
      // continue; catalog may be partial
    }
  }

  await prisma.processingList.update({
    where: { id: listId },
    data: { phase: "matching" },
  });

  // Build catalog index
  const catalogItems = await prisma.item.findMany({ where: { siteId: site.id } });
  const index = buildCatalogIndex(catalogItems);

  // Phase B: resolve rows
  // load existing entries for idempotency
  const existingEntries = await prisma.listEntry.findMany({ where: { listId } });
  const existingByRow = new Map(existingEntries.map((e) => [e.rowNumber, e]));

  const rules = cleanRules(site.linkCleaningRules, settings);
  const maxLinks = settings.linkMax ?? 50;
  const batchSizes = settings.batchSizes;

  // Prepare row data with linksRaw and sourceMeta
  const preparedRows: Array<{
    rowNumber: number;
    sourceUrl: string;
    position: number;
    linksRaw: string;
    sourceMeta: any;
  }> = [];

  for (let i = 0; i < dataRows.length; i++) {
    const r = dataRows[i];
    const urlVal = (r.fields[detection.urlCol] ?? "").trim();
    if (!urlVal) continue;
    const linkCells = detection.linkCols.map((c) => r.fields[c] ?? "").filter(Boolean);
    const linksRaw = linkCells.join("\n");
    // sourceMeta: other columns
    const meta: Record<string, any> = {};
    const usedCols = new Set([detection.urlCol, ...detection.linkCols]);
    r.fields.forEach((val: string, ci: number) => {
      if (usedCols.has(ci)) return;
      if (val.trim().length === 0) return;
      const key = detection.headers?.[ci] ?? `col${ci + 1}`;
      meta[key] = val;
    });
    if (linksRaw) meta._linksRaw = linksRaw;

    preparedRows.push({
      rowNumber: r.line,
      sourceUrl: urlVal,
      position: i + 1,
      linksRaw,
      sourceMeta: Object.keys(meta).length ? meta : null,
    });
  }

  // Track seen for duplicates
  const seenItems = new Set<string>();
  const seenUrls = new Set<string>();

  const unresolvedByReason: Record<string, number> = {};

  for (const pr of preparedRows) {
    // idempotency: skip if entry exists
    if (existingByRow.has(pr.rowNumber)) {
      const e = existingByRow.get(pr.rowNumber)!;
      if (e.status === "UNRESOLVED") {
        unresolvedByReason[e.reason || "unknown"] = (unresolvedByReason[e.reason || "unknown"] || 0) + 1;
      }
      continue;
    }

    const { item, reason } = matchCatalog(index, pr.sourceUrl, host);
    if (reason) {
      await prisma.listEntry.create({
        data: {
          listId,
          itemId: null,
          rowNumber: pr.rowNumber,
          sourceUrl: pr.sourceUrl,
          position: pr.position,
          status: "UNRESOLVED",
          reason,
          sourceMeta: pr.sourceMeta as any,
        },
      });
      unresolvedByReason[reason] = (unresolvedByReason[reason] || 0) + 1;
      continue;
    }

    // duplicate check
    if (seenItems.has(item.id) || seenUrls.has(pr.sourceUrl.toLowerCase())) {
      await prisma.listEntry.create({
        data: {
          listId,
          itemId: item.id,
          rowNumber: pr.rowNumber,
          sourceUrl: pr.sourceUrl,
          position: pr.position,
          status: "DUPLICATE",
          reason: "duplicate in file",
          sourceMeta: pr.sourceMeta as any,
        },
      });
      continue;
    }
    seenItems.add(item.id);
    seenUrls.add(pr.sourceUrl.toLowerCase());

    await prisma.listEntry.create({
      data: {
        listId,
        itemId: item.id,
        rowNumber: pr.rowNumber,
        sourceUrl: pr.sourceUrl,
        position: pr.position,
        status: "OK",
        sourceMeta: pr.sourceMeta as any,
      },
    });
  }

  // Phase C: link cleaning
  await prisma.processingList.update({ where: { id: listId }, data: { phase: "cleaning" } });

  const okEntries = await prisma.listEntry.findMany({
    where: { listId, status: "OK" },
    include: { item: true },
    orderBy: { position: "asc" },
  });

  let linksTotal = 0;
  let linksKept = 0;
  const excludedByReason: Record<string, number> = {};

  for (const entry of okEntries) {
    const item = entry.item;
    if (!item) continue;
    const meta = (entry.sourceMeta as any) || {};
    const linksRaw = meta._linksRaw || "";
    const parsedLinks = parseLinkCell(linksRaw);
    // normalize + dedupe
    const selfNorm = item.url ? normalizeLinkUrl(item.url, site.baseUrl) : null;
    const seenNorm = new Set<string>();
    const normalized: string[] = [];
    for (const rawUrl of parsedLinks) {
      const norm = normalizeLinkUrl(rawUrl, site.baseUrl);
      if (!norm) continue;
      if (seenNorm.has(norm)) continue;
      seenNorm.add(norm);
      normalized.push(norm);
    }

    // cap
    const toProcess = normalized.slice(0, maxLinks);
    const overflow = normalized.length - toProcess.length;

    // For each normalized link, decide status
    const desired: Array<{
      url: string;
      status: "RESOLVED" | "EXCLUDED";
      reason: string | null;
      targetExternalId: string | null;
      targetTitle: string | null;
    }> = [];

    for (const norm of toProcess) {
      linksTotal++;
      // cleaning rules
      let excluded = false;
      let reason: string | null = null;

      if (norm === selfNorm && rules.excludeSelf) {
        excluded = true;
        reason = "self link";
      }

      const targetSlug = slugFromUrl(norm);
      const itemSlug = (item.slug || "").toLowerCase();

      if (!excluded && rules.excludeVariants && itemSlug && targetSlug.startsWith(itemSlug)) {
        excluded = true;
        reason = "variant of same product";
      }

      if (!excluded) {
        const suffixResult = cleanSuffix(targetSlug, rules);
        if (suffixResult.excluded) {
          excluded = true;
          reason = suffixResult.reason;
        }
      }

      // catalog lookup
      const { item: targetItem, reason: matchReason } = matchCatalog(index, norm, host);
      if (!excluded && !targetItem) {
        if (rules.excludeNotFound) {
          excluded = true;
          reason = matchReason || "not found in published catalog";
        }
      }

      if (excluded) {
        desired.push({ url: norm, status: "EXCLUDED", reason, targetExternalId: null, targetTitle: null });
        excludedByReason[reason || "excluded"] = (excludedByReason[reason || "excluded"] || 0) + 1;
      } else {
        desired.push({
          url: norm,
          status: "RESOLVED",
          reason: null,
          targetExternalId: targetItem?.externalId ?? null,
          targetTitle: targetItem?.title ?? null,
        });
        linksKept++;
      }
    }

    // overflow excluded
    if (overflow > 0) {
      excludedByReason["capped at " + maxLinks] = (excludedByReason["capped at " + maxLinks] || 0) + overflow;
      linksTotal += overflow;
    }

    // Upsert ItemLinkTarget rows
    const existing = await prisma.itemLinkTarget.findMany({ where: { itemId: item.id } });
    const existingByUrl = new Map(existing.map((t) => [t.targetUrl, t]));
    const desiredUrls = new Set(desired.map((d) => d.url));

    // mark removed as excluded
    for (const t of existing) {
      if (!desiredUrls.has(t.targetUrl) && t.status !== "EXCLUDED") {
        await prisma.itemLinkTarget.update({
          where: { id: t.id },
          data: { status: "EXCLUDED", reason: "removed from source" },
        });
        excludedByReason["removed from source"] = (excludedByReason["removed from source"] || 0) + 1;
      }
    }

    let position = existing.length;
    for (const d of desired) {
      const ex = existingByUrl.get(d.url);
      if (ex) {
        await prisma.itemLinkTarget.update({
          where: { id: ex.id },
          data: {
            status: d.status as any,
            reason: d.reason,
            targetExternalId: d.targetExternalId,
            targetTitle: d.targetTitle,
          },
        });
      } else {
        position++;
        await prisma.itemLinkTarget.create({
          data: {
            itemId: item.id,
            targetUrl: d.url,
            targetExternalId: d.targetExternalId,
            targetTitle: d.targetTitle,
            position,
            status: d.status as any,
            reason: d.reason,
            source: "sheet-upload",
          },
        });
      }
    }
  }

  // Phase D: plan
  await prisma.processingList.update({ where: { id: listId }, data: { phase: "planning" } });

  // reset any prior plan (idempotent resume/replan)
  await prisma.listBatch.deleteMany({ where: { listId } });
  await prisma.listEntry.updateMany({ where: { listId }, data: { batchNumber: null } });

  // reload ok entries
  const allOk = await prisma.listEntry.findMany({
    where: { listId, status: "OK" },
    include: { item: true },
    orderBy: { position: "asc" },
  });

  // mark already processed items
  const skippedPlanning: Array<{ entry: any; reason: string }> = [];
  const plannable: any[] = [];
  for (const e of allOk) {
    const st = e.item?.status;
    if (st === "APPROVED" || st === "PUBLISHING" || st === "PUBLISHED") {
      skippedPlanning.push({ entry: e, reason: `already ${String(st).toLowerCase()}` });
      await prisma.listEntry.update({
        where: { id: e.id },
        data: { reason: `already ${String(st).toLowerCase()}` },
      });
    } else {
      plannable.push(e);
    }
  }

  // link counts for variety
  async function linkCounts(itemId: string) {
    const targets = await prisma.itemLinkTarget.findMany({ where: { itemId } });
    const kept = targets.filter((t) => t.status === "RESOLVED").length;
    const excluded = targets.filter((t) => t.status === "EXCLUDED").length;
    return { kept, excluded };
  }

  const withCounts = await Promise.all(
    plannable.map(async (e) => {
      const c = await linkCounts(e.itemId);
      return { entry: e, kept: c.kept, excluded: c.excluded };
    })
  );

  // pilot selection
  const pilotSize = batchSizes.pilot ?? 10;
  const selected = new Set<string>();
  const pilot: any[] = [];

  // one per bucket
  for (const bucket of KEYWORD_BUCKETS) {
    if (pilot.length >= pilotSize) break;
    const found = withCounts.find((w) => {
      if (selected.has(w.entry.id)) return false;
      const slug = (w.entry.item?.slug || "").toLowerCase();
      return bucket.some((kw) => slug.includes(kw));
    });
    if (found) {
      selected.add(found.entry.id);
      pilot.push(found);
    }
  }
  // include one with many links and one with many excluded
  if (pilot.length < pilotSize) {
    const maxLinksEntry = [...withCounts].sort((a, b) => b.kept - a.kept)[0];
    if (maxLinksEntry && !selected.has(maxLinksEntry.entry.id)) {
      selected.add(maxLinksEntry.entry.id);
      pilot.push(maxLinksEntry);
    }
  }
  if (pilot.length < pilotSize) {
    const maxExcl = [...withCounts].sort((a, b) => b.excluded - a.excluded)[0];
    if (maxExcl && !selected.has(maxExcl.entry.id)) {
      selected.add(maxExcl.entry.id);
      pilot.push(maxExcl);
    }
  }
  // fill in order
  for (const w of withCounts) {
    if (pilot.length >= pilotSize) break;
    if (selected.has(w.entry.id)) continue;
    selected.add(w.entry.id);
    pilot.push(w);
  }

  // assign batchNumber 0 to pilot
  for (const w of pilot) {
    await prisma.listEntry.update({
      where: { id: w.entry.id },
      data: { batchNumber: 0 },
    });
  }

  // remaining plannable in sheet order
  const remaining = withCounts
    .filter((w) => !selected.has(w.entry.id))
    .sort((a, b) => a.entry.position - b.entry.position);

  // chunk sizes: small, medium, then large
  const sizes = [batchSizes.small ?? 50, batchSizes.medium ?? 200];
  const large = batchSizes.large ?? 500;

  let batchNumber = 1;
  let idx = 0;
  const batchesCreated: Array<{ number: number; label: string; size: number }> = [];

  // first chunk small
  if (remaining.length > 0) {
    const firstSize = sizes[0];
    const chunk1 = remaining.slice(0, firstSize);
    for (const w of chunk1) {
      await prisma.listEntry.update({ where: { id: w.entry.id }, data: { batchNumber } });
    }
    batchesCreated.push({ number: batchNumber, label: `Batch ${batchNumber}`, size: chunk1.length });
    await prisma.listBatch.create({
      data: { listId, number: batchNumber, label: `Batch ${batchNumber}`, size: chunk1.length, status: "NOT_STARTED", gate: {} as any },
    });
    batchNumber++;
    idx = firstSize;
  }

  if (idx < remaining.length) {
    const secondSize = sizes[1] ?? large;
    const chunk2 = remaining.slice(idx, idx + secondSize);
    for (const w of chunk2) {
      await prisma.listEntry.update({ where: { id: w.entry.id }, data: { batchNumber } });
    }
    batchesCreated.push({ number: batchNumber, label: `Batch ${batchNumber}`, size: chunk2.length });
    await prisma.listBatch.create({
      data: { listId, number: batchNumber, label: `Batch ${batchNumber}`, size: chunk2.length, status: "NOT_STARTED", gate: {} as any },
    });
    batchNumber++;
    idx += secondSize;
  }

  // rest in large chunks
  while (idx < remaining.length) {
    const chunk = remaining.slice(idx, idx + large);
    for (const w of chunk) {
      await prisma.listEntry.update({ where: { id: w.entry.id }, data: { batchNumber } });
    }
    batchesCreated.push({ number: batchNumber, label: `Batch ${batchNumber}`, size: chunk.length });
    await prisma.listBatch.create({
      data: { listId, number: batchNumber, label: `Batch ${batchNumber}`, size: chunk.length, status: "NOT_STARTED", gate: {} as any },
    });
    batchNumber++;
    idx += large;
  }

  // pilot batch record
  await prisma.listBatch.create({
    data: { listId, number: 0, label: "Pilot", size: pilot.length, status: "NOT_STARTED", gate: {} as any },
  });

  // summary
  const totalEntries = await prisma.listEntry.count({ where: { listId } });
  const okTotal = await prisma.listEntry.count({ where: { listId, status: "OK" } });
  const dupTotal = await prisma.listEntry.count({ where: { listId, status: "DUPLICATE" } });
  const unrTotal = await prisma.listEntry.count({ where: { listId, status: "UNRESOLVED" } });

  // unresolved by reason recount
  const unrEntries = await prisma.listEntry.findMany({ where: { listId, status: "UNRESOLVED" } });
  const unrByReason: Record<string, number> = {};
  for (const e of unrEntries) {
    const r = e.reason || "unknown";
    unrByReason[r] = (unrByReason[r] || 0) + 1;
  }

  const summary = {
    rows: totalEntries,
    ok: okTotal,
    duplicate: dupTotal,
    unresolved: unrTotal,
    unresolvedByReason: unrByReason,
    linksTotal,
    kept: linksKept,
    excludedByReason,
    batchesPlanned: batchesCreated.length + 1,
  };

  await prisma.processingList.update({
    where: { id: listId },
    data: {
      status: "READY",
      phase: "done",
      finishedAt: new Date(),
      totals: summary as any,
    },
  });

  // cleanup temp file
  if (filePath && fs.existsSync(filePath)) {
    try { fs.unlinkSync(filePath); } catch {}
  }

  return { ok: true, summary };
}
