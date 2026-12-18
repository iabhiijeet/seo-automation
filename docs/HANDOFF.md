# HANDOFF

## Current state

Monorepo skeleton built (npm workspaces, TypeScript base config, apps/api, apps/web placeholder, packages/shared). `apps/api/src/http.ts` shared HTTP helper with timeout + secret-redacting logs. Five throwaway feasibility scripts built:

- `scripts/01-read-product.ts` — reads a WooCommerce product by ID, saves raw JSON to `scripts/out/`, prints summary. Verified against fifozone.com product 186782 (200).
- `scripts/02-inspect-seo.ts` — fetches `/wp-json/` with no auth, lists Rank Math/Yoast routes with methods, saves raw index to `scripts/out/wp-index.json`, checks product SEO meta_data via WooCommerce keys, checks WP app password via `wp/v2/users/me`. Verified: `/wp-json/` public (200), rankmath/v1 routes enumerated (many POST/PUT/PATCH routes incl. `updateMeta`, `updateMetaBulk`), 6 Rank Math meta keys on product 186782, WP app password 200 OK (user ID 53, "Akash Kumar").
- `scripts/03-test-write.ts` — safe WooCommerce PUT write test. Verified: PUT `short_description` returns 200; only `short_description` changed (all field diff checks PASS); restore PUT returns 200; final read-back matches original. All checks PASS.
- `scripts/04-test-seo-write.ts` — Rank Math SEO meta write test. Verified: Approach A (PUT wc/v3 with meta_data) works — rank_math_title, rank_math_description, rank_math_focus_keyword all writable via WooCommerce product meta_data; public page `<title>`, `<meta description>`, `og:title` all reflect test values; `rank_math_seo_score` unchanged (no side effect); restore PASS; final diff all PASS. Approach B skipped since A succeeded.
- `scripts/05-test-alt-text.ts` — media alt-text write test. Verified: `POST /wp-json/wp/v2/media/{id}` with app password returns 200; `alt_text` changed successfully; `title`, `caption`, `source_url`, `slug` unchanged; `description` side-effect (auto-updated by WordPress); restore PASS; product images unchanged via wc/v3; shared-attachment check on first 100 products: image 186783 not found elsewhere; public page alt not visible (LiteSpeed caching).

Typecheck passes for `apps/api` and `packages/shared`. No Express API routes or Prisma schema built yet.

## Last completed prompt

Prompt #6: alt-text write test (scripts/05-test-alt-text.ts) — media write executed and verified

## Next prompt to run

Prompt #7: Feasibility script — test WooCommerce bulk import/update via `wc/v3/products?per_page=100` pagination and batch endpoints. Determine bulk update limits for 70,000+ products. Also test empty value / deleted key behavior for Rank Math meta keys via PUT wc/v3 meta_data. Record result in FINDINGS.md. Snapshot + restore pattern required.

## Open problems

- Media attachment write side effect: writing `alt_text` via `POST /wp/v2/media/{id}` caused `description` to change (WordPress auto-generated description from alt/title). Connector must handle this.
- Public page alt attribute not visible after cache-busting — LiteSpeed page caching likely delayed the update.
- Empty value / deleted key behavior for Rank Math meta keys not tested.
- WooCommerce bulk update limits for 70,000+ products (pagination, rate limits, batch endpoints).
- Auth flows for Shopify and WordPress write operations untested.
- Whether target sites expose CORS or require server-to-server calls only.
- wc/v3 product `images` array `alt` field per image — ASSUMED/UNTESTED (risk: sending images array replaces entire image list).
- Approach B (`POST /rankmath/v1/updateMeta`) not tested — skipped because Approach A succeeded.

## How to run the project

No application code built yet (feasibility scripts only). To run a script:

```
cd apps/api
export WOOCOMMERCE_URL=https://fifozone.com
export WOOCOMMERCE_CONSUMER_KEY=...
export WOOCOMMERCE_CONSUMER_SECRET=...
export WP_USERNAME=...
export WP_APP_PASSWORD='lzSt V6Ii N8yE r67B okEn yhgk'   # quote the password (contains spaces)
npx tsx scripts/05-test-alt-text.ts <product-id> --confirm
```

Typecheck: `npx tsc --noEmit -p apps/api/tsconfig.json`
