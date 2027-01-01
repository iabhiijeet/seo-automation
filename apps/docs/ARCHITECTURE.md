# ARCHITECTURE

## Overview

SiteSEO Automator is a multi-site AI content and SEO automation platform. It connects to websites through authenticated APIs, generates SEO content with an LLM, routes it for human approval, then publishes and verifies. It never modifies target sites' code.

## Layout

`apps/` is the project root (Prompt #28.7); the enclosing `seo-automation/` directory holds only `.git` and local harness metadata. Everything — workspaces, `package.json`/`package-lock.json`, Dockerfiles, compose files, `scripts/`, `docs/` and markdown docs — lives under `apps/`.

- `api` — **Backend**: Node, Express, Prisma, PostgreSQL. Owns all backend code, backend dependencies, Prisma schema/migrations/seed and backend CLI scripts. (BUILT — foundation; layout cleaned in Prompt #28.6)
- `web` — **Frontend**: Next.js App Router UI only. Owns all frontend code and frontend dependencies (including `next.config.js` and `src/middleware.ts`); talks only to the Express API through a typed API client. (BUILT; layout cleaned in Prompt #28.6)
- Each app owns its duplicate of the small shared type set: `api/src/shared/` (types, zod schemas, credential schemas) and `web/src/lib/shared/` (types only). `packages/shared` and npm workspaces were removed in Prompt #28.8 so `api/` and `web/` install and deploy independently (Render and Vercel).
- `apps/package.json` contains convenience scripts only; no backend/frontend runtime or dev dependencies are declared at the root. Repo-wide ops scripts stay in `apps/scripts/` (secret scan, deploy config guard, DB backup/restore). (Prompt #28.6, re-rooted in #28.7, workspaces removed in #28.8)
- `api/scripts/` — throwaway feasibility tooling (independent from future app code). Contains `01-read-product.ts`, `02-inspect-seo.ts`, `03-test-write.ts`, `04-test-seo-write.ts`, and `05-test-alt-text.ts`. (BUILT)

## Components (backend)

- `src/app.ts` — Express app with helmet, CORS (disabled by default), pino-http logging, JSON body limit, request-id middleware, routes, 404 handler, error handler.
- `src/server.ts` — Starts the Express server, loads config with fail-fast validation, checks pending Prisma migrations at startup (clear error log), handles uncaught exceptions/unhandled rejections.
- `src/config/env.ts` — Zod-based environment validation (NODE_ENV, PORT, DATABASE_URL, REDIS_URL, LOG_LEVEL, auth, crypto and LLM vars). `loadEnv(source?)` accepts an env source so validation tests do not mutate `process.env`.
- `src/logger.ts` — Pino logger with redaction list for authorization headers, cookies, passwords, keys, secrets.
- `src/middleware/requestId.ts` — Request ID middleware (x-request-id header).
- `src/middleware/errorHandler.ts` — Centralized error handler + 404 handler.
- `src/routes/health.ts` — GET /health with status, uptime, database connectivity and pending-migration checks (503 degraded when either fails).
- `src/lib/db.ts` — Prisma client singleton.
- `src/lib/crypto.ts` — AES-256-GCM encryption/decryption with versioned payloads, keyId support for rotation. (BUILT — Prompt #8)
- `src/lib/auth.ts` — bcrypt password hashing, JWT HS256 sign/verify. (BUILT — Prompt #8)
- `src/middleware/auth.ts` — loadUser, requireAuth, requireRole, csrfProtection middleware. (BUILT — Prompt #8)
- `src/routes/auth.ts` — POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me, rate limiting, AuditLog writing. (BUILT — Prompt #8)
- `src/routes/sites.ts` — POST/GET/GET/:id/PATCH/DELETE/:id/test routes (all behind requireAuth, workspace-scoped). (BUILT — Prompt #11)
- `src/routes/import.ts` — GET/POST /api/items, GET/POST /api/items/:id, GET /api/items/:id/snapshot, POST /api/items/:id/fetch, POST /api/sites/:id/import/listing, GET /api/sites/:id/import/runs, GET /api/sites/:id/counts. (BUILT — Prompt #12)
- `src/ai/` — AI content generation layer (Prompts #14, #30.65): `types.ts` (GenerationStatus, SiteAIConfig, ProductSnapshotData, InternalLink, GenerationResult, DryRunResult), `templates.ts` (`AI_PROMPT_VERSION`, baseSystemPrompt, category/section hints, buildUserPrompt), `schemaContract.ts` (single source of truth: derives strict JSON Schema + concrete example from `aiGenerationOutputSchema` and formats the prompt contract), `inputBuilder.ts` (strips prices/offers/nav/footer HTML noise; builds system+user prompts), `validators.ts` (title/meta length, primary-keyword-in-title, HTML allowlist, link allowlist, risky claims, numbers check), `queue.ts` (BullMQ GenerationQueue + waitForGeneration), `service.ts` (GenerationService: idempotency via inputHash, calls provider, validation/repair is centralized in LLM resilience, persists `GeneratedContent` + Item status; failed validation stores scrubbed debug output in `issues` and never logs secrets). CLI scripts `scripts/ai-generate.ts` and `scripts/ai-batch.ts`.
- `src/services/siteCredentials.ts` — Credential service: setCredentials, getDecryptedCredentials (internal only), credentialStatus, mergeAndSetCredentials. (BUILT — Prompt #11)
- `src/services/import.ts` — ImportService: upsertItemRef, importFromListing (cursor pagination, limit), importFromRows, countByStatus, scrubRaw, MAX_RAW_SIZE. (BUILT — Prompt #12)
- `src/services/snapshot.ts` — SnapshotService: fetchAndSnapshot (original snapshot preservation, secret scrubbing, oversized raw truncation). (BUILT — Prompt #12)
- `src/services/auditLog.ts` — writeAuditLog helper. (BUILT — Prompt #12)
- `src/services/llm/` — provider abstraction (OpenAI-compatible/Anthropic/Gemini/Mock). Prompt #30.65 adds strict structured-output modes (`json_schema`/tool/responseSchema, configurable fallback), centralized validation + one repair retry, `LLM_BASE_URL` normalization + startup endpoint-path log, and secret-scrubbed debug output (20 KB cap). Providers return raw text; resilience validates and aggregates tokens/cost.
- `src/services/csv.ts` — single shared `csv-parse/sync` CSV reader and row/column planner (BOM/CRLF/quoted multi-line cells, true file line numbers, header detection) used by `scripts/import-csv.ts`, `src/routes/import.ts`, `src/routes/generic.ts`, and `src/ai/links.ts`. (Prompt #24.6 fixes)
- `src/services/itemSelection.ts` — SQL `NOT EXISTS`/`EXISTS` item selection before `ORDER BY`/`LIMIT` for `scripts/snapshot-fetch.ts` and `scripts/ai-batch.ts`. (Prompt #24.6 fixes)
- `src/services/migrations.ts` — pending Prisma migration check (local `api/prisma/migrations` vs `_prisma_migrations`) used at API/worker startup and by `/health`. (Prompt #24.6 fixes)
- `src/connectors/` — Connector layer: Connector interface, BaseConnector abstract class (evidence-based `getCapabilityDetails()`), ConnectorRegistry, ConnectorError types. `WOOCOMMERCE` registered to `WooCommerceConnector` with `RankMathSeoAdapter` (Prompt #10); `GENERIC` registered to `GenericConnector` (Prompt #17: HMAC webhook writes, CSV/JSON import, export, SSRF guard). WordPress/Shopify remain unimplemented. (BUILT — Prompt #9 infrastructure, #10 WooCommerce connector + Rank Math SeoAdapter, #17 Generic connector)
- `api/src/shared/` — Types and zod schemas including credential schemas per platform, owned by the API. The web app keeps its own type copy in `web/src/lib/shared/`. (BUILT — Prompt #9 and #11; split in #28.8)
- `prisma/schema.prisma` (in `api`) — Full data model with unique constraint on Site(workspaceId, baseUrl), ImportRun model, ImportSource/ImportStatus enums, Snapshot @@index([itemId, capturedAt]), LlmCall model. (see DATA_MODEL.md)

## Queue and batch processing (Prompt #23)

- `src/queue/redis.ts` — shared ioredis client + queue prefix (`QUEUE_PREFIX`, default `ssa:` for dev; `test:ssa:<pid>:<ts>` in tests), Redis URL from `REDIS_URL`.
- `src/queue/queues.ts` — BullMQ queues `fetch`, `generate`, `publish`; jobId `${siteId}:${step}:${itemId}` makes enqueue idempotent while a job is queued/running; job payloads contain only ids + step (never credentials or config).
- `src/queue/limiter.ts` — Redis token bucket per site (`rateLimitPerMin`) and Redis concurrency slots per site (`concurrency`), so limits hold across worker restarts and processes; worker heartbeat keys with TTL.
- `src/queue/batches.ts` — creates Batch/BatchItem records, resolves ids in chunks (never loads all into memory), enforces step eligibility and per-step caps, cost estimate/cap, pause/resume/cancel/retry-failed, progress/rate/ETA. All workspace scoped.
- `src/queue/worker.ts` — one BullMQ Worker per queue. Calls the existing services only (`fetchAndSnapshot`, `GenerationService.run`, `publishItem`); no duplicated business logic. Transient errors retry with jittered exponential backoff; validation/auth/permission/conflict errors are `UnrecoverableError` (no retry); `RateLimitError.retryAfterMs` moves the job to delayed. Circuit breaker stops batches; repeated 401/403/429 pauses the whole site. Stalled jobs are recovered by BullMQ. Graceful shutdown finishes current jobs, clears heartbeats and closes connections.
- `src/worker.ts` — standalone entrypoint (`npm run start:worker`) separate from the HTTP server, with signal handlers, fail-fast env validation, and startup pending-migration check.
- `src/routes/batches.ts`, `src/routes/settings.ts` — auth/workspace/zod/CSRF-compliant API for batches, queue status and settings.
- `web` batches/settings UI (Prompt #24) — `/batches` list+create (dryRun preview) + `/batches/:id` detail/controls, no-worker banner from `/api/queues/status`, `/items` and `/failed` bulk actions enqueue batches, `/settings` renders redacted settings and admin-only PATCH; UI is client-only and never shows secrets (only `hasLlmKey` boolean).
- Safety: nothing enqueues a publish job except an explicit `POST /api/batches` with `step: PUBLISH`; publish batches only accept APPROVED items with the latest APPROVED content version; conflicts are SKIPPED with a diff reason and never forced; live publishing is refused unless `ALLOW_LIVE_PUBLISH=true` (test fake connector excepted). Bulk approval is not implemented.

## Cost/time estimates and projections (Prompt #25)

- `src/services/estimates.ts` — bounded (<= 1000 rows) samples from non-INVALID `GeneratedContent` (tokensIn/tokensOut and createdAt→updatedAt seconds; site attributed via `Item.siteId`) and successful `LlmCall` rows (latencyMs; site attributed via `purpose = ai:generate:item=<itemId>`), never mixing sites in a per-site projection. `percentile` uses linear interpolation; `summarize` returns `{ avg, p50, p90 }` or nulls for empty series. Cost comes from `estimateCost` + `hasPriceTier` against `src/ai/cost.ts` (unknown models return null cost / `cost_unknown`, never `$0`). Guided runner `costSoFar` becomes `null`/`costUnknown` when any priced sample is missing a tier.
- `GET /api/sites/:id/projection` (`src/routes/projection.ts`) — workspace-scoped; counts PENDING items, requires >= 5 samples of the configured provider/model (`insufficient_data` with `samplesNeeded` otherwise), flags `mockWarning: "mock data, not real"` for mock providers, and computes low (p50), expected (average) and high (p90) total cost and time at `min(concurrency / secondsPerItem, rateLimitPerMin / 60)` with all assumptions returned.
- `src/queue/batches.ts` — GENERATE dry runs attach `projection` and report its expected cost as `costEstimate`; existing up-front cap guards and mid-run `STOPPED_BY_GUARD` remain unchanged.
- `web/src/lib/projection-utils.ts` + `(protected)/dashboard/page.tsx` — pure view model and Dashboard projection card (remaining items, cost/time ranges, samples used, assumptions, insufficient-data/mock warnings). `web` remains UI-only.

## Testing (Prompt #13.5, #23, #25)

- Dedicated `siteseo_test` database; `src/test/testDatabaseUrl.ts` resolves `TEST_DATABASE_URL` / `DATABASE_URL` / default local `siteseo_test` and refuses any database whose name does not end in `_test`.
- `src/test/globalSetup.ts` creates the `_test` database if missing and runs `prisma migrate deploy` against it.
- `src/test/setupEnv.ts` sets all test environment variables in one place and forces `DATABASE_URL` to the test database. Tests that temporarily change an env var must restore it and must not touch `DATABASE_URL`.
- `src/test/setupCleanup.ts` truncates all tables (`RESTART IDENTITY CASCADE`) and deletes only this run's Redis keys (`QUEUE_PREFIX` on logical DB 15) after every test.
- `src/test/setupEnv.ts` sets `REDIS_URL` to logical DB 15 and a unique `QUEUE_PREFIX` (`test:ssa:<pid>:<ts>`) per run, and refuses to run when `REDIS_URL` is not logical DB 15 and the prefix does not start with `test:` — tests never touch development queue data.
- Lint: ESLint 10 flat configs in `api` and `web` (Next.js + react-hooks rules), each declaring its own lint devDependencies; `npm run lint` from `apps/` runs both apps and fails on errors (no `|| true`).
- `vitest.config.ts` runs files serially (`fileParallelism: false`, single fork) with the above setup. Latest totals: 33 API test files, 358 passed, 2 skipped (360 total); 12 web test files, 67 passed (67 total).

## Frontend routing and auth gate (Prompt #28.6)

- `web/src/app/page.tsx` redirects `/` to `/dashboard` (307) so the root URL is never a 404.
- `web/src/middleware.ts` lives inside `src/` (next to `src/app`), which Next.js requires for middleware to be compiled; the previous root-level `web/middleware.ts` was ignored (`middleware-manifest.json` was empty). It redirects unauthenticated requests for protected paths to `/login` and lets `/login`, `/api`, `_next`, static assets and `/favicon.ico` through. The API remains the session gatekeeper.
- `web/next.config.js` is the single Next.js config: dev rewrites `/api/*` to `http://127.0.0.1:4000/api/*`; production uses Caddy on Docker Compose, or rewrites `/api/*` to `API_ORIGIN` on Vercel (same-origin, so the host-only session cookie and `cors({ origin: false })` stay unchanged); `output: "standalone"` with `outputFileTracingRoot` at `web/`.

## Components (planned)

- Workspace, User, Site — multi-tenancy. (BUILT in schema)
- Connector — platform adapter (WooCommerce, WordPress, Shopify, generic). Declares write allow-list. Never touches slug, price, stock, SKU, images, categories. (BUILT — Prompt #9 interfaces + Prompt #10 WooCommerce connector and Rank Math SeoAdapter; Prompt #17 GenericConnector: read via imported items, write via HMAC-signed webhook, SSRF-guarded; `WOOCOMMERCE` and `GENERIC` registered in ConnectorRegistry)
- SeoAdapter — Rank Math / Yoast / native. (BUILT — Prompt #9 interface; Prompt #10 RankMathSeoAdapter implementation)
- ContentType — defines output fields, limits, rules. (BUILT in schema)
- Item — reference to an external record. (BUILT in schema)
- Snapshot — original content before overwrite. (BUILT in schema)
- GeneratedContent — LLM output awaiting review. (BUILT in schema)
- PromptTemplate — per site and content type. (BUILT in schema)
- PublishingLog — publish attempts and results. (BUILT in schema)
- AuditLog — immutable audit trail. (BUILT in schema)

## Item lifecycle

1. Import item from site via connector. (BUILT — Prompt #12: ImportService, listing/CSV import; Prompt #17: GENERIC CSV/JSON import with column mapping + link targets)
2. Generate SEO content via LLM + PromptTemplate (BUILT — Prompt #14: GenerationService, validators, idempotency, dry-run; output saved as NEEDS_REVIEW draft, never written to live site)
3. Human review and approval (BUILT — Prompt #16: approve/reject/edit on GeneratedContent; needs-ack acknowledge)
4. Snapshot original content before overwrite. (BUILT — Prompt #12: SnapshotService, fetchAndSnapshot)
5. Publish via connector (BUILT — Prompt #16: publishItem with ALLOW_LIVE_PUBLISH guard, conflict/force/dry-run/idempotent/auto-restore/imageAlt gating; Prompt #17: GENERIC writes via HMAC webhook)
6. Verify by re-reading; abort if live content changed since snapshot (BUILT — Prompt #16: re-read verify, auto-restore on mismatch, optional public-page warning; Prompt #17: webhook 2xx ack)
7. Log to PublishingLog and AuditLog (BUILT — Prompt #16: publish/rollback/history logs; Prompt #17: export marks PublishingLog "export"/"export-publish")

## Integrations

- WooCommerce REST API — `GET` Verified (200, product 186782); `PUT` write/update Verified (short_description and Rank Math meta keys modify + restore, all field diff checks PASS). See FINDINGS.md.
- WordPress REST API — core index `/wp-json/` public (200, no auth). `wp/v2/users/me` returns 200 with valid app password (user ID 53). Media attachment write `POST /wp/v2/media/{id}` Verified (alt_text write + restore PASS). Side effect: `description` auto-updated from alt/title. PLANNED.
- Shopify Admin API (PLANNED — see FINDINGS.md).
- Rank Math / Yoast / native SeoAdapter — Rank Math SEO data confirmed in WooCommerce product `meta_data` (6 keys). Write path Verified via WooCommerce product `meta_data` PUT (rank_math_title, rank_math_description, rank_math_focus_keyword all writable, public page reflects changes, no side effects). See FINDINGS.md.
- LLM provider (BUILT — Prompt #13 provider abstraction; Prompt #14 AI generation layer builds on it)
- BullMQ + Redis for queue and bulk (BUILT — Prompt #23: `REDIS_URL` + `QUEUE_PREFIX`; separate worker process; never writes to a live site unless `ALLOW_LIVE_PUBLISH=true`; fake connector allowed in tests)

## Security

- Per-site credentials encrypted at rest (AES-256-GCM, master key in env). Never returned to frontend, never in docs or logs. Response serializer allow-list ensures encryptedCredentials is never in API responses. Prisma queries exclude encryptedCredentials by default. (BUILT — Prompt #8 and #11)
- Credential status exposes boolean fields only (which fields are set), never values, lengths, or partial masks. (BUILT — Prompt #11)
- Connector write allow-list enforced in code via BaseConnector.assertWritable() called before doUpdateItem. (BUILT — Prompt #9)
- Site deletion refused (409) when items exist; status-based pausing is the normal way to stop a site. (BUILT — Prompt #11)
- Rate limiting on /api/sites/:id/test: 6 attempts per minute per site (in memory). (BUILT — Prompt #11)
- No hardcoded site or platform details outside connectors. (PLANNED)
- Server-side pagination everywhere. (PLANNED)
- CORS disabled by default; web app uses same-origin proxy. (BUILT)
- JWT session in httpOnly cookie (`ssa_session`), SameSite=Lax, Secure in production. (BUILT — Prompt #8)
- Bcrypt password hashing (cost 12). (BUILT — Prompt #8)
- Deny-by-default auth: requireAuth applied to all /api routes, explicit allow-list for /health and POST /api/auth/login. (BUILT — Prompt #8)
- CSRF protection: X-Requested-With: ssa header or application/json content type required on POST/PUT/PATCH/DELETE under /api. (BUILT — Prompt #8)
- Rate limiting on login: 5 attempts per 15 minutes per IP + email (in memory, moves to Redis later). (BUILT — Prompt #8)
- AuditLog entries for login success, login failure, logout. (BUILT — Prompt #8)
- Pino logger with redaction of authorization headers, cookies, passwords, keys, secrets. (BUILT)
- Workspace isolation checked before connector construction in `publishItem` / `rollbackItem` (`itemInWorkspace`), returning 404 for cross-workspace ids. (BUILT — Prompt #26)
- `/api/content/pending` registered before `/api/content/:id` (Prompt #26).
- Helmet response headers and `httpOnly` + `SameSite=Lax` session cookie verified by tests (Prompt #26).
- Deterministic verification layers: API E2E smoke with fakes (`src/__tests__/e2e-smoke.test.ts`), security/route-enumeration suite (`src/__tests__/security.test.ts`), and an on-demand 2,000-item / 2-site queue load test (`src/__tests__/queue.load.ts` via `npm run test:load`, excluded from `npm test`). (BUILT — Prompt #26)
- Master key rotation: `api/src/lib/crypto.ts` exports `normalizeMasterKey`, `encryptWithKey`, `decryptWithKey`; `api/src/services/masterKeyRotation.ts` re-encrypts all `Site.encryptedCredentials` and `Site.webhookSecretEnc` in one verified transaction; `api/scripts/rotate-master-key.ts` (`npm run rotate:master-key`, `--dry-run`) reads keys from `MASTER_KEY`/`NEW_MASTER_KEY` only and never prints keys or plaintext. (BUILT — Prompt #27)
- Operator documentation: `docs/RUNBOOK.md` and `docs/MANUAL_LIVE_STEPS.md` (linked from `CLAUDE.md` and `docs/HANDOFF.md`). (Prompt #27)
- Test handle lifecycle: shared `IORedis` client, BullMQ `Queue` map and active `WorkerHandles` are cached on `globalThis` and closed in `setupCleanup.ts` `afterAll`; DB/Redis-backed files run serialized on one fork. (BUILT — Prompt #27.5)
- Ops scripts in root `scripts/`: `backup-db.sh` (timestamped gitignored `backups/`, `--compose` mode for unpublished prod DB), `restore-db.sh` (`--i-know-this-is-production` required for non-`_test` DB, `--compose` mode), `secret-scan.mjs` (`npm run secret:scan`), `check-deployment-config.mjs` (`npm run check:deploy-config`, fails on Dockerfile `.env` copies or published Postgres/Redis ports). `npm audit` high/critical findings are documented (no auto-upgrade). (BUILT — Prompt #26/#28)
- Production deployment (Prompt #28): multi-stage non-root `api/Dockerfile` (api + worker share `siteseo-api:prod`, Prisma CLI/engines for one-shot migrations) and `web/Dockerfile` (Next.js standalone, no secrets, UI only); `docker-compose.prod.yml` with internal-only postgres/redis, one-shot `migrate` (`npx prisma migrate deploy`, `service_completed_successfully`), api/worker/web/Caddy (`{$DOMAIN}` automatic HTTPS, `/api` proxy, `COOKIE_SECURE=true`, `ALLOW_LIVE_PUBLISH=false`), health checks, restart policies, named volumes, `json-file` log rotation. Specs in `.env.production.example` and `docs/DEPLOYMENT.md`.
- Build fix required by production images: `api/tsconfig.json` sets `noEmit: false` so `npm run build -w api` emits `dist/server.js` and `dist/worker.js`; `bcrypt`, `cookie-parser`, `jsonwebtoken` are declared in `api` dependencies so `npm ci --omit=dev` installs every runtime module.
- Sheet upload and batch plan (Prompt #29): `POST /api/sites/:id/lists` saves a temp CSV (25 MB max, no 500-row cap), creates a `ProcessingList` (`IMPORTING`) and enqueues an import-list job on the existing `fetch` queue with a `listId` payload. The worker never adds a new queue; `processJob` routes jobs with `listId` to `services/processingList.ts` `runImportList`, which runs phases: catalog index via existing `ImportService.importFromListing` (published, 100 per page, fresh for 24 h by default), local row matching by slug/permalink against DB items (no per-row connector calls), local link cleaning using `parseLinkCell`/`normalizeLinkUrl` plus configurable rules and `ItemLinkTarget` upserts (no per-link calls, no writes), and batch planning (pilot of 10 with keyword buckets and link-count variety, then configurable 50/200/500 batches, skipping APPROVED/PUBLISHING/PUBLISHED items). `ListEntry`, `ListBatch` and `Site.linkCleaningRules` store the plan. UI: `SheetUploadDialog` on Items (file preview, detected URL/link columns, batch sizes, cleaning switches), `/lists` index and `/lists/[id]` progress/summary pages; sidebar has a Lists item. No live site writes and no LLM calls.

## Guided batch runner (Prompt #30)
- `Batch` now stores nullable `listId`/`listBatchNumber` and links a batch to a planned `ListBatch`; `POST /api/batches` accepts those fields and resolves items from `ListEntry` while keeping all existing eligibility/caps/guards.
- `services/guidedRunner.ts` computes per-planned-batch counts, cost, review sample (random + all flagged), gate state and gate settings defaults; confirmation writes `list.batch.reviewed` to `AuditLog` and stores `reviewConfirmed`/`reviewedAt`/`reviewedBy` in `ListBatch.gate`.
- `GET /api/lists/:id/batches`, `POST /api/lists/:id/batches/:number/confirm`, `POST /api/lists/:id/pause` expose runner data and controls; `GET /api/items` and `/api/content/pending` accept `listId`/`listBatchNumber` filters.
- UI `/lists/[id]/run` is a client-only stepper using existing batch endpoints and dry runs; no new publishing path and no auto-publish.
