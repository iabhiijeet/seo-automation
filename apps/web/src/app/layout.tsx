import type { Metadata } from "next";
import * as React from "react";
import { ClientShell } from "./client-shell";
import "./globals.css";

export const runtime = "nodejs";

export const metadata: Metadata = { title: "SiteSEO Automator" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ClientShell>{children}</ClientShell>
      </body>
    </html>
  );
}
