import { describe, it, expect } from "vitest";
import {
  parseItemIds, parsePositiveInt, parseCostCap,
  formatRate, formatEta, batchStatusVariant,
  canPause, canResume, canCancel, canRetryFailed,
  parseBatchesSearch, batchesSearchToParams,
} from "./batches-utils";

describe("batches utils", () => {
  it("parses ids from mixed separators and dedupes", () => {
    expect(parseItemIds("a, b\nc; b  d")).toEqual(["a", "b", "c", "d"]);
    expect(parseItemIds("   ")).toEqual([]);
  });

  it("parses positive ints and rejects invalid input", () => {
    expect(parsePositiveInt("10")).toBe(10);
    expect(parsePositiveInt("0")).toBeNull();
    expect(parsePositiveInt("-1")).toBeNull();
    expect(parsePositiveInt("1.2")).toBeNull();
    expect(parsePositiveInt("abc")).toBeNull();
  });

  it("parses optional cost cap", () => {
    expect(parseCostCap("")).toBeUndefined();
    expect(parseCostCap("2.5")).toBe(2.5);
    expect(parseCostCap("0")).toBeNull();
    expect(parseCostCap("nope")).toBeNull();
  });

  it("formats rate and ETA", () => {
    expect(formatRate(12.345)).toBe("12.3/min");
    expect(formatEta(null)).toBe("—");
    expect(formatEta(30)).toBe("~30s");
    expect(formatEta(90)).toBe("~2m");
  });

  it("maps statuses to badge variants and actions", () => {
    expect(batchStatusVariant("COMPLETED")).toBe("success");
    expect(batchStatusVariant("STOPPED_BY_GUARD")).toBe("destructive");
    expect(canPause("RUNNING")).toBe(true);
    expect(canPause("COMPLETED")).toBe(false);
    expect(canResume("PAUSED")).toBe(true);
    expect(canCancel("FAILED")).toBe(false);
    expect(canRetryFailed("FAILED")).toBe(true);
    expect(canRetryFailed("RUNNING")).toBe(false);
  });

  it("round-trips batch list URL state", () => {
    const params = new URLSearchParams("siteId=s1&status=RUNNING&step=GENERATE");
    const state = parseBatchesSearch(params);
    expect(state).toEqual({ siteId: "s1", status: "RUNNING", step: "GENERATE" });
    expect(batchesSearchToParams(state).toString()).toBe("siteId=s1&status=RUNNING&step=GENERATE");
  });
});
