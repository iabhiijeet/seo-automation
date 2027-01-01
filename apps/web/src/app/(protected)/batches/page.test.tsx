import * as React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn(),
    listBatches: vi.fn(),
    createBatch: vi.fn(),
    queueStatus: vi.fn(),
  },
}));

vi.mock("@/lib/session", () => ({
  getCookie: (name: string) => (name === "ssa_site" ? "site-1" : null),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/batches",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import BatchesPage from "@/app/(protected)/batches/page";
import { api } from "@/lib/api";

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("BatchesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (api.get as any).mockResolvedValue([{ id: "site-1", name: "Store", platform: "WOOCOMMERCE" }]);
    (api.queueStatus as any).mockResolvedValue({ hasActiveWorker: false, workers: [], queues: [], checkedAt: new Date().toISOString() });
    (api.listBatches as any).mockResolvedValue({ items: [], nextCursor: null });
    (api.createBatch as any).mockResolvedValue({
      dryRun: true, step: "FETCH", siteId: "site-1", eligible: 3, skipped: { ineligible: 1 }, costEstimate: null, costUnknown: false, maxItems: 500,
    });
  });

  it("shows no-worker banner and dry-run result without creating a batch", async () => {
    wrap(<BatchesPage />);
    await waitFor(() => expect(screen.getByText(/No worker running/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Preview \(dry run\)/i }));
    await waitFor(() => expect(screen.getByText(/Dry run — no jobs created/)).toBeInTheDocument());
    expect(screen.getByText(/Eligible:/).textContent).toContain("3");
    expect((api.createBatch as any).mock.calls[0][0]).toMatchObject({ dryRun: true, siteId: "site-1", step: "FETCH" });
  });

  it("shows unknown (never $0) for an unpriced model dry run", async () => {
    (api.createBatch as any).mockResolvedValue({
      dryRun: true, step: "GENERATE", siteId: "site-1", eligible: 2, skipped: {},
      costEstimate: null, costUnknown: true, maxItems: 200,
    });
    wrap(<BatchesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Preview \(dry run\)/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Preview \(dry run\)/i }));
    await waitFor(() => expect(screen.getByText(/Estimated cost: unknown for this model/)).toBeInTheDocument());
    expect(screen.queryByText(/\$0\.0000/)).not.toBeInTheDocument();
  });
});
