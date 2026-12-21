"use client";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { api, type Item, type ItemPage } from "@/lib/api";
import { getCookie } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { toggleId, selectAllOnPage } from "@/lib/items-utils";
import { BulkBatchPanel } from "@/components/bulk-batch-panel";

function selectedSiteIdCookie(): string {
  if (typeof document === "undefined") return "";
  return getCookie("ssa_site") ?? "";
}

export default function FailedPage() {
  const queryClient = useQueryClient();
  const siteId = selectedSiteIdCookie();
  const [page, setPage] = React.useState(1);
  const pageSize = 25;
  const [selection, setSelection] = React.useState<Set<string>>(new Set());

  const { data, isLoading, error, refetch } = useQuery<ItemPage>({
    queryKey: ["failed", siteId, page, pageSize],
    queryFn: () =>
      api.get<ItemPage>(
        `/api/items?siteId=${encodeURIComponent(siteId)}&status=FAILED&page=${page}&pageSize=${pageSize}`
      ),
    enabled: !!siteId,
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;

  const retry = useMutation({
    mutationFn: (id: string) => api.post(`/api/items/${id}/retry`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["failed", siteId] });
      refetch();
    },
    onError: (err: any) => alert(err?.safeMessage ?? "Retry failed"),
  });

  const allSelected = items.length > 0 && items.every((i) => selection.has(i.id));
  const isSelected = (id: string) => selection.has(id);

  if (isLoading) return <div className="text-muted-foreground">Loading failed items…</div>;
  if (error) return <div className="text-destructive">Failed to load failed items.</div>;
  if (!siteId) return <div className="text-muted-foreground">Select a site from the sidebar to view failed items.</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Publish failed</h1>
          <p className="text-muted-foreground">Items that failed to publish for site <strong>{siteId}</strong>. Retry or open review.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/publishing">← Back to publishing</Link>
        </div>
      </div>

      {selection.size > 0 && (
        <div className="rounded-md border p-3">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs font-medium">{selection.size} selected</span>
            <Button size="sm" onClick={() => setSelection(selectAllOnPage(items.map((i) => i.id), selection))}>
              {allSelected ? "Clear page selection" : `Select all ${items.length} on page`}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setSelection(new Set())}>Clear all</Button>
          </div>
          <BulkBatchPanel
            siteId={siteId}
            ids={Array.from(selection)}
            steps={["FETCH", "GENERATE"]}
            label="Queue batch"
            onCreated={() => setSelection(new Set())}
          />
        </div>
      )}

      <div className="rounded-md border">
        <div className="overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10"><input type="checkbox" checked={allSelected} onChange={() => setSelection(selectAllOnPage(items.map((i) => i.id), selection))} /></TableHead>
                <TableHead>Title</TableHead>
                <TableHead className="w-32">External ID</TableHead>
                <TableHead className="w-32">Last error</TableHead>
                <TableHead className="w-32">Last processed</TableHead>
                <TableHead className="text-right w-44">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="text-center"><input type="checkbox" checked={isSelected(item.id)} onChange={() => setSelection(toggleId(selection, item.id))} /></TableCell>
                  <TableCell className="font-medium">{item.title}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{item.externalId}</TableCell>
                  <TableCell className="text-xs text-muted-foreground truncate max-w-xs">{item.lastError ?? "—"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{item.lastProcessedAt ?? "—"}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" onClick={() => retry.mutate(item.id)} disabled={retry.isPending}>
                        Retry
                      </Button>
                      <Link href={`/review/${item.id}`}>
                        <Button size="sm">Open review</Button>
                      </Link>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {items.length === 0 && (
                <tr>
                  <td className="text-muted-foreground text-center py-4" colSpan={6}>No failed items.</td>
                </tr>
              )}
            </TableBody>
          </Table>
        </div>
        <div className="flex items-center justify-between p-3 border-t bg-muted/50">
          <div className="text-xs text-muted-foreground">Page {page} of {totalPages}</div>
          <div className="flex gap-2">
            <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Prev</Button>
            <Button size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
