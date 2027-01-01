import type { Capabilities } from "@/lib/shared";

export class ApiError extends Error {
  readonly status: number;
  readonly safeMessage: string;
  constructor(status: number, safeMessage: string) {
    super(safeMessage);
    this.name = "ApiError";
    this.status = status;
    this.safeMessage = safeMessage;
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const isBrowser = typeof window !== "undefined" && typeof window.location !== "undefined";

let onUnauthorized: (() => void) | null = null;

/** Register a global 401 handler (e.g. redirect to /login) installed by the root layout. */
export function handleUnauthorized(fn: () => void): void {
  onUnauthorized = fn;
}

function buildHeaders(init: RequestInit, method?: Method): Headers {
  const headers = new Headers(init.headers);
  const stateChanging = method ? ["POST", "PUT", "PATCH", "DELETE"].includes(method) : false;
  if (stateChanging) headers.set("X-Requested-With", "ssa");
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  if (init.body && typeof init.body !== "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return headers;
}

async function parseJson(res: Response): Promise<unknown> {
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) return res.json();
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export async function apiRequest<T>(
  path: string,
  { method = "GET", body, ...rest }: { method?: Method; body?: unknown } & Omit<RequestInit, "body"> = {}
): Promise<T> {
  const headers = buildHeaders(rest, method);
  const init: RequestInit = { ...rest, method, headers, credentials: "include" };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, init);

  if (res.status === 401) {
    if (onUnauthorized && isBrowser) {
      try { onUnauthorized(); } catch {}
    }
    throw new ApiError(401, "Session expired — please sign in again.");
  }

  if (!res.ok) {
    const safe = `Request failed (${res.status})`;
    let message = safe;
    try {
      const parsed = await parseJson(res);
      if (parsed && typeof parsed === "object" && "error" in parsed && typeof (parsed as any).error === "string") {
        message = (parsed as any).error;
      }
    } catch {}
    throw new ApiError(res.status, message);
  }

  if (res.status === 204) return undefined as T;
  return parseJson(res) as T;
}

export const api = {
  get: <T>(path: string) => apiRequest<T>(path, { method: "GET" }),
  post: <T>(path: string, body?: unknown) => apiRequest<T>(path, { method: "POST", body }),
  put: <T>(path: string, body?: unknown) => apiRequest<T>(path, { method: "PUT", body }),
  patch: <T>(path: string, body?: unknown) => apiRequest<T>(path, { method: "PATCH", body }),
  del: <T>(path: string) => apiRequest<T>(path, { method: "DELETE" }),

  // Batches and queues (Prompt #23 backend, Prompt #24 UI).
  listBatches: (query: { siteId?: string; status?: string; step?: string; limit?: number; cursor?: string } = {}) => {
    const p = new URLSearchParams();
    if (query.siteId) p.set("siteId", query.siteId);
    if (query.status) p.set("status", query.status);
    if (query.step) p.set("step", query.step);
    if (query.limit) p.set("limit", String(query.limit));
    if (query.cursor) p.set("cursor", query.cursor);
    const qs = p.toString();
    return apiRequest<BatchList>(`/api/batches${qs ? `?${qs}` : ""}`);
  },
  getBatch: (id: string, query: { page?: number; pageSize?: number; itemStatus?: string } = {}) => {
    const p = new URLSearchParams();
    if (query.page) p.set("page", String(query.page));
    if (query.pageSize) p.set("pageSize", String(query.pageSize));
    if (query.itemStatus) p.set("itemStatus", query.itemStatus);
    const qs = p.toString();
    return apiRequest<Batch & { items: BatchItemPage }>(`/api/batches/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`);
  },
  createBatch: (body: BatchCreateInput) => apiRequest<BatchCreateResult>("/api/batches", { method: "POST", body }),
  batchAction: (id: string, action: "pause" | "resume" | "cancel" | "retry-failed") =>
    apiRequest<Batch | { retried: number; batch: Batch }>(`/api/batches/${encodeURIComponent(id)}/${action}`, { method: "POST" }),
  queueStatus: () => apiRequest<QueueStatus>("/api/queues/status"),
  getSettings: () => apiRequest<AppSettings>("/api/settings"),
  patchSettings: (body: SettingsPatch) => apiRequest<AppSettings>("/api/settings", { method: "PATCH", body }),
  listSites: () => apiRequest<{ sites: Site[] }>("/api/sites").then((r) => r.sites),
  listListBatches: (listId: string) => apiRequest<ListBatchesResponse>(`/api/lists/${encodeURIComponent(listId)}/batches`),
  confirmListBatch: (listId: string, number: number) =>
    apiRequest<{ ok: true; number: number; confirmedAt: string }>(`/api/lists/${encodeURIComponent(listId)}/batches/${number}/confirm`, { method: "POST" }),
  pauseList: (listId: string) => apiRequest<{ ok: true; paused: number }>(`/api/lists/${encodeURIComponent(listId)}/pause`, { method: "POST" }),
  me: () => apiRequest<Me>("/api/auth/me"),
};

export type { Capabilities };

export interface Site {
  id: string;
  workspaceId: string;
  name: string;
  baseUrl: string;
  platform: string;
  seoPlugin: string;
  rateLimitPerMin: number;
  concurrency: number;
  brandVoice: string | null;
  status: string;
  allowImageAltWrite: boolean;
  webhookUrl: string | null;
  credentialStatus: Record<string, boolean>;
  itemCount: number;
  itemCountByStatus: Record<string, number>;
  createdAt: string;
  updatedAt: string;
}

export interface Item {
  id: string;
  siteId: string;
  externalId: string;
  contentType: string;
  title: string;
  slug: string | null;
  url: string | null;
  imageUrl: string | null;
  status: string;
  lastError: string | null;
  lastProcessedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ItemPage {
  items: Item[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface Stats {
  siteId: string;
  totals: { items: number; generated: number; approvedOrBeyond: number; failed: number; awaitingApproval: number };
  counts: Record<string, number>;
  progress: { percent: number; approvedOrBeyond: number; total: number };
}

export interface SystemStatus {
  livePublishEnabled: boolean;
  llmProvider: string;
  hasLlmKey: boolean;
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
  assumptions: Record<string, string | number>;
  estimate: null | {
    costUsd: { low: number; expected: number; high: number };
    seconds: { low: number; expected: number; high: number };
    effectiveRatePerSec: number;
    perItem: {
      costUsd: { p50: number; avg: number; p90: number };
      seconds: { p50: number; avg: number; p90: number };
    };
  };
}

export interface GeneratedContent {
  id: string;
  itemId: string;
  version: number;
  fields: unknown;
  provider: string;
  model: string;
  status: string;
  issues: unknown;
  createdAt: string;
  item: { id: string; externalId: string; title: string; status: string };
}

export interface PublishDryRun {
  dryRun: true;
  wouldSend: Record<string, unknown>;
  diffAgainstLive: Record<string, { original: unknown; live: unknown }>;
  alreadyPublished: boolean;
  imageAltSkipped: boolean;
}

export type BatchStep = "FETCH" | "GENERATE" | "PUBLISH";
export type BatchStatus = "QUEUED" | "RUNNING" | "PAUSED" | "COMPLETED" | "CANCELLED" | "FAILED" | "STOPPED_BY_GUARD";
export type BatchItemStatus = "QUEUED" | "RUNNING" | "DONE" | "FAILED" | "SKIPPED";

export interface Batch {
  id: string;
  siteId: string;
  site: { id: string; name: string };
  step: BatchStep;
  status: BatchStatus;
  requestedBy: string | null;
  totals: Record<string, number>;
  filter: { status?: string[]; q?: string } | null;
  maxItems: number;
  costEstimate: string | null;
  costCap: string | null;
  stopReason: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  counts: Record<BatchItemStatus, number>;
  progress: { done: number; total: number; ratePerMin: number; etaSeconds: number | null };
}

export interface BatchItem {
  id: string;
  batchId: string;
  itemId: string;
  status: BatchItemStatus;
  error: string | null;
  attempts: number;
  updatedAt: string;
  item: { id: string; externalId: string; title: string; status: string };
}

export interface BatchItemPage {
  items: BatchItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface BatchList {
  items: Batch[];
  nextCursor: string | null;
}

export interface BatchCreateInput {
  siteId?: string;
  listId?: string;
  listBatchNumber?: number;
  step: BatchStep;
  itemIds?: string[];
  filter?: { status?: string[]; q?: string };
  maxItems?: number;
  costCap?: number;
  dryRun?: boolean;
}

export interface BatchDryRun {
  dryRun: true;
  step: BatchStep;
  siteId: string;
  eligible: number;
  skipped: Record<string, number>;
  costEstimate: number | null;
  costUnknown: boolean;
  maxItems: number;
}

export type BatchCreateResult = BatchDryRun | { dryRun: false; batch: Batch };

export interface QueueStatus {
  queues: Array<{ name: string; counts: Record<string, number> }>;
  workers: Array<{ workerId: string; step: string; ts: number }>;
  hasActiveWorker: boolean;
  checkedAt: string;
  error?: string;
}

export interface AppSettings {
  fetchMaxItemsPerBatch: number;
  generateMaxItemsPerBatch: number;
  publishMaxItemsPerBatch: number;
  generateCostCapUsd: number;
  circuitBreakerConsecutive: number;
  circuitBreakerRatePct: number;
  circuitBreakerMinSamples: number;
  llmProvider: string;
  llmModel: string;
  hasLlmKey: boolean;
  autoPublishEnabled: boolean;
}

export type SettingsPatch = Pick<AppSettings,
  | "fetchMaxItemsPerBatch" | "generateMaxItemsPerBatch" | "publishMaxItemsPerBatch"
  | "generateCostCapUsd" | "circuitBreakerConsecutive" | "circuitBreakerRatePct"
  | "circuitBreakerMinSamples">;

export interface Me {
  id: string;
  email: string;
  role: string;
  workspaceId: string;
}

export interface ListBatchCounts {
  fetched: number;
  generated: number;
  flaggedForReview: number;
  approved: number;
  rejected: number;
  published: number;
  failed: number;
}

export interface ListBatchGate {
  locked: boolean;
  missing: string[];
  reviewedCount: number;
  requiredReview: number;
  flaggedTotal: number;
  flaggedReviewed: number;
  failureRatePct: number;
  reviewConfirmed: boolean;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
}

export interface ListBatchStepBatch {
  id: string;
  status: BatchStatus;
  step: BatchStep;
  counts: Record<string, number>;
  createdAt: string;
}

export interface ListBatchStats {
  number: number;
  label: string;
  size: number;
  status: string;
  counts: ListBatchCounts;
  costSoFar: number | null;
  costUnknown?: boolean;
  gate: ListBatchGate;
  sample: { size: number; itemIds: string[]; flaggedItemIds: string[] };
  stepBatches: Record<string, ListBatchStepBatch>;
}

export interface ListBatchesResponse {
  batches: ListBatchStats[];
  gates: { pilotReviewPct: number; reviewPct: number; reviewMin: number; failureRatePct: number };
}
