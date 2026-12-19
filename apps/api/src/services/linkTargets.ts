import { prisma } from "../lib/db";
import { defaultRegistry } from "../connectors/registry";
import { getDecryptedCredentials } from "./siteCredentials";
import type { SiteConfig, ConnectorCredentials } from "../connectors/types";
import type { ItemRef } from "@siteseo/shared";
import { buildLinkTargets, MAX_LINKS_PER_ITEM } from "../ai/links";

export interface LinkTargetRow {
  id: string;
  itemId: string;
  targetUrl: string;
  targetExternalId: string | null;
  targetTitle: string | null;
  position: number;
  status: string;
  reason: string | null;
  source: string;
  resolvedAt: Date | null;
}

export interface LinkCandidate {
  url: string;
  anchorText: string;
  externalId: string;
}

async function getConnector(siteId: string): Promise<{
  site: any;
  connector: any;
  credentials: ConnectorCredentials;
}> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: {
      id: true, baseUrl: true, platform: true, seoPlugin: true,
      rateLimitPerMin: true, concurrency: true, encryptedCredentials: true,
    },
  });
  if (!site) throw new Error(`Site not found: ${siteId}`);
  if (!defaultRegistry.isRegistered(site.platform)) {
    throw new Error(`Connector not implemented for platform "${site.platform}"`);
  }
  const credentials: ConnectorCredentials = site.encryptedCredentials
    ? ((await getDecryptedCredentials(siteId)) as ConnectorCredentials)
    : {};
  const connector = defaultRegistry.build(site.platform, {
    id: site.id,
    baseUrl: site.baseUrl,
    platform: site.platform,
    seoPlugin: site.seoPlugin,
    rateLimitPerMin: site.rateLimitPerMin,
    concurrency: site.concurrency,
  }, credentials);
  return { site, connector, credentials };
}

/**
 * Store (or update) link targets for an item from a raw link cell.
 * Re-import is idempotent: existing URLs are kept, new URLs added, removed URLs marked EXCLUDED.
 * Extra columns are written to Item.sourceMeta untouched.
 */
export async function upsertLinkTargets(opts: {
  itemId: string;
  siteId: string;
  rawLinks: string | null | undefined;
  source: string;
  itemUrl?: string | null;
  extraColumns?: Record<string, unknown> | null;
}): Promise<{ stored: number; added: number; excluded: number; dropped: number; droppedReasons: string[] }> {
  const { itemId, siteId, rawLinks, source, itemUrl, extraColumns } = opts;

  const site = await prisma.site.findUnique({ where: { id: siteId } });
  if (!site) throw new Error(`Site not found: ${siteId}`);

  const { links, dropped, droppedReasons } = buildLinkTargets(rawLinks, site.baseUrl, itemUrl);

  const existing = await prisma.itemLinkTarget.findMany({ where: { itemId } });
  const existingByUrl = new Map(existing.map((t) => [t.targetUrl, t]));

  const resultUrls = new Set(links);
  let added = 0;
  let excluded = 0;

  // Mark links no longer present EXCLUDED (reason "removed from source").
  for (const t of existing) {
    if (!resultUrls.has(t.targetUrl) && t.status !== "EXCLUDED") {
      await prisma.itemLinkTarget.update({
        where: { id: t.id },
        data: { status: "EXCLUDED", reason: "removed from source" },
      });
      excluded++;
    }
  }

  // Add missing targets as PENDING.
  let position = existing.length;
  for (const url of links) {
    if (existingByUrl.has(url)) continue;
    position++;
    await prisma.itemLinkTarget.create({
      data: { itemId, targetUrl: url, position, status: "PENDING", source },
    });
    added++;
  }

  // Store raw extra columns untouched (sourceMeta).
  if (extraColumns !== undefined) {
    const current = await prisma.item.findUnique({ where: { id: itemId }, select: { sourceMeta: true } });
    const currentMeta = current?.sourceMeta;
    const base: Record<string, unknown> =
      currentMeta && typeof currentMeta === "object" && !Array.isArray(currentMeta)
        ? (currentMeta as Record<string, unknown>)
        : {};
    if (extraColumns !== null && typeof extraColumns === "object") {
      Object.assign(base, extraColumns);
    }
    await prisma.item.update({ where: { id: itemId }, data: { sourceMeta: base as any } });
  }

  return { stored: links.length, added, excluded, dropped, droppedReasons };
}

/**
 * Read-only resolution of PENDING/UNRESOLVED targets via connector.resolveItem.
 * RESOLVED -> store externalId + title; UNRESOLVED -> reason; non-published -> EXCLUDED.
 * Idempotent and resumable (only processes PENDING and UNRESOLVED).
 */
export async function resolveLinkTargets(itemId: string, siteId: string): Promise<{
  resolved: number;
  unresolved: number;
  excluded: number;
}> {
  const { connector } = await getConnector(siteId);
  const targets = await prisma.itemLinkTarget.findMany({
    where: { itemId, status: { in: ["PENDING", "UNRESOLVED"] } },
    orderBy: { position: "asc" },
  });

  let resolved = 0;
  let unresolved = 0;
  let excluded = 0;

  for (const t of targets) {
    try {
      const res = await connector.resolveItem(t.targetUrl);
      if (res && typeof res === "object" && "kind" in res && res.kind === "notFound") {
        await prisma.itemLinkTarget.update({
          where: { id: t.id },
          data: { status: "UNRESOLVED", reason: res.reason || "not found" },
        });
        unresolved++;
        continue;
      }
      if (res && typeof res === "object" && "kind" in res && res.kind === "ambiguous") {
        await prisma.itemLinkTarget.update({
          where: { id: t.id },
          data: { status: "UNRESOLVED", reason: res.reason || "ambiguous" },
        });
        unresolved++;
        continue;
      }
      const ref = res as ItemRef;
      const status = ref.status;
      if (status) {
        const lower = String(status).toLowerCase();
        if (lower !== "publish" && lower !== "published") {
          await prisma.itemLinkTarget.update({
            where: { id: t.id },
            data: { status: "EXCLUDED", reason: `non-published (${status})` },
          });
          excluded++;
          continue;
        }
      }
      await prisma.itemLinkTarget.update({
        where: { id: t.id },
        data: {
          status: "RESOLVED",
          targetExternalId: ref.externalId,
          targetTitle: ref.title,
          resolvedAt: new Date(),
          reason: null,
        },
      });
      resolved++;
    } catch (err) {
      await prisma.itemLinkTarget.update({
        where: { id: t.id },
        data: { status: "UNRESOLVED", reason: `upstream error: ${err instanceof Error ? err.message : String(err)}` },
      });
      unresolved++;
    }
  }

  return { resolved, unresolved, excluded };
}

/** RESOLVED targets in source order, capped at max, with anchor text = product name. */
export async function getLinkCandidates(itemId: string, max = 8): Promise<LinkCandidate[]> {
  const targets = await prisma.itemLinkTarget.findMany({
    where: { itemId, status: "RESOLVED" },
    orderBy: { position: "asc" },
    take: max,
  });
  return targets.map((t) => ({
    url: t.targetUrl,
    anchorText: t.targetTitle ?? t.targetUrl,
    externalId: t.targetExternalId ?? "",
  }));
}

export { MAX_LINKS_PER_ITEM };
