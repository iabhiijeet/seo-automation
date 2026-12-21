"use client";

import * as React from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, type Site, type SystemStatus } from "@/lib/api";
import { setCookie, removeCookie, getSelectedSiteId } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";

const NAV: { key: string; href: string; label: string }[] = [
  { key: "dashboard", href: "/dashboard", label: "Dashboard" },
  { key: "sites", href: "/sites", label: "Sites" },
  { key: "items", href: "/items", label: "Items" },
  { key: "review", href: "/review", label: "Review" },
  { key: "publishing", href: "/publishing", label: "Publishing" },
  { key: "batches", href: "/batches", label: "Batches" },
  { key: "failed", href: "/failed", label: "Failed" },
  { key: "settings", href: "/settings", label: "Settings" },
];

export function SiteSwitcher() {
  const { data: sites } = useQuery({ queryKey: ["sites"], queryFn: () => api.get<Site[]>("/api/sites") });
  const router = useRouter();
  const pathname = usePathname();
  const selected = getSelectedSiteId() || (sites?.[0]?.id ?? "");

  const handleChange = (value: string) => {
    setCookie("ssa_site", value, { path: "/" });
    router.push(`${pathname}?siteId=${value}`);
    router.refresh();
  };

  if (!sites || sites.length === 0) return null;
  return (
    <Select defaultValue={selected} onValueChange={handleChange}>
      <SelectTrigger className="w-[260px]">
        <SelectItem value={selected} disabled>
          {sites.find((s) => s.id === selected)?.name ?? "Select site"}
        </SelectItem>
      </SelectTrigger>
      <SelectContent>
        {sites.map((s) => (
          <SelectItem key={s.id} value={s.id}>
            {s.name} ({s.platform})
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function SystemBanner() {
  const { data: status } = useQuery<SystemStatus>({
    queryKey: ["system/status"],
    queryFn: () => api.get<SystemStatus>("/api/system/status")
  });
  if (!status) return null;
  return (
    <div className={`border-l-4 px-3 py-2 text-sm font-medium ${
      status.livePublishEnabled
        ? "bg-amber-50 border-amber-400 text-amber-900"
        : "bg-blue-50 border-blue-400 text-blue-900"
    }`}>
      {status.livePublishEnabled ? (
        <>
          ⚠️ Live publishing is <span className="font-bold">ON</span> — writes will reach the target site. Use with care.
        </>
      ) : (
        "Live publishing is OFF (safe mode) — publish actions are blocked until enabled in the backend."
      )}
    </div>
  );
}

const useUser = () => {
  const { data } = useQuery<{ email: string; name?: string }>({
    queryKey: ["me"],
    queryFn: () => api.get("/api/auth/me"),
    retry: 1
  });
  return data;
};

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const user = useUser();

  const logout = useMutation({
    mutationFn: () => api.post("/api/auth/logout"),
    onSuccess: () => {
      removeCookie("ssa_session", { path: "/" });
      removeCookie("ssa_site", { path: "/" });
      router.replace("/login");
    },
  });

  const selectedSiteId = getSelectedSiteId() || "";

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="w-64 border-r bg-secondary/50 flex flex-col">
        <div className="p-4 flex items-center gap-2 font-semibold text-foreground">
          <span className="w-2 h-2 rounded-full bg-primary"></span>
          <span className="text-sm truncate">SiteSEO</span>
        </div>
        <nav className="flex-1 overflow-y-auto p-2 space-y-1">
          {NAV.map((item) => {
            const active = pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link
                key={item.key}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                  active ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-accent"
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="p-4 border-t">
          <Button variant="destructive" size="sm" onClick={() => logout.mutate()} disabled={logout.isPending} className="w-full">
            {logout.isPending ? "Signing out…" : "Sign out"}
          </Button>
        </div>
      </aside>
      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="border-b px-6 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium">{user?.email ?? "Loading…"}</span>
              <Badge variant={user ? "secondary" : "muted"}>{user ? "signed in" : "signing in…"}</Badge>
            </div>
            <div className="flex items-center gap-3">
              <SiteSwitcher />
            </div>
          </div>
          <div className="border-t pt-2">{selectedSiteId ? <span className="text-xs text-muted-foreground">Site: {selectedSiteId}</span> : null}</div>
        </header>
        <main className="flex-1 overflow-y-auto p-6">
          <SystemBanner />
          <div className="mt-4">{children}</div>
        </main>
      </div>
    </div>
  );
}

function cn(...inputs: unknown[]): string {
  return inputs.filter(Boolean).join(" ");
}
