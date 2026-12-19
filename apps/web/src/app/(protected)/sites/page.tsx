"use client";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api, type Site } from "@/lib/api";
import { getCookie } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { CardHeader } from "@/components/ui/card";
import { CardTitle } from "@/components/ui/card";
import { CardContent } from "@/components/ui/card";
import { CardFooter } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

const PLATFORMS = ["WOOCOMMERCE", "WORDPRESS", "SHOPIFY", "GENERIC"] as const;
const SEO_PLUGINS = ["RANKMATH", "YOAST", "NATIVE", "NONE"] as const;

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

export default function SitesPage() {
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const siteId = selectedSiteId();

  const { data: sites = [], isLoading, error } = useQuery<Site[]>({
    queryKey: ["sites"],
    queryFn: () => api.get<Site[]>("/api/sites"),
    enabled: !!siteId,
  });

  const [name, setName] = React.useState("");
  const [baseUrl, setBaseUrl] = React.useState("");
  const [platform, setPlatform] = React.useState<typeof PLATFORMS[number]>("WOOCOMMERCE");
  const [seoPlugin, setSeoPlugin] = React.useState<typeof SEO_PLUGINS[number]>("RANKMATH");
  const [allowImageAltWrite, setAllowImageAltWrite] = React.useState(false);
  const [webhookUrl, setWebhookUrl] = React.useState("");
  const [createError, setCreateError] = React.useState("");

  const create = useMutation({
    mutationFn: () =>
      api.post("/api/sites", { name, baseUrl, platform, seoPlugin, allowImageAltWrite, webhookUrl: webhookUrl || null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sites"] });
      setName("");
      setBaseUrl("");
      setCreateError("");
    },
    onError: (err: any) => setCreateError(err?.safeMessage ?? "Failed to create site"),
  });

  const testConnection = useMutation({
    mutationFn: (id: string) => api.post(`/api/sites/${id}/test`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["sites"] }),
    onError: (err: any) => alert(err?.safeMessage ?? "Test connection failed"),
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
          <p className="text-muted-foreground">Connected publishing targets.</p>
        </div>
        <div className="flex gap-2">
          <Link href={`${pathname}?siteId=${siteId}`}>
            <Button>Refresh</Button>
          </Link>
        </div>
      </div>

      {createError && <div className="rounded-md bg-destructive/10 p-3 text-xs text-destructive">{createError}</div>}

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
                  <TableHead className="w-18">Image Alt</TableHead>
                  <TableHead className="w-40">Webhook</TableHead>
                  <TableHead className="w-32">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sites.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">{s.name}</TableCell>
                    <TableCell className="text-xs text-muted-foreground truncate max-w-[220px]">{s.baseUrl}</TableCell>
                    <TableCell className="text-xs uppercase text-muted-foreground">{s.platform}</TableCell>
                    <TableCell className="text-xs uppercase text-muted-foreground">{s.seoPlugin}</TableCell>
                    <TableCell>{statusBadge(s.status)}</TableCell>
                    <TableCell className="text-right">{s.itemCount}</TableCell>
                    <TableCell className="text-center">{s.allowImageAltWrite ? "On" : "Off"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground truncate">{s.webhookUrl ?? "—"}</TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            testConnection.mutate(s.id);
                          }}
                          disabled={testConnection.isPending}
                        >
                          Test
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => deleteSite.mutate(s.id)}>
                          Delete
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {sites.length === 0 && (
                  <TableRow>
                    <TableCell className="text-muted-foreground text-center py-4">
                      No sites found.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Add site</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
            <div className="md:col-span-2">
              <Label htmlFor="name">Name</Label>
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="md:col-span-2">
              <Label htmlFor="baseUrl">Base URL</Label>
              <Input id="baseUrl" type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required placeholder="https://example.com" />
            </div>
            <div>
              <Label htmlFor="platform">Platform</Label>
              <Select value={platform} onValueChange={(v) => setPlatform(v as typeof PLATFORMS[number])}>
                <SelectTrigger>
                  <SelectValue placeholder="Platform" />
                </SelectTrigger>
                <SelectContent>
                  {PLATFORMS.map((p) => (
                    <SelectItem key={p} value={p}>{p}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="seoPlugin">SEO plugin</Label>
              <Select value={seoPlugin} onValueChange={(v) => setSeoPlugin(v as typeof SEO_PLUGINS[number])}>
                <SelectTrigger>
                  <SelectValue placeholder="SEO plugin" />
                </SelectTrigger>
                <SelectContent>
                  {SEO_PLUGINS.map((p) => (
                    <SelectItem key={p} value={p}>{p}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </form>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
            <div className="flex items-center gap-2">
              <Switch checked={allowImageAltWrite} onCheckedChange={setAllowImageAltWrite} />
              <Label className="text-xs">Allow image alt write</Label>
            </div>
            <div className="md:col-span-2">
              <Label htmlFor="webhookUrl" className="text-xs block mb-1">Webhook URL (generic connector)</Label>
              <Input id="webhookUrl" type="url" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="https://hooks.example.com/ssa" />
            </div>
          </div>
        </CardContent>
        <CardFooter>
          <Button type="submit" disabled={create.isPending} className="w-full">
            {create.isPending ? "Creating…" : "Create site"}
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
