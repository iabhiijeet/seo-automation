# HANDOFF

## Current state

Prompts **#0–#24.5 are DONE** on `master`. Backend foundation (crypto, auth, connectors, sites, import/snapshots, LLM abstraction, WooCommerce + Generic connectors, AI generation, internal links, approve/publish/verify/rollback, dashboard APIs), the full UI (#18–#22), the BullMQ queue/batch layer (#23), bulk/settings UI (#24), and housekeeping (#24.5) are implemented. Prompt **#25 (Hardening)** is next.

### Prompt #24.5 housekeeping results

- **Lint is real**: ESLint 10 flat configs in repo root, `apps/api`, `apps/web` (Next.js + react-hooks rules), `packages/shared` (typescript-eslint recommended). No `|| true` in lint scripts. `npm run lint` exits 0 in all three workspaces.
- **Generated artifacts untracked**: `apps/web/tsconfig.tsbuildinfo` was removed from the index; `.gitignore` covers `*.tsbuildinfo`, `.next/`, `dist/`, `coverage/`, `scripts/out/`. `git status` is clean after a full build.
- **Repo state**: `docs/BATCH_REPORT.md` is committed; `docs/PROGRESS.md` rows 14–24 match the prompt numbering; `docs/prompts/` and `docs/PROMPTS.md` have files for 14–24 (added `16-publish-approve-verify-rollback.md` as tracked and `24.5-housekeeping.md`).
- **Queue test isolation**: `apps/api/src/test/setupEnv.ts` sets `REDIS_URL` to logical DB 15 (`TEST_REDIS_URL` override) and `QUEUE_PREFIX=test:ssa:<pid>:<ts>`. Guard `assertTestRedis()` refuses to run unless the URL uses logical DB 15 or the prefix starts with `test:`. `setupCleanup.ts` deletes only `${QUEUE_PREFIX}*`.
- **Safety audit**: `docs/SAFETY_AUDIT.md` answers (a)–(h) with files and test names; all eight properties hold. No behaviour changed.

### Backend (apps/api)

- `src/app.ts` — Express app: helmet, CORS disabled by default, pino-http redacted logging, 1MB JSON body, request-id, cookie-parser, CSRF protection, deny-by-default auth, routes, 404 + centralized error handler.
- `src/server.ts` — HTTP server entrypoint, fail-fast env validation, uncaught exception/unhandled rejection handlers.
- `src/worker.ts` — worker entrypoint (`npm run start:worker`): validates env, requires `REDIS_URL`, starts per-queue workers, graceful shutdown.
- `src/config/env.ts` — zod env validation; `loadEnv(source?)` for tests.
- `src/routes/` — health, auth, sites, import, generic, links, publish, dashboard, batches, settings.
- `src/queue/` — `redis.ts`, `queues.ts`, `limiter.ts`, `settings.ts`, `batches.ts`, `worker.ts`.
- `src/services/` — siteCredentials, import, snapshot, auditLog, publish, llm/, linkTargets.
- `src/ai/` — generation layer with inputHash idempotency, validators, cost table, input builder.
- `src/connectors/` — interface, BaseConnector, registry (`WOOCOMMERCE`, `GENERIC`), WooCommerce + Rank Math, Generic (HMAC webhook + SSRF guard), FakeConnector (`isFake = true`).
- `prisma/schema.prisma` — full data model incl. Batch/BatchItem/Settings.
- CLI scripts (`site:test | import:all | import:csv | site:counts | snapshot:fetch | ai:generate | ai:batch`).

### Frontend (apps/web) — UI only

- `(protected)/layout.tsx` — sidebar, header, site switcher, SystemBanner.
- Pages: dashboard, sites, items, review, review/[itemId], publishing, failed, batches, batches/[id], settings.
- `src/lib/api.ts` typed client; pure logic in `src/lib/{sites-form,items-utils,sanitize,batches-utils,settings-form}.ts`.

## Testing (deterministic)

- Dedicated `siteseo_test` database; resolved DB name must end in `_test`.
- `globalSetup` creates the test DB and applies migrations; `setupEnv.ts` sets all test env in one place; `setupCleanup.ts` truncates all tables and deletes only this run's Redis keys (`test:ssa:<pid>:<ts>` prefix, DB 15) after every test.
- Queue tests refuse to run unless `REDIS_URL` logical DB is 15 or `QUEUE_PREFIX` starts with `test:`. FakeConnector + Mock provider only.
- Run: `cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test`
- Latest totals (3 consecutive identical runs): **API 298 passed | 2 skipped (300), 24 test files**; **web 63 passed (63), 11 test files**. The 2 skipped API tests are gated live tests (`LIVE_WOO_TEST=1`, `LLM_LIVE_TEST=1`).
- Checks: `cd apps/api && npm run typecheck && npm run lint`; `cd apps/web && npm run typecheck && npm run lint && npm run build`; `cd packages/shared && npm run lint`.

## Last completed prompt

Prompt #24.5: housekeeping (lint configs, untrack caches, repo state check, queue test guard, safety audit, 3x checks). No dev server or worker left running.

## Next prompt: #25 — Hardening

Start the hardening batch. Scope only the prompt you are given (do not build ahead): expected areas are robustness/observability/safety hardening across API, worker, and UI (errors, retries/limits edge cases, logging/redaction, rate-limit/CSRF/auth guard consistency, and UX failure states) without changing product behaviour or safety rules. Keep using FakeConnector/Mock provider only; no live site/LLM writes.

## Safety rules (standing)

- Never write to a live website and never call a real LLM in tests or verification. Do not set `LIVE_WOO_TEST`, `LLM_LIVE_TEST`, or `ALLOW_LIVE_PUBLISH` in committed files or the test env.
- Use `FakeConnector` and Mock provider only. Tests isolate Redis by logical DB + unique `test:` prefix; no secrets in files/logs/commits.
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
npm run lint

cd ../web
npm run dev
npm test
npm run typecheck
npm run lint
npm run build
```
