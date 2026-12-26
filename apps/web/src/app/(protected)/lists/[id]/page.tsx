"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface ListBatchRow {
  id: string;
  number: number;
  label: string;
  size: number;
  status: string;
}

interface ListDetail {
  id: string;
  name: string;
  status: string;
  phase: string | null;
  totals: any;
  progress: {
    phase: string | null;
    counts: { entries: number; ok: number; duplicate: number; unresolved: number };
    etaSeconds: number | null;
  };
  batches: ListBatchRow[];
}

const PHASES = [
  { key: "indexing", label: "Indexing catalog" },
  { key: "matching", label: "Matching products" },
  { key: "cleaning", label: "Cleaning links" },
  { key: "planning", label: "Planning batches" },
];

export default function ListDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;

  const { data, isLoading, error } = useQuery<ListDetail>({
    queryKey: ["list", id],
    queryFn: () => api.get<ListDetail>(`/api/lists/${id}`),
    enabled: !!id,
    refetchInterval: (query) => ((query.state.data as ListDetail | undefined)?.status === "IMPORTING" ? 1500 : false),
  });

  if (isLoading) return <div className="text-muted-foreground">Loading list…</div>;
  if (error || !data) return <div className="text-destructive">Failed to load list.</div>;

  const phase = data.progress?.phase ?? data.phase ?? "";
  const totals = data.totals ?? {};
  const counts = data.progress?.counts ?? { entries: 0, ok: 0, duplicate: 0, unresolved: 0 };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{data.name}</h1>
          <p className="text-muted-foreground">Status: <Badge variant={data.status === "READY" ? "success" : data.status === "FAILED" ? "destructive" : "outline"}>{data.status}</Badge></p>
        </div>
        <div className="flex gap-2">
          <Link href="/lists">← Lists</Link>
        </div>
      </div>

      {data.status === "IMPORTING" && (
        <Card>
          <CardHeader><CardTitle>Progress</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {PHASES.map((p) => {
                const active = phase === p.key;
                return (
                  <Badge key={p.key} variant={active ? "default" : "outline"}>
                    {p.label}{active ? " …" : ""}
                  </Badge>
                );
              })}
            </div>
            <div className="text-sm text-muted-foreground">
              Rows processed: {counts.entries} · Matched: {counts.ok} · Duplicates: {counts.duplicate} · Unresolved: {counts.unresolved}
            </div>
            {data.progress?.etaSeconds != null && (
              <div className="text-xs text-muted-foreground">ETA: {data.progress.etaSeconds}s</div>
            )}
          </CardContent>
        </Card>
      )}

      {data.status === "READY" && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Card><CardHeader><CardTitle className="text-xs">Rows</CardTitle></CardHeader><CardContent className="text-xl font-semibold">{totals.rows ?? counts.entries}</CardContent></Card>
            <Card><CardHeader><CardTitle className="text-xs">Matched</CardTitle></CardHeader><CardContent className="text-xl font-semibold">{totals.ok ?? counts.ok}</CardContent></Card>
            <Card><CardHeader><CardTitle className="text-xs">Unresolved</CardTitle></CardHeader><CardContent className="text-xl font-semibold">{totals.unresolved ?? counts.unresolved}</CardContent></Card>
            <Card><CardHeader><CardTitle className="text-xs">Links kept</CardTitle></CardHeader><CardContent className="text-xl font-semibold">{totals.kept ?? 0}</CardContent></Card>
          </div>

          <Card>
            <CardHeader><CardTitle>Excluded links by reason</CardTitle></CardHeader>
            <CardContent>
              {totals.excludedByReason && Object.keys(totals.excludedByReason).length > 0 ? (
                <div className="text-sm space-y-1">
                  {Object.entries(totals.excludedByReason).map(([reason, n]) => (
                    <div key={reason}>{reason}: {String(n)}</div>
                  ))}
                </div>
              ) : (
                <div className="text-sm text-muted-foreground">No excluded links.</div>
              )}
            </CardContent>
          </Card>

          {totals.unresolvedByReason && Object.keys(totals.unresolvedByReason).length > 0 && (
            <Card>
              <CardHeader><CardTitle>Unresolved by reason</CardTitle></CardHeader>
              <CardContent>
                <div className="text-sm space-y-1">
                  {Object.entries(totals.unresolvedByReason).map(([reason, n]) => (
                    <div key={reason}>{reason}: {String(n)}</div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          <div>
            <div className="flex gap-2">
            <Button asChild variant="outline">
              <a href={`/api/lists/${data.id}/report.csv`}>Download report CSV</a>
            </Button>
            <Button asChild>
              <Link href={`/lists/${data.id}/run`}>Run batches</Link>
            </Button>
          </div>
          </div>
        </>
      )}

      {data.batches?.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Planned batches</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Label</TableHead>
                  <TableHead>Size</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.batches.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>{b.number}</TableCell>
                    <TableCell>{b.label}</TableCell>
                    <TableCell>{b.size}</TableCell>
                    <TableCell>{b.status}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
