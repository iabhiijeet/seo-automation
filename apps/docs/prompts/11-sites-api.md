# Prompt #11 — Sites API

**Status:** DONE

> **Reconstructed summary** (from `src/routes/sites.ts`, `src/services/siteCredentials.ts`, `packages/shared/src/credentials.ts`, CHANGELOG).

Added Sites CRUD routes (`POST/GET/GET :id/PATCH/DELETE :id/test`) behind auth and workspace scoping; per-platform credential zod schemas (WOOCOMMERCE, WORDPRESS, SHOPIFY, GENERIC); `CredentialService` with AES-256-GCM encrypted storage, decryption only in service layer, boolean-only `credentialStatus`, and merge/update; response serializer allow-list excluding credentials; unique `Site(workspaceId, baseUrl)`; 409 refusal to delete sites with items; AuditLog entries; idempotent `db:seed`; `site:test` CLI; per-site connection-test rate limit (6/min); and tests.
