# Prompt #3 — Fix SEO inspection script

**Status:** DONE

> **Reconstructed summary** (from code, CHANGELOG, FINDINGS, and git history).

Fixed `scripts/02-inspect-seo.ts`: fetches `/wp-json/` with no auth, enumerates `rankmath/v1` routes with HTTP methods, saves raw index to `scripts/out/wp-index.json`, checks product SEO `meta_data`, and verifies the WordPress application password via `GET wp/v2/users/me`.
