# Prompt #5 — Rank Math SEO write test

**Status:** DONE

> **Reconstructed summary** (from `scripts/04-test-seo-write.ts`, CHANGELOG, FINDINGS).

Added `apps/api/scripts/04-test-seo-write.ts`: writes Rank Math SEO `meta_data` (`rank_math_title`, `rank_math_description`, `rank_math_focus_keyword`) via WooCommerce `PUT`, verifies public product page reflects values, confirms no side effects, and restores the backup. Approach A works; restore PASS.
