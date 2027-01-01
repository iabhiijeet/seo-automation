/**
 * Cost and time statistics + PENDING-item projections (Prompt #25).
 *
 * Samples are drawn from GeneratedContent (per-site, via Item.siteId) and from
 * successful LlmCall records logged by the resilience wrapper. All queries are
 * bounded (take <= MAX_SAMPLE_ROWS); we never load whole catalogs into memory.
 *
 * To update prices, edit api/src/ai/cost.ts COST_TABLE. See docs/API.md.
 */
import { prisma } from "../lib/db";
import { estimateCost, hasPriceTier } from "../ai/cost";

export const MIN_PROJECTION_SAMPLES = 5;
const MAX_SAMPLE_ROWS = 1000;
const FLOOR_SECONDS_PER_ITEM = 0.001;

export interface Summary {
  avg: number | null;
  p50: number | null;
  p90: number | null;
}

export interface ModelStats {
  provider: string;
  model: string;
  samples: number;
  priceKnown: boolean;
  inputTokens: Summary;
  outputTokens: Summary;
  costUsd: Summary;
  seconds: Summary;
}

export interface GenerationStats {
  siteId: string | null;
  samples: number;
  models: ModelStats[];
  combined: ModelStats | null;
}

export interface Sample {
  siteId: string | null;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  seconds: number;
}

export interface ProjectionEstimate {
  costUsd: { low: number; expected: number; high: number };
  seconds: { low: number; expected: number; high: number };
  effectiveRatePerSec: number;
  perItem: {
    costUsd: { p50: number; avg: number; p90: number };
    seconds: { p50: number; avg: number; p90: number };
  };
}

export interface Projection {
  siteId: string;
  status: "ok" | "insufficient_data" | "cost_unknown";
  remainingItems: number;
  samplesUsed: number;
  samplesNeeded: number;
  insufficientData: boolean;
  isMock: boolean;
  mockWarning: string | null;
  message: string | null;
  assumptions: {
    provider: string;
    model: string;
    concurrency: number;
    rateLimitPerMin: number;
    priceTable: string;
    percentileMethod: string;
    costBasis: string;
    timeBasis: string;
    rangeBasis: string;
    remainingStatus: string;
  };
  estimate: ProjectionEstimate | null;
}

function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** Linear-interpolation percentile over a numeric series; null for empty input. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const clamped = Math.max(0, Math.min(100, p));
  if (sorted.length === 1) return sorted[0];
  const rank = (clamped / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

export function summarize(values: readonly number[]): Summary {
  if (values.length === 0) return { avg: null, p50: null, p90: null };
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  return {
    avg: round(avg, 6),
    p50: round(percentile(values, 50) ?? 0, 6),
    p90: round(percentile(values, 90) ?? 0, 6),
  };
}

function makeSample(input: {
  siteId: string | null;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  seconds: number;
}): Sample {
  const priceKnown = hasPriceTier(input.provider, input.model);
  return {
    ...input,
    costUsd: priceKnown
      ? estimateCost(input.provider, input.model, input.inputTokens, input.outputTokens)
      : null,
    seconds: Math.max(0, round(input.seconds, 6)),
  };
}

function groupsFromSamples(samples: readonly Sample[]): ModelStats[] {
  const byKey = new Map<string, Sample[]>();
  for (const s of samples) {
    const key = `${s.provider}\u0000${s.model}`;
    const list = byKey.get(key) ?? [];
    list.push(s);
    byKey.set(key, list);
  }
  return [...byKey.entries()]
    .map(([, list]) => {
      const priced = list.filter((s) => s.costUsd !== null).map((s) => s.costUsd as number);
      return {
        provider: list[0].provider,
        model: list[0].model,
        samples: list.length,
        priceKnown: priced.length > 0,
        inputTokens: summarize(list.map((s) => s.inputTokens)),
        outputTokens: summarize(list.map((s) => s.outputTokens)),
        costUsd: summarize(priced),
        seconds: summarize(list.map((s) => s.seconds)),
      };
    })
    .sort((a, b) => b.samples - a.samples || a.model.localeCompare(b.model));
}

function combinedFromSamples(samples: readonly Sample[]): ModelStats | null {
  if (samples.length === 0) return null;
  const priced = samples.filter((s) => s.costUsd !== null).map((s) => s.costUsd as number);
  return {
    provider: "*",
    model: "*",
    samples: samples.length,
    priceKnown: priced.length > 0,
    inputTokens: summarize(samples.map((s) => s.inputTokens)),
    outputTokens: summarize(samples.map((s) => s.outputTokens)),
    costUsd: summarize(priced),
    seconds: summarize(samples.map((s) => s.seconds)),
  };
}

async function collectSamples(siteId?: string): Promise<Sample[]> {
  const samples: Sample[] = [];

  // 1. GeneratedContent rows (bounded, newest first). Site attribution via Item.
  // Failed validation attempts (INVALID) are excluded so spend on failed repairs does not skew success averages.
  const generated = await prisma.generatedContent.findMany({
    where: {
      ...(siteId ? { item: { siteId } } : {}),
      status: { not: "INVALID" },
      tokensIn: { not: null },
      tokensOut: { not: null },
    },
    orderBy: { createdAt: "desc" },
    take: MAX_SAMPLE_ROWS,
    select: {
      provider: true,
      model: true,
      tokensIn: true,
      tokensOut: true,
      createdAt: true,
      updatedAt: true,
      item: { select: { siteId: true } },
    },
  });
  for (const row of generated) {
    samples.push(
      makeSample({
        siteId: row.item.siteId,
        provider: row.provider,
        model: row.model,
        inputTokens: row.tokensIn ?? 0,
        outputTokens: row.tokensOut ?? 0,
        seconds: (row.updatedAt.getTime() - row.createdAt.getTime()) / 1000,
      })
    );
  }

  // 2. Successful LlmCall records (bounded). Generation calls carry
  //    purpose "ai:generate:item=<itemId>", which lets us attribute to a site.
  const calls = await prisma.llmCall.findMany({
    where: { success: true, latencyMs: { gt: 0 } },
    orderBy: { createdAt: "desc" },
    take: MAX_SAMPLE_ROWS,
    select: {
      provider: true,
      model: true,
      purpose: true,
      inputTokens: true,
      outputTokens: true,
      latencyMs: true,
    },
  });

  const itemIds = new Set<string>();
  for (const c of calls) {
    const m = /^ai:generate:item=(.+)$/.exec(c.purpose);
    if (m) itemIds.add(m[1]);
  }
  const siteByItem = new Map<string, string>();
  const ids = [...itemIds].slice(0, MAX_SAMPLE_ROWS);
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await prisma.item.findMany({
      where: { id: { in: ids.slice(i, i + 500) } },
      select: { id: true, siteId: true },
    });
    for (const r of rows) siteByItem.set(r.id, r.siteId);
  }

  for (const c of calls) {
    const m = /^ai:generate:item=(.+)$/.exec(c.purpose);
    const callSiteId = m ? siteByItem.get(m[1]) ?? null : null;
    if (siteId && callSiteId !== siteId) continue; // never mix other sites into a per-site projection
    samples.push(
      makeSample({
        siteId: callSiteId,
        provider: c.provider,
        model: c.model,
        inputTokens: c.inputTokens,
        outputTokens: c.outputTokens,
        seconds: c.latencyMs / 1000,
      })
    );
  }

  return samples;
}

/** Per-site (or global) per-model averages and p50/p90 for tokens, cost and seconds. */
export async function getGenerationStats(siteId?: string): Promise<GenerationStats> {
  const samples = await collectSamples(siteId);
  return {
    siteId: siteId ?? null,
    samples: samples.length,
    models: groupsFromSamples(samples),
    combined: combinedFromSamples(samples),
  };
}

/** Projection for items still PENDING at a site's concurrency and rate limit. */
export async function getProjection(siteId: string): Promise<Projection | null> {
  const site = await prisma.site.findFirst({
    where: { id: siteId },
    select: { id: true, concurrency: true, rateLimitPerMin: true },
  });
  if (!site) return null;

  const [remainingItems, stats] = await Promise.all([
    prisma.item.count({ where: { siteId, status: "PENDING" } }),
    getGenerationStats(siteId),
  ]);

  const provider = (process.env.LLM_PROVIDER ?? "mock").toLowerCase();
  const model = process.env.LLM_MODEL ?? "mock-model";
  const matching = stats.models.find((m) => m.provider === provider && m.model === model) ?? null;
  const samplesUsed = matching?.samples ?? 0;
  const samplesNeeded = Math.max(0, MIN_PROJECTION_SAMPLES - samplesUsed);
  const isMock = provider === "mock" || matching?.provider === "mock";
  const mockWarning = isMock ? "mock data, not real" : null;

  const assumptions: Projection["assumptions"] = {
    provider,
    model,
    concurrency: site.concurrency,
    rateLimitPerMin: site.rateLimitPerMin,
    priceTable: "api/src/ai/cost.ts (USD per 1K tokens; see docs/API.md to update)",
    percentileMethod: "linear interpolation over observed per-generation samples",
    costBasis: "estimateCost(provider, model, inputTokens, outputTokens) from the price table",
    timeBasis:
      "remainingItems / min(concurrency / secondsPerGeneration, rateLimitPerMin / 60), with secondsPerGeneration floored at 0.001s",
    rangeBasis: "low = p50 per item, expected = average per item, high = p90 per item",
    remainingStatus: "PENDING",
  };

  const base = {
    siteId,
    remainingItems,
    samplesUsed,
    samplesNeeded,
    isMock,
    mockWarning,
    assumptions,
  };

  if (samplesUsed < MIN_PROJECTION_SAMPLES) {
    return {
      ...base,
      status: "insufficient_data",
      insufficientData: true,
      estimate: null,
      message: `insufficient data: at least ${MIN_PROJECTION_SAMPLES} generation samples are needed for ${provider}/${model}; ${samplesNeeded} more needed.`,
    };
  }

  if (!matching || !matching.priceKnown || matching.costUsd.p50 === null || matching.costUsd.avg === null || matching.costUsd.p90 === null) {
    return {
      ...base,
      status: "cost_unknown",
      insufficientData: false,
      estimate: null,
      message: `cost unknown: no price table entry for ${provider}/${model}; update api/src/ai/cost.ts.`,
    };
  }

  const costP50 = matching.costUsd.p50;
  const costAvg = matching.costUsd.avg;
  const costP90 = matching.costUsd.p90;
  const secP50 = Math.max(matching.seconds.p50 ?? FLOOR_SECONDS_PER_ITEM, FLOOR_SECONDS_PER_ITEM);
  const secAvg = Math.max(matching.seconds.avg ?? FLOOR_SECONDS_PER_ITEM, FLOOR_SECONDS_PER_ITEM);
  const secP90 = Math.max(matching.seconds.p90 ?? FLOOR_SECONDS_PER_ITEM, FLOOR_SECONDS_PER_ITEM);

  const throughput = (secondsPerItem: number) =>
    Math.min(site.concurrency / secondsPerItem, site.rateLimitPerMin / 60);
  const totalSeconds = (secondsPerItem: number) =>
    remainingItems === 0 ? 0 : round(remainingItems / throughput(secondsPerItem), 2);

  return {
    ...base,
    status: "ok",
    insufficientData: false,
    message: mockWarning,
    estimate: {
      costUsd: {
        low: round(remainingItems * costP50, 6),
        expected: round(remainingItems * costAvg, 6),
        high: round(remainingItems * costP90, 6),
      },
      seconds: {
        low: totalSeconds(secP50),
        expected: totalSeconds(secAvg),
        high: totalSeconds(secP90),
      },
      effectiveRatePerSec: round(throughput(secAvg), 4),
      perItem: {
        costUsd: { p50: costP50, avg: costAvg, p90: costP90 },
        seconds: { p50: secP50, avg: secAvg, p90: secP90 },
      },
    },
  };
}
