import type { Response } from "express";
import { z } from "zod";
import {
  approveContent,
  rejectContent,
  editContent,
  publishItem,
  rollbackItem,
  getItemHistory,
  PublishGuardError,
  ConflictError,
} from "../services/publish";

const ackBody = z.object({ acknowledge: z.boolean().optional(), reason: z.string().optional() }).optional();

export async function approveHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const parsed = ackBody.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });
  const result = await approveContent({
    contentId: req.params.id,
    acknowledge: parsed.data?.acknowledge,
    userId: user.id,
    workspaceId: user.workspaceId,
  });
  return res.status(result.status).json(result.body);
}

export async function rejectHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const parsed = z.object({ reason: z.string().optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });
  const result = await rejectContent({
    contentId: req.params.id,
    reason: parsed.data.reason,
    userId: user.id,
    workspaceId: user.workspaceId,
  });
  return res.status(result.status).json(result.body);
}

const editBody = z.object({
  fields: z.record(z.string(), z.unknown()),
  links: z.array(z.object({ url: z.string(), title: z.string().optional() })).optional(),
});

export async function editHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const parsed = editBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid body", issues: parsed.error.flatten() });
  const result = await editContent({
    contentId: req.params.id,
    fields: parsed.data.fields,
    links: parsed.data.links,
    userId: user.id,
    workspaceId: user.workspaceId,
  });
  return res.status(result.status).json(result.body);
}

const publishBody = z.object({
  contentId: z.string(),
  force: z.boolean().optional(),
  dryRun: z.boolean().optional(),
});

export async function publishHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const parsed = publishBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid body", issues: parsed.error.flatten() });

  try {
    const result = await publishItem({
      itemId: req.params.id,
      contentId: parsed.data.contentId,
      force: parsed.data.force,
      dryRun: parsed.data.dryRun,
      userId: user.id,
      workspaceId: user.workspaceId,
    });
    return res.status(result.status).json(result.body);
  } catch (err) {
    if (err instanceof PublishGuardError || err instanceof ConflictError) {
      return res.status(err instanceof ConflictError ? 409 : 403).json({ error: err.message });
    }
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

export async function rollbackHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const parsed = z.object({ force: z.boolean().optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid body" });
  try {
    const result = await rollbackItem({
      itemId: req.params.id,
      force: parsed.data.force,
      userId: user.id,
      workspaceId: user.workspaceId,
    });
    return res.status(result.status).json(result.body);
  } catch (err) {
    if (err instanceof PublishGuardError) return res.status(403).json({ error: err.message });
    return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

export async function historyHandler(req: any, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const result = await getItemHistory({ itemId: req.params.id, workspaceId: user.workspaceId });
  return res.status(result.status).json(result.body);
}
