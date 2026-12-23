import { Request, Response } from "express";
import { prisma } from "../lib/db";
import { getProjection } from "../services/estimates";

export async function siteProjectionHandler(req: Request, res: Response) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const site = await prisma.site.findFirst({
    where: { id: req.params.id, workspaceId: user.workspaceId },
    select: { id: true },
  });
  if (!site) return res.status(404).json({ error: "Site not found" });

  const projection = await getProjection(site.id);
  if (!projection) return res.status(404).json({ error: "Site not found" });
  return res.json(projection);
}
