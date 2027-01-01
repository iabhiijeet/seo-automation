"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type ListBatchesResponse, type ListBatchStats, type BatchCreateResult, type SystemStatus } from "@/lib/api";
import { getCookie } from "@/lib/session";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function selectedSiteId(): string {
  if (typeof document === "undefined") return "";
  return getCookie("ssa_site") ?? "";
}

export default function ListRunPage() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const id = params?.id ?? "";
  const queryClient = useQueryClient();

  const [siteId] = React.useState(() => search?.get("siteId") || selectedSiteId());
  const [typedCounts, setTypedCounts] = React.useState<Record<number, string>>({});
  const [dryRuns, setDryRuns] = React.useState<Record<number, any>>({});
  const [creating, setCreating] = React.useState<Record<string, boolean>>({});

  const { data: list } = useQuery({
    queryKey: ["list", id],
    queryFn: () => api.get<any>(`/api/lists/${id}`),
    enabled: !!id,
  });

  const { data: listBatches, isLoading, error, refetch } = useQuery<ListBatchesResponse>({
    queryKey: ["list-batches", id],
    queryFn: () => api.listListBatches(id),
    enabled: !!id,
    refetchInterval: 3000,
  });

  const { data: systemStatus } = useQuery<SystemStatus>({
    queryKey: ["system-status"],
    queryFn: () => api.get<SystemStatus>("/api/system/status"),
  });

  const effectiveSiteId = siteId || list?.siteId || "";

  const confirmMutation = useMutation({
    mutationFn: (n: number) => api.confirmListBatch(id, n),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list-batches", id] }),
  });

  const pauseMutation = useMutation({
    mutationFn: () => api.pauseList(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list-batches", id] }),
  });

  const dryRun = async (batch: ListBatchStats, step: "FETCH" | "GENERATE") => {
    try {
      const res = await api.createBatch({
        listId: id,
        listBatchNumber: batch.number,
        step,
        dryRun: true,
        siteId: effectiveSiteId,
      });
      setDryRuns((prev) => ({ ...prev, [batch.number]: { ...prev[batch.number], [step]: res } }));
    } catch (e: any) {
      alert(e?.safeMessage ?? "Dry run failed");
    }
  };

  const create = async (batch: ListBatchStats, step: "FETCH" | "GENERATE") => {
    setCreating((prev) => ({ ...prev, [`${batch.number}-${step}`]: true }));
    try {
      const res: BatchCreateResult = await api.createBatch({
        listId: id,
        listBatchNumber: batch.number,
        step,
        dryRun: false,
        siteId: effectiveSiteId,
      });
      if ("batch" in res) {
        // refresh
      }
      await refetch();
    } catch (e: any) {
      alert(e?.safeMessage ?? "Create failed");
    } finally {
      setCreating((prev) => ({ ...prev, [`${batch.number}-${step}`]: false }));
    }
  };

  if (isLoading) return <div className="text-muted-foreground">Loading runner…</div>;
  if (error || !listBatches) return <div className="text-destructive">Failed to load batches.</div>;

  const liveOn = !!systemStatus?.livePublishEnabled;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Guided run: {list?.name ?? id}</h1>
          <p className="text-muted-foreground">Walk through each planned batch step by step.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => pauseMutation.mutate()} disabled={pauseMutation.isPending}>
            Pause everything for this list
          </Button>
          <Link href={`/lists/${id}`}>← List detail</Link>
        </div>
      </div>

      <Card>
        <CardContent className="py-4">
          <div className="flex items-center gap-3">
            <Badge variant={liveOn ? "success" : "secondary"}>{liveOn ? "Live publishing ON" : "Live publishing OFF"}</Badge>
            <span className="text-sm text-muted-foreground">
              {liveOn
                ? "Live publishing is enabled. Publish actions still require dry run and confirmation."
                : "Live publishing is off. Publish dry runs work, but publishing is disabled."}
            </span>
          </div>
        </CardContent>
      </Card>

      {listBatches.batches.map((batch) => {
        const fetchBatch = batch.stepBatches?.FETCH;
        const genBatch = batch.stepBatches?.GENERATE;
        const pubBatch = batch.stepBatches?.PUBLISH;
        const pilot = batch.number === 0;
        const locked = batch.gate.locked;
        const dry = dryRuns[batch.number] || {};
        const genDry = dry.GENERATE;
        const typed = typedCounts[batch.number] || "";
        const genCount = genDry?.eligible ?? 0;
        const canCreateGen = genDry && String(typed) === String(genCount) && genCount > 0;

        return (
          <Card key={batch.number}>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>
                  Batch {batch.number} — {batch.label} ({batch.size} items)
                </CardTitle>
                {locked ? <Badge variant="destructive">Locked</Badge> : <Badge variant="outline">Unlocked</Badge>}
              </div>
              {pilot && (
                <CardDescription>
                  Pilot batch: publish only ONE low-traffic item first, then use the existing rollback to verify the undo.
                </CardDescription>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {locked && (
                <div className="rounded border border-destructive/40 bg-destructive/5 p-3 text-sm">
                  <div className="font-medium mb-1">This batch is locked. Missing:</div>
                  <ul className="list-disc pl-5 space-y-1">
                    {batch.gate.missing.map((m, i) => <li key={i}>{m}</li>)}
                  </ul>
                </div>
              )}

              <div className="text-sm text-muted-foreground">
                Cost so far: {batch.costUnknown || batch.costSoFar == null ? "unknown for this model" : `$${batch.costSoFar.toFixed(4)}`} · Fetched {batch.counts.fetched}/{batch.size} · Generated {batch.counts.generated}/{batch.size} · Flagged {batch.counts.flaggedForReview} · Approved {batch.counts.approved} · Rejected {batch.counts.rejected} · Published {batch.counts.published} · Failed {batch.counts.failed}
              </div>

              {/* Step 1 Fetch */}
              <div className="rounded border p-3 space-y-2">
                <div className="font-medium">1. Fetch originals</div>
                <div className="text-xs text-muted-foreground">Dry run first, then create the FETCH batch.</div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => dryRun(batch, "FETCH")} disabled={locked}>
                    Dry run fetch
                  </Button>
                  <Button size="sm" onClick={() => create(batch, "FETCH")} disabled={locked || creating[`${batch.number}-FETCH`]} >
                    Create fetch batch
                  </Button>
                </div>
                {fetchBatch && <div className="text-xs">Fetch batch: {fetchBatch.id} — {fetchBatch.status}</div>}
              </div>

              {/* Step 2 Generate */}
              <div className="rounded border p-3 space-y-2">
                <div className="font-medium">2. Generate</div>
                <div className="text-xs text-muted-foreground">Dry run shows eligible count, skipped reasons, cost estimate and the cap. Type the count to confirm.</div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => dryRun(batch, "GENERATE")} disabled={locked}>
                    Dry run generate
                  </Button>
                </div>
                {genDry && (
                  <div className="text-xs space-y-1">
                    <div>Eligible: {genDry.eligible} · Cost estimate: {genDry.costUnknown || genDry.costEstimate == null ? "unknown for this model" : `$${genDry.costEstimate.toFixed(4)}`} · Cap enforced</div>
                    {genDry.skipped && Object.keys(genDry.skipped).length > 0 && (
                      <div>Skipped: {Object.entries(genDry.skipped).map(([k, v]) => `${k}: ${v}`).join(", ")}</div>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <Label className="text-xs">Type eligible count</Label>
                  <Input
                    className="w-24"
                    value={typed}
                    onChange={(e) => setTypedCounts((prev) => ({ ...prev, [batch.number]: e.target.value }))}
                    disabled={locked}
                  />
                  <Button size="sm" onClick={() => create(batch, "GENERATE")} disabled={locked || !canCreateGen || creating[`${batch.number}-GENERATE`]} >
                    Create generate batch
                  </Button>
                </div>
                {genBatch && <div className="text-xs">Generate batch: {genBatch.id} — {genBatch.status}</div>}
              </div>

              {/* Step 3 Review */}
              <div className="rounded border p-3 space-y-2">
                <div className="font-medium">3. Review</div>
                <div className="text-xs text-muted-foreground">
                  To review: {Math.max(0, batch.counts.generated - batch.counts.approved - batch.counts.rejected)} · Flagged: {batch.counts.flaggedForReview} · Approved: {batch.counts.approved} · Rejected: {batch.counts.rejected}
                </div>
                <div className="text-xs text-muted-foreground">
                  Review sample: {batch.sample.size} items (random + all flagged). Flagged items: {batch.sample.flaggedItemIds.length}.
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/review?siteId=${encodeURIComponent(effectiveSiteId)}&listId=${encodeURIComponent(id)}&listBatchNumber=${batch.number}`}>
                      Open review queue for this batch
                    </Link>
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => confirmMutation.mutate(batch.number)}
                    disabled={batch.gate.reviewConfirmed || confirmMutation.isPending}
                  >
                    {batch.gate.reviewConfirmed ? "Reviewed" : "I reviewed this batch"}
                  </Button>
                </div>
                {batch.gate.reviewConfirmed && (
                  <div className="text-xs text-muted-foreground">Confirmed at {batch.gate.reviewedAt}</div>
                )}
              </div>

              {/* Step 4 Publish info */}
              <div className="rounded border p-3 space-y-2">
                <div className="font-medium">4. Publish approved</div>
                <div className="text-xs text-muted-foreground">
                  Information only. Live publishing is {liveOn ? "ON" : "OFF"}. The actual publish stays on the Review and Publishing screens with dry run and confirmation.
                </div>
                <div className="text-xs text-muted-foreground">
                  Publish batches keep all guards: ALLOW_LIVE_PUBLISH required, APPROVED only, no force, no auto-publish.
                </div>
                {pubBatch && <div className="text-xs">Publish batch: {pubBatch.id} — {pubBatch.status}</div>}
              </div>
            </CardContent>
          </Card>
        );
      })}

      <div className="text-xs text-muted-foreground">
        Circuit breaker and cost-cap stops are enforced by the existing batch worker. If a batch stops, check the batch detail for the stop reason and reduce scope or raise the cap deliberately.
      </div>
    </div>
  );
}
