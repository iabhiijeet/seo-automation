import { z } from "zod";
import { prisma } from "../lib/db";
import { getSettings, DEFAULT_SETTINGS } from "../queue/settings";

const patchSchema = z.object({
  fetchMaxItemsPerBatch: z.number().int().min(1).max(5000).optional(),
  generateMaxItemsPerBatch: z.number().int().min(1).max(5000).optional(),
  publishMaxItemsPerBatch: z.number().int().min(1).max(500).optional(),
  generateCostCapUsd: z.number().min(0).max(100000).optional(),
  circuitBreakerConsecutive: z.number().int().min(1).max(100).optional(),
  circuitBreakerRatePct: z.number().int().min(1).max(100).optional(),
  circuitBreakerMinSamples: z.number().int().min(1).max(10000).optional(),
});

function redactSettings(s: any) {
  return {
    ...s,
    llmProvider: process.env.LLM_PROVIDER ?? "mock",
    llmModel: process.env.LLM_MODEL ?? "(default)",
    // Never expose keys
    hasLlmKey: Boolean(process.env.LLM_API_KEY),
    autoPublishEnabled: false,
  };
}

export async function getSettingsHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  const s = await getSettings();
  return res.json(redactSettings(s));
}

export async function patchSettingsHandler(req: any, res: any) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  if (user.role !== "admin") return res.status(403).json({ error: "Admin role required" });
  const parsed = patchSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid body", issues: parsed.error.flatten() });
  const data = parsed.data;
  const existing = await prisma.settings.findUnique({ where: { id: "global" } });
  const saved = existing
    ? await prisma.settings.update({ where: { id: "global" }, data: data as any })
    : await prisma.settings.create({ data: { id: "global", ...DEFAULT_SETTINGS, ...(data as any) } as any });
  const s = {
    fetchMaxItemsPerBatch: saved.fetchMaxItemsPerBatch,
    generateMaxItemsPerBatch: saved.generateMaxItemsPerBatch,
    publishMaxItemsPerBatch: saved.publishMaxItemsPerBatch,
    generateCostCapUsd: Number(saved.generateCostCapUsd),
    circuitBreakerConsecutive: saved.circuitBreakerConsecutive,
    circuitBreakerRatePct: saved.circuitBreakerRatePct,
    circuitBreakerMinSamples: saved.circuitBreakerMinSamples,
  };
  return res.json(redactSettings(s));
}
