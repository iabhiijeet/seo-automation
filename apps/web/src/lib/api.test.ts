import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api, ApiError, handleUnauthorized } from "@/lib/api";

const originalFetch = global.fetch;

beforeEach(() => {
  vi.restoreAllMocks();
  handleUnauthorized(() => {});
});

afterEach(() => {
  global.fetch = originalFetch;
});

function mockFetch(response: unknown, status = 200) {
  global.fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(response), { status, headers: { "content-type": "application/json" } }))) as any;
  return global.fetch as ReturnType<typeof vi.fn>;
}

describe("api client", () => {
  it("sends X-Requested-With: ssa only on state-changing methods", async () => {
    const fetch = mockFetch({ ok: true });
    await api.get("/api/items");
    expect(fetch.mock.calls[0][1]?.headers.get("x-requested-with")).toBeNull();

    await api.post("/api/auth/login", { email: "a@b.c", password: "p" });
    expect(fetch.mock.calls[1][1]?.headers.get("x-requested-with")).toBe("ssa");

    await api.put("/api/sites/x", { name: "n" });
    expect(fetch.mock.calls[2][1]?.headers.get("x-requested-with")).toBe("ssa");

    await api.patch("/api/sites/x", { name: "n" });
    expect(fetch.mock.calls[3][1]?.headers.get("x-requested-with")).toBe("ssa");

    await api.del("/api/sites/x");
    expect(fetch.mock.calls[4][1]?.headers.get("x-requested-with")).toBe("ssa");
  });

  it("includes credentials and JSON content type", async () => {
    const fetch = mockFetch({ ok: true });
    await api.post("/api/x", { a: 1 });
    const init = fetch.mock.calls[0][1];
    expect(init.credentials).toBe("include");
    expect(init.headers.get("content-type")).toBe("application/json");
    expect(init.body).toBe(JSON.stringify({ a: 1 }));
  });

  it("throws ApiError with status and safe message on non-ok", async () => {
    mockFetch({ error: "Invalid email or password." }, 401);
    await expect(api.get("/api/auth/me")).rejects.toMatchObject({ status: 401 });
  });

  it("throws ApiError 401 triggers onUnauthorized handler in browser", async () => {
    let called = false;
    handleUnauthorized(() => { called = true; });
    mockFetch({ error: "Unauthorized" }, 401);
    await expect(api.get("/api/auth/me")).rejects.toBeInstanceOf(ApiError);
    expect(called).toBe(true);
  });

  it("returns parsed JSON on ok", async () => {
    mockFetch({ items: [{ id: "1" }] });
    const data = await api.get<{ items: Array<{ id: string }> }>("/api/items");
    expect(data.items[0].id).toBe("1");
  });

  it("ApiError carries status and safeMessage", () => {
    const e = new ApiError(400, "bad request");
    expect(e.status).toBe(400);
    expect(e.safeMessage).toBe("bad request");
    expect(e.name).toBe("ApiError");
  });
});
