"use client";

import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { handleUnauthorized } from "@/lib/api";
import { clearSelectedSiteId } from "@/lib/session";

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false, retry: 1 },
      mutations: { retry: 0 },
    },
  });
}

export function ClientShell({ children }: { children: React.ReactNode }) {
  const [queryClient] = React.useState(createQueryClient);

  React.useEffect(() => {
    handleUnauthorized(() => {
      clearSelectedSiteId();
      // Full reload on unauthorized clears client state and redirects to login.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload on 401
      window.location.assign("/login");
    });
  }, []);

  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}
