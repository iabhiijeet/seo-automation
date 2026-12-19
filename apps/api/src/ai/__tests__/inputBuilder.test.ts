import { describe, it, expect } from "vitest";
import { buildInput } from "../inputBuilder";
import type { NormalizedItem } from "@siteseo/shared";
import type { SiteAIConfig } from "../types";

const baseItem: NormalizedItem = {
  externalId: "1001",
  contentType: "product",
  title: "Drools Ocean Fish Kitten Dry Food",
  slug: "drools-kitten",
  url: "https://example.com/p/1001",
  descriptionHtml: "<p>Great food.</p><nav>menu</nav><footer>foot</footer> $12.00 Limited time offer",
  shortDescription: "<p>Short</p> Rs. 500 sale",
  category: ["Cat Food", "Kitten Food"],
  brand: "Drools",
  sku: "SKU-1",
  attributes: [{ name: "Size", values: ["4kg", "1.2kg"] }],
  images: [{ ref: "img1", url: "https://example.com/img.png", alt: "", position: 1 }],
  seo: { title: "Old title", description: "Old desc", focusKeyword: "kitten food" },
  extra: {},
};

const baseSite: SiteAIConfig = { storeName: "fifozone.com" };

describe("buildInput", () => {
  it("strips prices, offers, nav/footer, and HTML noise", () => {
    const { system, user, product } = buildInput(baseItem, baseSite);

    expect(system).toContain("AI prompt version: 1");
    expect(system).toContain("senior e-commerce SEO strategist");

    expect(user).toContain("Name: Drools Ocean Fish Kitten Dry Food");
    expect(user).toContain("Brand: Drools");
    expect(user).toContain("Categories: Cat Food, Kitten Food");
    expect(user).toContain("Attributes: Size: 4kg, 1.2kg");

    // prices and offer words stripped
    expect(user).not.toContain("$12.00");
    expect(user).not.toContain("Rs. 500");
    expect(user).not.toContain("sale");
    expect(user).not.toContain("Limited time");
    // nav/footer stripped
    expect(user).not.toContain("menu");
    expect(user).not.toContain("foot");
  });

  it("excludes missing optional fields", () => {
    const item: NormalizedItem = { ...baseItem, title: "Plain Product", brand: null, category: [] };
    const { user } = buildInput(item, {});
    expect(user).toContain("Name: Plain Product");
    expect(user).not.toContain("Brand:");
    expect(user).not.toContain("Categories:");
  });

  it("lists supplied internal links and (none supplied) when empty", () => {
    const { user, links } = buildInput(
      baseItem,
      baseSite,
      [{ url: "/related/a", title: "Related A" }, { url: "/related/b" }]
    );
    expect(user).toContain("/related/a (Related A)");
    expect(user).toContain("/related/b");
    expect(links).toHaveLength(2);

    const { user: emptyUser } = buildInput(baseItem, baseSite, []);
    expect(emptyUser).toContain("(none supplied)");
  });

  it("includes site config fields when present", () => {
    const { user } = buildInput(
      baseItem,
      { ...baseSite, language: "en", tone: "helpful", currency: "INR" }
    );
    expect(user).toContain("Language: en");
    expect(user).toContain("Tone: helpful");
    expect(user).toContain("Currency: INR");
    expect(user).toContain("Store name: fifozone.com");
  });
});
