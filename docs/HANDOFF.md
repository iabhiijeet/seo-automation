# HANDOFF

## Current state

Prompts **#0–#27.5 are DONE** on `master`: TASK 0 read-only live check (2026-12-23), #24.6 fixes, #25 cost/time estimates and projections, #26 hardening (E2E smoke, load test, security suite, backups, secret scan), #27 operational docs + master key rotation and #27.5 test timeout flake fix. Backend foundation (crypto, auth, connectors, sites, import/snapshots, one shared CSV parser, LLM abstraction, WooCommerce + Generic connectors, AI generation, internal links, approve/publish/verify/rollback, dashboard APIs, estimates/projections), the full UI (#18–#22 + #25 dashboard card), the BullMQ queue/batch layer (#23), bulk/settings UI (#24), housekeeping (#24.5), #24.6 fixes, #26 hardening and #27 operator docs/rotation are implemented. **Prompt #28 cannot be executed: its text in the queued batch is truncated mid-sentence**; stop before #28 and see `docs/BATCH_REPORT.md`.

> **Database migrations:** after pulling or finishing prompts, run `npx prisma migrate deploy` (from `apps/api` or repo root) before starting the API, worker, or dev scripts. The API and worker now log a clear startup error when migrations are pending, and `GET /health` reports `503 degraded` with `checks.migrations.status: "pending"`.

> **Operator docs:** `docs/RUNBOOK.md` (operations) and `docs/MANUAL_LIVE_STEPS.md` (ordered human-only live checklist), both linked from `CLAUDE.md` and this file.

### Prompt #27.5 results (test timeout flake fix)

- **Observed failures:** in the final #26/#27 full-suite run, run 1 had 3 timeouts — `batches-api.test.ts > beforeEach` (10s hook timeout), `dashboard.test.ts > beforeEach` (10s hook timeout), `estimates.test.ts > projection ranges test` (5s test timeout). In subsequent 5× verification, a deterministic integration bug surfaced: `backup-restore.test.ts > secret scanner` failed on all 5 runs because committing #26 made its PEM/JWT canary literals visible to `npm run secret:scan`.
- **Root causes fixed:** module-level `IORedis` client (`src/queue/redis.ts`) and BullMQ `Queue` map (`src/queue/queues.ts`) were recreated on every `vi.resetModules()`, leaking Redis connections and queues across a 350s single-fork run; no `afterAll` closed handles. Both are now cached on `globalThis`; `src/queue/worker.ts` tracks active `WorkerHandles` globally with `stopAllWorkers()` (stops any worker + heartbeat timer even after a failed test); `src/test/setupCleanup.ts` closes workers, queues, Redis and Prisma in `afterAll`, and gives `TRUNCATE` + `SCAN` cleanup 30s; `vitest.config.ts` explicitly serializes DB/Redis-backed files (`fileParallelism: false`, `sequence.concurrent: false`, `maxWorkers: 1`, `singleFork: true`).
- **Timeouts raised only where heavy I/O occurs, with comments:** `batches-api.test.ts` beforeEach 30s, `dashboard.test.ts` beforeEach 30s, `estimates.test.ts` projection test 20s, `setupCleanup.ts` cleanup hooks 30s. No test skipped, deleted or weakened; `npm run test:load` still excluded from `npm test`.
- **Secret-scan canary fix:** PEM/JWT canaries in `backup-restore.test.ts` built dynamically (identical runtime values and assertions) so the committed source never trips `npm run secret:scan` (269 tracked files clean).
- **Docs sync:** restored the #27 master-key-rotation decision/changelog/architecture/API notes that were dropped during the #26/#27 commit split; added DECISIONS rows 63–65.
- **5 consecutive identical runs, zero timeouts:** API 353 passed | 2 skipped (355), 32 files; web 67 passed (67), 12 files. Separate `npm run test:load` green (130.3s, RSS 239 MB).

### Prompt #27 results (RUNBOOK, manual live steps, master key rotation)

- `docs/RUNBOOK.md`: connect site (WooCommerce keys + WP Application Password, evidence-based capability report), rotate site credentials and `MASTER_KEY` (including re-encryption), CSV/listing/generic import, batches of 10/100/1,000 with checks between sizes, pause/resume/cancel/retry-failed and per-item rollback, circuit-breaker stops, cost caps, cache delays as warning, common errors (401/403/429/timeouts/pending migrations/no worker), GSC checks after the first batch, backups and verification scripts.
- `docs/MANUAL_LIVE_STEPS.md`: 8 numbered steps in exact order with commands/clicks, expected result and failure action — fresh Application Password + `users/me`, Prompt #6 alt-text test on a low-traffic product, `test-items.csv`/`test-links.csv` layout with `--url-col`/`--links-col`, 3-product live generation (food/treat/medicine) with spending-limited key, first hand publish (dry run → `ALLOW_LIVE_PUBLISH=true` → publish → check page/WP Admin → rollback → flag false), 10-item fetch then 10-item generate with cost cap, `allowImageAltWrite` gating, scaling 50/200/1,000/all with sample review.
- `scripts/rotate-master-key.ts` (`npm run rotate:master-key`, `--dry-run`) + `apps/api/src/services/masterKeyRotation.ts` + key-parameterised helpers in `apps/api/src/lib/crypto.ts`: decrypts/validates every `Site.encryptedCredentials` and `Site.webhookSecretEnc` with `MASTER_KEY`, re-encrypts with `NEW_MASTER_KEY`, verifies plaintext digests under the new key inside one Prisma transaction (atomic rollback on mismatch). Keys come from env only, never printed; 4 tests cover dry run, apply, wrong/identical keys and CLI output canary checks.
- Both docs are linked from `docs/HANDOFF.md` and `CLAUDE.md`.

### Prompt #26 results (hardening)

- **API E2E smoke** (`apps/api/src/__tests__/e2e-smoke.test.ts`): CSV import with link columns → original snapshot fetch → read-only link resolution → Mock generation + validators → approval (with `acknowledge: true` when flagged) → publish dry run → publish + verify → rollback + verify → history; canary consumer key/secret and WP app password never appear in responses, headers or captured logs.
- **Queue load test** (`apps/api/src/__tests__/queue.load.ts`, `npm run test:load` with `apps/api/vitest.load.config.ts`; excluded from `npm test`): 2,000 items across 2 sites, two phases (fetch via FakeConnector, generate via Mock provider), worker stopped and restarted mid-phase, per-site concurrency/rate limits observed directly from Redis Lua (`concPeak=3/3` with limit 3, rate and concurrency denials exercised), no duplicate work, bounded memory (RSS 240 MB), completes in ~131 s (<3 min).
- **Security suite** (`apps/api/src/__tests__/security.test.ts`): runtime enumeration of `app._router.stack` — 401 without session on every route except `GET /health` and `POST /api/auth/login`; 403 for missing `X-Requested-With` on every state-changing `/api` route; 403 for non-admin on admin-only routes; 404 on every parameterized id route across workspaces; SSRF suite, helmet headers, `httpOnly` + `SameSite=Lax` cookies.
- **Two real bugs fixed**: `publishItem`/`rollbackItem` now verify item workspace membership before constructing a connector (`itemInWorkspace` in `apps/api/src/services/publish.ts`); `/api/content/pending` is registered before `/api/content/:id` in `apps/api/src/app.ts`.
- **Ops scripts**: `scripts/backup-db.sh` (timestamped folder in gitignored `backups/`), `scripts/restore-db.sh` (refuses non-`_test` DB unless `--i-know-this-is-production`), `scripts/secret-scan.mjs` + `npm run secret:scan`, root `npm run backup:db` / `restore:db`. Cycle test in `apps/api/src/__tests__/backup-restore.test.ts` verifies refusal guards and prints an explicit `SKIP` when `pg_dump`/`pg_restore` are absent.
- **`npm audit`**: 2 critical (`tinypool`, `vitest`), 4 high (`zod`, `postcss`, `jsdom`, `parse5`), 2 moderate; reported in `docs/SAFETY_AUDIT.md` without auto-upgrading.

### Prompt #25 results (estimates and projections)

- `src/services/estimates.ts` — per-site and per-model averages + interpolated p50/p90 of input tokens, output tokens, USD cost and seconds per generation, sampled (bounded `take: 1000`) from `GeneratedContent` (site via `Item.siteId`, seconds = `updatedAt - createdAt`) and successful `LlmCall` rows (site via `purpose = ai:generate:item=<itemId>`). Null-safe with no data or when `hasPriceTier` (`apps/api/src/ai/cost.ts`) has no entry for the model.
- `GET /api/sites/:id/projection` (`src/routes/projection.ts`, registered in `src/app.ts`) — auth/workspace scoped; counts PENDING items; computes low (p50), expected (avg), high (p90) cost and time at `min(concurrency / secondsPerItem, rateLimitPerMin / 60)` and returns all assumptions. Refuses with `status: "insufficient_data"` and `samplesNeeded` when fewer than 5 samples of the configured `LLM_PROVIDER`/`LLM_MODEL` exist; `status: "cost_unknown"` when the price table lacks the model; `isMock: true` + `mockWarning: "mock data, not real"` for mock providers.
- `POST /api/batches` GENERATE dry runs now include `projection` and use its `costUsd.expected` as `costEstimate`; existing up-front cost-cap guard and mid-run `STOPPED_BY_GUARD` are unchanged.
- Dashboard card (`(protected)/dashboard/page.tsx`, `src/lib/projection-utils.ts`, `Projection` type in `src/lib/api.ts`): remaining items, cost/time ranges, samples used, assumptions, insufficient-data/mock warnings, graceful fallback on failed fetch.
- Price table update instructions are in `docs/API.md` (`GET /api/sites/:id/projection` section): edit `COST_TABLE` in `apps/api/src/ai/cost.ts`. No new Prisma tables.

### TASK 0 live read-only check (2026-12-23)

`npm run site:test -- cmxu86qrk0004yfe6i5rth1fm 186782` and `npm run site:counts -- cmxu86qrk0004yfe6i5rth1fm` both succeeded (no retries, no writes, no LLM). `ok: true`, `status: ACTIVE`, live GETs `/wp-json/wc/v3/products?per_page=1`, `/wp-json/wp/v2/users/me`, `/wp-json/wp/v2/media/186783` and `/wp-json/wc/v3/products/186782` all 200; `write` remains `unverified` in the evidence-based capability report because no write was performed; `imageAlt` would be `ok`. Counts: `publish: 13599`, all other statuses 0. Recorded in `docs/FINDINGS.md` with authorization headers redacted.

### Prompt #24.6 (fixes) results

- **CSV import (Bug 1):** root cause was duplicated hand-rolled newline splitting in `scripts/import-csv.ts`, `src/routes/import.ts`, `src/services/csvColumns.ts`, and `src/ai/links.ts` (header duplicated into data, every line emitted twice). Replaced by one `csv-parse/sync` parser/planner in `src/services/csv.ts` used by `import:csv`, `/api/sites/:id/import/csv`, `/api/sites/:id/import/generic`, and the link-column import; `src/services/csvColumns.ts` and duplicate helpers removed. Failing-first tests cover LF/CRLF, BOM, missing trailing newline, `id`/`url`/`slug`/`product_url` headers, no-header single column, quoted commas, multi-line quoted cells, and legitimately repeated rows; header is never a data row and result row numbers are true file line numbers.
- **Snapshot selection (Bug 2):** `src/services/itemSelection.ts` uses SQL `NOT EXISTS`/`EXISTS` before `ORDER BY`/`LIMIT` for `snapshot:fetch` and `ai:batch`. With 5 items where the first 3 have snapshots, `--limit 3` now processes the other 2 and reports `Nothing else remains: all items have an original snapshot.`; running twice creates no duplicate originals.
- **Pending migrations check:** `src/services/migrations.ts` compares local `prisma/migrations` with `_prisma_migrations` (including incomplete/rolled-back rows). `src/server.ts` and `src/worker.ts` log a clear error at startup, `/health` returns 503 degraded with `checks.migrations`, and all messages name `npx prisma migrate deploy`.
- **Honest `testConnection` capability report:** `BaseConnector.getCapabilityDetails()` yields evidence-based `{ name, status, detail }` entries with statuses `ok | unverified | failed | skipped`. `WooCommerceConnector` marks `write` `unverified` on read-only `testConnection` and only `ok` after a real product write succeeds; `imageAlt` is `ok` only after a live `GET /wp-json/wp/v2/users/me` with the Application Password returned 200 plus a readable media endpoint.

### Backend (apps/api)

- `src/app.ts` — Express app: helmet, CORS disabled by default, pino-http redacted logging, 1MB JSON body, request-id, cookie-parser, CSRF protection, deny-by-default auth, routes, 404 + centralized error handler.
- `src/server.ts` — HTTP server entrypoint, fail-fast env validation, pending-migration startup check, uncaught exception/unhandled rejection handlers.
- `src/worker.ts` — worker entrypoint (`npm run start:worker`): validates env, requires `REDIS_URL`, pending-migration startup check, starts per-queue workers, graceful shutdown.
- `src/config/env.ts` — zod env validation; `loadEnv(source?)` for tests.
- `src/routes/` — health, auth, sites, projection, import, generic, links, publish, dashboard, batches, settings.
- `src/queue/` — `redis.ts`, `queues.ts`, `limiter.ts`, `settings.ts`, `batches.ts`, `worker.ts` (+ `__tests__/`).
- `src/services/` — siteCredentials, import, snapshot, auditLog, csv, itemSelection, migrations, estimates, publish, llm/, linkTargets.
- `src/ai/` — generation layer with inputHash idempotency, validators, cost table (`cost.ts` with `hasPriceTier`), input builder.
- `src/connectors/` — interface, BaseConnector (evidence-based capability details), registry (`WOOCOMMERCE`, `GENERIC`), WooCommerce + Rank Math, Generic (HMAC webhook + SSRF guard), FakeConnector (`isFake = true`).
- `prisma/schema.prisma` — full data model incl. Batch/BatchItem/Settings.
- CLI scripts (`site:test | import:all | import:csv | site:counts | snapshot:fetch | ai:generate | ai:batch`).

### Frontend (apps/web) — UI only

- `(protected)/layout.tsx` — sidebar, header, site switcher, SystemBanner.
- Pages: dashboard, sites, items, review, review/[itemId], publishing, failed, batches, batches/[id], settings.
- `src/lib/api.ts` typed client; pure logic in `src/lib/{sites-form,items-utils,sanitize,batches-utils,settings-form,projection-utils}.ts`.

## Testing (deterministic)

- Dedicated `siteseo_test` database; resolved DB name must end in `_test`.
- `globalSetup` creates the test DB and applies migrations; `setupEnv.ts` sets all test env in one place; `setupCleanup.ts` truncates all tables and deletes only this run's Redis keys (`test:ssa:<pid>:<ts>` prefix, DB 15) after every test.
- Queue tests refuse to run unless `REDIS_URL` logical DB is 15 or `QUEUE_PREFIX` starts with `test:`. FakeConnector + Mock provider only.
- Default run: `cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test`
- Load test (separate, NOT in `npm test`): `cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm run test:load`
- Ops: `npm run secret:scan`, `npm run backup:db`, `npm run restore:db -- <file>` (root).
- Latest totals (5 consecutive identical runs, zero timeouts): **API 353 passed | 2 skipped (355), 32 test files**; **web 67 passed (67), 12 test files**. The 2 skipped API tests are gated live tests (`LIVE_WOO_TEST=1`, `LLM_LIVE_TEST=1`).
- Checks: `cd apps/api && npm run typecheck && npm run lint`; `cd apps/web && npm run typecheck && npm run lint && npm run build`; `cd packages/shared && npm run lint`.

## Last completed task

Prompt #27.5 — fixed the API full-suite timeout flake at its root cause (global Redis/Queue/Worker handle caching + `afterAll` cleanup, explicit serialization, targeted heavy-I/O timeouts) and the committed canary literals tripping `npm run secret:scan`; 5 consecutive identical full API+web runs with zero timeouts. No secrets printed; no live site writes, no live flags, no real LLM calls.

## Next prompt

**Prompt #28 (Hardening) — BLOCKED / NOT EXECUTABLE**: the prompt text in the queued batch is truncated mid-sentence ("1. Dockerfiles for api, worker (same image as api with a different command is"). Do not guess or implement #28. Consult `docs/BATCH_REPORT.md` for the batch outcome and request the full #28 text before continuing with #28–#31.

## Safety rules (standing)

- Never write to a live website and never call a real LLM in tests or verification. Do not set `LIVE_WOO_TEST`, `LLM_LIVE_TEST`, or `ALLOW_LIVE_PUBLISH` in committed files or the test env.
- Use `FakeConnector` and Mock provider only. Tests isolate Redis by logical DB + unique `test:` prefix; no secrets in files/logs/commits; never print or read `.env` values.
- `apps/web` is UI only; business logic lives in `apps/api`. New API routes call services.
- DONE = typecheck, lint, `next build`, and FULL api+web suites pass 3 runs in a row with identical totals. Never delete/skip/weaken tests. No dev server or worker left running.
- Stay on current branch (`master`). No new branches, merges or push.

## First live publish checklist (manual, by you)

Do not enable live writes until you have reviewed this. The app refuses to write through any non-fake connector unless `ALLOW_LIVE_PUBLISH=true` is set in the runtime environment (never committed). Expanded, ordered instructions are in `docs/MANUAL_LIVE_STEPS.md` (Prompt #27).

1. Pick a draft or low-traffic product with PENDING/AWAITING_APPROVAL status and an original snapshot.
2. Set `ALLOW_LIVE_PUBLISH=true` in the runtime environment only; keep it false by default.
3. Approve content: `POST /api/content/:id/approve` (`acknowledge: true` when flagged). Hard validation errors block approval.
4. Dry run: `POST /api/items/:id/publish` `{ contentId, dryRun: true }`; review `wouldSend` and `diffAgainstLive`.
5. Publish: `POST /api/items/:id/publish` `{ contentId }` (force only with full understanding of the conflict).
6. Check the public page and target editor. Public-page mismatch is only a warning (cache); connector re-read mismatch triggers automatic restore.
7. Fix: `POST /api/items/:id/rollback` restores original values and verifies. Double rollback is a no-op.
8. Set `ALLOW_LIVE_PUBLISH` back to false.

**Bulk publish checklist:** start the worker (`npm run start:worker`), check `GET /api/queues/status` shows `hasActiveWorker: true`, then `POST /api/batches` with `step: PUBLISH` and a small `maxItems`. Watch `GET /api/batches/:id`; pause/resume/cancel if needed. Conflicts appear as SKIPPED with a diff reason — the batch never forces.

## Live-generation step (deferred)

The #14 live generation with a real LLM is DEFERRED and must be run manually by the user. Nothing in code performs a live LLM call by default (`LLM_PROVIDER=mock`, `LLM_LIVE_TEST` unset).

## Generic connector: import/export (Prompt #17)

GENERIC sites have no API: reads come from imported items; writes go to a configured webhook (`Site.webhookUrl` + encrypted `Site.webhookSecretEnc`). Full details and an HMAC verifier are in `docs/GENERIC_CONNECTOR.md`.

## Open problems

- #28–#31 are TODO (#28 Hardening, #29–#31 More platforms); #28 prompt text is truncated in this batch, so the batch stops before #28.
- `pg_dump`/`pg_restore` are not installed locally, so the backup/restore cycle test prints `SKIP`; refusal guards are verified.
- `npm audit` high/critical findings are documented in `docs/SAFETY_AUDIT.md` without auto-upgrading (major-version migrations pending).
- Prompt #6 alt-text write side effect (description auto-updated) is handled by preserving the original description; public alt was not visible due to LiteSpeed caching.
- WooCommerce bulk update limits for ~13,599 products still need a careful live plan.
- Shopify auth flow untested; target-site CORS behavior unknown (server-to-server assumed).
- Approach B (`POST /rankmath/v1/updateMeta`) not tested; empty/deleted Rank Math meta key behavior not tested.

## How to run the project

```
docker compose up -d                 # Postgres 127.0.0.1:5434 + Redis 127.0.0.1:6379
cp apps/api/.env.example apps/api/.env
cd apps/api
npm run db:generate
npx prisma migrate deploy            # REQUIRED after pull / finishing prompts
npm run db:seed
npm run dev                          # HTTP API on :4000
npm run start:worker                 # separate process for batch jobs
TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test
npm run typecheck
npm run lint

cd ../web
npm run dev
npm test
npm run typecheck
npm run lint
npm run build
```
