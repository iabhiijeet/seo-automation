# HANDOFF

## Current state

All prompts **#0–#24 are DONE** on `master`. Backend foundation (crypto, auth, connectors, sites, import/snapshots, LLM abstraction, WooCommerce + Generic connectors, AI generation, internal links, approve/publish/verify/rollback, dashboard APIs) plus the full UI (#18–#22), the BullMQ queue/batch layer (#23), and the bulk/settings UI (#24) are implemented. Prompt **#25 (Hardening)** is next.

### Backend (apps/api)

- `src/app.ts` — Express app: helmet, CORS disabled by default, pino-http redacted logging, 1MB JSON body, request-id, cookie-parser, CSRF protection, deny-by-default auth, routes, 404 + centralized error handler.
- `src/server.ts` — HTTP server entrypoint, fail-fast env validation, uncaught exception/unhandled rejection handlers. Separate from the worker.
- `src/worker.ts` — **worker entrypoint** (`npm run start:worker`): validates env, requires `REDIS_URL`, starts per-queue workers, graceful shutdown on SIGINT/SIGTERM (finish current jobs, close connections, clear heartbeats).
- `src/config/env.ts` — zod env validation. `REDIS_URL` optional here (required at worker start); `loadEnv(source?)` for tests.
- `src/logger.ts`, `src/middleware/{requestId,errorHandler,auth}.ts` — logging, request id, errors, loadUser/requireAuth/requireRole/csrfProtection.
- `src/routes/` — health, auth, sites, import, generic, links, publish, dashboard, **batches**, **settings**.
  - `auth.ts` — login/logout/me; login rate limit is now **Redis-backed** (5 failures / 15 min per IP+email), in-memory fallback when `REDIS_URL` is unset.
  - `batches.ts` — POST/GET `/api/batches`, GET `/api/batches/:id`, POST `/api/batches/:id/{pause,resume,cancel,retry-failed}`, GET `/api/queues/status`. All auth/workspace/zod/CSRF compliant.
  - `settings.ts` — GET `/api/settings` (redacted, no secrets, `autoPublishEnabled: false`) and admin-only PATCH.
- `src/queue/` — **Prompt #23**:
  - `redis.ts` — ioredis singleton, `REDIS_URL`, `QUEUE_PREFIX`, shared/test connections.
  - `queues.ts` — BullMQ `fetch`/`generate`/`publish` queues, jobId `${siteId}:${step}:${itemId}` (duplicate suppression while queued/running), payloads are ids/step only.
  - `limiter.ts` — Redis token bucket per site (`rateLimitPerMin`) + Redis concurrency slots per site (`concurrency`) + worker heartbeat keys with TTL.
  - `settings.ts` — safe guard defaults (`fetch 500`, `generate 200`, `publish 50`, cost cap `$5`, CB 5 consecutive / 30% after 10).
  - `batches.ts` — create (chunked id resolution, eligibility per step, dryRun, cost estimate/cap), get/list/items, pause/resume/cancel/retry-failed, progress/rate/ETA, workspace scoping.
  - `worker.ts` — one Worker per queue, injectable service object calling existing `fetchAndSnapshot` / `GenerationService.run` / `publishItem`; jittered exponential backoff for transient errors, no retry for validation/auth/permission/conflict, `RateLimitError.retryAfterMs` delays, circuit breaker, site pause on repeated 401/403/429, cost-cap stop, stalled recovery, graceful shutdown.
- `src/services/` — siteCredentials, import, snapshot, auditLog, publish (ALLOW_LIVE_PUBLISH guard, conflict/dryRun/idempotent/verify/rollback), llm/ providers + resilience, linkTargets.
- `src/ai/` — generation layer with inputHash idempotency, validators, cost table, input builder.
- `src/connectors/` — interface, BaseConnector (redacted logging, retries/Retry-After/rate/concurrency/allow-list), registry (`WOOCOMMERCE`, `GENERIC`), WooCommerce + Rank Math, Generic (HMAC webhook + SSRF guard), FakeConnector (test only, `isFake = true`).
- `prisma/schema.prisma` — full data model incl. **Batch/BatchItem/Settings** (migration `20261220100000_batches_and_settings`). See DATA_MODEL.md.
- CLI scripts (`npm run site:test | import:all | import:csv | site:counts | snapshot:fetch | ai:generate | ai:batch`), all `--env-file-if-exists=.env`.

### Frontend (apps/web) — UI only

- `(protected)/layout.tsx` — sidebar (Dashboard/Sites/Items/Review/Publishing/Batches/Failed/Settings), header, site switcher (`ssa_site` cookie + `?siteId=`), SystemBanner from `/api/system/status`.
- `dashboard`, `sites`, `items` (batch-based bulk actions via `/api/batches`), `review`, `review/[itemId]`, `publishing`, `failed` (batch-based bulk retry), `batches` (list/create dry-run preview + detail/progress/ETA/results + pause/resume/cancel/retry-failed + no-worker banner), `settings` (redacted runtime values + admin-only PATCH guard form + live-publishing-off indicator).
- `src/lib/api.ts` — typed client (`credentials: include`, `X-Requested-With: ssa` on writes, `ApiError`, 401 → `/login`) including batch/queue/settings/me methods.
- Pure logic in `src/lib/{sites-form,items-utils,sanitize,batches-utils,settings-form}.ts`.

## Testing (deterministic)

- Dedicated `siteseo_test` database; resolved DB name must end in `_test`.
- `globalSetup` creates the test DB and applies Prisma migrations; `setupEnv.ts` sets all test env in one place; `setupCleanup.ts` truncates all tables **and deletes only this run's Redis keys** (`QUEUE_PREFIX`, logical DB 15) after every test.
- Queue tests use **real Redis on logical DB 15** with a unique prefix (`ssa-test:<pid>:<ts>`) — never development queue data. FakeConnector + Mock provider only. No live site/LLM writes. `LIVE_WOO_TEST` / `LLM_LIVE_TEST` are not set.
- `vitest` runs files serially (`fileParallelism: false`, single fork).
- Run: `cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test`
- Latest full totals (3 consecutive identical runs): **API 298 passed | 2 skipped (300), 24 test files**; **web 63 passed (63), 11 test files**. The 2 skipped API tests are gated live tests (`LIVE_WOO_TEST=1`, `LLM_LIVE_TEST=1`).
- Checks: `cd apps/api && npm run typecheck` and `npm run build` pass; `npm run lint` exits 0 (the script appends `|| true`; ESLint 10 has no flat config yet); `cd apps/web && npm run typecheck && npm run build` pass.

## Last completed prompt

Prompt #24: Bulk UI and settings. Batches UI (list/create dry-run preview/detail/controls/no-worker banner), batch-based bulk flows on Items/Failed, and a real Settings page (redacted values, `hasLlmKey` boolean only, admin-only PATCH, live-publishing-off indicator). No dev server or worker left running.

## Next prompt: #25 — Hardening

Start the hardening batch. Scope only the prompt you are given (do not build ahead): expected areas are robustness/observability/safety hardening across API, worker, and UI (errors, retries/limits edge cases, logging/redaction, rate-limit/CSRF/auth guard consistency, and UX failure states) without changing product behaviour or safety rules. Keep using FakeConnector/Mock provider only; no live site/LLM writes.

## Safety rules (standing)

- Never write to a live website and never call a real LLM in tests or verification. Do not set `LIVE_WOO_TEST`, `LLM_LIVE_TEST`, or `ALLOW_LIVE_PUBLISH` in committed files or the test env.
- Use `FakeConnector` and Mock provider only. Tests isolate Redis by logical DB + unique prefix; no secrets in files/logs/commits.
- `apps/web` is UI only; business logic lives in `apps/api`. New API routes call services.
- DONE = typecheck, lint, `next build`, and FULL api+web suites pass 3 runs in a row with identical totals. Never delete/skip/weaken tests. No dev server or worker left running.
- Stay on current branch (`master`). No new branches, merges or push.

## First live publish checklist (manual, by you)

Do not enable live writes until you have reviewed this. The app refuses to write through any non-fake connector unless `ALLOW_LIVE_PUBLISH=true` is set in the runtime environment (never committed).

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

- #25–#31 are TODO (#25–#28 Hardening, #29–#31 More platforms).
- Prompt #6 alt-text write side effect (description auto-updated) is handled by preserving the original description; public alt was not visible due to LiteSpeed caching.
- WooCommerce bulk update limits for ~13,599 products still need a careful live plan.
- Shopify auth flow untested; target-site CORS behavior unknown (server-to-server assumed).
- ESLint flat config missing; `npm run lint` is effectively a no-op (exit 0).
- Approach B (`POST /rankmath/v1/updateMeta`) not tested; empty/deleted Rank Math meta key behavior not tested.

## How to run the project

```
docker compose up -d                 # Postgres 127.0.0.1:5434 + Redis 127.0.0.1:6379
cp apps/api/.env.example apps/api/.env
cd apps/api
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev                          # HTTP API on :4000
npm run start:worker                 # separate process for batch jobs
TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test
npm run typecheck

cd ../web
npm run dev
npm test
npm run typecheck
npm run build
```
