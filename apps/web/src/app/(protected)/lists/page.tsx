"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface ProcessingListRow {
  id: string;
  name: string;
  sourceFileName: string;
  status: string;
  siteId: string;
  totals: any;
  createdAt: string;
}

export default function ListsPage() {
  const { data, isLoading, error } = useQuery<{ lists: ProcessingListRow[] }>({
    queryKey: ["lists"],
    queryFn: () => api.get<{ lists: ProcessingListRow[] }>("/api/lists"),
  });

  if (isLoading) return <div className="text-muted-foreground">Loading lists…</div>;
  if (error) return <div className="text-destructive">Failed to load lists.</div>;

  const lists = data?.lists ?? [];
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Lists</h1>
          <p className="text-muted-foreground">Uploaded sheets and their batch plans.</p>
        </div>
        <Link href="/items">← Items</Link>
      </div>
      <Card>
        <CardHeader><CardTitle>Processing lists ({lists.length})</CardTitle></CardHeader>
        <CardContent>
          <div className="overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>File</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Rows</TableHead>
                  <TableHead>Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lists.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell>
                      <Link className="underline" href={`/lists/${l.id}`}>{l.name}</Link>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{l.sourceFileName}</TableCell>
                    <TableCell><Badge variant={l.status === "READY" ? "success" : l.status === "FAILED" ? "destructive" : "outline"}>{l.status}</Badge></TableCell>
                    <TableCell className="text-xs">{l.totals?.rows ?? "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{new Date(l.createdAt).toLocaleString()}</TableCell>
                  </TableRow>
                ))}
                {lists.length === 0 && (
                  <TableRow><td colSpan={5} className="text-center text-muted-foreground py-4">No lists yet. Upload a sheet from the Items page.</td></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
