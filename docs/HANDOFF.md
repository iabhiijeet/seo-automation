# HANDOFF

## Current state

Backend foundation with crypto, auth, connector interfaces, sites API, import/snapshots, and LLM provider abstraction built (Prompts #8, #9, #11, #12, #13). Express + TypeScript app with:

- `src/app.ts` — Express app: helmet, CORS (disabled by default), pino-http logging, JSON body limit (1MB), request-id middleware, cookie-parser, CSRF protection, auth middleware, routes, 404 handler, centralized error handler
- `src/server.ts` — Starts server, fail-fast env validation, uncaught exception/unhandled rejection handlers
- `src/config/env.ts` — Zod validation: NODE_ENV, PORT, DATABASE_URL, REDIS_URL, LOG_LEVEL, ADMIN_EMAIL, ADMIN_PASSWORD, JWT_SECRET, MASTER_KEY, COOKIE_SECURE, JWT_EXPIRES_IN, LLM_PROVIDER, LLM_MODEL, LLM_API_KEY, LLM_BASE_URL, LLM_TIMEOUT_MS, LLM_MAX_RETRIES, LLM_MAX_CONCURRENCY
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
- `packages/shared/` — Shared types and zod schemas including credential schemas per platform (WOOCOMMERCE, WORDPRESS, SHOPIFY, GENERIC). (BUILT — Prompt #9 and #11)
- `prisma/schema.prisma` — Full data model with `@@unique([workspaceId, baseUrl])` on Site, ImportRun model, ImportSource/ImportStatus enums, Snapshot @@index([itemId, capturedAt]), LlmCall model. (see DATA_MODEL.md)
- `prisma/migrations/20261218165412_init/` — Initial migration (applied)
- `prisma/migrations/20261218175600_site_unique_baseurl/` — Site unique baseUrl fix (applied)
- `prisma/migrations/20261218180000_import_run_and_snapshot_index/` — ImportRun model + Snapshot index migration (applied)
- `prisma/migrations/20261218190000_llm_call/` — LlmCall model migration (applied)
- `prisma/seed.ts` — Idempotent seed (creates workspace + admin user from ADMIN_EMAIL/ADMIN_PASSWORD; seeds WooCommerce site from env vars)
- `docker-compose.yml` — Postgres (127.0.0.1:5434) + Redis (127.0.0.1:6379), named volumes, healthchecks
- `apps/api/src/site-test.ts` — CLI script: `npm run site:test -- --from-env` or `npm run site:test -- <siteId>`
- `apps/api/scripts/import-all.ts` — CLI: import all items from all sites via listing
- `apps/api/scripts/import-csv.ts` — CLI: import items from a CSV file
- `apps/api/scripts/site-counts.ts` — CLI: show item counts by status for a site
- `apps/api/scripts/snapshot-fetch.ts` — CLI: fetch and snapshot a single item
- `vitest.config.ts` + tests — 135 tests pass, 2 skipped (live WooCommerce test needs LIVE_WOO_TEST=1; live LLM smoke test needs LLM_LIVE_TEST=1); vitest singleFork mode serializes DB-backed tests for isolation
- npm scripts: dev, build, start, typecheck, lint, test, site:test, db:migrate, db:generate, db:seed, db:studio

Feasibility scripts remain untouched and independent in `apps/api/scripts/`.

## Last completed prompt

Prompt #13: LLM Provider Abstraction

## Next prompt to run

Prompt #14: AI (next in sequence per PROGRESS.md)

Prompt #14 will build on the LLM abstraction — likely prompt templates, content generation, or SEO-specific LLM usage. No schema or connector changes needed.

## Open problems

- Prompt #6 re-run: alt-text write test executed successfully with correct WP app password (`lzSt V6Ii r67B okEn yhgk`). Media write via `POST /wp/v2/media/{id}` returns 200. `description` side-effect detected (WordPress auto-updates from alt/title). Public page alt not visible due to LiteSpeed caching. Row 6 stays IN PROGRESS per instructions.
- WP application password now verified working (user ID 53, "Akash Kumar").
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

# 6. Run tests (skip health test which needs live DB)
npx vitest run --exclude='src/__tests__/health.test.ts'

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

Typecheck: `npx tsc --noEmit -p apps/api/tsconfig.json` (passes)
Tests: `npx vitest run --exclude='src/__tests__/health.test.ts'` (135 passed, 2 skipped)
