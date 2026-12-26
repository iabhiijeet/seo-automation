# Prompt #2 — Feasibility: inspect SEO routes and meta

**Status:** DONE

> **Reconstructed summary** (from code, CHANGELOG, and git history).

Added `apps/api/scripts/02-inspect-seo.ts`: reads a WooCommerce product by ID and saves raw JSON (`scripts/out/product-<id>.json`), prints product summary, and inspects Rank Math SEO fields in product `meta_data`.
