# HANDOFF

## Current state

Backend foundation with crypto, auth, connector interfaces, sites API, import/snapshots, LLM provider abstraction, and the WooCommerce connector with Rank Math SeoAdapter (Prompt #10 complete). Express + TypeScript app with:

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
- `src/services/import.ts` — ImportService: upsertItemRef, importFromListing (cursor pagination, limit, status filter), importFromRows, countByStatus, scrubRaw, MAX_RAW_SIZE. (BUILT — Prompt #12)
- `src/services/snapshot.ts` — SnapshotService: fetchAndSnapshot (original snapshot preservation, secret scrubbing, raw truncation marker {_truncated, originalBytes, keptKeys, data}, normalized never truncated). (BUILT — Prompt #12)
- `src/services/auditLog.ts` — writeAuditLog helper. (BUILT — Prompt #12)
- `src/ai/` — AI content generation layer (Prompt #14): `types.ts`, `templates.ts`, `inputBuilder.ts`, `validators.ts`, `queue.ts`, `service.ts`. GenerationService: idempotency via inputHash, QUEUED→RUNNING→LLM→validate→NEEDS_REVIEW/FAILED, persists to Prisma Generation table (never writes to live site). CLI: `npm run ai:generate -- <siteId> <productId> [--dry-run] [--force]` and `npm run ai:batch -- <siteId> [--limit N] [--status publish]`.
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
- `src/connectors/` — Connector layer:
  - `errors.ts` — ConnectorError, AuthError, PermissionError, NotFoundError, RateLimitError, TransientError, ValidationError, ConflictError (stable codes, safe messages)
  - `types.ts` — Connector interface, SiteConfig, ConnectorCredentials, ListItemsOptions
  - `base.ts` — BaseConnector abstract class: request helper (timeout, retries with exp backoff + jitter, Retry-After, token-bucket rate limiter, concurrency limiter, request logging with redaction, max response size), error mapping, assertWritable allow-list enforcement, doUpdateItem pattern, dry-run flag. Capabilities no longer flow through the concurrency limiter.
  - `registry.ts` — ConnectorRegistry with registration map, unknown platform rejection. `WOOCOMMERCE` registered to `WooCommerceConnector`.
  - `woocommerce.ts` — WooCommerceConnector (Prompt #10): wc/v3 consumer-key/secret auth for products, wp/v2 application-password auth for media. Reads products (list/get/resolve), writes descriptionHtml/shortDescription + Rank Math meta_data via seoAdapter, updates main image alt_text preserving the original description. `getTotals()` reads X-WP-Total per status.
  - `seo/rank-math.ts` — RankMathSeoAdapter: reads/writes rank_math_title/rank_math_description/rank_math_focus_keyword via meta_data entries; `verifySeo` exact match.
- `packages/shared/` — Shared types and zod schemas including credential schemas per platform (WOOCOMMERCE, WORDPRESS, SHOPIFY, GENERIC). (BUILT — Prompt #9 and #11)
- `prisma/schema.prisma` — Full data model with `@@unique([workspaceId, baseUrl])` on Site, ImportRun model, ImportSource/ImportStatus enums, Snapshot @@index([itemId, capturedAt]), LlmCall model. (see DATA_MODEL.md)
- `prisma/migrations/` — init, site unique baseUrl, import run + snapshot index, llm_call migrations
- `prisma/seed.ts` — Idempotent seed (workspace + admin user from ADMIN_EMAIL/ADMIN_PASSWORD; seeds WooCommerce site from WOOCOMMERCE_* / WP_* env vars)
- `docker-compose.yml` — Postgres (127.0.0.1:5434) + Redis (127.0.0.1:6379), named volumes, healthchecks
- CLI scripts (`npm run site:test / import:all / import:csv / site:counts / snapshot:fetch / ai:generate / ai:batch`, all with `--env-file-if-exists=.env`): site:test supports `--from-env` or `<siteId> [productId]`; snapshot:fetch supports `--item` / `--site` / `--limit`; ai:generate supports `<siteId> <productId> [--dry-run] [--force]`; ai:batch supports `<siteId> [--limit N] [--status publish]`.
- `apps/api/src/test/` — Test infrastructure (Prompt #13.5): testDatabaseUrl, globalSetup, setupEnv, setupCleanup, vitest.config
- vitest — **174 passed | 2 skipped (176 total), 13 test files**; 2 skipped: live WooCommerce test needs `LIVE_WOO_TEST=1`; live LLM smoke test needs `LLM_LIVE_TEST=1`
- npm scripts: dev, build, start, typecheck, lint, test, site:test, db:migrate, db:generate, db:seed, db:studio

## Testing (deterministic)

- Dedicated test database: `siteseo_test` (default `postgresql://siteseo:siteseo@localhost:5434/siteseo_test`). Override with `TEST_DATABASE_URL`; tests refuse to run if the resolved database name does not end in `_test`.
- `vitest.globalSetup` creates the `_test` database if missing and applies Prisma migrations before tests run.
- All test env vars are set once in `apps/api/src/test/setupEnv.ts`. Tests never reset the whole env object; tests that change an env var (e.g. `MASTER_KEY`, `LLM_PROVIDER`) restore it and never touch `DATABASE_URL`.
- Tables are truncated centrally between tests (`setupCleanup.ts`); DB-backed test files run serially (`fileParallelism: false`, `singleFork: true`).
- Run: `cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test` (Postgres on 127.0.0.1:5434 must be up). The shell `DATABASE_URL` (dev database) is ignored by the vitest config in favor of the dedicated test database.
- Current totals: **228 passed | 2 skipped (230 total), 17 test files** — the 2 skipped are gated on `LIVE_WOO_TEST=1` and `LLM_LIVE_TEST=1`.

## Live verification against the seeded site (fifozone.com, Prompt #10)

Dev `.env` holds real WooCommerce credentials for fifozone.com. After `npm run db:seed` the WooCommerce site is seeded (`cmxu86qrk0004yfe6i5rth1fm`). All commands below were run and passed; none writes to the live site (GET-only against fifozone.com; writes go only to the local dev DB):

- `npm run site:test -- <siteId> 186782` → `ok: true`, `status: ACTIVE`, `capabilities.imageAlt: true` (live `wp/v2/users/me` 200 + media `186783` GET 200), product 186782 fetched with Rank Math SEO and main image ref 186783
- `npm run site:counts -- <siteId>` → publish: 13599, draft: 0, private: 0, pending: 0 (matches FINDINGS.md)
- `npm run import:all -- <siteId> --status publish --limit 20` → Status COMPLETED, 1 live listing page read, 20 items upserted locally
- `npm run snapshot:fetch -- --site <siteId> --limit 3` (twice) → first run creates snapshots (`original: true`); second run reports `0 items without snapshots`; verified 0 items with snapshot count > 1, total snapshots 3 — no duplicate original snapshot

## Live-test flags

- `LIVE_WOO_TEST=1` enables the skipped live WooCommerce test in `src/__tests__/import.test.ts` ("Live test (skipped unless LIVE_WOO_TEST=1)"). It writes nothing to the site.
- `LLM_LIVE_TEST=1` enables the skipped live LLM smoke test in `src/__tests__/llm.test.ts`.
- Ad-hoc read-only live verification against the seeded site uses the CLI scripts above (`site:test`, `site:counts`, `snapshot:fetch`); no flag needed. `import:all` reads from the site and writes only to the local DB.
- No command that writes to the live site (PUT/POST to wc/v3 or wp/v2) is run as part of verification; Prompt #6 alt-text write evidence remains in `docs/FINDINGS.md` (Verified) and `scripts/out/`.

## Last completed prompt

Prompt #17: Generic connector for the GENERIC platform (commit 9c6b9b4). GenericConnector writes via an HMAC-signed webhook (X-SSA-Timestamp/X-SSA-Signature/X-SSA-Idempotency-Key), retries 5xx (no retry on 4xx), has a timeout, and is guarded by an SSRF helper (https-only except localhost-in-tests, no URL credentials, no redirects, rejects private/loopback/link-local/metadata IPs). Generic CSV/JSON import with column mapping reuses the #15 import pipeline + link-target columns. Export streams approved/published content as CSV/JSON with formula-injection escaping and marks via PublishingLog (export / export-publish with markPublished). Also fixed a parseCsvContent bug that duplicated newline-terminated lines. #15 (internal links, e70b416) and #16 (approve/publish/verify/rollback, 95537d5) are DONE too. 15 new tests; full suite 228 passed | 2 skipped. See docs/GENERIC_CONNECTOR.md for the webhook verification example and export usage.

## First live publish checklist (manual, by you)

Do not enable live writes until you have reviewed this. The app refuses to write through any non-fake connector unless `ALLOW_LIVE_PUBLISH=true` is set in the environment.

1. Pick a draft or low-traffic product. Prefer an item with status PENDING/AWAITING_APPROVAL and an original snapshot.
2. Set `ALLOW_LIVE_PUBLISH=true` in the runtime environment (not committed). Keep it false by default.
3. Approve content: `POST /api/content/:id/approve` (include `acknowledge:true` if the content needs review / has unverified entries). It fails if the content has hard validation errors.
4. Dry run: `POST /api/items/:id/publish` with `{ contentId, dryRun: true }`. Review `wouldSend` and `diffAgainstLive`. Nothing is written.
5. Publish: `POST /api/items/:id/publish` with `{ contentId }` (add `force:true` only if you understand the conflict). The service re-reads live, conflicts (409 with field diff) if live changed since the snapshot, writes only allow-listed fields, re-reads to verify, and logs. Image alt is skipped unless the site has `allowImageAltWrite` and the connector reports imageAlt capability ok.
6. Check the public page and WP Admin / the target's own editor. A public-page title/meta mismatch is only a WARNING (page cache); a connector re-read mismatch is a failure and triggers automatic restore.
7. If anything is wrong: `POST /api/items/:id/rollback` restores the original snapshot values and re-reads to verify. Rolling back twice is a no-op.
8. After you are satisfied, set `ALLOW_LIVE_PUBLISH` back to false (default).

## Live-generation step (deferred)

The #14 "done when" included a live generation with a real LLM against a real site. This is DEFERRED and must be run manually by the user. Nothing in code performs a live LLM call by default (LLM_PROVIDER defaults to mock; LLM_LIVE_TEST is not set). Verify manually: set a real provider/key in .env, then `npm run ai:generate -- <siteId> <productId>` and confirm a VALID GeneratedContent + Item AWAITING_APPROVAL, then publish via #16.

## Generic connector: import/export (Prompt #17)

GENERIC sites have no API: reads come from imported items and writes go to a configured webhook (`Site.webhookUrl` + encrypted `Site.webhookSecretEnc`). Full details, the HMAC verify example, and SSRF rules are in `docs/GENERIC_CONNECTOR.md`.

- Import CSV/JSON with column mapping (multipart `file` or JSON `{content,urlCol,linksCols,header}`):
  `curl -X POST http://localhost:4000/api/sites/<siteId>/import/generic -H "X-Requested-With: ssa" -H "Content-Type: application/json" -b cookies.txt -d '{"content":"url,title,links\nhttps://example.com/a,A,https://example.com/b\nhttps://example.com/b,B,","urlCol":"url","linksCols":["links"],"header":true}'`
- Export approved/published content (streamed CSV/JSON, formula-injection escaped, marks via PublishingLog; add `markPublished=1` to also set content PUBLISHED and log `export-publish`):
  `curl "http://localhost:4000/api/sites/<siteId>/export?format=csv&status=APPROVED" -H "Cookie: ..."`
- Webhook contract: `POST <webhookUrl>` JSON `{externalId, ...patch}` with headers `X-SSA-Timestamp`, `X-SSA-Signature` (HMAC-SHA256 of `"<timestamp>.<body>"` with the secret), `X-SSA-Idempotency-Key` (`<externalId>:<timestamp>`). 2xx = success; 5xx/timeout retried (max 3 retries); 4xx not retried; redirects not followed. See `docs/GENERIC_CONNECTOR.md` for an independent Node verifier.

## Next prompt to run

Prompt #18: Dashboard.

## Open problems

- Prompt #6 alt-text write test is DONE (evidence in FINDINGS.md Verified + `scripts/out/media-backup-186783-2026-12-18T13-05-39-532Z.json`). Open side effect: writing `alt_text` via `POST /wp/v2/media/{id}` also changed `description`; connector preserves the original description in the write. Public alt attribute was not visible due to LiteSpeed caching.
- #14–#17 are DONE (live-gen deferred; see BATCH_REPORT.md). #18–#22 Dashboard, #23–#24 Queue and bulk, #25–#28 Hardening, #29–#31 More platforms are TODO.
- #17 fixed a `parseCsvContent` bug that duplicated newline-terminated lines; covered by the generic + import tests.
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
# For live checks against fifozone.com also set WOOCOMMERCE_URL, WOOCOMMERCE_CONSUMER_KEY, WOOCOMMERCE_CONSUMER_SECRET, WP_USERNAME, WP_APP_PASSWORD.

# 3. Generate Prisma client and run migration
cd apps/api
npm run db:generate
npm run db:migrate

# 4. Seed database (creates workspace + admin user; seeds WooCommerce site from env vars)
npm run db:seed

# 5. Start dev server
npm run dev

# 6. Run tests (uses dedicated siteseo_test DB; auto-creates DB + migrations)
TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test

# 7. Typecheck
npm run typecheck

# Health endpoint: http://localhost:4000/health

# Test site connection (CLI):
npm run site:test -- --from-env
npm run site:test -- <siteId>
npm run site:test -- <siteId> 186782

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
Lint: `cd apps/api && npm run lint` — ESLint 10.17.0 reports "couldn't find an eslint.config.* file"; the package script appends `|| true` so the command exits 0 while ESLint did not actually lint. No ESLint flat config exists yet.
Tests: `cd apps/api && TEST_DATABASE_URL=.../siteseo_test npm test` — 153 passed, 2 skipped (155 total), 10 test files
