"use client";

import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { api, type BatchDryRun, type BatchStep } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface Props {
  siteId: string;
  ids: string[];
  steps: BatchStep[];
  label?: string;
  onCreated?: () => void;
  siteName?: string;
  livePublishEnabled?: boolean;
}

/** Replaces the old 25-item sequential runner with a single queued batch.
 *  Flow: dry run first, then the user confirms by typing the eligible count
 *  (and the site name for PUBLISH) before the batch is created. */
export function BulkBatchPanel({ siteId, ids, steps, label = "Queue batch", onCreated, siteName, livePublishEnabled }: Props) {
  const router = useRouter();
  const [step, setStep] = React.useState<BatchStep>(steps[0] ?? "FETCH");
  const [preview, setPreview] = React.useState<BatchDryRun | null>(null);
  const [confirmText, setConfirmText] = React.useState("");
  const [confirmSite, setConfirmSite] = React.useState("");
  const [error, setError] = React.useState("");

  const eligible = preview?.eligible ?? 0;
  const isPublish = step === "PUBLISH";
  const publishDisabled = livePublishEnabled === false;
  const countConfirmed = confirmText === String(eligible) && eligible > 0;
  const siteConfirmed = !isPublish || confirmSite === (siteName ?? siteId);
  const canCreate = countConfirmed && siteConfirmed && !publishDisabled;

  const create = useMutation({
    mutationFn: (asPreview: boolean) => api.createBatch({
      siteId, step, itemIds: ids, dryRun: asPreview,
    }),
    onSuccess: (result) => {
      setError("");
      if (result.dryRun) {
        setPreview(result);
        setConfirmText("");
        setConfirmSite("");
      } else {
        setPreview(null);
        setConfirmText("");
        setConfirmSite("");
        onCreated?.();
        router.push(`/batches/${result.batch.id}`);
      }
    },
    onError: (err: any) => setError(err?.safeMessage ?? err?.message ?? "Batch request failed"),
  });

  const handlePreview = () => {
    setError("");
    setPreview(null);
    setConfirmText("");
    setConfirmSite("");
    create.mutate(true);
  };

  const handleCreate = () => {
    if (!canCreate) return;
    create.mutate(false);
  };

  const publishBlockedMsg = isPublish && !livePublishEnabled
    ? "Live publishing is off — PUBLISH batches are refused until ALLOW_LIVE_PUBLISH is enabled in the runtime environment."
    : "";

  return (
    <div className="space-y-2 rounded-md border p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{ids.length} selected</span>
        <Select value={step} onValueChange={(v) => { setStep(v as BatchStep); setPreview(null); setConfirmText(""); setConfirmSite(""); }}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            {steps.map((s) => <SelectItem key={s} value={s}>{s} batch</SelectItem>)}
          </SelectContent>
        </Select>
        {isPublish && publishDisabled && <span className="text-[10px] text-destructive font-medium">publish off</span>}
        <Button size="sm" variant="outline" onClick={handlePreview} disabled={create.isPending || !ids.length}>Preview</Button>
        <Button size="sm" onClick={handleCreate} disabled={create.isPending || !ids.length || !canCreate}>
          {create.isPending && !preview ? "Creating…" : label}
        </Button>
      </div>
      {publishBlockedMsg && <div role="alert" className="rounded bg-destructive/10 p-2 text-xs text-destructive">{publishBlockedMsg}</div>}
      <p className="text-muted-foreground">
        Jobs are handled by the worker with per-site rate limits and can be paused or cancelled from the batch detail page.
      </p>
      {preview && (
        <div role="status" className="rounded bg-muted/50 p-2 space-y-1">
          <div className="text-xs font-medium">Dry run — no jobs created</div>
          <div>Eligible: <span className="font-medium">{preview.eligible}</span> out of {ids.length}</div>
          <div>Skipped: {Object.entries(preview.skipped).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"}</div>
          <div>Estimated cost: {preview.costUnknown || preview.costEstimate == null ? "unknown for this model" : `$${preview.costEstimate.toFixed(4)}`}</div>
          <div className="mt-1">
            <Label>Confirm: type <span className="font-mono">{eligible}</span> to queue these jobs</Label>
            <Input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              inputMode="numeric"
              placeholder={String(eligible)}
              disabled={!ids.length || publishDisabled}
            />
            {isPublish && (
              <>
                <p className="text-xs text-muted-foreground mt-1">Also type the site name to confirm publishing:</p>
                <Input
                  value={confirmSite}
                  onChange={(e) => setConfirmSite(e.target.value)}
                  placeholder={siteName ?? siteId}
                  disabled={publishDisabled}
                />
              </>
            )}
            {!countConfirmed && eligible > 0 && <p className="text-xs text-destructive mt-1">Count does not match eligible items.</p>}
            {!siteConfirmed && isPublish && <p className="text-xs text-destructive mt-1">Site name does not match.</p>}
          </div>
        </div>
      )}
      {error && <div role="alert" className="rounded bg-destructive/10 p-2 text-xs text-destructive">{error}</div>}
    </div>
  );
}
