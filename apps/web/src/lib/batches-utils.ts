import type { BatchStatus, BatchStep } from "@/lib/api";

export const BATCH_STEPS: BatchStep[] = ["FETCH", "GENERATE", "PUBLISH"];
export const BATCH_STATUSES: BatchStatus[] = [
  "QUEUED", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED", "FAILED", "STOPPED_BY_GUARD",
];

export interface BatchesUrlState {
  siteId: string;
  status: string;
  step: string;
}

export const DEFAULT_BATCHES_STATE: BatchesUrlState = { siteId: "", status: "", step: "" };

export function parseBatchesSearch(params: URLSearchParams): BatchesUrlState {
  const status = params.get("status") ?? "";
  const step = params.get("step") ?? "";
  return {
    siteId: params.get("siteId") ?? "",
    status: BATCH_STATUSES.includes(status as BatchStatus) ? status : "",
    step: BATCH_STEPS.includes(step as BatchStep) ? step : "",
  };
}

export function batchesSearchToParams(state: BatchesUrlState): URLSearchParams {
  const p = new URLSearchParams();
  if (state.siteId) p.set("siteId", state.siteId);
  if (state.status) p.set("status", state.status);
  if (state.step) p.set("step", state.step);
  return p;
}

export function batchesUrl(state: BatchesUrlState): string {
  const qs = batchesSearchToParams(state).toString();
  return qs ? `?${qs}` : "";
}

/** Parse a textarea of ids separated by commas, whitespace or newlines. */
export function parseItemIds(text: string): string[] {
  return Array.from(new Set(
    text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean)
  ));
}

/** Strict positive integer check used by the create form. */
export function parsePositiveInt(value: string): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Optional positive decimal cap; empty means "use the backend default". */
export function parseCostCap(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function formatRate(ratePerMin: number): string {
  return `${Number(ratePerMin).toFixed(1)}/min`;
}

export function formatEta(etaSeconds: number | null): string {
  if (etaSeconds == null || !Number.isFinite(etaSeconds)) return "—";
  if (etaSeconds < 60) return `~${Math.max(1, Math.round(etaSeconds))}s`;
  const minutes = Math.round(etaSeconds / 60);
  return `~${minutes}m`;
}

export type BadgeVariant = "default" | "destructive" | "outline" | "secondary" | "success" | "warn" | "muted";

export function batchStatusVariant(status: string): BadgeVariant {
  const variants: Record<string, BadgeVariant> = {
    QUEUED: "muted", RUNNING: "outline", PAUSED: "warn", COMPLETED: "success",
    CANCELLED: "secondary", FAILED: "destructive", STOPPED_BY_GUARD: "destructive",
  };
  return variants[status] ?? "secondary";
}

export function canPause(status: string): boolean {
  return !["COMPLETED", "CANCELLED", "FAILED", "STOPPED_BY_GUARD", "PAUSED"].includes(status);
}

export function canResume(status: string): boolean {
  return status === "PAUSED";
}

export function canCancel(status: string): boolean {
  return !["COMPLETED", "CANCELLED", "FAILED", "STOPPED_BY_GUARD"].includes(status);
}

export function canRetryFailed(status: string): boolean {
  return !["RUNNING", "QUEUED"].includes(status);
}
