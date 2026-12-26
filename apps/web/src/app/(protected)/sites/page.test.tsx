import * as React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    del: vi.fn(),
    listSites: vi.fn(),
  },
  ApiError: class ApiError extends Error {
    status: number;
    safeMessage: string;
    constructor(status: number, safeMessage: string) {
      super(safeMessage);
      this.status = status;
      this.safeMessage = safeMessage;
    }
  },
}));

vi.mock("@/lib/session", () => ({
  getCookie: (name: string) => (name === "ssa_site" ? "site-1" : null),
}));

import { api } from "@/lib/api";
import SitesPage from "@/app/(protected)/sites/page";

const sites = [
  {
    id: "site-1",
    workspaceId: "ws-1",
    name: "My Shop",
    baseUrl: "https://example.com",
    platform: "WOOCOMMERCE",
    seoPlugin: "RANKMATH",
    rateLimitPerMin: 60,
    concurrency: 1,
    brandVoice: null,
    status: "ACTIVE",
    allowImageAltWrite: false,
    webhookUrl: null,
    credentialStatus: { consumer_key: true, consumer_secret: true },
    itemCount: 3,
    itemCountByStatus: {},
    createdAt: "",
    updatedAt: "",
  },
];

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("SitesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (api.get as any).mockResolvedValue(sites);
    (api as any).listSites.mockResolvedValue(sites);
    (api.post as any).mockResolvedValue({
      ok: true,
      capabilitiesDetail: [
        { name: "read", status: "ok", detail: "Supported and verified." },
        { name: "imageAlt", status: "skipped", detail: "not available" },
      ],
    });
  });

  it("shows credential status badges but never credential values", async () => {
    wrap(<SitesPage />);
    await waitFor(() => expect(screen.getByText("My Shop")).toBeInTheDocument());
    expect(screen.getByTitle("consumer_secret")).toBeInTheDocument();
    // No stored secret value leaks into the DOM.
    expect(screen.queryByText("sk-12345")).not.toBeInTheDocument();
  });

  it("shows the capability report after Test connection", async () => {
    wrap(<SitesPage />);
    await waitFor(() => expect(screen.getByText("My Shop")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /^Test/ }));
    await waitFor(() => expect(screen.getByText("Supported and verified.")).toBeInTheDocument());
    expect(screen.getByText("skipped")).toBeInTheDocument();
  });

  it("opens the edit form with credential inputs empty and password type", async () => {
    wrap(<SitesPage />);
    await waitFor(() => expect(screen.getByText("My Shop")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(screen.getByLabelText("Consumer secret")).toBeInTheDocument());
    const secretInput = screen.getByLabelText("Consumer secret") as HTMLInputElement;
    expect(secretInput.type).toBe("password");
    expect(secretInput.value).toBe("");
  });
});
