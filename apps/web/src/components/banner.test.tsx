import * as React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function renderWithQc(ui: React.ReactNode) {
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}
import { SystemBanner } from "@/app/(protected)/layout";

const originalFetch = global.fetch;

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  global.fetch = originalFetch;
});

function mockStatus(status: { livePublishEnabled: boolean; llmProvider: string; hasLlmKey: boolean }) {
  global.fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(status), { status: 200, headers: { "content-type": "application/json" } }))) as any;
}

describe("SystemBanner", () => {
  it("renders OFF safe-mode message when live publishing is disabled", async () => {
    mockStatus({ livePublishEnabled: false, llmProvider: "mock", hasLlmKey: false });
    renderWithQc(<SystemBanner />);
    expect(await screen.findByText(/Live publishing is OFF/)).toBeInTheDocument();
    expect(screen.queryByText(/Live publishing is ON/)).not.toBeInTheDocument();
  });

  it("renders ON warning when live publishing is enabled", async () => {
    mockStatus({ livePublishEnabled: true, llmProvider: "openai", hasLlmKey: true });
    renderWithQc(<SystemBanner />);
    expect(await screen.findByText("ON")).toBeInTheDocument();
    expect(screen.getByText(/writes will reach the target site/)).toBeInTheDocument();
  });
});
