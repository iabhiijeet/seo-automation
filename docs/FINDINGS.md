# FINDINGS

API and platform findings for SiteSEO Automator. Every claim about an external API must be marked **Verified**, **Assumed**, or **Open**. No entry may move to Verified until tested against a live endpoint.

## Verified

(None yet — no API has been tested.)

## Assumed

- WooCommerce REST API v3 supports `/wp-json/wc/v3/products` CRUD for product content.
- Rank Math exposes SEO fields (title, description, focus keyword, etc.) via WooCommerce product meta or a dedicated endpoint.
- WordPress REST API supports post/page CRUD for generic WordPress sites.
- Shopify Admin API supports product/blog/article content updates.

## Open

- Rank Math write path: which endpoint/field holds SEO title and description per product?
- WooCommerce bulk update limits for 70,000+ products (pagination, rate limits).
- Auth flow per platform (WooCommerce consumer key/secret, Shopify access token, WordPress application passwords).
- Whether target sites expose CORS or require server-to-server calls only.
