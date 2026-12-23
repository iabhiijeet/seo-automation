import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { NormalizedItem } from "@siteseo/shared";
import { WooCommerceConnector } from "../woocommerce";
import { RankMathSeoAdapter, RANK_MATH_META_KEYS } from "../seo/rank-math";
import { defaultRegistry } from "../registry";
import { ValidationError, TransientError } from "../errors";
import { FakeHttpServer } from "./fake-server";
import type { SiteConfig, ConnectorCredentials } from "../types";

const WC_BASE = "/wp-json/wc/v3/products";

function wcProduct(overrides: Record<string, unknown> = {}) {
  return {
    id: 123,
    name: "Blue Widget",
    slug: "blue-widget",
    permalink: "https://shop.test/product/blue-widget/",
    description: "<p>Long description</p>",
    short_description: "Short description",
    sku: "BW-1",
    type: "simple",
    status: "publish",
    categories: [{ id: 1, name: "Widgets", slug: "widgets" }],
    attributes: [{ name: "Color", options: ["Blue", "Red"] }],
    images: [
      { id: 556, src: "https://shop.test/img-2.jpg", alt: "", position: 2 },
      { id: 555, src: "https://shop.test/img-1.jpg", alt: "Main alt", position: 0 },
    ],
    meta_data: [
      { key: RANK_MATH_META_KEYS.title, value: "Rank Math Title" },
      { key: RANK_MATH_META_KEYS.description, value: "Rank Math Description" },
      { key: RANK_MATH_META_KEYS.focusKeyword, value: "blue widget" },
      { key: "rank_math_seo_score", value: 88 },
    ],
    ...overrides,
  };
}

function makeConfig(overrides: Partial<SiteConfig> = {}): SiteConfig {
  return {
    id: "site-1",
    baseUrl: "http://localhost:9999",
    platform: "WOOCOMMERCE",
    seoPlugin: "RANKMATH",
    rateLimitPerMin: 6000,
    concurrency: 5,
    ...overrides,
  };
}

function makeCredentials(overrides: Partial<ConnectorCredentials> = {}): ConnectorCredentials {
  return {
    consumerKey: "ck_test_key",
    consumerSecret: "cs_test_secret",
    wpUsername: "wp_admin",
    wpAppPassword: "wp app password value",
    ...overrides,
  };
}

function basicHeader(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

describe("RankMathSeoAdapter", () => {
  const adapter = new RankMathSeoAdapter();

  it("reads Rank Math keys from WooCommerce meta_data", () => {
    const item = {
      externalId: "1",
      contentType: "product",
      title: "T",
      slug: "t",
      url: "https://shop.test/product/t/",
      descriptionHtml: "",
      shortDescription: "",
      category: [],
      brand: null,
      sku: null,
      attributes: [],
      images: [],
      seo: { title: "", description: "", focusKeyword: "" },
      extra: {
        metaData: {
          [RANK_MATH_META_KEYS.title]: "SEO Title",
          [RANK_MATH_META_KEYS.description]: "SEO Description",
          [RANK_MATH_META_KEYS.focusKeyword]: "focus phrase",
        },
      },
    } as NormalizedItem;

    expect(adapter.readSeo(item)).toEqual({
      title: "SEO Title",
      description: "SEO Description",
      focusKeyword: "focus phrase",
    });
  });

  it("builds a meta_data write payload for defined SEO fields only", () => {
    expect(
      adapter.buildSeoWrite({
        title: "New Title",
        description: "New Description",
        focusKeyword: undefined as unknown as string,
      })
    ).toEqual({
      meta_data: [
        { key: RANK_MATH_META_KEYS.title, value: "New Title" },
        { key: RANK_MATH_META_KEYS.description, value: "New Description" },
      ],
    });
  });

  it("verifies SEO fields exactly", () => {
    const expected = { title: "A", description: "B", focusKeyword: "C" };
    expect(adapter.verifySeo(expected, { ...expected })).toBe(true);
    expect(adapter.verifySeo(expected, { ...expected, title: "D" })).toBe(false);
  });
});

describe("WooCommerceConnector", () => {
  let server: FakeHttpServer;
  let connector: WooCommerceConnector;

  beforeEach(async () => {
    server = new FakeHttpServer();
    await server.start();
    connector = new WooCommerceConnector(
      makeConfig({ baseUrl: server.url }),
      makeCredentials(),
      {
        fetchFn: ((url: string | URL | Request, init?: RequestInit) =>
          globalThis.fetch(url as string, init)) as typeof fetch,
        baseDelayMs: 1,
        maxDelayMs: 5,
      }
    );
  });

  afterEach(async () => {
    await server.stop();
    vi.restoreAllMocks();
  });

  it("is registered as WOOCOMMERCE in defaultRegistry", () => {
    expect(defaultRegistry.isRegistered("WOOCOMMERCE")).toBe(true);
    const built = defaultRegistry.build(
      "WOOCOMMERCE",
      makeConfig({ baseUrl: "https://shop.test" }),
      makeCredentials()
    );
    expect(built.platform).toBe("WOOCOMMERCE");
  });

  it("normalizes product data including Rank Math SEO and main image", async () => {
    server.get(`${WC_BASE}/123`, () => ({
      status: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(wcProduct()),
    }));

    const { item, raw } = await connector.getItem("123");

    expect(item.externalId).toBe("123");
    expect(item.contentType).toBe("product");
    expect(item.title).toBe("Blue Widget");
    expect(item.slug).toBe("blue-widget");
    expect(item.url).toBe("https://shop.test/product/blue-widget/");
    expect(item.descriptionHtml).toBe("<p>Long description</p>");
    expect(item.shortDescription).toBe("Short description");
    expect(item.category).toEqual(["Widgets"]);
    expect(item.brand).toBeNull();
    expect(item.sku).toBe("BW-1");
    expect(item.attributes).toEqual([{ name: "Color", values: ["Blue", "Red"] }]);
    expect(item.images).toHaveLength(2);
    expect(item.seo).toEqual({
      title: "Rank Math Title",
      description: "Rank Math Description",
      focusKeyword: "blue widget",
    });
    expect(item.extra).toEqual({ type: "simple", status: "publish" });
    expect(connector.getMainImage(item)).toEqual({
      ref: "555",
      url: "https://shop.test/img-1.jpg",
      alt: "Main alt",
    });
    expect(raw).toMatchObject({ id: 123 });
    expect(server.requests[0].headers.authorization).toBe(
      basicHeader("ck_test_key", "cs_test_secret")
    );
  });

  it("paginates with page-number cursor, status filter, and X-WP-TotalPages", async () => {
    const seen: Array<{ page: string | null; status: string | null; perPage: string | null }> = [];
    server.get(WC_BASE, (url) => {
      const u = new URL(url, "http://localhost");
      const page = u.searchParams.get("page");
      const status = u.searchParams.get("status");
      seen.push({ page, status, perPage: u.searchParams.get("per_page") });
      if (page === "1") {
        return {
          status: 200,
          headers: { "X-WP-TotalPages": "2" },
          body: JSON.stringify([
            wcProduct({ id: 101, name: "One", slug: "one" }),
            wcProduct({ id: 102, name: "Two", slug: "two" }),
          ]),
        };
      }
      return {
        status: 200,
        headers: { "X-WP-TotalPages": "2" },
        body: JSON.stringify([wcProduct({ id: 103, name: "Three", slug: "three" })]),
      };
    });

    const page1 = await connector.listItems(undefined, 2, { status: "publish" });
    expect(page1.items.map((i) => i.externalId)).toEqual(["101", "102"]);
    expect(page1.items[0]).toMatchObject({
      title: "One",
      slug: "one",
      url: "https://shop.test/product/blue-widget/",
      imageUrl: "https://shop.test/img-1.jpg",
    });
    expect(page1.nextCursor).toBe("2");

    const page2 = await connector.listItems(page1.nextCursor, 2, { status: "publish" });
    expect(page2.items.map((i) => i.externalId)).toEqual(["103"]);
    expect(page2.nextCursor).toBeUndefined();

    expect(seen).toEqual([
      { page: "1", status: "publish", perPage: "2" },
      { page: "2", status: "publish", perPage: "2" },
    ]);
  });

  it("resolves IDs, URLs, and slugs, returning notFound on 404 or empty slug lookup", async () => {
    server.get(`${WC_BASE}/123`, () => ({
      status: 200,
      headers: {},
      body: JSON.stringify(wcProduct()),
    }));
    server.get(`${WC_BASE}/999`, () => ({ status: 404, headers: {}, body: JSON.stringify({ code: "not_found" }) }));
    server.get(WC_BASE, (url) => {
      const u = new URL(url, "http://localhost");
      if (u.searchParams.get("slug") === "blue-widget") {
        return { status: 200, headers: {}, body: JSON.stringify([wcProduct()]) };
      }
      return { status: 200, headers: {}, body: JSON.stringify([]) };
    });

    const byId = await connector.resolveItem("123");
    expect(byId).toMatchObject({ externalId: "123", title: "Blue Widget" });

    const byUrl = await connector.resolveItem("https://shop.test/product/blue-widget/");
    expect(byUrl).toMatchObject({ externalId: "123", slug: "blue-widget" });

    const missingId = await connector.resolveItem("999");
    expect(missingId).toMatchObject({ kind: "notFound" });

    const missingSlug = await connector.resolveItem("no-such-product");
    expect(missingSlug).toMatchObject({ kind: "notFound" });
  });

  it("gets totals per status from X-WP-Total headers", async () => {
    const totalsByStatus: Record<string, string> = {
      publish: "13599",
      draft: "2",
      private: "1",
      pending: "0",
    };
    server.get(WC_BASE, (url) => {
      const u = new URL(url, "http://localhost");
      const status = u.searchParams.get("status") ?? "publish";
      return {
        status: 200,
        headers: { "X-WP-Total": totalsByStatus[status] ?? "0" },
        body: JSON.stringify([]),
      };
    });

    const totals = await connector.getTotals();
    expect(totals).toEqual({ publish: 13599, draft: 2, private: 1, pending: 0 });
  });

  it("rejects non-writable fields before any network request", async () => {
    await expect(
      connector.updateItem("123", { price: 5 } as any)
    ).rejects.toBeInstanceOf(ValidationError);
    expect(server.requests).toHaveLength(0);
  });

  it("maps allowed content and Rank Math SEO fields to WooCommerce PUT body", async () => {
    server.put(`${WC_BASE}/123`, () => ({ status: 200, headers: {}, body: JSON.stringify({ id: 123 }) }));

    await connector.updateItem("123", {
      descriptionHtml: "<p>New description</p>",
      shortDescription: "New short",
      seoTitle: "New SEO title",
      seoDescription: "New SEO description",
    });

    expect(server.requests).toHaveLength(1);
    const req = server.requests[0];
    expect(req.method).toBe("PUT");
    expect(req.url).toBe(`${WC_BASE}/123`);
    expect(req.headers.authorization).toBe(basicHeader("ck_test_key", "cs_test_secret"));
    expect(JSON.parse(req.body)).toEqual({
      description: "<p>New description</p>",
      short_description: "New short",
      meta_data: [
        { key: "rank_math_title", value: "New SEO title" },
        { key: "rank_math_description", value: "New SEO description" },
      ],
    });
  });

  it("updates main image alt via WordPress media and preserves original description", async () => {
    server.get(`${WC_BASE}/123`, () => ({
      status: 200,
      headers: {},
      body: JSON.stringify(wcProduct()),
    }));
    server.get("/wp-json/wp/v2/media/555", () => ({
      status: 200,
      headers: {},
      body: JSON.stringify({
        id: 555,
        description: { raw: "Original media description" },
      }),
    }));
    server.post("/wp-json/wp/v2/media/555", () => ({
      status: 200,
      headers: {},
      body: JSON.stringify({ id: 555, alt_text: "New image alt" }),
    }));

    await connector.updateItem("123", { imageAlt: "New image alt" });

    expect(server.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      `GET ${WC_BASE}/123`,
      "GET /wp-json/wp/v2/media/555?context=edit",
      "POST /wp-json/wp/v2/media/555",
    ]);
    expect(server.requests[0].headers.authorization).toBe(
      basicHeader("ck_test_key", "cs_test_secret")
    );
    expect(server.requests[2].headers.authorization).toBe(
      basicHeader("wp_admin", "wp app password value")
    );
    expect(JSON.parse(server.requests[2].body)).toEqual({
      alt_text: "New image alt",
      description: "Original media description",
    });
    expect(server.requests.some((r) => r.method === "PUT")).toBe(false);
  });

  it("does not POST alt text when reading the original media description fails", async () => {
    const fastConnector = new WooCommerceConnector(
      makeConfig({ baseUrl: server.url }),
      makeCredentials(),
      {
        fetchFn: ((url: string | URL | Request, init?: RequestInit) =>
          globalThis.fetch(url as string, init)) as typeof fetch,
        maxAttempts: 1,
        baseDelayMs: 1,
        maxDelayMs: 5,
      }
    );
    server.get(`${WC_BASE}/123`, () => ({
      status: 200,
      headers: {},
      body: JSON.stringify(wcProduct()),
    }));
    server.get("/wp-json/wp/v2/media/555", () => ({
      status: 500,
      headers: {},
      body: "server error",
    }));
    server.post("/wp-json/wp/v2/media/555", () => ({ status: 200, headers: {}, body: "{}" }));

    await expect(fastConnector.updateItem("123", { imageAlt: "New alt" })).rejects.toBeInstanceOf(
      TransientError
    );
    expect(server.requests.some((r) => r.method === "POST")).toBe(false);
  });

  it("testConnection performs GETs only and reports imageAlt true when WP users/me and media GET pass", async () => {
    server.get(WC_BASE, () => ({
      status: 200,
      headers: {},
      body: JSON.stringify([wcProduct()]),
    }));
    server.get("/wp-json/wp/v2/users/me", () => ({
      status: 200,
      headers: {},
      body: JSON.stringify({ id: 53, name: "Editor" }),
    }));
    server.get("/wp-json/wp/v2/media/555", () => ({
      status: 200,
      headers: {},
      body: JSON.stringify({ id: 555, alt_text: "Main alt" }),
    }));

    const ok = await connector.testConnection();
    expect(ok).toBe(true);
    expect(connector.capabilities).toMatchObject({
      read: true,
      write: true, // declared static capability; NOT claimed as verified by testConnection
      seo: true,
      imageAlt: true,
    });
    const details = Object.fromEntries(connector.getCapabilityDetails().map((d) => [d.name, d]));
    expect(details.read.status).toBe("ok");
    expect(details.write.status).toBe("unverified");
    expect(details.seo.status).toBe("ok");
    expect(details.imageAlt.status).toBe("ok");
    expect(connector.writableFields).toContain("imageAlt");
    expect(server.requests.every((r) => r.method === "GET")).toBe(true);
    expect(server.requests.map((r) => r.url)).toEqual([
      `${WC_BASE}?per_page=1`,
      "/wp-json/wp/v2/users/me",
      "/wp-json/wp/v2/media/555",
    ]);
    expect(server.requests[1].headers.authorization).toBe(
      basicHeader("wp_admin", "wp app password value")
    );
  });

  it("testConnection leaves write unverified until a product write actually succeeds", async () => {
    server.get(WC_BASE, () => ({
      status: 200,
      headers: {},
      body: JSON.stringify([wcProduct()]),
    }));
    server.put("/wp-json/wc/v3/products/123", () => ({
      status: 200,
      headers: {},
      body: JSON.stringify(wcProduct()),
    }));

    expect(await connector.testConnection()).toBe(true);
    let details = Object.fromEntries(connector.getCapabilityDetails().map((d) => [d.name, d]));
    expect(details.write.status).toBe("unverified");
    expect(details.write.detail).toContain("read-only");

    await connector.updateItem("123", { descriptionHtml: "<p>updated</p>" });
    details = Object.fromEntries(connector.getCapabilityDetails().map((d) => [d.name, d]));
    expect(details.write.status).toBe("ok");
  });

  it("testConnection reports imageAlt false when WP users/me does not return 200, even if media GET works", async () => {
    server.get(WC_BASE, () => ({
      status: 200,
      headers: {},
      body: JSON.stringify([wcProduct()]),
    }));
    server.get("/wp-json/wp/v2/users/me", () => ({
      status: 204,
      headers: {},
      body: "",
    }));
    server.get("/wp-json/wp/v2/media/555", () => ({
      status: 200,
      headers: {},
      body: JSON.stringify({ id: 555 }),
    }));

    expect(await connector.testConnection()).toBe(true);
    expect(connector.capabilities.imageAlt).toBe(false);
    const details = Object.fromEntries(connector.getCapabilityDetails().map((d) => [d.name, d]));
    expect(details.imageAlt.status).toBe("unverified");
    expect(details.imageAlt.detail).toContain("returned 204");
    expect(server.requests.map((r) => r.url)).toEqual([
      `${WC_BASE}?per_page=1`,
      "/wp-json/wp/v2/users/me",
    ]);
  });

  it("testConnection reports imageAlt false when WP users/me fails, even if products GET works", async () => {
    server.get(WC_BASE, () => ({
      status: 200,
      headers: {},
      body: JSON.stringify([wcProduct()]),
    }));
    server.get("/wp-json/wp/v2/users/me", () => ({
      status: 401,
      headers: {},
      body: JSON.stringify({ code: "rest_not_logged_in" }),
    }));

    const ok = await connector.testConnection();
    expect(ok).toBe(true);
    expect(connector.capabilities.imageAlt).toBe(false);
    expect(server.requests.map((r) => r.url)).toEqual([
      `${WC_BASE}?per_page=1`,
      "/wp-json/wp/v2/users/me",
    ]);
    expect(server.requests.every((r) => r.method === "GET")).toBe(true);
  });

  it("testConnection reports imageAlt false when media GET fails and resets stale true state", async () => {
    server.get(WC_BASE, () => ({
      status: 200,
      headers: {},
      body: JSON.stringify([wcProduct()]),
    }));
    server.get("/wp-json/wp/v2/users/me", () => ({ status: 200, headers: {}, body: "{}" }));
    server.get("/wp-json/wp/v2/media/555", () => ({
      status: 200,
      headers: {},
      body: JSON.stringify({ id: 555 }),
    }));

    expect(await connector.testConnection()).toBe(true);
    expect(connector.capabilities.imageAlt).toBe(true);

    server.get("/wp-json/wp/v2/media/555", () => ({
      status: 404,
      headers: {},
      body: JSON.stringify({ code: "rest_post_invalid_id" }),
    }));
    expect(await connector.testConnection()).toBe(true);
    expect(connector.capabilities.imageAlt).toBe(false);
    expect(server.requests.every((r) => r.method === "GET")).toBe(true);
  });

  it("testConnection without WP credentials keeps imageAlt false and only checks WooCommerce", async () => {
    const noWp = new WooCommerceConnector(
      makeConfig({ baseUrl: server.url }),
      { consumerKey: "ck_test_key", consumerSecret: "cs_test_secret" },
      {
        fetchFn: ((url: string | URL | Request, init?: RequestInit) =>
          globalThis.fetch(url as string, init)) as typeof fetch,
      }
    );
    server.get(WC_BASE, () => ({
      status: 200,
      headers: {},
      body: JSON.stringify([wcProduct()]),
    }));

    expect(await noWp.testConnection()).toBe(true);
    expect(noWp.capabilities.imageAlt).toBe(false);
    expect(noWp.writableFields).not.toContain("imageAlt");
    expect(server.requests.map((r) => r.url)).toEqual([`${WC_BASE}?per_page=1`]);
  });

  it("redacts WooCommerce and WordPress secrets from connector logs", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const canaryKey = "ck_canary_secret_value_123";
    const canarySecret = "cs_canary_secret_value_456";
    const canaryWpPass = "wp canary password 789";
    const redactingConnector = new WooCommerceConnector(
      makeConfig({ baseUrl: server.url }),
      {
        consumerKey: canaryKey,
        consumerSecret: canarySecret,
        wpUsername: "wp_admin",
        wpAppPassword: canaryWpPass,
      },
      {
        fetchFn: ((url: string | URL | Request, init?: RequestInit) =>
          globalThis.fetch(url as string, init)) as typeof fetch,
      }
    );
    server.get(WC_BASE, () => ({
      status: 200,
      headers: {},
      body: JSON.stringify([wcProduct()]),
    }));
    server.get("/wp-json/wp/v2/users/me", () => ({ status: 200, headers: {}, body: "{}" }));
    server.get("/wp-json/wp/v2/media/555", () => ({ status: 200, headers: {}, body: "{}" }));

    await redactingConnector.testConnection();

    const logOutput = logSpy.mock.calls.map((args) => args.join(" ")).join("\n");
    expect(logOutput).not.toContain(canaryKey);
    expect(logOutput).not.toContain(canarySecret);
    expect(logOutput).not.toContain(canaryWpPass);
    expect(logOutput).toContain("[REDACTED]");
  });
});
