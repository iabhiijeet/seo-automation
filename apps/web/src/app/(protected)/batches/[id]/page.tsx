"use client";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  api, type Batch, type BatchItemPage, type BatchItemStatus,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  batchStatusVariant, formatEta, formatRate,
  canPause, canResume, canCancel, canRetryFailed,
} from "@/lib/batches-utils";
import { NoWorkerBanner } from "@/components/no-worker-banner";

const ITEM_STATUSES = ["QUEUED", "RUNNING", "DONE", "FAILED", "SKIPPED"];

export default function BatchDetailPage() {
  const pathname = usePathname();
  const id = pathname.split("/").pop() ?? "";
  const queryClient = useQueryClient();
  const [page, setPage] = React.useState(1);
  const [itemStatus, setItemStatus] = React.useState("");
  const [actionError, setActionError] = React.useState("");
  const pageSize = 50;

  const { data, isLoading, error } = useQuery({
    queryKey: ["batch", id, page, itemStatus],
    queryFn: () => api.getBatch(id, { page, pageSize, itemStatus: itemStatus || undefined }),
    enabled: !!id,
    refetchInterval: (q) => ["QUEUED", "RUNNING"].includes(q.state.data?.status ?? "") ? 4000 : false,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["batch", id] });
    queryClient.invalidateQueries({ queryKey: ["batches"] });
  };
  const action = useMutation({
    mutationFn: (kind: "pause" | "resume" | "cancel" | "retry-failed") => api.batchAction(id, kind),
    onSuccess: () => { setActionError(""); invalidate(); },
    onError: (err: any) => setActionError(err?.safeMessage ?? err?.message ?? "Action failed"),
  });

  const batch: Batch | undefined = data ? (({ items, ...rest }) => rest)(data) as Batch : undefined;
  const results: BatchItemPage | undefined = data?.items;
  const counts: Record<BatchItemStatus, number> = batch?.counts ?? { QUEUED: 0, RUNNING: 0, DONE: 0, FAILED: 0, SKIPPED: 0 };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Batch detail</h1>
          <p className="text-muted-foreground">{batch?.site?.name ?? "Loading…"} · {batch?.step ?? "—"} · <code className="text-xs">{id}</code></p>
        </div>
        <Link href="/batches" className="text-sm font-medium hover:underline">← Back to batches</Link>
      </div>

      <NoWorkerBanner />

      {isLoading && <div className="text-muted-foreground">Loading batch…</div>}
      {error && <div className="text-destructive">Failed to load batch.</div>}
      {actionError && <div role="alert" className="rounded-md bg-destructive/10 p-3 text-xs text-destructive">{actionError}</div>}

      {batch && (
        <>
          <Card>
            <CardHeader><CardTitle className="text-base">Progress</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <Badge variant={batchStatusVariant(batch.status)}>{batch.status}</Badge>
                <span>Requested: {batch.totals?.requested ?? 0}</span>
                <span>Done: {counts.DONE ?? 0}</span>
                <span>Failed: {counts.FAILED ?? 0}</span>
                <span>Skipped: {counts.SKIPPED ?? 0}</span>
                <span>Queued: {counts.QUEUED ?? 0}</span>
                <span>Running: {counts.RUNNING ?? 0}</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded bg-muted">
                <div className="h-full bg-primary transition-all" style={{
                  width: `${batch.progress?.total ? Math.round((batch.progress.done / batch.progress.total) * 100) : 0}%`,
                }} />
              </div>
              <div className="text-xs text-muted-foreground">
                Rate: {formatRate(batch.progress?.ratePerMin ?? 0)} · ETA: {formatEta(batch.progress?.etaSeconds ?? null)}
                {batch.stopReason ? ` · Stopped: ${batch.stopReason}` : ""}
              </div>
              <div className="flex flex-wrap gap-2">
                {canPause(batch.status) && <Button size="sm" variant="outline" onClick={() => action.mutate("pause")} disabled={action.isPending}>Pause</Button>}
                {canResume(batch.status) && <Button size="sm" variant="outline" onClick={() => action.mutate("resume")} disabled={action.isPending}>Resume</Button>}
                {canCancel(batch.status) && <Button size="sm" variant="destructive" onClick={() => action.mutate("cancel")} disabled={action.isPending}>Cancel</Button>}
                {canRetryFailed(batch.status) && <Button size="sm" variant="outline" onClick={() => action.mutate("retry-failed")} disabled={action.isPending}>Retry failed</Button>}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Item results</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="max-w-xs">
                <Select value={itemStatus} onValueChange={(v) => { setItemStatus(v); setPage(1); }}>
                  <SelectTrigger><SelectValue placeholder="All item statuses" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">All item statuses</SelectItem>
                    {ITEM_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead><TableHead>External ID</TableHead><TableHead>Status</TableHead>
                      <TableHead>Attempts</TableHead><TableHead>Error</TableHead><TableHead>Updated</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(results?.items ?? []).map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="text-xs">
                          <Link className="hover:underline" href={`/review/${row.itemId}`}>{row.item?.title ?? row.itemId.slice(0, 10)}</Link>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{row.item?.externalId ?? "—"}</TableCell>
                        <TableCell><Badge variant={batchStatusVariant(row.status)}>{row.status}</Badge></TableCell>
                        <TableCell className="text-xs">{row.attempts}</TableCell>
                        <TableCell className="text-xs text-destructive max-w-xs truncate">{row.error ?? "—"}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{new Date(row.updatedAt).toLocaleString()}</TableCell>
                      </TableRow>
                    ))}
                    {results?.items.length === 0 && (
                      <TableRow><td colSpan={6} className="text-center text-muted-foreground py-4">No items match this filter.</td></TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">Page {results?.page ?? 1} of {results?.totalPages ?? 1}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</Button>
                  <Button size="sm" variant="outline" onClick={() => setPage((p) => p + 1)} disabled={page >= (results?.totalPages ?? 1)}>Next</Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
