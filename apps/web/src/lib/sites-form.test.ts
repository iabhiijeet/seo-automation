import { describe, it, expect } from "vitest";
import {
  emptyForm,
  validateSitesForm,
  buildSitePayload,
  type FormState,
} from "./sites-form";

function base(over: Partial<FormState> = {}): FormState {
  return { ...emptyForm(), name: "My Site", baseUrl: "https://example.com", ...over };
}

describe("validateSitesForm", () => {
  it("requires a name", () => {
    expect(validateSitesForm(base({ name: "" }))).toBe("Name is required.");
  });
  it("requires https base URL", () => {
    expect(validateSitesForm(base({ baseUrl: "http://example.com" }))).toBe("Base URL must use https://.");
    expect(validateSitesForm(base({ baseUrl: "example.com" }))).toBe("Base URL must use https://.");
  });
  it("enforces rate limit 1-600", () => {
    expect(validateSitesForm(base({ rateLimitPerMin: "0" }))).toMatch(/1–600/);
    expect(validateSitesForm(base({ rateLimitPerMin: "601" }))).toMatch(/1–600/);
    expect(validateSitesForm(base({ rateLimitPerMin: "60" }))).toBeNull();
  });
  it("enforces concurrency 1-10", () => {
    expect(validateSitesForm(base({ concurrency: "0" }))).toMatch(/1–10/);
    expect(validateSitesForm(base({ concurrency: "11" }))).toMatch(/1–10/);
  });
  it("validates webhook URL when provided", () => {
    expect(validateSitesForm(base({ webhookUrl: "http://x" }))).toMatch(/https/);
    expect(validateSitesForm(base({ webhookUrl: "" }))).toBeNull();
  });
  it("accepts a valid form", () => {
    expect(validateSitesForm(base())).toBeNull();
  });
});

describe("buildSitePayload", () => {
  it("omits credentials when none provided (create)", () => {
    const payload = buildSitePayload(base(), false);
    expect(payload.credentials).toBeUndefined();
  });
  it("sends provided credentials (create)", () => {
    const f = base({ credentials: { consumer_key: "ck", consumer_secret: "cs" } });
    const payload = buildSitePayload(f, false);
    expect(payload.credentials).toEqual({ consumer_key: "ck", consumer_secret: "cs" });
  });
  it("sends null for removed credentials (edit)", () => {
    const f = base({ platform: "WOOCOMMERCE", removedCredentials: ["consumer_secret"], credentials: {} });
    const payload = buildSitePayload(f, true);
    expect(payload.credentials).toEqual({ consumer_secret: null });
  });
  it("omits brandVoice when empty on edit (keep existing)", () => {
    const payload = buildSitePayload(base({ brandVoice: "" }), true);
    expect(payload).not.toHaveProperty("brandVoice");
  });
  it("sends empty brandVoice on create", () => {
    const payload = buildSitePayload(base({ brandVoice: "" }), false);
    expect(payload.brandVoice).toBe("");
  });
  it("sends null webhookUrl on create when empty, omits on edit when empty", () => {
    expect(buildSitePayload(base({ webhookUrl: "" }), false)).toHaveProperty("webhookUrl", null);
    expect(buildSitePayload(base({ webhookUrl: "" }), true)).not.toHaveProperty("webhookUrl");
  });
  it("sends webhookUrl when provided on edit", () => {
    const payload = buildSitePayload(base({ webhookUrl: "https://hooks.example.com/x" }), true);
    expect(payload.webhookUrl).toBe("https://hooks.example.com/x");
  });
  it("always includes allowImageAltWrite", () => {
    expect(buildSitePayload(base({ allowImageAltWrite: true }), false)).toHaveProperty(
      "allowImageAltWrite",
      true
    );
  });
});
