"use client";

import Link from "next/link";

export default function SettingsPlaceholder() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <p className="text-muted-foreground">
        Site and account settings. This stays a placeholder after this batch.
      </p>
      <Link href="/dashboard" className="text-sm font-medium hover:underline">
        ← Back to dashboard
      </Link>
    </div>
  );
}
