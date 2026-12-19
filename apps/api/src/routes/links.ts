import type { Response } from "express";
import { prisma } from "../lib/db";
import { getLinkCandidates, resolveLinkTargets, upsertLinkTargets } from "../services/linkTargets";

function requireWorkspace(siteWorkspaceId: string, userWorkspaceId: string): boolean {
  return siteWorkspaceId === userWorkspaceId;
}

export async function listLinksHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const item = await prisma.item.findFirst({
    where: { id: req.params.id },
    include: { site: { select: { id: true, workspaceId: true } } },
  });
  if (!item || !requireWorkspace(item.site.workspaceId, user.workspaceId)) {
    return res.status(404).json({ error: "Item not found" });
  }

  const targets = await prisma.itemLinkTarget.findMany({
    where: { itemId: item.id },
    orderBy: { position: "asc" },
  });

  const candidates = await getLinkCandidates(item.id, 8);

  return res.json({
    itemId: item.id,
    itemUrl: item.url,
    targets: targets.map((t) => ({
      id: t.id,
      targetUrl: t.targetUrl,
      targetExternalId: t.targetExternalId,
      targetTitle: t.targetTitle,
      position: t.position,
      status: t.status,
      reason: t.reason,
      source: t.source,
      resolvedAt: t.resolvedAt,
    })),
    candidates,
  });
}

export async function resolveLinksHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const item = await prisma.item.findFirst({
    where: { id: req.params.id },
    include: { site: { select: { id: true, workspaceId: true } } },
  });
  if (!item || !requireWorkspace(item.site.workspaceId, user.workspaceId)) {
    return res.status(404).json({ error: "Item not found" });
  }

  try {
    const result = await resolveLinkTargets(item.id, item.siteId);
    return res.json({ itemId: item.id, ...result });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

export async function patchLinkHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const item = await prisma.item.findFirst({
    where: { id: req.params.id },
    include: { site: { select: { id: true, workspaceId: true } } },
  });
  if (!item || !requireWorkspace(item.site.workspaceId, user.workspaceId)) {
    return res.status(404).json({ error: "Item not found" });
  }

  const target = await prisma.itemLinkTarget.findFirst({
    where: { id: req.params.linkId, itemId: item.id },
  });
  if (!target) return res.status(404).json({ error: "Link target not found" });

  const { status, reason } = req.body ?? {};
  if (status !== "EXCLUDED" && status !== "RESOLVED" && status !== "PENDING") {
    return res.status(400).json({ error: "status must be EXCLUDED, RESOLVED or PENDING" });
  }

  const updated = await prisma.itemLinkTarget.update({
    where: { id: target.id },
    data: {
      status,
      reason: status === "EXCLUDED" ? reason ?? "excluded by user" : reason ?? null,
      resolvedAt: status === "RESOLVED" ? new Date() : null,
    },
  });

  return res.json({ id: updated.id, status: updated.status, reason: updated.reason });
}

/** Store/refresh link targets for an item (used by importers and manual add). */
export async function putLinksHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const item = await prisma.item.findFirst({
    where: { id: req.params.id },
    include: { site: { select: { id: true, workspaceId: true, baseUrl: true } } },
  });
  if (!item || !requireWorkspace(item.site.workspaceId, user.workspaceId)) {
    return res.status(404).json({ error: "Item not found" });
  }

  const { links, source = "manual", extraColumns = null } = req.body ?? {};
  if (!Array.isArray(links)) return res.status(400).json({ error: "links must be an array" });

  const joined = links.filter((u: unknown) => typeof u === "string").join("\n");
  try {
    const result = await upsertLinkTargets({
      itemId: item.id,
      siteId: item.siteId,
      rawLinks: joined,
      source,
      itemUrl: item.url ?? null,
      extraColumns: extraColumns ?? null,
    });
    return res.json({ itemId: item.id, ...result });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
}
