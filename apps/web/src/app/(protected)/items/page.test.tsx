import * as React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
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

import ItemsPage from "@/app/(protected)/items/page";
import { api } from "@/lib/api";

const items = [
  { id: "i1", siteId: "site-1", externalId: "ext-1", contentType: "product", title: "Widget A", slug: "widget-a", url: "https://example.com/a", imageUrl: null, status: "PENDING", lastError: null, lastProcessedAt: null, createdAt: "", updatedAt: "" },
  { id: "i2", siteId: "site-1", externalId: "ext-2", contentType: "product", title: "Widget B", slug: "widget-b", url: "https://example.com/b", imageUrl: null, status: "APPROVED", lastError: null, lastProcessedAt: null, createdAt: "", updatedAt: "" },
];

const itemPage = { items, total: 2, page: 1, pageSize: 20, totalPages: 1 };

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("ItemsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (vi.mocked(api.get) as any).mockResolvedValue(itemPage);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ imported: 2, duplicate: 1, unresolved: 0, total: 3, linksStored: 1, unresolvedRows: [] }) }) as any));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders import summary after generic import", async () => {
    const fetchMock = vi.mocked(fetch as any);
    wrap(<ItemsPage />);
    await waitFor(() => expect(screen.getByText("Widget A")).toBeInTheDocument());
    // Bottom-left Import button opens the dialog (only "Import" button before dialog opens).
    fireEvent.click(screen.getByRole("button", { name: /^Import$/ }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Generic mapping" }));
    const textareas = within(dialog).getAllByRole("textbox");
    const content = textareas[0] as HTMLTextAreaElement;
    fireEvent.change(content, { target: { value: "https://example.com/a\nhttps://example.com/b" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    await waitFor(() => expect(screen.getByText("Imported: 2")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalled();
    const callUrl = fetchMock.mock.calls[0][0] as string;
    expect(callUrl).toContain("/api/sites/site-1/import/generic");
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.content).toContain("https://example.com/a");
    expect(screen.getByText("Links stored: 1")).toBeInTheDocument();
  });

  it("applies status filter via select", async () => {
    wrap(<ItemsPage />);
    await waitFor(() => expect(screen.getByText("Widget A")).toBeInTheDocument());
    const placeholder = screen.getByText("All statuses");
    const trigger = placeholder.closest("button") as HTMLElement;
    expect(trigger).toBeTruthy();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "APPROVED" }));
    await waitFor(() => expect(window.location.search).toContain("status=APPROVED"));
  });
});
