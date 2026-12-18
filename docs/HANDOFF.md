# HANDOFF

## Current state

Monorepo skeleton built (npm workspaces, TypeScript base config, apps/api, apps/web placeholder, packages/shared). `apps/api/src/http.ts` shared HTTP helper with timeout + secret-redacting logs. Three throwaway feasibility scripts built:

- `scripts/01-read-product.ts` — reads a WooCommerce product by ID, saves raw JSON to `scripts/out/`, prints summary. Verified against fifozone.com product 186782 (200).
- `scripts/02-inspect-seo.ts` — fetches `/wp-json/` with no auth, lists Rank Math/Yoast routes with methods, saves raw index to `scripts/out/wp-index.json`, checks product SEO meta_data via WooCommerce keys, checks WP app password via `wp/v2/users/me`. Verified: `/wp-json/` public (200), rankmath/v1 routes enumerated (many POST/PUT/PATCH routes incl. `updateMeta`, `updateMetaBulk`), 6 Rank Math meta keys on product 186782, WP app password 401 `incorrect_password`.
- `scripts/03-test-write.ts` — safe WooCommerce PUT write test. Verified: PUT `short_description` returns 200; only `short_description` changed (name, slug, sku, regular_price, sale_price, stock_status, stock_quantity, status, images, categories, attributes all PASS); restore PUT returns 200; final read-back matches original. All checks PASS.

Typecheck passes for `apps/api` and `packages/shared`. No Express API routes or Prisma schema built yet.

## Last completed prompt

Prompt #4: safe product write test (scripts/03-test-write.ts)

## Next prompt to run

Prompt #5: Feasibility script — test writing Rank Math SEO meta keys via WooCommerce API. PUT a product's `meta_data` with `rank_math_title`, `rank_math_description`, `rank_math_focus_keyword` to confirm Rank Math fields are writable through WooCommerce `meta_data`. If rejected, try `POST /rankmath/v1/updateMeta` (route enumerated in Prompt #3). Record result in FINDINGS.md. Snapshot + restore pattern required (back up, write, verify, restore, verify).

## Open problems

- WP application password invalid: `wp/v2/users/me` returns 401 `incorrect_password`. Valid WP app password needed to test user roles/capabilities.
- Rank Math write path: can SEO meta keys be UPDATED via WooCommerce product `meta_data`? (short_description write confirmed; rank_math keys not yet tested.)
- WooCommerce bulk update limits for 70,000+ products (pagination, rate limits, batch endpoints).
- Auth flows for Shopify and WordPress write operations untested.
- Whether target sites expose CORS or require server-to-server calls only.

## How to run the project

No application code built yet (feasibility scripts only). To run a script:

```
cd apps/api
export WOOCOMMERCE_URL=https://fifozone.com
export WOOCOMMERCE_CONSUMER_KEY=...
export WOOCOMMERCE_CONSUMER_SECRET=...
export WP_USERNAME=...
export WP_APP_PASSWORD='...'   # quote the password (contains special chars)
npx tsx scripts/03-test-write.ts <product-id> --confirm
```

Typecheck: `npx tsc --noEmit -p apps/api/tsconfig.json`
