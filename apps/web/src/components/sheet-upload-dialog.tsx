"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  buildPreview,
  DEFAULT_BATCH_SIZES,
  DEFAULT_CLEANING_RULES,
  CLEANING_RULE_LABELS,
  type SheetPreview,
} from "@/lib/lists-utils";

export interface SheetUploadDialogProps {
  siteId: string;
  open: boolean;
  onClose: () => void;
}

export function SheetUploadDialog({ siteId, open, onClose }: SheetUploadDialogProps) {
  const [file, setFile] = React.useState<File | null>(null);
  const [name, setName] = React.useState("");
  const [preview, setPreview] = React.useState<SheetPreview | null>(null);
  const [urlCol, setUrlCol] = React.useState(0);
  const [linkCols, setLinkCols] = React.useState<number[]>([]);
  const [batchSizes, setBatchSizes] = React.useState({ ...DEFAULT_BATCH_SIZES });
  const [rules, setRules] = React.useState({ ...DEFAULT_CLEANING_RULES });
  const [error, setError] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  const host = typeof window !== "undefined" ? window.location.hostname : "";

  async function handleFile(f: File | null) {
    setFile(f);
    setError("");
    if (!f) {
      setPreview(null);
      return;
    }
    try {
      const text = await f.text();
      const p = buildPreview(text, host);
      setPreview(p);
      setUrlCol(p.urlCol);
      setLinkCols(p.linkCols);
      if (!name) setName(f.name.replace(/\.csv$/i, ""));
    } catch {
      setError("Could not read file");
    }
  }

  async function startUpload() {
    if (!file) {
      setError("Choose a file first.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", name || file.name);
      fd.append(
        "mapping",
        JSON.stringify({ header: preview?.header ?? false, urlCol, linkCols })
      );
      fd.append("batchSizes", JSON.stringify(batchSizes));
      fd.append("cleaningRules", JSON.stringify(rules));
      const res = await fetch(`/api/sites/${encodeURIComponent(siteId)}/lists`, {
        method: "POST",
        headers: { "X-Requested-With": "ssa" },
        body: fd,
        credentials: "include",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? `Upload failed (${res.status})`);
        setSubmitting(false);
        return;
      }
      onClose();
      if (typeof window !== "undefined") window.location.assign(`/lists/${body.id}`);
    } catch (e: any) {
      setError(e?.message ?? "Upload failed");
      setSubmitting(false);
    }
  }

  if (!open) return null;

  const colCount = preview ? Math.max(preview.rows.reduce((m, r) => Math.max(m, r.length), 0), preview.headers?.length ?? 0) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" role="dialog" aria-modal="true" aria-label="Upload sheet">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-background p-6 rounded-lg shadow-lg border max-w-3xl w-full max-h-[85vh] overflow-y-auto space-y-4">
        <div className="flex justify-between items-center">
          <h2 className="text-lg font-semibold">Upload sheet</h2>
          <Button size="sm" onClick={onClose}>Close</Button>
        </div>

        <div className="space-y-2">
          <Label htmlFor="sheet-file">Sheet file (CSV)</Label>
          <input
            id="sheet-file"
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
          />
          <Label htmlFor="sheet-name">Name</Label>
          <Input id="sheet-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Sheet name" />
        </div>

        {preview && (
          <div className="space-y-2">
            <div className="text-sm font-medium">Preview (first 10 rows)</div>
            <div className="overflow-auto border rounded">
              <table className="text-xs w-full">
                <thead>
                  <tr>
                    {Array.from({ length: colCount }).map((_, i) => (
                      <th key={i} className="p-1 border-b text-left">
                        {urlCol === i ? "URL" : linkCols.includes(i) ? "Links" : `Col ${i + 1}`}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 10).map((r, ri) => (
                    <tr key={ri}>
                      {Array.from({ length: colCount }).map((_, ci) => (
                        <td key={ci} className="p-1 border-b truncate max-w-[220px]">{r[ci] ?? ""}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="url-col">URL column</Label>
                <select
                  id="url-col"
                  className="border rounded p-1 text-sm w-full"
                  value={urlCol}
                  onChange={(e) => setUrlCol(Number(e.target.value))}
                >
                  {Array.from({ length: colCount }).map((_, i) => (
                    <option key={i} value={i}>
                      {preview.headers?.[i] ?? `Col ${i + 1}`}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>Link columns</Label>
                <div className="flex flex-wrap gap-2 text-xs">
                  {Array.from({ length: colCount }).map((_, i) => {
                    if (i === urlCol) return null;
                    return (
                      <label key={i} className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={linkCols.includes(i)}
                          onChange={(e) => {
                            if (e.target.checked) setLinkCols([...linkCols, i].sort((a, b) => a - b));
                            else setLinkCols(linkCols.filter((c) => c !== i));
                          }}
                        />
                        {preview.headers?.[i] ?? `Col ${i + 1}`}
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="space-y-1">
          <div className="text-sm font-medium">Batch sizes</div>
          <div className="grid grid-cols-4 gap-2">
            <div>
              <Label htmlFor="bs-pilot">Pilot</Label>
              <Input id="bs-pilot" type="number" value={batchSizes.pilot} onChange={(e) => setBatchSizes({ ...batchSizes, pilot: Number(e.target.value) })} />
            </div>
            <div>
              <Label htmlFor="bs-small">First batch</Label>
              <Input id="bs-small" type="number" value={batchSizes.small} onChange={(e) => setBatchSizes({ ...batchSizes, small: Number(e.target.value) })} />
            </div>
            <div>
              <Label htmlFor="bs-medium">Second batch</Label>
              <Input id="bs-medium" type="number" value={batchSizes.medium} onChange={(e) => setBatchSizes({ ...batchSizes, medium: Number(e.target.value) })} />
            </div>
            <div>
              <Label htmlFor="bs-large">Later batches</Label>
              <Input id="bs-large" type="number" value={batchSizes.large} onChange={(e) => setBatchSizes({ ...batchSizes, large: Number(e.target.value) })} />
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-sm font-medium">Cleaning rules</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1">
            {CLEANING_RULE_LABELS.map((r) => (
              <label key={r.key} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={!!rules[r.key]}
                  onChange={(e) => setRules({ ...rules, [r.key]: e.target.checked })}
                />
                {r.label}
              </label>
            ))}
          </div>
        </div>

        {error && <div className="rounded-md bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={startUpload} disabled={submitting || !file}>
            {submitting ? "Uploading…" : "Start upload"}
          </Button>
        </div>
      </div>
    </div>
  );
}
