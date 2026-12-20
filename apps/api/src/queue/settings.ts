import { prisma } from "../lib/db";

export type QueueSettings = {
  fetchMaxItemsPerBatch: number;
  generateMaxItemsPerBatch: number;
  publishMaxItemsPerBatch: number;
  generateCostCapUsd: number;
  circuitBreakerConsecutive: number;
  circuitBreakerRatePct: number;
  circuitBreakerMinSamples: number;
};

export const DEFAULT_SETTINGS: QueueSettings = {
  fetchMaxItemsPerBatch: 500,
  generateMaxItemsPerBatch: 200,
  publishMaxItemsPerBatch: 50,
  generateCostCapUsd: 5,
  circuitBreakerConsecutive: 5,
  circuitBreakerRatePct: 30,
  circuitBreakerMinSamples: 10,
};

export async function getSettings(): Promise<QueueSettings> {
  const row = await prisma.settings.findUnique({ where: { id: "global" } });
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    fetchMaxItemsPerBatch: row.fetchMaxItemsPerBatch,
    generateMaxItemsPerBatch: row.generateMaxItemsPerBatch,
    publishMaxItemsPerBatch: row.publishMaxItemsPerBatch,
    generateCostCapUsd: Number(row.generateCostCapUsd),
    circuitBreakerConsecutive: row.circuitBreakerConsecutive,
    circuitBreakerRatePct: row.circuitBreakerRatePct,
    circuitBreakerMinSamples: row.circuitBreakerMinSamples,
  };
}

export function maxItemsForStep(step: "FETCH" | "GENERATE" | "PUBLISH", s: QueueSettings): number {
  if (step === "FETCH") return s.fetchMaxItemsPerBatch;
  if (step === "GENERATE") return s.generateMaxItemsPerBatch;
  return s.publishMaxItemsPerBatch;
}
