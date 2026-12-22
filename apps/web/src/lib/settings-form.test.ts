import { describe, it, expect } from "vitest";
import { settingsToForm, validateSettingsForm, isAdmin } from "./settings-form";
import type { AppSettings } from "./api";

const base: AppSettings = {
  fetchMaxItemsPerBatch: 500,
  generateMaxItemsPerBatch: 200,
  publishMaxItemsPerBatch: 50,
  generateCostCapUsd: 5,
  circuitBreakerConsecutive: 5,
  circuitBreakerRatePct: 30,
  circuitBreakerMinSamples: 10,
  llmProvider: "mock",
  llmModel: "mock-model",
  hasLlmKey: false,
  autoPublishEnabled: false,
};

describe("settings form", () => {
  it("maps settings to form strings", () => {
    expect(settingsToForm(base).publishMaxItemsPerBatch).toBe("50");
  });

  it("validates and returns a typed patch", () => {
    const result = validateSettingsForm({
      fetchMaxItemsPerBatch: "100",
      generateMaxItemsPerBatch: "20",
      publishMaxItemsPerBatch: "10",
      generateCostCapUsd: "2.5",
      circuitBreakerConsecutive: "3",
      circuitBreakerRatePct: "25",
      circuitBreakerMinSamples: "15",
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.patch.generateCostCapUsd).toBe(2.5);
  });

  it("rejects invalid values with field errors", () => {
    const result = validateSettingsForm({
      ...settingsToForm(base),
      publishMaxItemsPerBatch: "-1",
      generateCostCapUsd: "nope",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.publishMaxItemsPerBatch).toMatch(/between/);
      expect(result.errors.generateCostCapUsd).toMatch(/number/);
    }
  });

  it("detects admin role", () => {
    expect(isAdmin({ role: "admin" } as any)).toBe(true);
    expect(isAdmin({ role: "member" } as any)).toBe(false);
    expect(isAdmin(undefined)).toBe(false);
  });
});
