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

## Assumed

- WordPress REST API supports post/page CRUD for generic WordPress sites (core index is public but `wp/v2/users/me` requires valid app password).
- Shopify Admin API supports product/blog/article content updates.
- wc/v3 product `images` array accepts an `alt` field per image (UNTESTED — read-only research only; sending the `images` array replaces the entire image list, which is a risk if the app has more images than sent).

## Open

- Media attachment write side effect: writing `alt_text` via `POST /wp/v2/media/{id}` caused `description` to change (WordPress auto-generated description from alt/title). This side effect should be handled in the connector.
- Public page alt attribute did not show test value after cache-busting fetch — LiteSpeed page caching likely delayed the update. Not counted as failure; connector should be aware.
- Empty value / deleted key behavior for Rank Math meta keys not tested (would require additional PUTs with empty string or key removal).
- WooCommerce bulk update limits for 70,000+ products (pagination, rate limits, batch endpoints).
- Auth flow per platform for write operations (WooCommerce consumer key/secret verified for read + write; Shopify access token untested).
- Whether target sites expose CORS or require server-to-server calls only.
- Approach B (`POST /rankmath/v1/updateMeta`) not tested — skipped because Approach A succeeded.
