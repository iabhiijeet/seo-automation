import type { Capabilities } from "@siteseo/shared";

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
