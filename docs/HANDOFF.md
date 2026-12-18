# HANDOFF

## Current state

Monorepo skeleton built (npm workspaces, TypeScript base config, apps/api, apps/web placeholder, packages/shared). `apps/api/src/http.ts` shared HTTP helper with timeout + secret-redacting logs. Two throwaway feasibility scripts built:

- `scripts/01-read-product.ts` — reads a WooCommerce product by ID, saves raw JSON to `scripts/out/`, prints summary. Verified against fifozone.com product 186782 (200).
- `scripts/02-inspect-seo.ts` — fetches `/wp-json/` with no auth, lists Rank Math/Yoast routes with methods, saves raw index to `scripts/out/wp-index.json`, checks product SEO meta_data via WooCommerce keys, checks WP app password via `wp/v2/users/me`. Verified: `/wp-json/` public (200), rankmath/v1 routes enumerated (many POST/PUT/PATCH routes incl. `updateMeta`, `updateMetaBulk`), 6 Rank Math meta keys on product 186782, WP app password 401 `incorrect_password`.

Typecheck passes for `apps/api` and `packages/shared`. No Express API routes or Prisma schema built yet.

## Last completed prompt

Prompt #3: fix SEO inspection script (no-auth /wp-json/ fetch, route enumeration, app password check)

## Next prompt to run

Prompt #4: Feasibility script — test WooCommerce write/update path. PUT/PATCH a product's `meta_data` (e.g., update a Rank Math key) on a test product to confirm Rank Math SEO fields are writable via the WooCommerce API. If write is rejected, record the error. Must not modify slug, price, stock, SKU, images, or categories (connector allow-list rule). Record result in FINDINGS.md.

## Open problems

- WP application password invalid: `wp/v2/users/me` returns 401 `incorrect_password`. Valid WP app password needed to test user roles/capabilities.
- WooCommerce write/update not yet tested (PUT/PATCH/DELETE).
- Rank Math write path: can SEO meta_data be updated via WooCommerce API?
- Auth flows for Shopify and WordPress write operations untested.

## How to run the project

No application code built yet (feasibility scripts only). To run a script:

```
cd apps/api
export WOOCOMMERCE_URL=https://fifozone.com
export WOOCOMMERCE_CONSUMER_KEY=...
export WOOCOMMERCE_CONSUMER_SECRET=...
export WP_USERNAME=...
export WP_APP_PASSWORD='...'   # quote the password (contains special chars)
npx tsx scripts/02-inspect-seo.ts <product-id>
```

Typecheck: `npx tsc --noEmit -p apps/api/tsconfig.json`
