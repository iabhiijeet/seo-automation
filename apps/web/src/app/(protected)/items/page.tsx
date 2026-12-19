"use client";

export const dynamic = "force-dynamic";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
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

const ITEM_STATUSES = ["PENDING", "FETCHING", "GENERATING", "VALIDATING", "AWAITING_APPROVAL", "APPROVED", "PUBLISHING", "PUBLISHED", "FAILED"] as const;

function selectedSiteId(searchParams: URLSearchParams): string {
  if (typeof document === "undefined") return "";
  const fromUrl = searchParams.get("siteId");
  if (fromUrl) return fromUrl;
  return getCookie("ssa_site") ?? "";
}

function statusBadge(status: string) {
  const variant: Record<string, "default" | "destructive" | "outline" | "secondary" | "success" | "warn" | "muted"> = {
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
  return <Badge variant={variant[status] ?? "secondary"}>{status}</Badge>;
}

export default function ItemsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const siteId = selectedSiteId(searchParams);

  const [statusFilter, setStatusFilter] = React.useState(searchParams.get("status") ?? "");
  const [search, setSearch] = React.useState(searchParams.get("search") ?? "");
  const [page, setPage] = React.useState(Number(searchParams.get("page")) || 1);
  const pageSize = 20;

  const { data, isLoading, error } = useQuery<ItemPage>({
    queryKey: ["items", siteId, statusFilter, search, page, pageSize],
    queryFn: () =>
      api.get<ItemPage>(
        `/api/items?siteId=${encodeURIComponent(siteId)}&status=${encodeURIComponent(statusFilter)}&search=${encodeURIComponent(search)}&page=${page}&pageSize=${pageSize}`
      ),
    enabled: !!siteId,
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;

  const generate = useMutation({
    mutationFn: (id: string) => api.post(`/api/items/${id}/generate`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["items", siteId] }),
    onError: (err: any) => alert(err?.safeMessage ?? "Generate failed"),
  });

  const setFilter = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value); else params.delete(key);
    params.set("page", "1");
    router.push(`${pathname}?${params.toString()}`);
    if (key === "status") setStatusFilter(value);
    if (key === "search") setSearch(value);
    setPage(1);
  };

  if (isLoading) return <div className="text-muted-foreground">Loading items…</div>;
  if (error) return <div className="text-destructive">Failed to load items.</div>;
  if (!siteId) return <div className="text-muted-foreground">Select a site from the sidebar to view items.</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Items</h1>
          <p className="text-muted-foreground">Imported items for site <strong>{siteId}</strong>.</p>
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
          <div>
            <Label htmlFor="status">Status</Label>
            <Select value={statusFilter} onValueChange={(v) => setFilter("status", v)}>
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
          <div className="md:col-span-3">
            <Label htmlFor="search">Search</Label>
            <Input id="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Title, external ID, or slug" />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Items ({total})</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title</TableHead>
                  <TableHead className="w-32">External ID</TableHead>
                  <TableHead className="w-20">Type</TableHead>
                  <TableHead className="w-24">Status</TableHead>
                  <TableHead className="w-32">Last processed</TableHead>
                  <TableHead className="text-right w-20">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-medium">{item.title}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{item.externalId}</TableCell>
                    <TableCell className="text-xs text-muted-foreground uppercase">{item.contentType}</TableCell>
                    <TableCell>{statusBadge(item.status)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {item.lastProcessedAt ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex gap-1">
                        <Button size="sm" onClick={() => generate.mutate(item.id)} disabled={generate.isPending}>
                          Generate
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {items.length === 0 && (
                  <TableRow>
                    <TableCell className="text-muted-foreground text-center py-4">
                      No items found.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
        {totalPages > 1 && (
          <CardFooter className="flex items-center justify-between">
            <div className="text-xs text-muted-foreground">
              Page {page} of {totalPages}
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={page <= 1 || generate.isPending} onClick={() => setPage(page - 1)}>
                Prev
              </Button>
              <Button size="sm" disabled={page >= totalPages || generate.isPending} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          </CardFooter>
        )}
      </Card>
    </div>
  );
}
