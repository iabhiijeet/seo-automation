"use client";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api, type Item, type ItemPage } from "@/lib/api";
import { getCookie } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { CardFooter } from "@/components/ui/card";
import { CardHeader } from "@/components/ui/card";
import { CardTitle } from "@/components/ui/card";
import { CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  parseItemsSearch, itemsSearchToParams, itemsUrl,
  toggleId, selectAllOnPage, capBulkIds, runBulkSequential,
  BULK_CAP, DEFAULT_ITEMS_STATE, type ItemsUrlState, type BulkResult,
} from "@/lib/items-utils";

const ITEM_STATUSES = ["PENDING", "FETCHING", "GENERATING", "VALIDATING", "AWAITING_APPROVAL", "APPROVED", "PUBLISHING", "PUBLISHED", "FAILED"] as const;

function selectedSiteIdCookie(): string {
  if (typeof document === "undefined") return "";
  return getCookie("ssa_site") ?? "";
}

function statusBadge(status: string) {
  const variant: Record<string, "default" | "destructive" | "outline" | "secondary" | "success" | "warn" | "muted"> = {
    PENDING: "muted", FETCHING: "outline", GENERATING: "outline", VALIDATING: "outline",
    AWAITING_APPROVAL: "warn", APPROVED: "secondary", PUBLISHING: "outline",
    PUBLISHED: "success", FAILED: "destructive",
  };
  return <Badge variant={variant[status] ?? "secondary"}>{status}</Badge>;
}

function useUrlItemsState(initial: ItemsUrlState): [ItemsUrlState, (next: Partial<ItemsUrlState>) => void] {
  const [state, setState] = React.useState<ItemsUrlState>(initial);
  const pathname = usePathname();

  React.useEffect(() => {
    const p = parseItemsSearch(new URLSearchParams(window.location.search));
    const next = { ...initial, ...p, siteId: p.siteId || initial.siteId };
    if (next.siteId) setState(next);
  }, [initial.siteId]);

  const update = React.useCallback((next: Partial<ItemsUrlState>) => {
    const merged = { ...state, ...next };
    const newSearch = itemsSearchToParams(merged).toString();
    const newUrl = newSearch ? `${pathname}?${newSearch}` : pathname;
    if (window.location.search !== newSearch) window.history.replaceState(null, "", newUrl);
    setState(merged);
  }, [state, pathname]);

  return [state, update];
}

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = React.useState<T>(value);
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export default function ItemsPage() {
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [urlState, setUrlState] = useUrlItemsState({ ...DEFAULT_ITEMS_STATE, siteId: selectedSiteIdCookie() });
  const [selection, setSelection] = React.useState<Set<string>>(new Set());
  const [bulkRunning, setBulkRunning] = React.useState(false);
  const [bulkResults, setBulkResults] = React.useState<BulkResult[]>([]);
  const [bulkCancelled, setBulkCancelled] = React.useState(false);
  const [bulkProgress, setBulkProgress] = React.useState({ done: 0, total: 0 });
  const [bulkCancel, setBulkCancel] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);
  const [importKind, setImportKind] = React.useState<"csv" | "generic">("csv");
  const [importFile, setImportFile] = React.useState<File | null>(null);
  const [importText, setImportText] = React.useState("");
  const [importMapping, setImportMapping] = React.useState<Record<string, string>>({});
  const [importResult, setImportResult] = React.useState<{ imported: number; duplicate: number; unresolved: number; total: number; linksStored?: number; unresolvedRows: any[] } | null>(null);
  const [importError, setImportError] = React.useState("");

  const searchDebounced = useDebouncedValue(urlState.search, 300);

  const { data, isLoading, error } = useQuery<ItemPage>({
    queryKey: ["items", urlState],
    queryFn: () =>
      api.get<ItemPage>(
        `/api/items?${itemsSearchToParams({ ...urlState, search: searchDebounced }).toString()}`
      ),
    enabled: !!urlState.siteId,
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;

  const generate = useMutation({
    mutationFn: (id: string) => api.post(`/api/items/${id}/generate`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["items", urlState] }),
    onError: (err: any) => alert(err?.safeMessage ?? "Generate failed"),
  });

  const fetchSnapshot = useMutation({
    mutationFn: (id: string) => api.post(`/api/items/${id}/fetch`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["items", urlState] }),
    onError: (err: any) => alert(err?.safeMessage ?? "Snapshot fetch failed"),
  });

  const runBulk = async (kind: "generate" | "fetch") => {
    const ids = Array.from(selection);
    if (!ids.length) return alert("Select at least one item.");
    if (ids.length > BULK_CAP) return alert(`Max ${BULK_CAP} items per bulk action. Select fewer items.`);
    setBulkRunning(true);
    setBulkResults([]);
    setBulkCancelled(false);
    setBulkProgress({ done: 0, total: ids.length });
    setBulkCancel(false);
    try {
      const action = kind === "generate"
        ? (id: string) => generate.mutateAsync(id)
        : (id: string) => fetchSnapshot.mutateAsync(id);
      const { results, cancelled } = await runBulkSequential(ids, action, {
        shouldCancel: () => bulkCancel,
        onProgress: (done, total) => setBulkProgress({ done, total }),
        onResult: (r) => setBulkResults((prev) => [...prev, r]),
      });
      setBulkCancelled(cancelled);
    } finally {
      setBulkRunning(false);
    }
  };

  const allSelected = items.length > 0 && items.every((i) => selection.has(i.id));
  const isSelected = (id: string) => selection.has(id);

  if (isLoading) return <div className="text-muted-foreground">Loading items…</div>;
  if (error) return <div className="text-destructive">Failed to load items.</div>;
  if (!urlState.siteId) return <div className="text-muted-foreground">Select a site from the sidebar to view items.</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Items</h1>
          <p className="text-muted-foreground">Imported items for site <strong>{urlState.siteId}</strong>.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/dashboard">← Back to dashboard</Link>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Filter</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div className="md:col-span-2">
            <Label htmlFor="f-search">Search</Label>
            <Input id="f-search" value={urlState.search}
              onChange={(e) => setUrlState({ search: e.target.value })}
              placeholder="Title, external ID, or slug" />
          </div>
          <div>
            <Label htmlFor="f-status">Status</Label>
            <Select value={urlState.status.join(",")} onValueChange={(v) => setUrlState({ status: v ? v.split(",") : [] })}>
              <SelectTrigger>
                <SelectValue placeholder="All statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem key="all" value="">All</SelectItem>
                {ITEM_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end gap-1">
            <Label className="text-xs">Sort</Label>
            <Select value={urlState.sort} onValueChange={(v) => setUrlState({ sort: v as ItemsUrlState["sort"] })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {[["updatedAt","Updated"],["title","Title"],["id","ID"]].map(([v,l]) => (
                  <SelectItem key={v} value={v}>{l}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={urlState.order} onValueChange={(v) => setUrlState({ order: v as ItemsUrlState["order"] })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem key="asc" value="asc">Asc</SelectItem>
                <SelectItem key="desc" value="desc">Desc</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {selection.size > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Selection ({selection.size})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={() => setSelection(selectAllOnPage(items.map((i) => i.id), selection))}>
                {allSelected ? "Clear page selection" : `Select all ${items.length} on page`}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setSelection(new Set())}>Clear all</Button>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => runBulk("generate")} disabled={bulkRunning}>
                Generate selected
              </Button>
              <Button size="sm" variant="outline" onClick={() => runBulk("fetch")} disabled={bulkRunning}>
                Fetch snapshot selected
              </Button>
              {bulkRunning && (
                <div className="flex items-center gap-2 ml-auto">
                  <span className="text-xs text-muted-foreground">{bulkProgress.done}/{bulkProgress.total}</span>
                  <Button size="sm" variant="outline" onClick={() => setBulkCancel(true)}>Cancel</Button>
                </div>
              )}
            </div>
            {bulkResults.length > 0 && (
              <div className="space-y-1 text-xs">
                <div className="font-medium mb-1">Results</div>
                {bulkResults.map((r) => (
                  <div key={r.id} className={`flex justify-between p-1 border rounded ${r.ok ? "bg-green/10" : "bg-red/10"}`}>
                    <span className={r.ok ? "text-green-700" : "text-red-700"}>{r.ok ? "✓" : "✗"}</span>
                    <span>{r.id}</span>
                    {!r.ok && <span className="text-red-500">{r.error}</span>}
                  </div>
                ))}
                {bulkCancelled && <div className="text-amber-600 mt-1">Bulk action cancelled.</div>}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Items ({total})</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10"><input type="checkbox" checked={allSelected} onChange={() => setSelection(selectAllOnPage(items.map((i) => i.id), selection))} /></TableHead>
                  <TableHead>Title</TableHead>
                  <TableHead className="w-32">External ID</TableHead>
                  <TableHead className="w-32">Slug</TableHead>
                  <TableHead className="w-20">Type</TableHead>
                  <TableHead className="w-24">Status</TableHead>
                  <TableHead className="w-32">Last processed</TableHead>
                  <TableHead className="text-right w-28">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="text-center"><input type="checkbox" checked={isSelected(item.id)} onChange={() => setSelection(toggleId(selection, item.id))} /></TableCell>
                    <TableCell className="font-medium">{item.title}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{item.externalId}</TableCell>
                    <TableCell className="text-xs text-muted-foreground truncate">{item.slug ?? "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground uppercase">{item.contentType}</TableCell>
                    <TableCell>{statusBadge(item.status)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{item.lastProcessedAt ?? "—"}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" onClick={() => generate.mutate(item.id)} disabled={generate.isPending}>Generate</Button>
                        <Button size="sm" variant="outline" onClick={() => fetchSnapshot.mutate(item.id)} disabled={fetchSnapshot.isPending}>Fetch</Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {items.length === 0 && (
                  <TableRow>
                    <TableCell className="text-muted-foreground text-center py-4">No items found.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
        <CardFooter className="flex items-center justify-between">
          <div className="text-xs text-muted-foreground">Page {urlState.page} of {totalPages}</div>
          <div className="flex gap-2">
            <Button size="sm" disabled={urlState.page <= 1 || bulkRunning} onClick={() => setUrlState({ page: urlState.page - 1 })}>Prev</Button>
            <Button size="sm" disabled={urlState.page >= totalPages || bulkRunning} onClick={() => setUrlState({ page: urlState.page + 1 })}>Next</Button>
          </div>
        </CardFooter>
      </Card>

      {/* Import dialog */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setImportOpen(false)} />
          <div className="relative bg-background p-6 rounded-lg shadow-lg border max-w-2xl w-full max-h-[80vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-lg font-semibold">Import</h2>
              <Button size="sm" onClick={() => setImportOpen(false)}>Close</Button>
            </div>
            <div className="flex gap-4 mb-4 border-b pb-2">
              <Button size="sm" variant={importKind === "csv" ? "secondary" : "outline"} onClick={() => setImportKind("csv")}>CSV</Button>
              <Button size="sm" variant={importKind === "generic" ? "secondary" : "outline"} onClick={() => setImportKind("generic")}>Generic mapping</Button>
            </div>
            {importKind === "csv" && (
              <div className="space-y-3">
                <Label>CSV file</Label>
                <input type="file" accept=".csv,text/csv" onChange={(e) => setImportFile(e.target.files?.[0] ?? null)} />
                <p className="text-xs text-muted-foreground">Upload a CSV with url/slug/id columns. Files above the API size limit use the CLI instead.</p>
                <Button onClick={() => {
                  if (!importFile) return alert("Select a CSV file.");
                  const fd = new FormData();
                  fd.append("file", importFile);
                  fetch(`/api/sites/${urlState.siteId}/import/csv`, { method: "POST", body: fd, credentials: "include" })
                    .then(async (r) => {
                      const b = await r.json().catch(() => ({}));
                      if (!r.ok) { setImportError(b.error ?? `Upload failed (${r.status})`); return; }
                      setImportResult({ imported: b.imported, duplicate: b.duplicate, unresolved: b.unresolved, total: b.total, unresolvedRows: b.unresolvedRows ?? [] });
                    })
                    .catch((e) => setImportError(e.message));
                }}>Import CSV</Button>
              </div>
            )}
            {importKind === "generic" && (
              <div className="space-y-3">
                <Label>CSV/JSON content</Label>
                <textarea value={importText} onChange={(e) => setImportText(e.target.value)} className="mono text-xs h-32 w-full border rounded p-2" />
                <Label className="mt-2">Column mapping (header → field)</Label>
                <p className="text-xs text-muted-foreground">e.g. url→url, title→title, slug→slug</p>
                <textarea value={importMapping.url || ""} placeholder="url column name" onChange={(e) => setImportMapping({ ...importMapping, url: e.target.value })} className="text-xs w-full border rounded p-1" />
                <Button onClick={() => {
                  fetch(`/api/sites/${urlState.siteId}/import/generic`, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "ssa" }, body: JSON.stringify({ content: importText, mapping: importMapping }), credentials: "include" })
                    .then(async (r) => {
                      const b = await r.json().catch(() => ({}));
                      if (!r.ok) { setImportError(b.error ?? `Import failed (${r.status})`); return; }
                      setImportResult({ imported: b.imported, duplicate: b.duplicate, unresolved: b.unresolved, total: b.total, linksStored: b.linksStored, unresolvedRows: b.unresolvedRows ?? [] });
                    })
                    .catch((e) => setImportError(e.message));
                }}>Import</Button>
              </div>
            )}
            {importError && <div className="rounded-md bg-destructive/10 p-3 text-xs text-destructive">{importError}</div>}
            {importResult && (
              <div className="mt-4 p-3 border rounded bg-green/10">
                <div className="text-xs font-semibold mb-1">Import summary</div>
                <div className="flex gap-4 text-sm">
                  <span>Imported: {importResult.imported}</span>
                  <span>Duplicate: {importResult.duplicate}</span>
                  <span>Unresolved: {importResult.unresolved}</span>
                  <span>Total: {importResult.total}</span>
                  {importResult.linksStored !== undefined && <span>Links stored: {importResult.linksStored}</span>}
                </div>
                {importResult.unresolvedRows.length > 0 && (
                  <div className="mt-2 text-xs text-muted-foreground">
                    Unresolved rows: {importResult.unresolvedRows.map((r: any) => String(r)).join(", ")}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="fixed bottom-4 left-4 z-50">
        <Button onClick={() => setImportOpen(true)}>Import</Button>
      </div>
    </div>
  );
}
