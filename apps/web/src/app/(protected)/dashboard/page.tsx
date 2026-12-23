"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { api, type Stats, type Projection } from "@/lib/api";
import { projectionCardView } from "@/lib/projection-utils";
import { Card } from "@/components/ui/card";
import { CardHeader } from "@/components/ui/card";
import { CardTitle } from "@/components/ui/card";
import { CardContent } from "@/components/ui/card";
import { CardDescription, CardFooter } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const ITEM_STATUSES: { key: string; label: string }[] = [
  { key: "PENDING", label: "Pending" },
  { key: "FETCHING", label: "Fetching" },
  { key: "GENERATING", label: "Generating" },
  { key: "VALIDATING", label: "Validating" },
  { key: "AWAITING_APPROVAL", label: "Awaiting Approval" },
  { key: "APPROVED", label: "Approved" },
  { key: "PUBLISHING", label: "Publishing" },
  { key: "PUBLISHED", label: "Published" },
  { key: "FAILED", label: "Failed" },
];

const _STATUS_VARIANT: Record<string, string> = {
  PENDING: "muted",
  FETCHING: "outline",
  GENERATING: "outline",
  VALIDATING: "outline",
  AWAITING_APPROVAL: "warn",
  APPROVED: "secondary",
  PUBLISHING: "outline",
  PUBLISHED: "success",
  FAILED: "destructive",
};

export default function DashboardPage() {
  let siteId = "";
  if (typeof document !== "undefined") {
    const m = document.cookie.match(/(?:^|; )ssa_site=([^;]*)/);
    if (m) siteId = m[1];
  }
  const { data: stats, isLoading, error } = useQuery<Stats>({
    queryKey: ["stats", siteId],
    queryFn: () => api.get<Stats>(`/api/stats?siteId=${encodeURIComponent(siteId)}`),
    enabled: !!siteId
  });
  const { data: projection } = useQuery<Projection>({
    queryKey: ["projection", siteId],
    queryFn: () => api.get<Projection>(`/api/sites/${encodeURIComponent(siteId)}/projection`),
    enabled: !!siteId,
    retry: false
  });

  if (isLoading) return <div className="text-muted-foreground">Loading dashboard…</div>;
  if (error) return <div className="text-destructive">Failed to load dashboard stats. Please try again.</div>;
  if (!stats) return <div className="text-muted-foreground">Select a site to view its dashboard.</div>;

  const counts = stats.counts;
  const total = stats.totals.items;
  const percent = stats.progress.percent;
  const projectionView = projectionCardView(projection);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <p className="text-muted-foreground">Overview for site <strong>{siteId}</strong>.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Total items</CardTitle>
          </CardHeader>
          <CardContent className="text-3xl font-semibold">{total}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Needs approval</CardTitle>
          </CardHeader>
          <CardContent className="text-3xl font-semibold">{counts.AWAITING_APPROVAL}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Published</CardTitle>
          </CardHeader>
          <CardContent className="text-3xl font-success">{counts.PUBLISHED}</CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Progress</CardTitle>
          <CardDescription>
            Items approved or beyond as a share of all items ({stats.progress.approvedOrBeyond} of {total}).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-baseline gap-2">
            <span className="text-lg font-semibold">{percent}%</span>
            <span className="text-sm text-muted-foreground">complete</span>
          </div>
          <div className="w-full bg-muted rounded-full h-4">
            <div className="h-4 rounded-full bg-primary" style={{ width: `${percent}%` }} />
          </div>
        </CardContent>
        <CardFooter className="flex items-center justify-between space-x-0">
          <Link href="/items" className="text-sm font-medium hover:underline">
            View all items
          </Link>
        </CardFooter>
      </Card>

      <Card data-testid="projection-card">
        <CardHeader>
          <CardTitle>{projectionView.heading}</CardTitle>
          <CardDescription>
            Estimated generation cost and time for remaining PENDING items, based on the site&apos;s
            concurrency and rate limit.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div>Remaining items: <strong>{projectionView.remainingItems}</strong></div>
          <div>Estimated cost range: <strong>{projectionView.costRange ?? "—"}</strong></div>
          <div>Estimated time: <strong>{projectionView.timeEstimate ?? "—"}</strong></div>
          <div className="text-muted-foreground">Samples used: {projectionView.samplesUsed}</div>
          {projectionView.warning && (
            <div data-testid="projection-warning" className="text-destructive font-medium">
              {projectionView.warning}
            </div>
          )}
          {projection?.estimate && (
            <div className="text-muted-foreground text-xs">
              Assumptions: concurrency {projection.assumptions.concurrency}, rate limit{" "}
              {projection.assumptions.rateLimitPerMin}/min, p50–p90 range;{" "}
              {projection.assumptions.priceTable}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Items by status</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Count</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ITEM_STATUSES.map((s) => (
                <TableRow key={s.key}>
                  <TableCell className="font-medium">{s.label}</TableCell>
                  <TableCell className="text-right font-medium">{counts[s.key] ?? 0}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
