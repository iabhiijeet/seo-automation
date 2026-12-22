"use client";

import * as React from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  api, type Site, type Batch, type BatchCreateResult, type BatchDryRun,
} from "@/lib/api";
import { getCookie } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  BATCH_STEPS, BATCH_STATUSES, DEFAULT_BATCHES_STATE, parseBatchesSearch,
  batchesSearchToParams, parseItemIds, parsePositiveInt, parseCostCap,
  batchStatusVariant, type BatchesUrlState,
} from "@/lib/batches-utils";
import { NoWorkerBanner } from "@/components/no-worker-banner";

function selectedSiteIdCookie(): string {
  if (typeof document === "undefined") return "";
  return getCookie("ssa_site") ?? "";
}

export default function BatchesPage() {
  const pathname = usePathname();
  const router = useRouter();
  const [state, setState] = React.useState<BatchesUrlState>({ ...DEFAULT_BATCHES_STATE, siteId: selectedSiteIdCookie() });
  const [cursor, setCursor] = React.useState<string | undefined>();
  const [cursorStack, setCursorStack] = React.useState<Array<string | undefined>>([]);

  React.useEffect(() => {
    const parsed = parseBatchesSearch(new URLSearchParams(window.location.search));
    // One-time URL + cookie hydration of local filter state on mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional mount-only URL hydration
    setState({ ...parsed, siteId: parsed.siteId || selectedSiteIdCookie() });
  }, []);

  const updateState = React.useCallback((next: Partial<BatchesUrlState>) => {
    const merged = { ...state, ...next };
    const qs = batchesSearchToParams(merged).toString();
    const url = qs ? `${pathname}?${qs}` : pathname;
    if (window.location.search.replace(/^\?/, "") !== qs) window.history.replaceState(null, "", url);
    setState(merged);
    setCursor(undefined);
    setCursorStack([]);
  }, [state, pathname]);

  const { data: sites } = useQuery({ queryKey: ["sites"], queryFn: () => api.get<Site[]>("/api/sites") });
  const { data, isLoading, error } = useQuery({
    queryKey: ["batches", state, cursor],
    queryFn: () => api.listBatches({ ...state, limit: 20, cursor }),
    refetchInterval: 10000,
  });

  // Create form
  const [step, setStep] = React.useState<"FETCH" | "GENERATE" | "PUBLISH">("FETCH");
  const [itemIdsText, setItemIdsText] = React.useState("");
  const [filterStatus, setFilterStatus] = React.useState("");
  const [filterQ, setFilterQ] = React.useState("");
  const [maxItemsText, setMaxItemsText] = React.useState("");
  const [costCapText, setCostCapText] = React.useState("");
  const [preview, setPreview] = React.useState(false);
  const [dryRunResult, setDryRunResult] = React.useState<BatchDryRun | null>(null);
  const [formError, setFormError] = React.useState("");

  const buildBody = React.useCallback((asPreview: boolean) => {
    const ids = parseItemIds(itemIdsText);
    const body: Record<string, unknown> = {
      siteId: state.siteId,
      step,
      dryRun: asPreview,
    };
    if (ids.length) body.itemIds = ids;
    else body.filter = { status: filterStatus ? [filterStatus] : undefined, q: filterQ || undefined };

    if (maxItemsText.trim()) {
      const n = parsePositiveInt(maxItemsText);
      if (n == null) throw new Error("maxItems must be a positive whole number.");
      body.maxItems = n;
    }
    if (costCapText.trim()) {
      const cap = parseCostCap(costCapText);
      if (cap == null) throw new Error("Cost cap must be a positive number.");
      body.costCap = cap;
    }
    return body;
  }, [state.siteId, step, itemIdsText, filterStatus, filterQ, maxItemsText, costCapText]);

  const create = useMutation({
    mutationFn: (asPreview: boolean) => api.createBatch(buildBody(asPreview) as any),
    onSuccess: (result: BatchCreateResult) => {
      setFormError("");
      if (result.dryRun) setDryRunResult(result);
      else {
        setDryRunResult(null);
        router.push(`/batches/${result.batch.id}`);
      }
    },
    onError: (err: any) => setFormError(err?.safeMessage ?? err?.message ?? "Batch request failed"),
  });

  const submit = (asPreview: boolean) => {
    if (!state.siteId) return setFormError("Select a site first.");
    setPreview(asPreview);
    if (!asPreview) setDryRunResult(null);
    create.mutate(asPreview);
  };

  const nextPage = () => {
    if (!data?.nextCursor) return;
    setCursorStack((s) => [...s, cursor]);
    setCursor(data.nextCursor);
  };
  const prevPage = () => {
    if (cursorStack.length === 0) return;
    setCursor(cursorStack[cursorStack.length - 1]);
    setCursorStack((s) => s.slice(0, -1));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Batches</h1>
          <p className="text-muted-foreground">Bulk fetch, generate and publish jobs processed by the worker.</p>
        </div>
        <Link href="/dashboard" className="text-sm font-medium hover:underline">← Back to dashboard</Link>
      </div>

      <NoWorkerBanner />

      <Card>
        <CardHeader><CardTitle className="text-base">Create a batch</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <Label htmlFor="b-site">Site</Label>
              <Select value={state.siteId} onValueChange={(v) => updateState({ siteId: v })}>
                <SelectTrigger id="b-site"><SelectValue placeholder="Select site" /></SelectTrigger>
                <SelectContent>
                  {(sites ?? []).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="b-step">Step</Label>
              <Select value={step} onValueChange={(v) => setStep(v as typeof step)}>
                <SelectTrigger id="b-step"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {BATCH_STEPS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="b-max">Max items (optional)</Label>
              <Input id="b-max" inputMode="numeric" value={maxItemsText} onChange={(e) => setMaxItemsText(e.target.value)} placeholder="Backend default" />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="b-ids">Item IDs (comma, space or newline separated)</Label>
              <textarea id="b-ids" className="text-xs w-full border rounded p-2 h-20" value={itemIdsText}
                onChange={(e) => setItemIdsText(e.target.value)} placeholder="Leave blank to use the filter below" />
            </div>
            <div className="space-y-2">
              <div>
                <Label htmlFor="b-q">Filter: search text</Label>
                <Input id="b-q" value={filterQ} onChange={(e) => setFilterQ(e.target.value)} placeholder="Optional title / external ID search" />
              </div>
              <div>
                <Label htmlFor="b-filter-status">Filter: item status</Label>
                <Select value={filterStatus} onValueChange={setFilterStatus}>
                  <SelectTrigger id="b-filter-status"><SelectValue placeholder="Any status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">Any status</SelectItem>
                    {["PENDING", "FAILED", "APPROVED"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          {step === "GENERATE" && (
            <div className="max-w-xs">
              <Label htmlFor="b-cap">Cost cap USD (optional)</Label>
              <Input id="b-cap" inputMode="decimal" value={costCapText} onChange={(e) => setCostCapText(e.target.value)} placeholder="Backend default" />
            </div>
          )}
          {formError && <div role="alert" className="rounded-md bg-destructive/10 p-3 text-xs text-destructive">{formError}</div>}
          {dryRunResult && (
            <div role="status" className="rounded-md border bg-muted/40 p-3 text-sm space-y-1">
              <div className="font-semibold">Dry run — no jobs created</div>
              <div>Eligible: <strong>{dryRunResult.eligible}</strong> (cap {dryRunResult.maxItems})</div>
              <div>Skipped: {Object.entries(dryRunResult.skipped).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"}</div>
              <div>Estimated cost: {dryRunResult.costUnknown ? "unknown for this model" : `$${dryRunResult.costEstimate?.toFixed(4) ?? "0.0000"}`}</div>
            </div>
          )}
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => submit(true)} disabled={create.isPending || !state.siteId}>Preview (dry run)</Button>
            <Button size="sm" onClick={() => submit(false)} disabled={create.isPending || !state.siteId}>
              {create.isPending && !preview ? "Creating…" : "Create batch"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            PUBLISH batches only accept APPROVED items, never force over live changes, and require live publishing enabled at runtime.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Batch history</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <Label>Site</Label>
              <Select value={state.siteId} onValueChange={(v) => updateState({ siteId: v })}>
                <SelectTrigger><SelectValue placeholder="All sites" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All sites</SelectItem>
                  {(sites ?? []).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Status</Label>
              <Select value={state.status} onValueChange={(v) => updateState({ status: v })}>
                <SelectTrigger><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All statuses</SelectItem>
                  {BATCH_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Step</Label>
              <Select value={state.step} onValueChange={(v) => updateState({ step: v })}>
                <SelectTrigger><SelectValue placeholder="All steps" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All steps</SelectItem>
                  {BATCH_STEPS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          {isLoading && <div className="text-sm text-muted-foreground">Loading batches…</div>}
          {error && <div className="text-sm text-destructive">Failed to load batches.</div>}
          {!state.siteId && <div className="text-sm text-muted-foreground">Select a site to see its batches, or choose “All sites”.</div>}

          <div className="overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Batch</TableHead><TableHead>Site</TableHead><TableHead>Step</TableHead>
                  <TableHead>Status</TableHead><TableHead>Requested</TableHead>
                  <TableHead>Done / Failed / Skipped</TableHead><TableHead>Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(data?.items ?? []).map((b: Batch) => (
                  <TableRow key={b.id}>
                    <TableCell><Link className="font-medium hover:underline" href={`/batches/${b.id}`}>{b.id.slice(0, 12)}…</Link></TableCell>
                    <TableCell className="text-xs">{b.site?.name ?? b.siteId}</TableCell>
                    <TableCell className="text-xs">{b.step}</TableCell>
                    <TableCell><Badge variant={batchStatusVariant(b.status)}>{b.status}</Badge></TableCell>
                    <TableCell className="text-xs">{b.totals?.requested ?? 0}</TableCell>
                    <TableCell className="text-xs">{b.counts?.DONE ?? 0} / {b.counts?.FAILED ?? 0} / {b.counts?.SKIPPED ?? 0}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{new Date(b.createdAt).toLocaleString()}</TableCell>
                  </TableRow>
                ))}
                {data?.items.length === 0 && (
                  <TableRow><td colSpan={7} className="text-center text-muted-foreground py-4">No batches found.</td></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <div className="flex items-center justify-between">
            <Button size="sm" variant="outline" onClick={prevPage} disabled={cursorStack.length === 0}>Prev</Button>
            <Button size="sm" variant="outline" onClick={nextPage} disabled={!data?.nextCursor}>Next</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
