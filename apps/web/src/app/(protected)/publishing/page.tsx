"use client";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api, type ItemPage } from "@/lib/api";
import { getCookie } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CardHeader } from "@/components/ui/card";
import { CardTitle } from "@/components/ui/card";
import { CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

const TABS: { value: string; label: string; statuses: string[] }[] = [
  { value: "approved", label: "Approved", statuses: ["APPROVED"] },
  { value: "publishing", label: "Publishing", statuses: ["PUBLISHING"] },
  { value: "published", label: "Published", statuses: ["PUBLISHED"] },
  { value: "failed", label: "Publish failed", statuses: ["FAILED"] },
];

function selectedSiteIdCookie(): string {
  if (typeof document === "undefined") return "";
  return getCookie("ssa_site") ?? "";
}

function statusBadge(status: string) {
  const variant: Record<string, "default" | "destructive" | "outline" | "secondary" | "success" | "warn" | "muted"> = {
    APPROVED: "secondary", PUBLISHING: "outline", PUBLISHED: "success", FAILED: "destructive",
  };
  return <Badge variant={variant[status] ?? "secondary"}>{status}</Badge>;
}

export default function PublishingPage() {
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const siteId = selectedSiteIdCookie();
  const [tab, setTab] = React.useState<string>("approved");
  const [page, setPage] = React.useState(1);
  const pageSize = 25;
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [logsLoading, setLogsLoading] = React.useState<Set<string>>(new Set());
  const [logsByItem, setLogsByItem] = React.useState<Record<string, any[]>>({});

  const tabDef = TABS.find((t) => t.value === tab) ?? TABS[0];
  const statuses = tabDef.statuses.join(",");

  const { data, isLoading, error, refetch } = useQuery<ItemPage>({
    queryKey: ["items", siteId, statuses, page, pageSize],
    queryFn: () =>
      api.get<ItemPage>(
        `/api/items?siteId=${encodeURIComponent(siteId)}&status=${encodeURIComponent(statuses)}&page=${page}&pageSize=${pageSize}`
      ),
    enabled: !!siteId,
    refetchInterval: () => (typeof document !== "undefined" && document.visibilityState === "visible" ? 5000 : false),
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;

  const retry = useMutation({
    mutationFn: (id: string) => api.post(`/api/items/${id}/retry`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["items", siteId] });
      refetch();
    },
    onError: (err: any) => alert(err?.safeMessage ?? "Retry failed"),
  });

  const rollback = useMutation({
    mutationFn: (id: string) => api.post(`/api/items/${id}/rollback`, { force: true }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["items", siteId] });
      refetch();
    },
    onError: (err: any) => alert(err?.safeMessage ?? "Rollback failed"),
  });

  const openLogs = async (id: string) => {
    if (expandedId === id) {
      setExpandedId(null);
      return;
    }
    if (logsByItem[id]) {
      setExpandedId(id);
      return;
    }
    setLogsLoading((prev) => new Set([...prev, id]));
    try {
      const logs = await api.get<{ publishingLogs: any[] }>(`/api/items/${id}/history`);
      setLogsByItem((prev) => ({ ...prev, [id]: logs.publishingLogs ?? [] }));
      setExpandedId(id);
    } catch (e: any) {
      alert(e?.safeMessage ?? "Failed to load log entries");
    } finally {
      setLogsLoading((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  if (isLoading) return <div className="text-muted-foreground">Loading publishing pipeline…</div>;
  if (error) return <div className="text-destructive">Failed to load pipeline.</div>;
  if (!siteId) return <div className="text-muted-foreground">Select a site from the sidebar to view the pipeline.</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Publishing</h1>
          <p className="text-muted-foreground">Publishing pipeline for site <strong>{siteId}</strong>.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/dashboard">← Back to dashboard</Link>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="grid w-full max-w-md grid-cols-4">
          {TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label} <span className="text-xs text-muted-foreground">({items.filter((i) => t.statuses.includes(i.status)).length})</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map((t) => {
          const tabItems = items.filter((i) => t.statuses.includes(i.status));
          return (
            <TabsContent key={t.value} value={t.value} className="mt-4 space-y-2">
              {tabItems.length === 0 ? (
                <div className="text-muted-foreground text-sm">No items.</div>
              ) : (
                <>
                  <div className="text-xs text-muted-foreground mb-2">
                    {tabItems.length} of {total} {t.label.toLowerCase()}
                  </div>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Title</TableHead>
                        <TableHead className="w-32">External ID</TableHead>
                        <TableHead className="w-24">Status</TableHead>
                        <TableHead className="w-32">Last processed</TableHead>
                        <TableHead className="w-16">Verified</TableHead>
                        <TableHead className="text-right w-44">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {tabItems.map((item) => (
                        <>
                          <TableRow key={`${item.id}-row`}>
                            <TableCell className="font-medium">{item.title}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{item.externalId}</TableCell>
                            <TableCell>{statusBadge(item.status)}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{item.lastProcessedAt ?? "—"}</TableCell>
                            <TableCell className="text-center text-xs">{item.status === "PUBLISHED" ? "✓" : "—"}</TableCell>
                            <TableCell className="text-right">
                              <div className="flex gap-1">
                                <Button size="sm" onClick={() => openLogs(item.id)} disabled={logsLoading.has(item.id)}>
                                  {logsLoading.has(item.id) ? "…" : "Log"}
                                </Button>
                                {item.status === "FAILED" ? (
                                  <>
                                    <Button size="sm" variant="outline" onClick={() => retry.mutate(item.id)} disabled={retry.isPending}>
                                      Retry
                                    </Button>
                                    <Link href={`/review/${item.id}`}>
                                      <Button size="sm">Open review</Button>
                                    </Link>
                                  </>
                                ) : (
                                  <>
                                    {(item.status === "PUBLISHED" || item.status === "FAILED") && (
                                      <Button size="sm" variant="destructive" onClick={() => rollback.mutate(item.id)} disabled={rollback.isPending}>
                                        Rollback
                                      </Button>
                                    )}
                                    {item.status === "APPROVED" && (
                                      <Link href={`/review/${item.id}`}>
                                        <Button size="sm">Open review</Button>
                                      </Link>
                                    )}
                                  </>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                          {expandedId === item.id && (
                            <tr key={`${item.id}-log`}>
                              <td colSpan={6} className="p-4 bg-muted/50 border">
                                <div className="text-xs font-semibold uppercase mb-2">Publishing log entries</div>
                                <div className="text-xs text-muted-foreground mb-1">Redacted request/response summary from the item history.</div>
                                <div className="space-y-1">
                                  {(logsByItem[item.id] ?? []).map((l) => (
                                    <div key={l.id} className="text-xs">
                                      <span className="text-muted-foreground">{l.createdAt}</span>{" "}
                                      <span className="font-medium">{l.action}</span>{" "}
                                      <span className="text-muted-foreground">status {l.responseStatus ?? "—"}</span>{" "}
                                      <span className={l.verified ? "text-green-600" : l.verified === false ? "text-red-600" : "text-muted-foreground"}>
                                        {l.verified ? "verified" : l.verified === false ? "failed" : "—"}
                                      </span>
                                      {l.error && <span className="text-red-600 ml-1">· {String(l.error)}</span>}
                                    </div>
                                  ))}
                                  {(logsByItem[item.id] ?? []).length === 0 && (
                                    <div className="text-xs text-muted-foreground">No log entries.</div>
                                  )}
                                </div>
                                <div className="mt-2">
                                  <Button size="sm" variant="outline" onClick={() => setExpandedId(null)}>Close</Button>
                                </div>
                              </td>
                            </tr>
                          )}
                        </>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="flex items-center justify-between">
                    <div className="text-xs text-muted-foreground">Page {page} of {totalPages}</div>
                    <div className="flex gap-2">
                      <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Prev</Button>
                      <Button size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</Button>
                    </div>
                  </div>
                </>)}
              </TabsContent>
          )
        }
      )}
      </Tabs>
    </div>
  );
}
