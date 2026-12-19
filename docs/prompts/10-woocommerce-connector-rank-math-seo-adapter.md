# Prompt #10: WooCommerce connector and Rank Math SeoAdapter (addendum)

## Goal

Register `WOOCOMMERCE` in the ConnectorRegistry so that `npm run site:test -- <siteId>`, POST /api/sites/:id/test, import:all, import:csv, site:counts and snapshot:fetch all work with the real connector for the seeded site. Keep `--from-env` working too.

## Constraints / rules

- If Prompt #6 is DONE in PROGRESS.md and FINDINGS.md shows the alt-text write verified, report the `imageAlt` capability as "ok" (true) only when the live `users/me` and media GET checks pass in `testConnection`; never claim write support from a read check.
- After unit tests pass, run these LIVE READ-ONLY checks against the seeded site and paste the real output into the report (no secrets):
  - `npm run site:test -- <siteId> 186782`
  - `npm run site:counts -- <siteId>`
  - `npm run import:all -- <siteId> --status publish --limit 20`
  - `npm run snapshot:fetch -- --site <siteId> --limit 3` (run the last one twice and confirm no duplicate original snapshot)
- Do not run any command that writes to the site.
- Update the live-test flag note in HANDOFF.md.

## Current repo state

Prompt #10 code (WooCommerceConnector, RankMathSeoAdapter, registry registration of WOOCOMMERCE, updated scripts/routes/services to pass `platform`/`seoPlugin` into SiteConfig) exists in the working tree but is UNCOMMITTED (branch master is at "Prompt #13.5: stabilize tests and reconcile docs", commit 28bb119). Docs still describe #10 as TODO/not built.

Dev .env holds real WooCommerce credentials for fifozone.com (consumer key/secret + WP app password). Postgres (127.0.0.1:5434) and Redis (127.0.0.1:6379) are running via docker compose.

## Definition of done

1. `cd apps/api && npm run typecheck` passes (exit 0)
2. `cd apps/api && npm test` passes (full suite)
3. Live read-only checks run against the seeded site; real output (no secrets) reported
4. HANDOFF.md live-test flag note updated
5. Everything committed as "Prompt #10: WooCommerce connector and Rank Math SeoAdapter"
