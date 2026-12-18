# HANDOFF

## Current state

Monorepo skeleton built (npm workspaces, TypeScript base config, apps/api, apps/web placeholder, packages/shared). `apps/api/src/http.ts` shared HTTP helper with timeout + secret-redacting logs. Five throwaway feasibility scripts built:

- `scripts/01-read-product.ts` — reads a WooCommerce product by ID, saves raw JSON to `scripts/out/`, prints summary. Verified against fifozone.com product 186782 (200).
- `scripts/02-inspect-seo.ts` — fetches `/wp-json/` with no auth, lists Rank Math/Yoast routes with methods, saves raw index to `scripts/out/wp-index.json`, checks product SEO meta_data via WooCommerce keys, checks WP app password via `wp/v2/users/me`. Verified: `/wp-json/` public (200), rankmath/v1 routes enumerated (many POST/PUT/PATCH routes incl. `updateMeta`, `updateMetaBulk`), 6 Rank Math meta keys on product 186782, WP app password 401 `incorrect_password`.
- `scripts/03-test-write.ts` — safe WooCommerce PUT write test. Verified: PUT `short_description` returns 200; only `short_description` changed (all field diff checks PASS); restore PUT returns 200; final read-back matches original. All checks PASS.
- `scripts/04-test-seo-write.ts` — Rank Math SEO meta write test. Verified: Approach A (PUT wc/v3 with meta_data) works — rank_math_title, rank_math_description, rank_math_focus_keyword all writable via WooCommerce product meta_data; public page `<title>`, `<meta description>`, `og:title` all reflect test values; `rank_math_seo_score` unchanged (no side effect); restore PASS; final diff all PASS. Approach B skipped since A succeeded.
- `scripts/05-test-alt-text.ts` — alt-text write test WRITTEN but not executed. Script correctly stops at step 2: `wp/v2/users/me` returns 401 `incorrect_password` with current WP app password. Media attachment write (`POST /wp-json/wp/v2/media/{id}`) cannot be tested until valid WP app password is configured.

Typecheck passes for `apps/api` and `packages/shared`. No Express API routes or Prisma schema built yet.

## Last completed prompt

Prompt #6: alt-text write test (scripts/05-test-alt-text.ts) — written, app-password gate verified (blocked), media write not executed

## Next prompt to run

Prompt #7: Feasibility script — test WooCommerce bulk import/update via `wc/v3/products?per_page=100` pagination and batch endpoints. Determine bulk update limits for 70,000+ products. Also test empty value / deleted key behavior for Rank Math meta keys via PUT wc/v3 meta_data. Record result in FINDINGS.md. Snapshot + restore pattern required.

## Open problems

- WP application password invalid: `wp/v2/users/me` returns 401 `incorrect_password`. Valid WP app password needed for media writes and Approach B (`POST /rankmath/v1/updateMeta`).
- Empty value / deleted key behavior for Rank Math meta keys not tested.
- WooCommerce bulk update limits for 70,000+ products (pagination, rate limits, batch endpoints).
- Auth flows for Shopify and WordPress write operations untested.
- Whether target sites expose CORS or require server-to-server calls only.
- wc/v3 product `images` array `alt` field per image — ASSUMED/UNTESTED (risk: sending images array replaces entire image list).

## How to run the project

No application code built yet (feasibility scripts only). To run a script:

```
cd apps/api
export WOOCOMMERCE_URL=https://fifozone.com
export WOOCOMMERCE_CONSUMER_KEY=...
export WOOCOMMERCE_CONSUMER_SECRET=...
export WP_USERNAME=...
export WP_APP_PASSWORD='...'   # quote the password (contains special chars)
npx tsx scripts/05-test-alt-text.ts <product-id> --confirm
```

Typecheck: `npx tsc --noEmit -p apps/api/tsconfig.json`
