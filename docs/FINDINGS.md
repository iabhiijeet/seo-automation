# FINDINGS

API and platform findings for SiteSEO Automator. Every claim about an external API must be marked **Verified**, **Assumed**, or **Open**. No entry may move to Verified until tested against a live endpoint.

## Verified

- WooCommerce REST API v3 `GET /wp-json/wc/v3/products/{id}` returns `200` with full product data (tested against fifozone.com, product ID 186782).
- Basic auth with `WOOCOMMERCE_CONSUMER_KEY` / `WOOCOMMERCE_CONSUMER_SECRET` works for WooCommerce endpoints — no 401/403 for valid credentials.
- Site product count: 13,599 products (`X-WP-Total` header).
- Rank Math SEO data is stored in WooCommerce product `meta_data` — 6 keys confirmed on product 186782: `rank_math_title`, `rank_math_description`, `rank_math_focus_keyword`, `rank_math_seo_score`, `rank_math_contentai_score`, `rank_math_internal_links_processed`.
- 404 handling confirmed: invalid product IDs return `woocommerce_rest_product_invalid_id` with a clear error body.
- WordPress core REST index `GET /wp-json/` is NOT accessible with current credentials: WP app password (`WP_USERNAME`/`WP_APP_PASSWORD`) returns 401 `incorrect_password`; WooCommerce keys return 401 `invalid_username`. Rank Math / Yoast route enumeration via `/wp-json/` is blocked until valid WP app password is configured.

## Assumed

- WooCommerce write/update support (only GET tested; PUT/PATCH/DELETE not yet verified).
- WordPress REST API supports post/page CRUD for generic WordPress sites (core index untestable with current creds).
- Shopify Admin API supports product/blog/article content updates.

## Open

- Rank Math write path: can SEO title/description/focus keyword be UPDATED via product `meta_data` through the WooCommerce API? (Read confirmed via meta_data; write not yet tested.)
- WooCommerce bulk update limits for 70,000+ products (pagination, rate limits, batch endpoints).
- Auth flow per platform for write operations (WooCommerce consumer key/secret verified for read only; Shopify access token, WordPress application passwords untested).
- Whether target sites expose CORS or require server-to-server calls only.
- Valid WP application password needed to enumerate Rank Math / Yoast REST routes via `/wp-json/`.
