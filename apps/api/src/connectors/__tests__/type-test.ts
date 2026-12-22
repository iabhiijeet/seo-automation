import type { ItemPatch } from "@siteseo/shared";

// Valid patches - only WritableField keys
const _valid1: ItemPatch = { descriptionHtml: "<p>hello</p>" };
const _valid2: ItemPatch = { shortDescription: "short" };
const _valid3: ItemPatch = { seoTitle: "title", seoDescription: "desc" };
const _valid4: ItemPatch = { imageAlt: "alt text" };
const _valid5: ItemPatch = {};

// @ts-expect-error - "price" is not a WritableField key
const _invalid1: ItemPatch = { price: 999 };

// @ts-expect-error - "slug" is not a WritableField key
const _invalid2: ItemPatch = { slug: "my-slug" };

// @ts-expect-error - "sku" is not a WritableField key
const _invalid3: ItemPatch = { sku: "ABC-123" };

// @ts-expect-error - "category" is not a WritableField key
const _invalid4: ItemPatch = { category: ["cat"] };

// @ts-expect-error - arbitrary key is not allowed
const _invalid5: ItemPatch = { randomField: "value" };
