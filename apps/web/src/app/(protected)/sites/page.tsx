"use client";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { api, type Site } from "@/lib/api";
import { getCookie } from "@/lib/session";
import {
  type CapRow,
  type TestResult,
  type FormState,
  emptyForm,
  validateSitesForm,
  buildSitePayload,
  CREDENTIAL_FIELDS,
  type Platform,
  PLATFORMS,
  SEO_PLUGINS,
} from "@/lib/sites-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { CardHeader } from "@/components/ui/card";
import { CardTitle } from "@/components/ui/card";
import { CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

function selectedSiteId(): string {
  if (typeof document === "undefined") return "";
  return getCookie("ssa_site") ?? "";
}

function statusBadge(status: string) {
  const variant: Record<string, "default" | "destructive" | "outline" | "secondary" | "success" | "warn" | "muted"> = {
    ACTIVE: "success",
    PAUSED: "muted",
    ERROR: "destructive",
  };
  return <Badge variant={variant[status] ?? "secondary"}>{status}</Badge>;
}

function credBadge(set: boolean) {
  return <Badge variant={set ? "secondary" : "outline"}>{set ? "set" : "not set"}</Badge>;
}

function capBadge(status: string) {
  const variant: Record<string, "success" | "warn" | "destructive" | "outline"> = {
    ok: "success",
    unverified: "warn",
    failed: "destructive",
    skipped: "outline",
  };
  return <Badge variant={variant[status] ?? "outline"}>{status}</Badge>;
}

export default function SitesPage() {
  const queryClient = useQueryClient();
  const siteId = selectedSiteId();

  const { data: sites = [], isLoading, error } = useQuery<Site[]>({
    queryKey: ["sites"],
    queryFn: () => api.get<Site[]>("/api/sites"),
    enabled: !!siteId,
  });

  const [formOpen, setFormOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<FormState>(emptyForm());
  const [formError, setFormError] = React.useState("");
  const [testingId, setTestingId] = React.useState<string | null>(null);
  const [testResult, setTestResult] = React.useState<{ id: string; result: TestResult } | null>(null);
  const [notice, setNotice] = React.useState("");

  const create = useMutation({
    mutationFn: () => {
      const payload = buildSitePayload(form, false);
      return api.post("/api/sites", payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sites"] });
      setFormOpen(false);
      setNotice("Site created.");
      resetForm();
    },
    onError: (err: any) => setFormError(err?.safeMessage ?? "Failed to create site"),
  });

  const update = useMutation({
    mutationFn: (id: string) => {
      const payload = buildSitePayload(form, true);
      return api.patch(`/api/sites/${id}`, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sites"] });
      setFormOpen(false);
      setNotice("Site updated.");
      resetForm();
    },
    onError: (err: any) => setFormError(err?.safeMessage ?? "Failed to update site"),
  });

  const removeCredential = (key: string) => {
    setForm((f) => ({
      ...f,
      removedCredentials: [...f.removedCredentials, key],
      credentials: { ...f.credentials, [key]: "" },
    }));
  };

  const setCredential = (key: string, value: string) => {
    setForm((f) => ({
      ...f,
      removedCredentials: f.removedCredentials.filter((r) => r !== key),
      credentials: { ...f.credentials, [key]: value },
    }));
  };

  const startEdit = (s: Site) => {
    setEditingId(s.id);
    setForm({
      name: s.name,
      baseUrl: s.baseUrl,
      platform: s.platform as Platform,
      seoPlugin: s.seoPlugin,
      rateLimitPerMin: String(s.rateLimitPerMin),
      concurrency: String(s.concurrency),
      brandVoice: s.brandVoice ?? "",
      allowImageAltWrite: s.allowImageAltWrite,
      webhookUrl: s.webhookUrl ?? "",
      credentials: {},
      removedCredentials: [],
    });
    setFormOpen(true);
    setFormError("");
  };

  const resetForm = () => {
    setEditingId(null);
    setForm(emptyForm());
  };

  const submit = () => {
    const err = validateSitesForm(form);
    if (err) {
      setFormError(err);
      return;
    }
    if (editingId) update.mutate(editingId);
    else create.mutate();
  };

  const testConnection = useMutation({
    mutationFn: async (id: string): Promise<TestResult> => {
      const res = await api.post<{ ok: boolean; capabilitiesDetail?: CapRow[] }>(`/api/sites/${id}/test`);
      return { ok: res.ok, capabilitiesDetail: res.capabilitiesDetail ?? [] };
    },
    onMutate: (id: string) => setTestingId(id),
    onSuccess: (result, id: string) => setTestResult({ id, result }),
    onSettled: () => setTestingId(null),
    onError: (err: any, id: string) => {
      setTestingId(null);
      setTestResult({
        id,
        result: { ok: false, capabilitiesDetail: [
          { name: "read", status: "failed", detail: err?.safeMessage ?? "Test failed" },
        ] },
      });
    },
  });

  const deleteSite = useMutation({
    mutationFn: (id: string) => api.del(`/api/sites/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["sites"] }),
    onError: (err: any) => alert(err?.safeMessage ?? "Failed to delete site"),
  });

  if (isLoading) return <div className="text-muted-foreground">Loading sites…</div>;
  if (error) return <div className="text-destructive">Failed to load sites.</div>;
  if (!siteId) return <div className="text-muted-foreground">Select a site from the sidebar to manage sites.</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Sites</h1>
          <p className="text-muted-foreground">Connected publishing targets. Credentials are never displayed.</p>
        </div>
        <Button onClick={() => { resetForm(); setFormOpen(true); }}>Add site</Button>
      </div>

      {notice && <div className="rounded-md bg-primary/10 p-3 text-xs">{notice}</div>}
      {formError && <div className="rounded-md bg-destructive/10 p-3 text-xs text-destructive">{formError}</div>}

      <Card>
        <CardHeader>
          <CardTitle>Sites</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Base URL</TableHead>
                  <TableHead className="w-24">Platform</TableHead>
                  <TableHead className="w-20">SEO Plugin</TableHead>
                  <TableHead className="w-16">Status</TableHead>
                  <TableHead className="w-16">Items</TableHead>
                  <TableHead className="w-40">Credentials</TableHead>
                  <TableHead className="w-16">Image Alt</TableHead>
                  <TableHead className="w-56">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sites.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">{s.name}</TableCell>
                    <TableCell className="text-xs text-muted-foreground truncate max-w-[200px]">{s.baseUrl}</TableCell>
                    <TableCell className="text-xs uppercase text-muted-foreground">{s.platform}</TableCell>
                    <TableCell className="text-xs uppercase text-muted-foreground">{s.seoPlugin}</TableCell>
                    <TableCell>{statusBadge(s.status)}</TableCell>
                    <TableCell className="text-right">{s.itemCount}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {Object.entries(s.credentialStatus ?? {}).map(([k, set]) => (
                          <span key={k} title={k}>{credBadge(set)}</span>
                        ))}
                        {Object.keys(s.credentialStatus ?? {}).length === 0 && (
                          <span className="text-xs text-muted-foreground">none</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-center">{s.allowImageAltWrite ? "On" : "Off"}</TableCell>
                    <TableCell>
                      <div className="flex gap-1 flex-wrap">
                        <Button size="sm" variant="outline" disabled={testingId === s.id}
                          onClick={() => { setTestResult(null); testConnection.mutate(s.id); }}>
                          {testingId === s.id ? "Testing…" : "Test"}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => startEdit(s)}>Edit</Button>
                        <Button size="sm" variant="destructive" onClick={() => deleteSite.mutate(s.id)}>Delete</Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {sites.length === 0 && (
                  <TableRow>
                    <TableCell className="text-muted-foreground text-center py-4">No sites found.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {testResult && (
        <Card>
          <CardHeader>
            <CardTitle>Connection test — {sites.find((s) => s.id === testResult.id)?.name}</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Capability</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Detail</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {testResult.result.capabilitiesDetail.map((c) => (
                  <TableRow key={c.name}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell>{capBadge(c.status)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{c.detail}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {formOpen && (
        <Card>
          <CardHeader>
            <CardTitle>{editingId ? "Edit site" : "Add site"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <div>
                <Label htmlFor="f-name">Name</Label>
                <Input id="f-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="md:col-span-2">
                <Label htmlFor="f-url">Base URL</Label>
                <Input id="f-url" type="url" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder="https://example.com" />
              </div>
              <div>
                <Label htmlFor="f-platform">Platform</Label>
                <Select value={form.platform} onValueChange={(v) => setForm({ ...form, platform: v as Platform })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PLATFORMS.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="f-plugin">SEO plugin</Label>
                <Select value={form.seoPlugin} onValueChange={(v) => setForm({ ...form, seoPlugin: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SEO_PLUGINS.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="f-rl">Rate limit / min</Label>
                <Input id="f-rl" type="number" min={1} max={600} value={form.rateLimitPerMin}
                  onChange={(e) => setForm({ ...form, rateLimitPerMin: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="f-conc">Concurrency</Label>
                <Input id="f-conc" type="number" min={1} max={10} value={form.concurrency}
                  onChange={(e) => setForm({ ...form, concurrency: e.target.value })} />
              </div>
              <div className="md:col-span-2">
                <Label htmlFor="f-webhook">Webhook URL (GENERIC)</Label>
                <Input id="f-webhook" type="url" value={form.webhookUrl} onChange={(e) => setForm({ ...form, webhookUrl: e.target.value })} placeholder="https://hooks.example.com/ssa" />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-sm">Brand voice</Label>
                <span className="text-xs text-muted-foreground">Leave empty to keep existing when editing.</span>
              </div>
              <textarea
                value={form.brandVoice}
                onChange={(e) => setForm({ ...form, brandVoice: e.target.value })}
                className="text-xs h-20 w-full border rounded p-2 bg-background"
              />
            </div>

            <div className="flex items-center gap-2">
              <Switch checked={form.allowImageAltWrite} onCheckedChange={(v) => setForm({ ...form, allowImageAltWrite: v })} />
              <Label className="text-xs">Allow image alt write</Label>
            </div>
            <p className="text-xs text-amber-700">
              Keep this OFF until the alt-text write is verified on this site.
            </p>

            <div className="space-y-2">
              <Label className="text-sm">Credentials ({form.platform})</Label>
              <p className="text-xs text-muted-foreground">Password inputs. Empty means “keep existing”. Use Remove to clear a stored credential (sends null).</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {CREDENTIAL_FIELDS[form.platform].map((f) => {
                  const isSet = (sites.find((s) => s.id === editingId)?.credentialStatus?.[f.key]) ?? false;
                  return (
                    <div key={f.key} className="flex items-end gap-2">
                      <div className="flex-1">
                        <Label htmlFor={`cred-${f.key}`} className="text-xs">{f.label}</Label>
                        <Input
                          id={`cred-${f.key}`}
                          type={f.secret ? "password" : "text"}
                          value={form.credentials[f.key] ?? ""}
                          onChange={(e) => setCredential(f.key, e.target.value)}
                          placeholder={isSet ? "set (leave empty to keep)" : ""}
                          autoComplete="new-password"
                        />
                      </div>
                      <Button type="button" size="sm" variant="outline"
                        disabled={!isSet || !form.credentials[f.key]}
                        onClick={() => removeCredential(f.key)}>
                        Remove
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex gap-2">
              <Button onClick={submit} disabled={create.isPending || update.isPending}>
                {editingId ? (update.isPending ? "Saving…" : "Save") : (create.isPending ? "Creating…" : "Create")}
              </Button>
              <Button variant="outline" onClick={() => { setFormOpen(false); resetForm(); setFormError(""); }}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}


