# HANDOFF

## Current state

Backend foundation with crypto, auth, connector interfaces, sites API, import/snapshots, LLM provider abstraction, and deterministic test infrastructure (Prompts #7–#9, #11–#13, #13.5). Express + TypeScript app with:

- `src/app.ts` — Express app: helmet, CORS (disabled by default), pino-http logging, JSON body limit (1MB), request-id middleware, cookie-parser, CSRF protection, auth middleware, routes, 404 handler, centralized error handler
- `src/server.ts` — Starts server, fail-fast env validation, uncaught exception/unhandled rejection handlers
- `src/config/env.ts` — Zod validation: NODE_ENV, PORT, DATABASE_URL, REDIS_URL, LOG_LEVEL, ADMIN_EMAIL, ADMIN_PASSWORD, JWT_SECRET, MASTER_KEY, COOKIE_SECURE, JWT_EXPIRES_IN, LLM_PROVIDER, LLM_MODEL, LLM_API_KEY, LLM_BASE_URL, LLM_TIMEOUT_MS, LLM_MAX_RETRIES, LLM_MAX_CONCURRENCY; `loadEnv(source?)` accepts an env source for testing
- `src/logger.ts` — Pino with redaction list (authorization, cookies, passwords, keys, secrets, masterKey, jwtSecret)
- `src/middleware/requestId.ts` — x-request-id middleware
- `src/middleware/errorHandler.ts` — Error handler + 404 handler
- `src/middleware/auth.ts` — loadUser, requireAuth, requireRole, csrfProtection
- `src/routes/health.ts` — GET /health with status, uptime, DB connectivity check
- `src/routes/auth.ts` — POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me, rate limiting (5/15min), AuditLog writing
- `src/routes/sites.ts` — POST/GET/GET/:id/PATCH/DELETE/:id/test routes (all behind requireAuth, workspace-scoped). (BUILT — Prompt #11)
- `src/routes/import.ts` — GET/POST /api/items, GET/POST /api/items/:id, GET /api/items/:id/snapshot, POST /api/items/:id/fetch, POST /api/sites/:id/import/listing, GET /api/sites/:id/import/runs, GET /api/sites/:id/counts. (BUILT — Prompt #12)
- `src/services/siteCredentials.ts` — Credential service: setCredentials, getDecryptedCredentials (internal only), credentialStatus, mergeAndSetCredentials. (BUILT — Prompt #11)
- `src/services/import.ts` — ImportService: upsertItemRef, importFromListing (cursor pagination, limit), importFromRows, countByStatus, scrubRaw, MAX_RAW_SIZE. (BUILT — Prompt #12)
- `src/services/snapshot.ts` — SnapshotService: fetchAndSnapshot (original snapshot preservation, secret scrubbing, raw truncation marker {_truncated, originalBytes, keptKeys, data}, normalized never truncated). (BUILT — Prompt #12)
- `src/services/auditLog.ts` — writeAuditLog helper. (BUILT — Prompt #12)
- `src/services/llm/` — LLM provider abstraction (BUILT — Prompt #13):
  - `types.ts` — LLMProvider interface, LLMRequest, LLMResponse, LLMProviderConfig types
  - `errors.ts` — LLMError with retryable flag, classifyHttpError helper
  - `providers/openai-compatible.ts` — Works with OpenAI, OpenRouter, Groq, Ollama via baseUrl/apiKey/model
  - `providers/anthropic.ts` — Thin fetch-based adapter
  - `providers/gemini.ts` — Thin fetch-based adapter
  - `providers/mock.ts` — Deterministic, scriptable MockProvider for tests
  - `resilience.ts` — withResilience wrapper: retryable-error classification, exponential backoff + jitter, concurrency limiter, AbortController timeout, JSON schema validation with one repair retry, markdown fence stripping, LlmCall logging
  - `index.ts` — createProvider() factory + getDefaultProvider()
- `src/lib/crypto.ts` — AES-256-GCM encryption/decryption with versioned payloads ("v1:<keyId>:<iv>:<tag>:<ciphertext>"), encryptJson/decryptJson helpers
- `src/lib/auth.ts` — bcrypt password hashing (cost 12), JWT HS256 sign/verify (userId, workspaceId, role only)
- `src/lib/db.ts` — Prisma client singleton
- `src/connectors/` — Connector layer (Prompt #9):
  - `errors.ts` — ConnectorError, AuthError, PermissionError, NotFoundError, RateLimitError, TransientError, ValidationError, ConflictError (stable codes, safe messages)
  - `types.ts` — Connector interface, SiteConfig, ConnectorCredentials
  - `base.ts` — BaseConnector abstract class: request helper (timeout, retries with exp backoff + jitter, Retry-After, token-bucket rate limiter, concurrency limiter, request logging with redaction, max response size), error mapping (401->AuthError, 403->PermissionError, 404->NotFoundError, 429->RateLimitError, 5xx/network->TransientError, other 4xx->ValidationError), assertWritable allow-list enforcement, doUpdateItem pattern, dry-run flag
  - `registry.ts` — ConnectorRegistry with registration map, unknown platform rejection
  - **No real platform connector or SeoAdapter implementations yet (Prompt #10 is next)**
- `packages/shared/` — Shared types and zod schemas including credential schemas per platform (WOOCOMMERCE, WORDPRESS, SHOPIFY, GENERIC). (BUILT — Prompt #9 and #11)
- `prisma/schema.prisma` — Full data model with `@@unique([workspaceId, baseUrl])` on Site, ImportRun model, ImportSource/ImportStatus enums, Snapshot @@index([itemId, capturedAt]), LlmCall model. (see DATA_MODEL.md)
- `prisma/migrations/20261218165412_init/` — Initial migration
- `prisma/migrations/20261218175600_site_unique_baseurl/` — Site unique baseUrl fix
- `prisma/migrations/20261218180000_import_run_and_snapshot_index/` — ImportRun model + Snapshot index migration
- `prisma/migrations/20261218190000_llm_call/` — LlmCall model migration
- `prisma/seed.ts` — Idempotent seed (creates workspace + admin user from ADMIN_EMAIL/ADMIN_PASSWORD; seeds WooCommerce site from env vars)
- `docker-compose.yml` — Postgres (127.0.0.1:5434) + Redis (127.0.0.1:6379), named volumes, healthchecks
- `apps/api/src/site-test.ts` — CLI script: `npm run site:test -- --from-env` or `npm run site:test -- <siteId>`
- `apps/api/scripts/import-all.ts` — CLI: import all items from all sites via listing
- `apps/api/scripts/import-csv.ts` — CLI: import items from a CSV file
- `apps/api/scripts/site-counts.ts` — CLI: show item counts by status for a site
- `apps/api/scripts/snapshot-fetch.ts` — CLI: fetch and snapshot a single item
- `apps/api/src/test/` — Test infrastructure (Prompt #13.5):
  - `testDatabaseUrl.ts` — resolves TEST_DATABASE_URL/DATABASE_URL/default `siteseo_test`; refuses any database name not ending in `_test`
  - `globalSetup.ts` — creates the `_test` database if missing and runs `prisma migrate deploy` on it
  - `setupEnv.ts` — single place setting all test env vars; forces DATABASE_URL to the `_test` database
  - `setupCleanup.ts` — central `TRUNCATE ... RESTART IDENTITY CASCADE` of all tables after every test
  - `vitest.config.ts` — setupFiles, globalSetup, `fileParallelism: false`, singleFork
- `vitest` — **136 passed, 2 skipped (138 total), 9 test files, identical across 3 consecutive full runs**; 2 skipped: live WooCommerce test needs `LIVE_WOO_TEST=1`; live LLM smoke test needs `LLM_LIVE_TEST=1`
- npm scripts: dev, build, start, typecheck, lint, test, site:test, db:migrate, db:generate, db:seed, db:studio

Feasibility scripts remain untouched and independent in `apps/api/scripts/` (`01`–`05`). Prompt #6 alt-text write evidence is recorded in `docs/FINDINGS.md` and `scripts/out/`.

## Testing (deterministic)

- Dedicated test database: `siteseo_test` (default `postgresql://siteseo:siteseo@localhost:5434/siteseo_test`). Override with `TEST_DATABASE_URL`; tests refuse to run if the resolved database name does not end in `_test`.
- `vitest.globalSetup` creates the `_test` database if missing and applies Prisma migrations before tests run.
- All test env vars are set once in `apps/api/src/test/setupEnv.ts`. Tests never reset the whole env object; tests that change an env var (e.g. `MASTER_KEY`, `LLM_PROVIDER`) restore it and never touch `DATABASE_URL`.
- Tables are truncated centrally between tests (`setupCleanup.ts`); DB-backed test files run serially (`fileParallelism: false`, `singleFork: true`).
- Run: `cd apps/api && npm test` (Postgres on 127.0.0.1:5434 must be up).
- Current totals: **136 passed | 2 skipped (138 total), 9 test files** — verified on 3 consecutive full runs after Prompt #13.5.

## Last completed prompt

Prompt #13.5: Stabilize tests and reconcile docs

## Next prompt to run

Prompt #10: WooCommerce connector and Rank Math SeoAdapter (TODO — skipped; not built).

**Note:** #12 import/counts/snapshot flows have only been tested with FakeConnector; they need live verification after #10.

## Open problems

- Prompt #6 alt-text write test is DONE (evidence in FINDINGS.md Verified + `scripts/out/media-backup-186783-2026-12-18T13-05-39-532Z.json`). Open side effect: writing `alt_text` via `POST /wp/v2/media/{id}` also changed `description`; handle in connector. Public alt attribute was not visible due to LiteSpeed caching.
- Prompt #10 not started: no WooCommerce connector, WordPress connector, Shopify connector, or Rank Math/Yoast/native SeoAdapter implementation yet. #12 flows need live verification after #10.
- Approach B (`POST /rankmath/v1/updateMeta`) not tested — skipped because Approach A (PUT wc/v3 meta_data) succeeded.
- Empty value / deleted key behavior for Rank Math meta keys not tested.
- WooCommerce bulk update limits for ~13,599 products (pagination, rate limits, batch endpoints).
- Shopify auth flow untested.
- Whether target sites expose CORS or require server-to-server calls only.
- Rate limiting is in-memory; moves to Redis in Prompt #23.

## How to run the project

```
# 1. Start infrastructure
docker compose up -d

# 2. Copy env and configure
cp apps/api/.env.example apps/api/.env
# Edit apps/api/.env: set DATABASE_URL, REDIS_URL, ADMIN_EMAIL, ADMIN_PASSWORD, JWT_SECRET, MASTER_KEY, etc.

# 3. Generate Prisma client and run migration
cd apps/api
npm run db:generate
npm run db:migrate

# 4. Seed database (creates workspace + admin user)
npm run db:seed

# 5. Start dev server
npm run dev

# 6. Run tests (uses dedicated siteseo_test DB; auto-creates DB + migrations)
cd apps/api
npm test

# 7. Typecheck
npm run typecheck

# Health endpoint: http://localhost:4000/health

# Login with curl:
curl -X POST http://localhost:4000/api/auth/login \
  -H "X-Requested-With: ssa" \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"LongEnoughPass1!"}' \
  -c cookies.txt

# Test site connection (CLI):
npm run site:test -- --from-env
npm run site:test -- <siteId>

# Create a site via API:
curl -X POST http://localhost:4000/api/sites \
  -H "X-Requested-With: ssa" \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{"name":"My Store","baseUrl":"https://example.com","platform":"WOOCOMMERCE","seoPlugin":"RANKMATH","credentials":{"consumerKey":"ck_xxx","consumerSecret":"cs_xxx","wpUsername":"admin","wpAppPassword":"xxxxx xxxxx xxxxx xxxxx xxxxx xxxxx"}}'

# Import items from a site via listing:
curl -X POST http://localhost:4000/api/sites/<siteId>/import/listing \
  -H "X-Requested-With: ssa" \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{"limit":10}'

# Fetch and snapshot an item:
curl -X POST http://localhost:4000/api/items/<itemId>/fetch \
  -H "X-Requested-With: ssa" \
  -H "Content-Type: application/json" \
  -b cookies.txt
```

Typecheck: `cd apps/api && npm run typecheck` (passes, exit 0)
Lint: `cd apps/api && npm run lint` — real result: ESLint 10.17.0 fails with "couldn't find an eslint.config.* file"; the package script appends `|| true` so the command exits 0 while ESLint did not actually lint. No ESLint flat config exists yet.
Tests: `cd apps/api && npm test` — 3 consecutive full runs: 9 test files passed each time, 136 passed, 2 skipped (138 total)
