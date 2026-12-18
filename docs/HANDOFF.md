# HANDOFF

## Current state

Monorepo skeleton built (npm workspaces, TypeScript base config, apps/api, apps/web placeholder, packages/shared). `apps/api/src/http.ts` shared HTTP helper with timeout + secret-redacting logs. Two throwaway feasibility scripts built:

- `scripts/01-read-product.ts` — reads a WooCommerce product by ID, saves raw JSON to `scripts/out/`, prints summary. Verified against fifozone.com product 186782 (200).
- `scripts/02-inspect-seo.ts` — inspects `/wp-json/` for Rank Math / Yoast routes, prints product SEO meta_data. Verified: 6 Rank Math meta keys on product 186782; `/wp-json/` index inaccessible (WP app password 401 `incorrect_password`, WooCommerce keys 401 `invalid_username`).

Typecheck passes for `apps/api` and `packages/shared`. No Express API routes or Prisma schema built yet.

## Last completed prompt

Prompt #2: inspect SEO routes and meta (scripts/02-inspect-seo.ts)

## Next prompt to run

Prompt #3: Feasibility script — test WooCommerce write/update path (PUT/PATCH a product's meta_data to confirm Rank Math SEO fields are writable via the WooCommerce API). Must be read-only if write not permitted; record result in FINDINGS.md.

## Open problems

- WordPress core REST index `/wp-json/` inaccessible — valid WP application password needed to enumerate Rank Math / Yoast routes.
- WooCommerce write/update not yet tested (PUT/PATCH/DELETE).
- Rank Math write path: can SEO meta_data be updated via WooCommerce API?
- Auth flows for Shopify and WordPress write operations untested.

## How to run the project

No application code built yet (feasibility scripts only). To run a script:

```
cd apps/api
cp .env.example .env   # fill in WOOCOMMERCE_* and WP_* values
set -a && . .env && set +a
npx tsx scripts/02-inspect-seo.ts <product-id>
```

Typecheck: `npx tsc --noEmit -p apps/api/tsconfig.json`
