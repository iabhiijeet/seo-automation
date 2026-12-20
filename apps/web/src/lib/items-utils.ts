export const BULK_CAP = 25;

export interface ItemsUrlState {
  siteId: string;
  status: string[];
  search: string;
  sort: "updatedAt" | "title" | "id";
  order: "asc" | "desc";
  page: number;
  pageSize: number;
}

export const DEFAULT_ITEMS_STATE: ItemsUrlState = {
  siteId: "",
  status: [],
  search: "",
  sort: "updatedAt",
  order: "desc",
  page: 1,
  pageSize: 20,
};

export function parseItemsSearch(params: URLSearchParams): ItemsUrlState {
  const status = (params.get("status") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const page = Number(params.get("page") ?? "1");
  const pageSize = Number(params.get("pageSize") ?? "20");
  const sort = (params.get("sort") ?? "updatedAt") as ItemsUrlState["sort"];
  const order = (params.get("order") ?? "desc") as ItemsUrlState["order"];
  return {
    siteId: params.get("siteId") ?? "",
    status,
    search: params.get("search") ?? "",
    sort: ["updatedAt", "title", "id"].includes(sort) ? sort : "updatedAt",
    order: order === "asc" ? "asc" : "desc",
    page: Number.isFinite(page) && page > 0 ? Math.floor(page) : 1,
    pageSize: Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : 20,
  };
}

export function itemsSearchToParams(state: ItemsUrlState): URLSearchParams {
  const p = new URLSearchParams();
  if (state.siteId) p.set("siteId", state.siteId);
  if (state.status.length) p.set("status", state.status.join(","));
  if (state.search) p.set("search", state.search);
  if (state.sort !== DEFAULT_ITEMS_STATE.sort) p.set("sort", state.sort);
  if (state.order !== DEFAULT_ITEMS_STATE.order) p.set("order", state.order);
  if (state.page !== 1) p.set("page", String(state.page));
  if (state.pageSize !== DEFAULT_ITEMS_STATE.pageSize) p.set("pageSize", String(state.pageSize));
  return p;
}

export function itemsUrl(state: ItemsUrlState): string {
  const qs = itemsSearchToParams(state).toString();
  return qs ? `?${qs}` : "";
}

export function toggleId(set: Set<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function selectAllOnPage(ids: string[], current: Set<string>): Set<string> {
  const allSelected = ids.length > 0 && ids.every((id) => current.has(id));
  return allSelected ? new Set() : new Set(ids);
}

export function capBulkIds<T extends { id: string }>(ids: string[]): string[] {
  return ids.slice(0, BULK_CAP);
}

export interface BulkResult<T = unknown> {
  id: string;
  ok: boolean;
  result?: T;
  error?: string;
}

export interface BulkRunnerOptions<T> {
  onProgress?: (done: number, total: number) => void;
  shouldCancel?: () => boolean;
  onResult?: (r: BulkResult<T>) => void;
}

export async function runBulkSequential<T>(
  ids: string[],
  action: (id: string) => Promise<T>,
  opts: BulkRunnerOptions<T> = {}
): Promise<{ results: BulkResult<T>[]; cancelled: boolean }> {
  const capped = capBulkIds(ids);
  const results: BulkResult<T>[] = [];
  let cancelled = false;
  for (let i = 0; i < capped.length; i++) {
    if (opts.shouldCancel?.()) {
      cancelled = true;
      opts.onProgress?.(i, capped.length);
      break;
    }
    const id = capped[i];
    try {
      const result = await action(id);
      const r: BulkResult<T> = { id, ok: true, result };
      results.push(r);
      opts.onResult?.(r);
    } catch (err) {
      const r: BulkResult<T> = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
      results.push(r);
      opts.onResult?.(r);
    }
    opts.onProgress?.(i + 1, capped.length);
  }
  return { results, cancelled };
}
