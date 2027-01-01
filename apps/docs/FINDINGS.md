# FINDINGS

API and platform findings for SiteSEO Automator. Every claim about an external API must be marked **Verified**, **Assumed**, or **Open**. No entry may move to Verified until tested against a live endpoint.

## Verified

- WooCommerce REST API v3 `GET /wp-json/wc/v3/products/{id}` returns `200` with full product data (tested against fifozone.com, product ID 186782).
- Basic auth with `WOOCOMMERCE_CONSUMER_KEY` / `WOOCOMMERCE_CONSUMER_SECRET` works for WooCommerce endpoints — no 401/403 for valid credentials.
- Site product count: 13,599 products (`X-WP-Total` header).
- Rank Math SEO data is stored in WooCommerce product `meta_data` — 6 keys confirmed on product 186782: `rank_math_title`, `rank_math_description`, `rank_math_focus_keyword`, `rank_math_seo_score`, `rank_math_contentai_score`, `rank_math_internal_links_processed`.
- WooCommerce REST API v3 `PUT /wp-json/wc/v3/products/{id}` returns `200` for `meta_data` updates including `rank_math_title`, `rank_math_description`, `rank_math_focus_keyword` (Approach A, tested against fifozone.com, product ID 186782). Write confirmed; only meta_data changed, all other fields unchanged. Restore PUT also returns `200` and product matches original after read-back.
- Public product page reflects Rank Math meta changes immediately: `<title>`, `<meta name="description">`, and `og:title` all contain test values after cache-busting fetch (`?seo_test=<timestamp>`). LiteSpeed page caching header present (`x-litespeed-cache: miss`) but did not delay the update in this test.
- 404 handling confirmed: invalid product IDs return `woocommerce_rest_product_invalid_id` with a clear error body.
- WordPress core REST index `GET /wp-json/` returns `200` with NO Authorization header (public). Server: LiteSpeed, X-Powered-By: PHP/8.3.38.
- Rank Math REST routes enumerated under `rankmath/v1` namespace (no Yoast routes present). Routes include: `GET /rankmath/v1`, `POST/PUT/PATCH /rankmath/v1/saveModule`, `POST /rankmath/v1/updateMeta`, `POST /rankmath/v1/updateMetaBulk`, `POST /rankmath/v1/updateRedirection`, `POST /rankmath/v1/updateSchemas`, and many more. Raw index saved to `scripts/out/wp-index.json` (gitignored).
- `rank_math_seo_score` unchanged after Rank Math meta write — no side effect detected.
- WordPress application password auth works: `GET /wp-json/wp/v2/users/me` returns `200` with valid app password (user ID 53, "Akash Kumar").
- Media attachment write: `POST /wp-json/wp/v2/media/{id}` with `alt_text` returns `200` (tested attachment ID 186783). `alt_text` changed successfully; `title`, `caption`, `source_url`, `slug` unchanged. Restore PASS; product images (ids and src) unchanged via wc/v3.
- Shared-attachment risk check: searched first 100 products — image ID 186783 not found elsewhere on first page (full catalog check needed for completeness).
- Live read-only check (2026-12-23, TASK 0) against seeded fifozone.com site (`cmxu86qrk0004yfe6i5rth1fm`, read-only, no writes, no LLM):
  - `npm run site:test -- cmxu86qrk0004yfe6i5rth1fm 186782`: `ok: true`, `status: "ACTIVE"`, declared capabilities `{ read: true, write: true, seo: true, imageAlt: true }`, `writableFields: ["descriptionHtml","shortDescription","seoTitle","seoDescription","imageAlt"]`. Live GETs all returned 200: `/wp-json/wc/v3/products?per_page=1` (9228 ms), `/wp-json/wp/v2/users/me` (2230 ms), `/wp-json/wp/v2/media/186783` (2048 ms), `/wp-json/wc/v3/products/186782` (1846 ms). `users/me` + media 200 means `imageAlt` would be `ok` in the evidence-based `/api/sites/:id/test` report; `write` stays `unverified` because no write was performed. Product 186782: 10 images, Rank Math title/description/focusKeyword present, SKU `null`. Authorization headers redacted in logs (`[REDACTED]`).
  - `npm run site:counts -- cmxu86qrk0004yfe6i5rth1fm`: `publish: 13599`, `draft: 0`, `private: 0`, `pending: 0` (~8 s total, no retries).
- Live read-only check (2026-12-22) against seeded fifozone.com site (`cmxu86qrk0004yfe6i5rth1fm`, read-only, no writes, no LLM):
  - `site:test`: `ok: true`, capabilities `read/write/seo/imageAlt` all `true`; `writableFields`: `descriptionHtml`, `shortDescription`, `seoTitle`, `seoDescription`, `imageAlt`. Product 186782 read: 10 images, Rank Math title/description/focusKeyword present; SKU is `null`.
  - `site:counts` real product counts: `publish: 13599`, `draft: 0`, `private: 0`, `pending: 0`.
  - Product ID 186783 is NOT a product (it is the media attachment tested in #6); importing it by ID gives `Product not found`.
  - `import:csv`: CSV header must contain an identifier name such as `id`/`product_id`/`url`/`slug` (header `externalId` fails with "No identifiable column found"). Importing 2 new product IDs (59788, 59792) with header `id,title` inserted 2 items; the repeat run reported 0 imported and all real rows as duplicates (4 duplicate due to the parser bug below).
  - `snapshot:fetch --site <siteId> --limit 3`: first 3 items by `createdAt` (186782, 186757, 186740) already had snapshots, so both runs reported `0 items without snapshots`. DB check: 22 items, 3 snapshots (one each for those 3 items), 0 items with more than one snapshot, 19 items still without snapshots.
  - Slowness/network observed: WooCommerce GETs took ~1.2–15.5 s each (first request in `site:test`, `site:counts`, and `import:csv` hit a transient network error and succeeded on retry after ~0.5–1.0 s). No HTTP 429 or rate-limit response was seen. Total times: `site:test` ~27 s, `site:counts` ~20 s, `import:csv` run 1 ~14 s, run 2 ~6 s, `snapshot:fetch` <1 s each.

## Assumed

- WordPress REST API supports post/page CRUD for generic WordPress sites (core index is public but `wp/v2/users/me` requires valid app password).
- Shopify Admin API supports product/blog/article content updates.
- wc/v3 product `images` array accepts an `alt` field per image (UNTESTED — read-only research only; sending the `images` array replaces the entire image list, which is a risk if the app has more images than sent).

## Open

- **Bug found in read-only check (FIXED in Prompt #24.6):** `api/scripts/import-csv.ts` `parseCsvContent` emitted every line twice after a newline and treated a duplicate of the header as a data row. A 2-row CSV with header `id,title` was reported as `Found 5 data rows` (one unresolved row `"id"`, each real row counted twice), inflating `Duplicate` counts. Fixed via the single shared `src/services/csv.ts` (`csv-parse/sync`) parser; not re-run against the live site (fix verified with local fixtures/fakes only).
- **`snapshot:fetch --site <id> --limit N` quirk (FIXED in Prompt #24.6):** `--limit` took the first N items by `createdAt` before filtering to items without snapshots. Once those first items had snapshots, the command reported `0 items without snapshots` even when 19 other items had none. Fixed with SQL `NOT EXISTS` before `LIMIT`; not re-run against the live site.
- Dev database was 4 migrations behind at the start of the 2026-12-22 check (`item_link_targets`, `allow_image_alt_write`, `generic_webhook`, `batches_and_settings`); `prisma migrate deploy` was applied (additive) and `db:seed` then succeeded. Before migrate, `db:seed` failed with `The column sites.allowImageAltWrite does not exist`.
- Media attachment write side effect: writing `alt_text` via `POST /wp/v2/media/{id}` caused `description` to change (WordPress auto-generated description from alt/title). This side effect should be handled in the connector.
- Public page alt attribute did not show test value after cache-busting fetch — LiteSpeed page caching likely delayed the update. Not counted as failure; connector should be aware.
- Empty value / deleted key behavior for Rank Math meta keys not tested (would require additional PUTs with empty string or key removal).
- WooCommerce bulk update limits for 70,000+ products (pagination, rate limits, batch endpoints).
- Auth flow per platform for write operations (WooCommerce consumer key/secret verified for read + write; Shopify access token untested).
- Whether target sites expose CORS or require server-to-server calls only.
- Approach B (`POST /rankmath/v1/updateMeta`) not tested — skipped because Approach A succeeded.

## Prompt #30.65 — Generation contract fix (mock/fake-HTTP verified, no live LLM)

- **Verified (tests):** OpenAI-compatible structured output request carries `response_format.type = "json_schema"` with a strict schema derived from `aiGenerationOutputSchema` (`additionalProperties:false`, required keys). On HTTP 400 with an "unsupported/invalid response_format" message the provider falls back once per provider+model to `json_object`; `LLM_JSON_MODE=json_object` forces `json_object`. Anthropic uses a forced tool (`tool_choice` + `input_schema`); Gemini uses `responseMimeType: application/json` + `responseSchema`. (Mock/fake HTTP server only.)
- **Verified (tests):** Invalid model JSON (missing required fields, wrong `imageAlt` array type, code fences/extra keys) triggers exactly one repair attempt containing field-path validation errors, the scrubbed previous output, schema and example; repair success aggregates tokens/cost across both calls. Repair failure marks `GeneratedContent` INVALID / item FAILED with safe reason and stores scrubbed debug output (<=20 KB) + validation errors; canary secrets are redacted from stored issues/errors/logs.
- **Verified (tests/code):** `LLM_BASE_URL` normalization strips trailing slash and a trailing `/v1` (accepted forms: base, base/, base/v1, base/v1/). Startup logs the final endpoint path once without credentials.
- **Not live-verified:** real provider acceptance of the exact `json_schema` payload and real repair effectiveness against live model drift. Re-run a small live pilot only with explicit user instruction/spend approval (`LLM_LIVE_TEST=1`).

## Infra note (local test runs)

- Repeated full API suites on the Docker Desktop Postgres VM accumulated dead relation files from `TRUNCATE ... RESTART IDENTITY CASCADE` (observed 15,666 files in `base/24584`, causing TRUNCATE/cleanup stalls and 30s hook timeouts). Manual `CHECKPOINT` reclaimed them to 408 files. `api/src/test/setupCleanup.ts` now runs `CHECKPOINT` after TRUNCATE in the dedicated `*_test` DB to keep file count bounded during repeated serialized runs (single-fork, test DB only).

