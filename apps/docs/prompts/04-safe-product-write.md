# Prompt #4 — Safe product write test

**Status:** DONE

> **Reconstructed summary** (from `scripts/03-test-write.ts`, CHANGELOG, FINDINGS).

Added `apps/api/scripts/03-test-write.ts`: backs up product 186782, performs a safe WooCommerce `PUT /wp-json/wc/v3/products/{id}` modifying `short_description`, verifies all field diff checks, restores original value, and verifies restore. All checks passed.
