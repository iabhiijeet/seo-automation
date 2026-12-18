import type { ItemPatch } from "@siteseo/shared";

// Valid patches - only WritableField keys
const valid1: ItemPatch = { descriptionHtml: "<p>hello</p>" };
const valid2: ItemPatch = { shortDescription: "short" };
const valid3: ItemPatch = { seoTitle: "title", seoDescription: "desc" };
const valid4: ItemPatch = { imageAlt: "alt text" };
const valid5: ItemPatch = {};

// @ts-expect-error - "price" is not a WritableField key
const invalid1: ItemPatch = { price: 999 };

// @ts-expect-error - "slug" is not a WritableField key
const invalid2: ItemPatch = { slug: "my-slug" };

// @ts-expect-error - "sku" is not a WritableField key
const invalid3: ItemPatch = { sku: "ABC-123" };

// @ts-expect-error - "category" is not a WritableField key
const invalid4: ItemPatch = { category: ["cat"] };

// @ts-expect-error - arbitrary key is not allowed
const invalid5: ItemPatch = { randomField: "value" };
