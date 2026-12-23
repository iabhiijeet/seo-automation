import * as React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Projection, Stats } from "@/lib/api";

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn() },
}));

vi.mock("@/lib/session", () => ({
  getCookie: (name: string) => (name === "ssa_site" ? "site-1" : null),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import DashboardPage from "@/app/(protected)/dashboard/page";
import { api } from "@/lib/api";

const STATS: Stats = {
  siteId: "site-1",
  totals: { items: 20, generated: 2, approvedOrBeyond: 1, failed: 0, awaitingApproval: 1 },
  counts: {
    PENDING: 18,
    FETCHING: 0,
    GENERATING: 0,
    VALIDATING: 0,
    AWAITING_APPROVAL: 1,
    APPROVED: 0,
    PUBLISHING: 0,
    PUBLISHED: 1,
    FAILED: 0,
  },
  progress: { percent: 5, approvedOrBeyond: 1, total: 20 },
};

const OK_PROJECTION: Projection = {
  siteId: "site-1",
  status: "ok",
  remainingItems: 18,
  samplesUsed: 12,
  samplesNeeded: 0,
  insufficientData: false,
  isMock: false,
  mockWarning: null,
  message: null,
  assumptions: {
    provider: "openai",
    model: "gpt-4o",
    concurrency: 2,
    rateLimitPerMin: 60,
    priceTable: "apps/api/src/ai/cost.ts",
  },
  estimate: {
    costUsd: { low: 0.135, expected: 0.18, high: 0.27 },
    seconds: { low: 60, expected: 90, high: 120 },
    effectiveRatePerSec: 0.2,
    perItem: {
      costUsd: { p50: 0.0075, avg: 0.01, p90: 0.015 },
      seconds: { p50: 2, avg: 3, p90: 4 },
    },
  },
};

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Dashboard projection card", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.cookie = "ssa_site=site-1; path=/";
    (api.get as any).mockImplementation((url: string) =>
      Promise.resolve(url.includes("/projection") ? OK_PROJECTION : STATS)
    );
  });

  it("shows remaining items, cost range, time, samples and assumptions", async () => {
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("projection-card")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText(/Estimated cost range:/)).toBeInTheDocument());
    const card = screen.getByTestId("projection-card");
    expect(card.textContent).toContain("Remaining items: 18");
    expect(card.textContent).toContain("$0.14 – $0.27");
    expect(card.textContent).toContain("1.0 min – 2.0 min");
    expect(card.textContent).toContain("Samples used: 12");
    expect(card.textContent).toContain("concurrency 2");
    expect(screen.queryByTestId("projection-warning")).not.toBeInTheDocument();
    expect((api.get as any).mock.calls.some((c: any[]) => c[0] === "/api/sites/site-1/projection")).toBe(true);
  });

  it("shows insufficient data state with samples needed", async () => {
    (api.get as any).mockImplementation((url: string) =>
      Promise.resolve(
        url.includes("/projection")
          ? {
              ...OK_PROJECTION,
              status: "insufficient_data",
              insufficientData: true,
              samplesUsed: 2,
              samplesNeeded: 3,
              estimate: null,
              message: "insufficient data: 3 more samples needed",
            }
          : STATS
      )
    );
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("projection-warning")).toBeInTheDocument());
    const card = screen.getByTestId("projection-card");
    expect(card.textContent).toContain("Samples used: 2");
    expect(card.textContent).toContain("insufficient data: 3 more samples needed");
    expect(card.textContent).toContain("Estimated cost range: —");
  });

  it("shows the mock-data warning", async () => {
    (api.get as any).mockImplementation((url: string) =>
      Promise.resolve(
        url.includes("/projection")
          ? { ...OK_PROJECTION, isMock: true, mockWarning: "mock data, not real", message: "mock data, not real" }
          : STATS
      )
    );
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("projection-warning")).toBeInTheDocument());
    expect(screen.getByTestId("projection-warning").textContent).toBe("mock data, not real");
  });

  it("renders gracefully when projection fails to load", async () => {
    (api.get as any).mockImplementation((url: string) =>
      url.includes("/projection") ? Promise.reject(new Error("boom")) : Promise.resolve(STATS)
    );
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getByTestId("projection-card")).toBeInTheDocument());
    expect(screen.getByTestId("projection-card").textContent).toContain("Estimated cost range: —");
  });
});
