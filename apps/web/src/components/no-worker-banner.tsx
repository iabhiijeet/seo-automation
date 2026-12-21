"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export function NoWorkerBanner() {
  const { data } = useQuery({
    queryKey: ["queues/status"],
    queryFn: () => api.queueStatus(),
    refetchInterval: 15000,
  });
  if (!data || data.hasActiveWorker) return null;
  return (
    <div role="status" className="border-l-4 border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      ⚠️ No worker running — batches will stay queued until you start <code>npm run start:worker</code>.
    </div>
  );
}
