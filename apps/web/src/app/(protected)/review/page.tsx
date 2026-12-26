"use client";

import * as React from "react";
import { Suspense } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { getCookie } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { CardFooter } from "@/components/ui/card";
import { CardHeader } from "@/components/ui/card";
import { CardTitle } from "@/components/ui/card";
import { CardContent } from "@/components/ui/card";
import { CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";

function selectedSiteId(): string {
  if (typeof document === "undefined") return "";
  return getCookie("ssa_site") ?? "";
}

interface PendingContent {
  id: string;
  itemId: string;
  version: number;
  provider: string;
  model: string;
  fields: Record<string, unknown>;
  status: string;
  createdAt: string;
  item: { id: string; externalId: string; title: string; status: string };
}

function ReviewPage() {
  const _pathname = usePathname();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const siteId = searchParams?.get("siteId") || selectedSiteId();
  const listId = searchParams?.get("listId") || "";
  const listBatchNumber = searchParams?.get("listBatchNumber") || "";

  const { data: contents = [], isLoading, error } = useQuery<PendingContent[]>({
    queryKey: ["content/pending", siteId, listId, listBatchNumber],
    queryFn: () => {
      const p = new URLSearchParams();
      p.set("siteId", siteId);
      if (listId) p.set("listId", listId);
      if (listBatchNumber) p.set("listBatchNumber", listBatchNumber);
      return api.get<PendingContent[]>(`/api/content/pending?${p.toString()}`);
    },
    enabled: !!siteId,
  });

  const [editId, setEditId] = React.useState<string | null>(null);
  const [editRaw, setEditRaw] = React.useState("");

  const approve = useMutation({
    mutationFn: ({ id, acknowledge }: { id: string; acknowledge: boolean }) =>
      api.post(`/api/content/${id}/approve`, { acknowledge }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["content/pending", siteId] });
      setEditId(null);
    },
    onError: (err: any) => alert(err?.safeMessage ?? "Approve failed"),
  });

  const reject = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post(`/api/content/${id}/reject`, { reason }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["content/pending", siteId] }),
    onError: (err: any) => alert(err?.safeMessage ?? "Reject failed"),
  });

  const edit = useMutation({
    mutationFn: ({ id, fields }: { id: string; fields: Record<string, unknown> }) =>
      api.patch(`/api/content/${id}`, { fields }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["content/pending", siteId] });
      setEditId(null);
    },
    onError: (err: any) => alert(err?.safeMessage ?? "Edit failed"),
  });

  const startEdit = (c: PendingContent) => {
    setEditId(c.id);
    setEditRaw(JSON.stringify(c.fields, null, 2));
  };

  if (isLoading) return <div className="text-muted-foreground">Loading review queue…</div>;
  if (error) return <div className="text-destructive">Failed to load review queue.</div>;
  if (!siteId) return <div className="text-muted-foreground">Select a site from the sidebar to review content.</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Review</h1>
          <p className="text-muted-foreground">Generated content awaiting approval for site <strong>{siteId}</strong>.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/dashboard">← Back to dashboard</Link>
        </div>
      </div>

      {contents.length === 0 && (
        <Card>
          <CardContent className="py-8 text-center">
            <p className="text-muted-foreground">No content awaiting approval.</p>
          </CardContent>
        </Card>
      )}

      {contents.map((c) => {
        const editing = editId === c.id;
        return (
          <Card key={c.id} className="space-y-4">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <div>
                <CardTitle className="text-sm font-medium">
                  <Link href={`/review/${c.itemId}`}>{c.item.title}</Link>
                </CardTitle>
                <CardDescription className="text-xs text-muted-foreground">
                  {c.item.externalId} · v{c.version} · {c.provider}/{c.model} · {c.createdAt}
                </CardDescription>
              </div>
              <Badge variant={c.status === "VALID" ? "warn" : "secondary"}>{c.status}</Badge>
            </CardHeader>
            <CardContent>
              {editing ? (
                <div className="space-y-3">
                  <Label>Fields (JSON)</Label>
                  <textarea
                    id={`edit-fields-${c.id}`}
                    value={editRaw}
                    onChange={(e) => setEditRaw(e.target.value)}
                    className="mono text-xs h-48 w-full border rounded p-2 bg-background"
                  />
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setEditId(null)}>
                      Cancel
                    </Button>
                    <Button size="sm" onClick={() => {
                      try {
                        const parsed = JSON.parse(editRaw);
                        edit.mutate({ id: c.id, fields: parsed });
                      } catch {
                        alert("Invalid JSON");
                      }
                    }} disabled={edit.isPending}>
                      Save
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {Object.entries(c.fields).map(([k, v]) => (
                    <div key={k} className="p-3 bg-muted/50 rounded border">
                      <div className="text-xs text-muted-foreground uppercase truncate">{k}</div>
                      <div className="text-sm break-all">{String(v)}</div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
            <CardFooter className="flex flex-col sm:flex-row gap-3 justify-between">
              {editing ? null : (
                <div className="flex gap-2 flex-1">
                  <Button
                    size="sm"
                    onClick={() => approve.mutate({ id: c.id, acknowledge: true })}
                    disabled={approve.isPending}
                  >
                    Approve
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => reject.mutate({ id: c.id, reason: "" })}>
                    Reject
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => startEdit(c)}>
                    Edit
                  </Button>
                </div>
              )}
              {!editing && (
                <div className="flex items-center gap-2">
                  <Switch checked={false} onCheckedChange={() => {}} disabled />
                  <Label className="text-xs">I acknowledge this content is reviewed</Label>
                </div>
              )}
            </CardFooter>
          </Card>
        );
      })}
    </div>
  );
}

export default function ReviewPageWrapper() {
  return (
    <Suspense fallback={<div className="text-muted-foreground">Loading review queue…</div>}>
      <ReviewPage />
    </Suspense>
  );
}
