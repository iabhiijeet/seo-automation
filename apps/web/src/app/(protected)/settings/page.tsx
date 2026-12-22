"use client";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
  api, type SystemStatus, type SettingsPatch,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  SETTINGS_FIELDS, settingsToForm, validateSettingsForm, isAdmin,
} from "@/lib/settings-form";

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const { data: settings, isLoading, error } = useQuery({ queryKey: ["settings"], queryFn: () => api.getSettings() });
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => api.me(), retry: 1 });
  const { data: system } = useQuery({ queryKey: ["system/status"], queryFn: () => api.get<SystemStatus>("/api/system/status") });

  const [values, setValues] = React.useState<Record<keyof SettingsPatch, string> | null>(null);
  const [localErrors, setLocalErrors] = React.useState<Partial<Record<keyof SettingsPatch, string>>>({});
  const [message, setMessage] = React.useState("");

  React.useEffect(() => {
    // One-way initialization of form state when settings first load (guarded by values === null).
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional async query -> form hydration
    if (settings && values === null) setValues(settingsToForm(settings));
  }, [settings, values]);

  const save = useMutation({
    mutationFn: (patch: SettingsPatch) => api.patchSettings(patch),
    onSuccess: (next) => {
      setMessage("Settings saved.");
      setLocalErrors({});
      setValues(settingsToForm(next));
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (err: any) => setMessage(err?.safeMessage ?? err?.message ?? "Save failed"),
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!values) return;
    const result = validateSettingsForm(values);
    if (!result.ok) {
      setLocalErrors(result.errors);
      setMessage("Fix the highlighted fields.");
      return;
    }
    setLocalErrors({});
    setMessage("");
    save.mutate(result.patch);
  };

  const admin = isAdmin(me);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Settings</h1>
          <p className="text-muted-foreground">Guard limits for bulk jobs. Credentials are managed on the Sites page and never shown here.</p>
        </div>
        <Link href="/dashboard" className="text-sm font-medium hover:underline">← Back to dashboard</Link>
      </div>

      <div role="status" className="border-l-4 border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        Live publishing is {system?.livePublishEnabled ? "ON — writes will reach target sites" : "OFF (safe mode)"}.
        Bulk publish batches are refused until it is enabled in the runtime environment.
      </div>

      {isLoading && <div className="text-muted-foreground">Loading settings…</div>}
      {error && <div className="text-destructive">Failed to load settings.</div>}

      {settings && (
        <>
          <Card>
            <CardHeader><CardTitle className="text-base">Runtime (read-only)</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
              <div><span className="text-muted-foreground">LLM provider:</span> {settings.llmProvider}</div>
              <div><span className="text-muted-foreground">LLM model:</span> {settings.llmModel}</div>
              <div><span className="text-muted-foreground">LLM key configured:</span> {settings.hasLlmKey ? "yes" : "no"}</div>
              <div><span className="text-muted-foreground">Auto publish:</span> {settings.autoPublishEnabled ? "enabled" : "disabled"}</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Batch guards {admin ? "" : "(read-only)"}</CardTitle></CardHeader>
            <CardContent>
              {!admin && <p className="mb-4 text-sm text-muted-foreground">Only admins can change these values.</p>}
              <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {SETTINGS_FIELDS.map((field) => {
                  const value = values?.[field.key] ?? "";
                  const fieldError = localErrors[field.key];
                  return (
                    <div key={field.key} className="space-y-1">
                      <Label htmlFor={`s-${field.key}`}>{field.label}</Label>
                      <Input
                        id={`s-${field.key}`}
                        inputMode={field.integer ? "numeric" : "decimal"}
                        value={value}
                        readOnly={!admin}
                        aria-invalid={Boolean(fieldError)}
                        onChange={(e) => setValues((prev) => prev ? { ...prev, [field.key]: e.target.value } : prev)}
                      />
                      <p className="text-xs text-muted-foreground">{field.hint} ({field.min}–{field.max})</p>
                      {fieldError && <p role="alert" className="text-xs text-destructive">{fieldError}</p>}
                    </div>
                  );
                })}
                {admin && (
                  <div className="md:col-span-2 flex items-center gap-3">
                    <Button type="submit" size="sm" disabled={save.isPending || !values}>{save.isPending ? "Saving…" : "Save settings"}</Button>
                    {message && <span role="status" className="text-sm text-muted-foreground">{message}</span>}
                  </div>
                )}
              </form>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
