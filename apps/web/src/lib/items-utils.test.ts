import { describe, it, expect } from "vitest";
import {
  parseItemsSearch,
  itemsSearchToParams,
  itemsUrl,
  toggleId,
  selectAllOnPage,
  capBulkIds,
  runBulkSequential,
  BULK_CAP,
  DEFAULT_ITEMS_STATE,
} from "./items-utils";

describe("items URL state round trip", () => {
  it("parses and re-serializes defaults minimally", () => {
    const state = parseItemsSearch(new URLSearchParams(""));
    expect(state).toEqual(DEFAULT_ITEMS_STATE);
    expect(itemsSearchToParams(state).toString()).toBe("");
  });

  it("round trips a full filter set", () => {
    const params = new URLSearchParams(
      "siteId=s1&status=PENDING,APPROVED&search=widget&sort=title&order=asc&page=3&pageSize=10"
    );
    const state = parseItemsSearch(params);
    expect(state.siteId).toBe("s1");
    expect(state.status).toEqual(["PENDING", "APPROVED"]);
    expect(state.search).toBe("widget");
    expect(state.sort).toBe("title");
    expect(state.order).toBe("asc");
    expect(state.page).toBe(3);
    expect(state.pageSize).toBe(10);
    expect(itemsSearchToParams(state).toString()).toBe(params.toString());
  });

  it("clamps invalid page/pageSize and sort/order", () => {
    const state = parseItemsSearch(new URLSearchParams("page=-2&pageSize=0&sort=bogus&order=bogus"));
    expect(state.page).toBe(1);
    expect(state.pageSize).toBe(20);
    expect(state.sort).toBe("updatedAt");
    expect(state.order).toBe("desc");
  });

  it("builds a shareable URL", () => {
    const url = itemsUrl({ ...DEFAULT_ITEMS_STATE, siteId: "s1", status: ["PENDING"] });
    expect(url).toContain("siteId=s1");
    expect(url).toContain("status=PENDING");
  });
});

describe("selection", () => {
  it("toggles ids", () => {
    let s = new Set<string>();
    s = toggleId(s, "a");
    expect(s.has("a")).toBe(true);
    s = toggleId(s, "a");
    expect(s.has("a")).toBe(false);
  });

  it("select all on page selects all, and second click clears", () => {
    const ids = ["a", "b", "c"];
    const sel = selectAllOnPage(ids, new Set());
    expect(sel.size).toBe(3);
    const cleared = selectAllOnPage(ids, sel);
    expect(cleared.size).toBe(0);
  });

  it("select all on page adds when partially selected", () => {
    const sel = selectAllOnPage(["a", "b", "c"], new Set(["a"]));
    expect(sel.size).toBe(3);
  });
});

describe("bulk cap", () => {
  it("caps ids at BULK_CAP (25)", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `i${i}`);
    expect(capBulkIds(ids).length).toBe(BULK_CAP);
    expect(BULK_CAP).toBe(25);
  });
});

describe("runBulkSequential", () => {
  it("runs actions sequentially and reports per-item results", async () => {
    const order: string[] = [];
    const { results, cancelled } = await runBulkSequential(["a", "b", "c"], async (id) => {
      order.push(id);
      return { id };
    });
    expect(order).toEqual(["a", "b", "c"]);
    expect(cancelled).toBe(false);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("caps at BULK_CAP", async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `i${i}`);
    const called: string[] = [];
    await runBulkSequential(ids, async (id) => {
      called.push(id);
      return id;
    });
    expect(called.length).toBe(BULK_CAP);
  });

  it("supports cancellation mid-run", async () => {
    let done = 0;
    let cancelled = false;
    const { results, cancelled: wasCancelled } = await runBulkSequential(
      ["a", "b", "c", "d"],
      async () => {
        done += 1;
        if (done === 2) cancelled = true;
        return "ok";
      },
      { shouldCancel: () => cancelled }
    );
    expect(wasCancelled).toBe(true);
    expect(results.length).toBe(2);
  });

  it("captures per-item errors without stopping", async () => {
    const { results } = await runBulkSequential(["a", "b", "c"], async (id) => {
      if (id === "b") throw new Error("boom");
      return id;
    });
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(false);
    expect(results[1].error).toBe("boom");
    expect(results[2].ok).toBe(true);
  });

  it("reports progress", async () => {
    const progress: [number, number][] = [];
    await runBulkSequential(["a", "b"], async (id) => id, {
      onProgress: (d, t) => progress.push([d, t]),
    });
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });
});
