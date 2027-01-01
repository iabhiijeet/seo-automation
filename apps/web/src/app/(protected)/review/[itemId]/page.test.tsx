import * as React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
  },
}));

vi.mock("@/lib/session", () => ({
  getCookie: (name: string) => (name === "ssa_site" ? "site-1" : null),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/review/item-failed-1",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import ReviewDetailPage from "@/app/(protected)/review/[itemId]/page";
import { api } from "@/lib/api";

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const FAILED_CONTENT = {
  id: "content-1",
  itemId: "item-failed-1",
  version: 1,
  status: "INVALID",
  provider: "openai",
  model: "priced-away-model",
  createdAt: "2026-12-28",
  fields: {},
  item: { id: "item-failed-1", externalId: "186782", title: "Drools Puppy Food", status: "FAILED" },
  issues: {
    errors: ["JSON validation failed after repair attempt: primaryKeyword: Required"],
    costEstimate: null,
    validationErrors: ["primaryKeyword: Required", "imageAlt: Expected string, received array"],
    debugOutput: '{"imageAlt": ["bad shape"], "note": "[REDACTED]"}',
  },
};

describe("Review detail — FAILED debug output", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (api.get as any).mockImplementation((url: string) => {
      if (url.startsWith("/api/system/status")) {
        return Promise.resolve({ livePublishEnabled: false });
      }
      if (url.startsWith("/api/items/") && url.endsWith("/history")) {
        return Promise.resolve({
          itemId: "item-failed-1",
          contents: [{ id: "content-1", version: 1, status: "INVALID", provider: "openai", model: "priced-away-model", createdAt: "2026-12-28", issues: FAILED_CONTENT.issues }],
          publishingLogs: [],
        });
      }
      if (url.startsWith("/api/items/") && url.endsWith("/snapshot")) {
        return Promise.resolve({ itemId: "item-failed-1", capturedAt: "2026-12-28", data: {} });
      }
      if (url.startsWith("/api/content/")) {
        return Promise.resolve(FAILED_CONTENT);
      }
      return Promise.resolve({});
    });
  });

  it("shows scrubbed raw failed output and exact validation errors for FAILED items and disables approve", async () => {
    wrap(<ReviewDetailPage />);
    await waitFor(() => expect(screen.getByText(/JSON validation failed after repair attempt/)).toBeInTheDocument());
    expect(screen.getAllByText(/primaryKeyword: Required/).length).toBeGreaterThan(0);
    expect(screen.getByText(/imageAlt: Expected string, received array/)).toBeInTheDocument();
    expect(screen.getByText(/Failed output \(debug, scrubbed\)/)).toBeInTheDocument();
    expect(screen.getByText(/\[REDACTED\]/)).toBeInTheDocument();
    expect(screen.getByText(/Hard failures — approve disabled/)).toBeInTheDocument();
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
