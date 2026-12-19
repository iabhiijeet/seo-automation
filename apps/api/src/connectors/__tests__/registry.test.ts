import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { ConnectorRegistry } from "../registry";
import { FakeConnector } from "./fake-connector";
import type { SiteConfig, ConnectorCredentials } from "../types";

function makeConfig(): SiteConfig {
  return { id: "fake", baseUrl: "http://localhost:9999", rateLimitPerMin: 60, concurrency: 2 };
}

function makeCredentials(): ConnectorCredentials {
  return { apiKey: "test-key" };
}

describe("ConnectorRegistry", () => {
  let registry: ConnectorRegistry;

  beforeEach(() => {
    registry = new ConnectorRegistry();
    registry.register("fake", (config, credentials) => new FakeConnector(config, credentials));
  });

  afterEach(() => {
    // noop
  });

  it("builds registered connector", () => {
    const conn = registry.build("fake", makeConfig(), makeCredentials());
    expect(conn.platform).toBe("fake");
    expect(conn.capabilities.read).toBe(true);
    expect(conn.capabilities.write).toBe(true);
    expect(conn.writableFields).toContain("descriptionHtml");
  });

  it("rejects unknown platform", () => {
    expect(() => registry.build("unknown", makeConfig(), makeCredentials())).toThrow(/Unknown or unregistered platform/);
  });

  it("isRegistered returns true for registered platforms", () => {
    expect(registry.isRegistered("fake")).toBe(true);
    expect(registry.isRegistered("unknown")).toBe(false);
  });

  it("getRegisteredPlatforms returns registered platforms", () => {
    expect(registry.getRegisteredPlatforms()).toContain("fake");
    expect(registry.getRegisteredPlatforms()).not.toContain("unknown");
  });

  it("defaultRegistry registers the real WooCommerce connector", async () => {
    const { defaultRegistry } = await import("../registry.js");
    expect(defaultRegistry.isRegistered("fake")).toBe(false);
    expect(defaultRegistry.isRegistered("WOOCOMMERCE")).toBe(true);
  });
});
