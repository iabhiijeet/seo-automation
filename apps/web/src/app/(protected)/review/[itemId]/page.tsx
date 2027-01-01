"use client";

import * as React from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { api, type SystemStatus } from "@/lib/api";
import { getCookie } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { CardHeader } from "@/components/ui/card";
import { CardTitle } from "@/components/ui/card";
import { CardContent } from "@/components/ui/card";
import { CardDescription } from "@/components/ui/card";
import { CardFooter } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { sanitizeHtml, stripHtml, CONTENT_LIMITS } from "@/lib/sanitize";

function selectedSiteIdCookie(): string {
  if (typeof document === "undefined") return "";
  return getCookie("ssa_site") ?? "";
}

function _statusBadge(status: string) {
  const variant: Record<string, "default" | "destructive" | "outline" | "secondary" | "success" | "warn" | "muted"> = {
    DRAFT: "muted", VALID: "warn", INVALID: "destructive", APPROVED: "secondary",
    REJECTED: "destructive", PUBLISHED: "success",
  };
  return <Badge variant={variant[status] ?? "secondary"}>{status}</Badge>;
}

interface ContentRef {
  id: string; version: number; status: string; provider: string; model: string; createdAt: string; issues: unknown;
}
interface PublishingLog {
  id: string; action: string; generatedContentId: string | null; requestSummary: unknown; responseStatus: number | null;
  verified: boolean | null; error: string | null; createdAt: string;
}
interface ContentDetail {
  id: string; itemId: string; version: number; fields: Record<string, unknown>; provider: string; model: string;
  status: string; createdAt: string; issues: unknown; item: { id: string; externalId: string; title: string; status: string };
}

function fieldCounter(value: unknown, limit: number): { text: string; over: boolean } {
  const t = stripHtml(String(value ?? ""));
  const over = t.length > limit;
  return { text: `${t.length}/${limit}`, over };
}

export default function ReviewDetailPage() {
  const router = useRouter();
  const pathname = usePathname();
  const itemId = pathname.split("/").pop() ?? "";
  const siteId = selectedSiteIdCookie();

  const [viewingVersionId, setViewingVersionId] = React.useState<string | null>(null);
  const [editedFields, setEditedFields] = React.useState<Record<string, unknown>>({});
  const [acknowledge, setAcknowledge] = React.useState(false);
  const [_publishConfirm, setPublishConfirm] = React.useState(false);
  const [dryRunResult, setDryRunResult] = React.useState<{ wouldSend: unknown; diffAgainstLive: unknown; alreadyPublished: boolean; imageAltSkipped: boolean } | null>(null);
  const [forceConfirm, setForceConfirm] = React.useState(false);
  const [saveMsg, setSaveMsg] = React.useState("");
  const [saveMsgKind, setSaveMsgKind] = React.useState<"ok" | "err">("ok");

  const { data: status } = useQuery<SystemStatus>({
    queryKey: ["system/status"],
    queryFn: () => api.get<SystemStatus>("/api/system/status"),
    enabled: !!siteId,
  });

  const { data: history, isLoading: historyLoading } = useQuery<{
    itemId: string; contents: ContentRef[]; publishingLogs: PublishingLog[];
  }>({
    queryKey: ["items", itemId, "history"],
    queryFn: () => api.get<{ itemId: string; contents: ContentRef[]; publishingLogs: PublishingLog[] }>(`/api/items/${itemId}/history`),
    enabled: !!siteId && !!itemId,
  });

  const contents = history?.contents ?? [];
  const latest = contents[0];
  const contentId = viewingVersionId ?? latest?.id ?? "";

  const { data: content, isLoading: contentLoading, error: contentError } = useQuery<ContentDetail>({
    queryKey: ["content", contentId],
    queryFn: () => api.get<ContentDetail>(`/api/content/${contentId}`),
    enabled: !!siteId && !!contentId,
  });

  const { data: snapshot } = useQuery<{ itemId: string; capturedAt: string; data: Record<string, unknown> }>({
    queryKey: ["items", itemId, "snapshot"],
    queryFn: () => api.get<{ itemId: string; capturedAt: string; data: Record<string, unknown> }>(`/api/items/${itemId}/snapshot`),
    enabled: !!siteId && !!itemId,
  });

  const original = snapshot?.data ?? {};
  const fields = content?.fields ?? {};
  const qa = (fields.qa as any) ?? {};
  const rawIssues = content?.issues;
  const issues = (Array.isArray(rawIssues) ? rawIssues : []) as any[];
  const issuesObject = !Array.isArray(rawIssues) && rawIssues && typeof rawIssues === "object" ? (rawIssues as any) : null;
  const objectErrors: string[] = Array.isArray(issuesObject?.errors) ? issuesObject.errors.map(String) : [];
  const debugOutput: string | null = typeof issuesObject?.debugOutput === "string" ? issuesObject.debugOutput : null;
  const validationErrors: string[] = Array.isArray(issuesObject?.validationErrors)
    ? issuesObject.validationErrors.map(String) : [];
  const hardFailures = issues.filter((i: any) => i && (i.severity === "hard" || i.hard === true));
  const warnings = issues.filter((i: any) => i && !(i.severity === "hard" || i.hard === true));
  const flagged = Array.isArray(qa.needsHumanReview) && qa.needsHumanReview.length > 0
    || Array.isArray(qa.unverified) && qa.unverified.length > 0;

  React.useEffect(() => {
    // One-way copy of the loaded content version into local editor state.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional async query -> form hydration
    if (content && viewingVersionId === null) setEditedFields({ ...content.fields });
  }, [content, viewingVersionId]);

  const approve = useMutation({
    mutationFn: () => api.post(`/api/content/${contentId}/approve`, { acknowledge }),
    onSuccess: () => {
      router.push("/review");
    },
    onError: (err: any) => alert(err?.safeMessage ?? "Approve failed"),
  });

  const reject = useMutation({
    mutationFn: (reason: string) => api.post(`/api/content/${contentId}/reject`, { reason }),
    onSuccess: () => router.push("/review"),
    onError: (err: any) => alert(err?.safeMessage ?? "Reject failed"),
  });

  const saveEdit = useMutation({
    mutationFn: () => api.patch(`/api/content/${contentId}`, { fields: editedFields }),
    onSuccess: () => {
      setSaveMsg("Saved — new version created, re-validation ran."); setSaveMsgKind("ok");
      setTimeout(() => setSaveMsg(""), 4000);
    },
    onError: (err: any) => { setSaveMsg(err?.safeMessage ?? "Save failed"); setSaveMsgKind("err"); },
  });

  const regenerate = useMutation({
    mutationFn: () => api.post(`/api/items/${itemId}/generate`, { force: false }),
    onSuccess: () => router.push("/review"),
    onError: (err: any) => alert(err?.safeMessage ?? "Regenerate failed"),
  });

  const publishDryRun = useMutation({
    mutationFn: () => api.post(`/api/items/${itemId}/publish`, { contentId, dryRun: true }),
    onSuccess: (res: any) => setDryRunResult(res.body ?? res),
    onError: (err: any) => alert(err?.safeMessage ?? "Dry run failed"),
  });

  const publishConfirmMut = useMutation({
    mutationFn: (force: boolean) => api.post(`/api/items/${itemId}/publish`, { contentId, dryRun: false, force }),
    onSuccess: () => { setPublishConfirm(false); setDryRunResult(null); router.push("/publishing"); },
    onError: (err: any) => alert(err?.safeMessage ?? "Publish failed"),
  });

  const rollback = useMutation({
    mutationFn: () => api.post(`/api/items/${itemId}/rollback`, { force: false }),
    onSuccess: () => router.push("/publishing"),
    onError: (err: any) => alert(err?.safeMessage ?? "Rollback failed"),
  });

  const handleForceConfirm = () => setForceConfirm(true);
  const handleConfirmPublish = () => publishConfirmMut.mutate(forceConfirm);
  const handleCancelDryRun = () => { setDryRunResult(null); setForceConfirm(false); };

  if (historyLoading || contentLoading) return <div className="text-muted-foreground">Loading review…</div>;
  if (contentError) return <div className="text-destructive">Failed to load content.</div>;
  if (!latest || !content) return <div className="text-muted-foreground">No generated content for this item.</div>;
  if (!siteId) return <div className="text-muted-foreground">Select a site from the sidebar.</div>;

  const livePublishEnabled = status?.livePublishEnabled ?? false;

  const managedFields: { key: string; label: string; limit?: number; html?: boolean }[] = [
    { key: "seoTitle", label: "SEO title", limit: CONTENT_LIMITS.seoTitle },
    { key: "metaDescription", label: "Meta description", limit: CONTENT_LIMITS.metaDescription },
    { key: "descriptionHtml", label: "Description", html: true },
    { key: "shortDescriptionHtml", label: "Short description", html: true },
    { key: "imageAlt", label: "Image alt" },
    { key: "primaryKeyword", label: "Primary keyword" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <Link href="/review">← Review queue</Link>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>{itemId}</span> · <span>{content?.provider ?? ""}/{content?.model ?? ""}</span>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <div>
            <CardTitle className="text-sm font-medium">{content.item.title}</CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              {content.item.externalId} · v{content.version} · {content.status} · {content.createdAt}
            </CardDescription>
          </div>
          <div className="flex gap-1">
            {content.status !== "PUBLISHED" && (
              <Button size="sm" variant="outline" onClick={() => rollback.mutate()} disabled={rollback.isPending}>
                Rollback
              </Button>
            )}
            <Badge variant={content.status === "VALID" ? "warn" : "secondary"}>{content.status}</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Version selector */}
            <div className="col-span-1 md:col-span-1">
              <Label>Version</Label>
              <Select value={contentId} onValueChange={(v) => setViewingVersionId(v === latest.id ? null : v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {contents.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{`v${c.version} · ${c.status} · ${c.createdAt}`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* ORIGINAL */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-medium text-muted-foreground">ORIGINAL (snapshot)</h3>
                <span className="text-xs text-muted-foreground">{snapshot?.capturedAt ?? "—"}</span>
              </div>
              <div className="space-y-2">
                {managedFields.map((f) => {
                  const val = original[f.key];
                  return (
                    <div key={f.key} className="p-3 bg-muted/50 rounded border">
                      <div className="text-xs text-muted-foreground uppercase truncate">{f.label}</div>
                      {f.html ? (
                        <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: sanitizeHtml(String(val ?? "")) }} />
                      ) : (
                        <div className="text-sm break-all">{String(val ?? "—")}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            {/* GENERATED */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-medium">GENERATED</h3>
                <span className="text-xs">{qa.needsHumanReview?.length ? "flagged" : ""}</span>
              </div>
              <div className="space-y-2">
                {managedFields.map((f) => {
                  const val = fields[f.key];
                  const counter = fieldCounter(val, f.limit ?? 9999);
                  const _isEditing = editedFields[f.key] !== undefined && String(editedFields[f.key]) !== String(val);
                  return (
                    <div key={f.key} className="p-3 bg-white rounded border shadow-sm">
                      <div className="flex items-center justify-between mb-1">
                        <div className="text-xs font-medium uppercase">{f.label}</div>
                        <div className={`text-xs font-mono ${counter.over ? "text-red-600" : "text-muted-foreground"}`}>{counter.text}</div>
                      </div>
                      {f.html ? (
                        <div className="flex flex-col gap-1">
                          <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: sanitizeHtml(String(val ?? "")) }} />
                          <Button size="sm" variant="outline" onClick={() => {}}>View source</Button>
                        </div>
                      ) : (
                        <input
                          className="w-full text-sm border rounded p-1"
                          defaultValue={String(val ?? "")}
                          readOnly
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* QA report */}
          <div className="border rounded p-3 bg-muted/50">
            <h4 className="text-xs font-semibold uppercase mb-2">QA report</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
              <div><span className="text-muted-foreground">Category:</span> {qa.category ?? "—"}</div>
              <div><span className="text-muted-foreground">Search intent:</span> {qa.searchIntent ?? "—"}</div>
              <div><span className="text-muted-foreground">Sources:</span> {Array.isArray(qa.sourcesUsed) ? qa.sourcesUsed.join(", ") : "—"}</div>
              <div><span className="text-muted-foreground">Links used:</span> {Array.isArray(qa.linksUsed) ? qa.linksUsed.join(", ") : "—"}</div>
            </div>
            {Array.isArray(qa.linksExcluded) && qa.linksExcluded.length > 0 && (
              <div className="mt-2">
                <div className="text-xs font-semibold uppercase mb-1">Links excluded</div>
                <ul className="text-xs text-muted-foreground list-disc list-inside space-y-1">
                  {qa.linksExcluded.map((e: any) => (
                    <li key={e.url}>{e.url} — {e.reason}</li>
                  ))}
                </ul>
              </div>
            )}
            {(Array.isArray(qa.unverified) && qa.unverified.length > 0) || (Array.isArray(qa.needsHumanReview) && qa.needsHumanReview.length > 0) && (
              <div className="mt-2 p-2 rounded bg-amber/50 border border-amber/30">
                <div className="text-xs font-semibold text-amber-800 uppercase mb-1">Needs human review / unverified</div>
                <ul className="text-xs text-amber-700 list-disc list-inside space-y-1">
                  {[...(qa.unverified ?? []), ...(qa.needsHumanReview ?? [])].map((x: string, i: number) => <li key={i}>{x}</li>)}
                </ul>
              </div>
            )}
          </div>

          {/* Validator results */}
          <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase mb-1">Validator results</h4>
            {(hardFailures.length > 0 || objectErrors.length > 0) && (
              <div className="p-2 rounded bg-red/50 border border-red/20">
                <div className="text-xs font-bold text-red-700 uppercase mb-1">Hard failures</div>
                <ul className="text-xs text-red-700 list-disc list-inside space-y-1">
                  {hardFailures.map((i: any, idx: number) => <li key={idx}>{i.message ?? String(i)}</li>)}
                  {objectErrors.map((msg, idx: number) => <li key={`obj-${idx}`}>{msg}</li>)}
                </ul>
              </div>
            )}
            {warnings.length > 0 && (
              <div className="p-2 rounded bg-amber/50 border border-amber/20">
                <div className="text-xs font-bold text-amber-700 uppercase mb-1">Warnings</div>
                <ul className="text-xs text-amber-700 list-disc list-inside space-y-1">
                  {warnings.map((i: any, idx: number) => <li key={idx}>{i.message ?? String(i)}</li>)}
                </ul>
              </div>
            )}
            {hardFailures.length === 0 && objectErrors.length === 0 && warnings.length === 0 && <div className="text-xs text-green-600">No validator issues.</div>}
          </div>

          {/* Raw failed output debug data for FAILED items (scrubbed, truncated; never public logs) */}
          {(content.status === "INVALID" || content.status === "FAILED") && (debugOutput || validationErrors.length > 0) && (
            <details className="border rounded p-3 bg-muted/50">
              <summary className="text-xs font-semibold uppercase mb-2 cursor-pointer">Failed output (debug, scrubbed)</summary>
              {validationErrors.length > 0 && (
                <ul className="text-xs text-red-700 list-disc list-inside space-y-1 mb-2">
                  {validationErrors.map((e, i) => <li key={i}>{e}</li>)}
                </ul>
              )}
              {debugOutput && (
                <pre className="mono text-xs whitespace-pre-wrap break-all max-h-64 overflow-auto">{debugOutput}</pre>
              )}
            </details>
          )}

          {/* Inline edit + save */}
          <div className="border rounded p-3 bg-blue/20">
            <h4 className="text-xs font-semibold uppercase mb-2">Edit generated fields</h4>
            <div className="space-y-2">
              {managedFields.map((f) => {
                const _cur = String(fields[f.key] ?? "");
                return (
                  <div key={f.key} className="space-y-1">
                    <Label className="text-xs">{f.label}</Label>
                    <textarea
                      value={String(editedFields[f.key] ?? fields[f.key] ?? "")}
                      onChange={(e) => setEditedFields({ ...editedFields, [f.key]: e.target.value })}
                      className="mono text-xs w-full border rounded p-1"
                      rows={2}
                    />
                    <div className="text-xs text-muted-foreground">
                      {f.limit ? `${String(editedFields[f.key] ?? fields[f.key] ?? "").length}/${f.limit}` : ""}
                    </div>
                  </div>
                );
              })}
              <div className="flex items-center gap-2">
                <Switch checked={acknowledge} onCheckedChange={setAcknowledge} />
                <Label className="text-xs">I acknowledge flagged items are reviewed</Label>
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => saveEdit.mutate()} disabled={saveEdit.isPending}>
                  Save (new version)
                </Button>
                <Button size="sm" variant="outline" onClick={() => {
                  setEditedFields({ ...content.fields });
                  setSaveMsg("");
                }}>Revert</Button>
              </div>
              {saveMsg && <div className={`text-xs mt-1 ${saveMsgKind === "ok" ? "text-green-600" : "text-red-600"}`}>{saveMsg}</div>}
            </div>
          </div>
        </CardContent>
        <CardFooter className="flex flex-col sm:flex-row gap-3 justify-between">
          <div className="flex items-center gap-2">
            {flagged && !acknowledge && <span className="text-xs text-amber-700">Acknowledge flagged items to approve.</span>}
            {(hardFailures.length > 0 || objectErrors.length > 0) && <span className="text-xs text-red-700">Hard failures — approve disabled.</span>}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => reject.mutate("")} disabled={reject.isPending}>Reject</Button>
            <Button size="sm" onClick={() => approve.mutate()} disabled={approve.isPending || hardFailures.length > 0 || objectErrors.length > 0 || (flagged && !acknowledge)}>
              Approve
            </Button>
            <Button size="sm" variant="outline" onClick={() => regenerate.mutate()} disabled={regenerate.isPending}>Regenerate</Button>
            <Button
              size="sm"
              onClick={() => { if (!livePublishEnabled) { setPublishConfirm(false); } publishDryRun.mutate(); }}
              disabled={publishDryRun.isPending || !livePublishEnabled}
            >
              {!livePublishEnabled ? "Publish (live off)" : (publishDryRun.isPending ? "Dry run…" : "Dry run publish")}
            </Button>
          </div>
        </CardFooter>
      </Card>

      {!livePublishEnabled && (
        <div className="rounded-md bg-amber/50 p-3 border border-amber/200 text-xs text-amber-800">
          Live publishing is OFF — the Publish button is disabled. Dry run still works to preview what would be sent.
        </div>
      )}

      {/* Dry run result + confirm */}
      {dryRunResult && (
        <Card>
          <CardHeader>
            <CardTitle>Dry run — what would be sent</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="p-3 bg-muted/50 rounded border mono text-xs">
              {JSON.stringify(dryRunResult.wouldSend ?? {}, null, 2)}
            </div>
            <div className="text-xs text-muted-foreground">
              Already published: {String(dryRunResult.alreadyPublished)} · Image alt skipped: {String(dryRunResult.imageAltSkipped)}
            </div>
            <div className="flex gap-2">
              {dryRunResult.alreadyPublished && !forceConfirm && (
                <Button size="sm" variant="destructive" onClick={handleForceConfirm}>
                  Force overwrite (confirm)
                </Button>
              )}
              {(!dryRunResult.alreadyPublished || forceConfirm) && (
                <Button size="sm" onClick={handleConfirmPublish} disabled={publishConfirmMut.isPending}>
                  Confirm publish
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={handleCancelDryRun}>Cancel</Button>
            </div>
            {forceConfirm && <div className="text-xs text-red-600">Force overwrite confirmed — this replaces live content.</div>}
          </CardContent>
        </Card>
      )}

      {/* Publishing log / history */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">History</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead className="w-20">Verified</TableHead>
                  <TableHead className="w-16">Status</TableHead>
                  <TableHead className="text-right w-20">Detail</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history?.publishingLogs.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="text-xs text-muted-foreground">{l.createdAt}</TableCell>
                    <TableCell className="text-xs font-medium">{l.action}</TableCell>
                    <TableCell className="text-center text-xs">{l.verified ? "✓" : (l.verified === false ? "✗" : "—")}</TableCell>
                    <TableCell className="text-xs">{l.responseStatus ?? "—"}</TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground truncate max-w-[200px]">{String(l.error ?? l.requestSummary ?? "")}</TableCell>
                  </TableRow>
                ))}
                {(history?.publishingLogs?.length ?? 0) === 0 && (
                  <TableRow>
                    <TableCell className="text-muted-foreground text-center py-4">No publishing log entries.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
