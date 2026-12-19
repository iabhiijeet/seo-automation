"use client";

export const dynamic = "force-dynamic";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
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
  { value: "failed", label: "Failed", statuses: ["FAILED"] },
];

function selectedSiteId(searchParams: URLSearchParams): string {
  if (typeof document === "undefined") return "";
  const fromUrl = searchParams.get("siteId");
  if (fromUrl) return fromUrl;
  return getCookie("ssa_site") ?? "";
}

function statusBadge(status: string) {
  const variant: Record<string, "default" | "destructive" | "outline" | "secondary" | "success" | "warn" | "muted"> = {
    APPROVED: "secondary",
    PUBLISHING: "outline",
    PUBLISHED: "success",
    FAILED: "destructive",
  };
  return <Badge variant={variant[status] ?? "secondary"}>{status}</Badge>;
}

export default function PublishingPage() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const siteId = selectedSiteId(searchParams);
  const [tab, setTab] = React.useState<string>("approved");

  const { data, isLoading, error } = useQuery<ItemPage>({
    queryKey: ["items-all", siteId],
    queryFn: () =>
      api.get<ItemPage>(
        `/api/items?siteId=${encodeURIComponent(siteId)}&page=1&pageSize=200`
      ),
    enabled: !!siteId,
  });

  const items = data?.items ?? [];

  const rollback = useMutation({
    mutationFn: (id: string) => api.post(`/api/items/${id}/rollback`, { force: true }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["items-all", siteId] }),
    onError: (err: any) => alert(err?.safeMessage ?? "Action failed"),
  });

  const retry = useMutation({
    mutationFn: (id: string) => api.post(`/api/items/${id}/retry`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["items-all", siteId] }),
    onError: (err: any) => alert(err?.safeMessage ?? "Retry failed"),
  });

  const tabDef = TABS.find((t) => t.value === tab) ?? TABS[0];
  const tabItems = items.filter((i) => tabDef.statuses.includes(i.status));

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
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map((t) => (
          <TabsContent key={t.value} value={t.value} className="mt-4 space-y-2">
            {tabItems.length === 0 ? (
              <div className="text-muted-foreground text-sm">No items.</div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Title</TableHead>
                    <TableHead className="w-32">External ID</TableHead>
                    <TableHead className="w-24">Status</TableHead>
                    <TableHead className="w-32">Last processed</TableHead>
                    <TableHead className="text-right w-24">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tabItems.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="font-medium">{item.title}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{item.externalId}</TableCell>
                      <TableCell>{statusBadge(item.status)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {item.lastProcessedAt ?? "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex gap-1">
                          {item.status === "PUBLISHED" || item.status === "FAILED" ? (
                            <Button size="sm" variant="destructive" onClick={() => rollback.mutate(item.id)} disabled={rollback.isPending}>
                              Rollback
                            </Button>
                          ) : null}
                          {item.status === "FAILED" ? (
                            <Button size="sm" variant="outline" onClick={() => retry.mutate(item.id)} disabled={retry.isPending}>
                              Retry
                            </Button>
                          ) : null}
                          {item.status === "APPROVED" ? (
                            <Link href="/review">
                              <Button size="sm">Review</Button>
                            </Link>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
