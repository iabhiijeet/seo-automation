# HANDOFF

## Current state

**`apps/` is the project root.** The enclosing `seo-automation/` directory holds only `.git` and local harness metadata; all workspace code, `package.json`/`package-lock.json`, `node_modules`, Dockerfiles, compose files, `scripts/`, `docs/` and markdown docs live under `apps/`. Inside `apps/`, `api/` is the backend (Express, Prisma, BullMQ worker) and `web/` is the frontend (Next.js UI only), with `packages/shared` for shared zod schemas/types.

Prompts **#0–#28, #28.6, #28.7, #28.8 and #29 are DONE** on `master`: TASK 0 read-only live check (2026-12-23), #24.6 fixes, #25 cost/time estimates and projections, #26 hardening (E2E smoke, load test, security suite, backups, secret scan), #27 operational docs + master key rotation, #27.5 test timeout flake fix, #28 production deployment (Dockerfiles, compose/Caddy, env template, deployment docs, config guards, local config/build verification only), #28.6 local server startup, root-route/middleware fix and workspace layout cleanup, and #28.7 making `apps/` the project root. Backend (crypto, auth, connectors, sites, import/snapshots, shared CSV parser, LLM abstraction, WooCommerce + Generic connectors, AI generation, internal links, approve/publish/verify/rollback, dashboard APIs, estimates/projections), the full UI (#18–#22 + #25 dashboard card + #24 bulk/settings), BullMQ queue/batch layer (#23), housekeeping (#24.5/#24.6), hardening (#26), operator docs/rotation (#27), deployment (#28) and root re-structure (#28.7) are implemented.

> **Database migrations (layout since Prompt #28.6):** Prisma schema, migrations and seed live in `api/prisma/`. From `apps/`, run `cd api && npx prisma migrate deploy` before starting the API, worker, or dev scripts. The API and worker log a clear startup error when migrations are pending, and `GET /health` reports `503 degraded` with `checks.migrations.status: "pending"`. In production the one-shot `migrate` compose service runs `npx prisma migrate deploy --schema prisma/schema.prisma` from `/app/api` before api/worker start.

> **Operator docs:** `docs/DEPLOYMENT.md` (production stack), `docs/RUNBOOK.md` (operations) and `docs/MANUAL_LIVE_STEPS.md` (ordered human-only live checklist), linked from `CLAUDE.md` and this file.

### Prompt #28.7 results (`apps/` as project root)

- **Layout:** moved everything from `seo-automation/` into `apps/` via `git mv` (workspace manifests, `package-lock.json`, `node_modules`, `packages/shared`, `scripts/`, `docs/`, `README.md`, `CLAUDE.md`, `AGENTS.md`, `AGENT.md`, Dockerfiles, `docker-compose*.yml`, `Caddyfile.prod`, `.dockerignore`, `.env.production.example`, `.gitignore`, `tsconfig.base.json`). `apps/` now holds `api/` (backend), `web/` (frontend), `packages/shared/`, `scripts/`, `docs/` and root config; enclosing `seo-automation/` keeps only `.git` and `.freebuff/` (harness metadata).
- **Workspace & config re-rooting:** `apps/package.json` workspaces `["api", "web", "packages/*"]` with `-w api`/`-w web` script targets; refreshed `apps/package-lock.json` and `@siteseo/*` symlinks via `npm install`; `api/tsconfig.json` `extends: "../tsconfig.base.json"`; `web/next.config.js` `outputFileTracingRoot: path.resolve(__dirname, "..")`; `api/Dockerfile` and `web/Dockerfile` build context `apps/` (`COPY api/...`, `COPY web/...`, runner `/app/api`, `CMD ["node", "web/server.js"]`); `docker-compose.prod.yml` `dockerfile: api/Dockerfile` / `web/Dockerfile`, `working_dir: /app/api`; `apps/scripts/check-deployment-config.mjs` `.dockerignore` paths and fixture test; `backup-db.sh`/`restore-db.sh` `ROOT` derived from script location; `master-key-rotation.test.ts`, `deployment-config.test.ts`, `backup-restore.test.ts` `ROOT = resolve(__dirname, "../../..")`; `estimates.ts` and `web` dashboard test `priceTable` path `api/src/ai/cost.ts`; `api/vitest.config.ts` comment; `web/README.md`.
- **Compose project names:** `name: seo-automation` in `apps/docker-compose.yml` (reuses existing dev containers/volumes `seo-automation_siteseo_postgres_data` and `seo-automation_siteseo_redis_data`; removed obsolete `version`), `name: siteseo-prod` in `apps/docker-compose.prod.yml` (no dev/prod project collision). DECISIONS rows 74–77.
- **Docs:** saved verbatim prompts in `docs/prompts/28.7-apps-as-project-root.md`, updated `README.md`, `CLAUDE.md`, `.env.production.example` and all current `docs/*.md` to paths relative to `apps/`; historical `docs/prompts/*.md` prompt transcripts stay verbatim.
- **Verification:** from `apps/`, `npm run build -w packages/shared`, `npm run typecheck --workspaces && npm run lint --workspaces && npm run build -w web`, `npm run secret:scan`, `npm run check:deploy-config`, `docker compose -f docker-compose.prod.yml config --quiet` and `build` (both images, `siteseo-api:prod` contains `/app/api/prisma/schema.prisma` + `dist/server.js` + `dist/worker.js`, `siteseo-web:prod` contains `web/server.js` and static assets) PASS. 3 consecutive identical full suites: **API 358 passed | 2 skipped (360), 33 test files; web 67 passed (67), 12 test files**. All local servers restarted from `apps/`: Docker `siteseo-postgres` (`127.0.0.1:5434`) + `siteseo-redis` (`127.0.0.1:6379`), API `:4000` `/health` → `200 {"status":"ok"}`, BullMQ worker (3 heartbeat keys), Next.js `:3000` `/` → 307 `/login` (or `/dashboard` with `ssa_session`), `/login` 200. No live deployment or image push.

### Prompt #28.6 results (servers, root route and workspace layout)

- **All local servers running:** Docker `siteseo-postgres` (`127.0.0.1:5434`) + `siteseo-redis` (`127.0.0.1:6379`), Express API (`npm run dev:api`, `:4000`, `/health` → `status: ok`), BullMQ worker (`npm run start:worker -w api`, 3 heartbeat keys) and Next.js (`npm run dev:web`, `:3000`). Removed one stale rolled-back duplicate row for `20261218175600_site_unique_baseurl` from `_prisma_migrations` in the dev DB (the migration itself was applied) so `/health` is `200 ok`.
- **Root route & middleware:** added `web/src/app/page.tsx` (redirect `/` → `/dashboard`). Moved `web/middleware.ts` into `web/src/middleware.ts` and updated `src/middleware.test.ts`: Next.js only compiles middleware inside `src/` when `src/app` is used (previously `middleware-manifest.json` was empty and `/dashboard` rendered unauthenticated). `/` and `/dashboard` without `ssa_session` now 307 → `/login`; with a session `/` 307 → `/dashboard`. Removed stale `web/next.config.ts`, root `next.config.js` and root `eslint.config.js`; `web/next.config.js` is the single Next.js config.
- **Workspace ownership:** moved `prisma/schema.prisma` + `prisma/migrations/` and `scripts/rotate-master-key.ts` into `api/`, updated imports, `api/package.json` (`"prisma": { "schema": "prisma/schema.prisma" }`, `rotate:master-key` script), `src/services/migrations.ts`, `src/test/globalSetup.ts` and `src/__tests__/master-key-rotation.test.ts`. Moved all backend packages into `api/package.json`, all frontend packages into `web/package.json`, shared dev deps into `packages/shared/package.json`; root `apps/package.json` has workspace scripts + `allowScripts` only.
- **Docker & docs:** `api/Dockerfile` copies `api/prisma/` and mounts it at `/app/api/prisma`; `web/Dockerfile` no longer copies Prisma files; `docker-compose.prod.yml` `migrate` runs `npx prisma migrate deploy --schema prisma/schema.prisma` from `/app/api`. DECISIONS rows 71–73.

### Prompt #28 results (deployment)

- **Dockerfiles & build context:** `api/Dockerfile` (multi-stage, non-root `appuser`, `node:20-bookworm-slim`, Prisma client + CLI/engines for migrations, `node dist/server.js`; worker uses the same `siteseo-api:prod` image with `node dist/worker.js`), `web/Dockerfile` (Next.js `output: "standalone"`, `outputFileTracingRoot` at project root `apps/`, non-root `appuser`, static assets copied into standalone). `.dockerignore` at `apps/` plus `api/` and `web/` exclude `.env`, `node_modules`, `.next`, `scripts/out`, `docs/`. `web/next.config.js` disables the dev `/api` rewrite in production so Caddy handles `/api`.
- **`docker-compose.prod.yml` + `Caddyfile.prod`:** postgres and redis internal only (no `ports:`, env-provided passwords, `REDISCLI_AUTH` health check); one-shot `migrate` (`npx prisma migrate deploy --schema prisma/schema.prisma`, `restart: "no"`); `api` and `worker` wait for `migrate: service_completed_successfully`; `web` and `caddy` (`{$DOMAIN}` automatic HTTPS, same-origin `/api` proxy, ports 80/443 only); health checks on all long-running services, `unless-stopped` restart policies, named volumes (`postgres_data`, `redis_data`, `caddy_data`, `caddy_config`), `json-file` log rotation (`10m` × 3), `COOKIE_SECURE=true`, `ALLOW_LIVE_PUBLISH=false` by default.
- **Env & docs:** `.env.production.example` documents every variable with no secret values, `openssl` generation commands for `JWT_SECRET`/`MASTER_KEY`/passwords, and `DATABASE_URL`/`DOMAIN`/LLM settings. `docs/DEPLOYMENT.md` covers server sizing, firewall (80/443 only), scheduled backups with `scripts/backup-db.sh --compose --i-know-this-is-production`, log rotation, update procedure, rollback, running the worker separately and a pre-go-live checklist.
- **Guards & fixes:** `scripts/check-deployment-config.mjs` (`npm run check:deploy-config`) + 5 tests in `api/src/__tests__/deployment-config.test.ts` fail on Dockerfile `.env` copies, missing `.dockerignore` exclusions, or published Postgres/Redis ports; prove each violation fires on fixture copies. `scripts/backup-db.sh` / `restore-db.sh` gained `--compose` mode (explicit production flag required). `api/tsconfig.json` `noEmit: false` (production `dist/` output) and `bcrypt`, `cookie-parser`, `jsonwebtoken` declared in `api` dependencies so `npm ci --omit=dev` installs all runtime modules. DECISIONS rows 66–70.
- **Verification (no deployment, no image push):** `docker compose -f docker-compose.prod.yml config --quiet` PASS; `docker compose -f docker-compose.prod.yml build` PASS — `siteseo-api:prod` **615 MB**, `siteseo-web:prod` **377 MB**; offline `--network=none` checks confirmed 15 API runtime modules, `npx prisma --version` (`debian-openssl-3.0.x`), API/worker startup without module errors, non-root `appuser` and Next.js standalone server/static files. Full API+web suites 3 consecutive identical runs, typecheck/lint/next build/secret-scan/load test green (see `docs/BATCH_REPORT.md`).

### Prompt #27.5 results (test timeout flake fix)

- **Observed failures:** `batches-api.test.ts > beforeEach` (10s hook timeout), `dashboard.test.ts > beforeEach` (10s hook timeout), `estimates.test.ts > projection ranges test` (5s test timeout); then `backup-restore.test.ts > secret scanner` failed on all 5 first re-runs because committing #26 made its PEM/JWT canary literals visible to `npm run secret:scan`.
- **Root causes fixed:** module-level `IORedis` client (`src/queue/redis.ts`) and BullMQ `Queue` map (`src/queue/queues.ts`) were recreated on every `vi.resetModules()`, leaking handles across a 350s single-fork run; no `afterAll` closed handles. Cached on `globalThis`; `src/queue/worker.ts` tracks active `WorkerHandles` globally with `stopAllWorkers()`; `src/test/setupCleanup.ts` closes workers, queues, Redis and Prisma in `afterAll`; `vitest.config.ts` explicitly serializes DB/Redis-backed files; timeouts raised only on measured heavy-I/O hooks/tests with comments; PEM/JWT canaries built dynamically in `backup-restore.test.ts`. No test skipped, deleted or weakened; DECISIONS rows 63–65.

### Prompt #27 results (RUNBOOK, manual live steps, master key rotation)

- `docs/RUNBOOK.md`, `docs/MANUAL_LIVE_STEPS.md` and `api/scripts/rotate-master-key.ts` + `api/src/services/masterKeyRotation.ts` + key-parameterised `api/src/lib/crypto.ts`: atomic re-encryption of all `Site.encryptedCredentials` and `Site.webhookSecretEnc` with SHA-256 plaintext read-back verification; `--dry-run`; keys from env only, never printed; 4 tests.

### Prompt #26 results (hardening)

- `api/src/__tests__/e2e-smoke.test.ts` (CSV link columns → snapshot → resolve links → generate/validate → approve/ack → publish dry run → publish/verify → rollback/history + canary secret checks), `api/src/__tests__/queue.load.ts` (`npm run test:load`, 2,000 items / 2 sites, limits/no-duplicates/worker restart/memory/<3 min), `api/src/__tests__/security.test.ts` (runtime route enumeration 401/CSRF 403/admin-only/cross-workspace 404/SSRF/helmet/cookies). Fixed `publishItem`/`rollbackItem` workspace guard before connector construction and `/api/content/pending` route order. `npm audit` high/critical documented in `docs/SAFETY_AUDIT.md` without auto-upgrades.

### Prompt #25 results (estimates and projections)

- `src/services/estimates.ts` (bounded `take: 1000` sampling of `GeneratedContent` + `LlmCall`), `GET /api/sites/:id/projection` (low/expected/high cost and time, assumptions, `<5` samples insufficient_data, cost_unknown, mock warning), projection in GENERATE dry runs with existing cap guards unchanged, Dashboard projection card, price table update docs in `docs/API.md`.

### TASK 0 live read-only check (2026-12-23)

`npm run site:test -- cmxu86qrk0004yfe6i5rth1fm 186782` and `site:counts`: `ok: true`, `status: ACTIVE`, live GETs all 200, `write` unverified, `imageAlt` would be `ok`; counts `publish: 13599`, others 0. Recorded in `docs/FINDINGS.md` with auth headers redacted.

### Prompt #24.6 (fixes) results

- Single `csv-parse/sync` parser/planner (`src/services/csv.ts`), `NOT EXISTS`/`EXISTS` before `LIMIT` (`src/services/itemSelection.ts`), startup + `/health` pending-migration check (`src/services/migrations.ts`), evidence-based `BaseConnector.getCapabilityDetails()`.

### Backend (`apps/api`)

- `prisma/schema.prisma`, `prisma/migrations/`, `prisma/seed.ts` — data model + SQL migrations + idempotent seed.
- `package.json` — all backend runtime and dev dependencies (Prisma, Express 4, BullMQ, ioredis, zod 3, crypto/auth, ESLint config deps, Vitest/Supertest), `rotate:master-key` and CLI scripts.
- `src/app.ts` — Express: helmet, CORS off, pino-http redacted logging, 1MB JSON body, request-id, cookie-parser, CSRF, deny-by-default auth, routes, 404 + error handler.
- `src/server.ts`, `src/worker.ts` — HTTP and BullMQ worker entrypoints with fail-fast env validation and pending-migration check.
- `src/config/env.ts` — zod env validation; `loadEnv(source?)` for tests.
- `src/routes/` — health, auth, sites, projection, import, generic, links, publish, dashboard, batches, settings.
- `src/queue/` — `redis.ts`, `queues.ts`, `limiter.ts`, `settings.ts`, `batches.ts`, `worker.ts` (+ `__tests__/`).
- `src/services/` — siteCredentials, import, snapshot, auditLog, csv, itemSelection, migrations, estimates, publish, masterKeyRotation, llm/, linkTargets.
- `src/ai/` — generation with inputHash idempotency, validators, cost table (`cost.ts`), input builder.
- `src/connectors/` — interface, BaseConnector, registry (`WOOCOMMERCE`, `GENERIC`), WooCommerce + Rank Math, Generic (HMAC webhook + SSRF guard), FakeConnector.
- `scripts/` — backend CLI scripts incl. `rotate-master-key.ts`.

### Frontend (`apps/web`) — UI only

- `next.config.js` — dev `/api` rewrite, production standalone output; `src/middleware.ts` — session gate.
- `src/app/page.tsx` — root redirect to `/dashboard`.
- `src/app/(protected)/layout.tsx` — sidebar, header, site switcher, SystemBanner.
- Pages: dashboard, sites, items, review, review/[itemId], publishing, failed, batches, batches/[id], settings.
- `src/lib/api.ts` typed client; pure logic in `src/lib/{sites-form,items-utils,sanitize,batches-utils,settings-form,projection-utils}.ts`.
- `package.json` — all frontend runtime and dev dependencies (Next.js, React, Radix, TanStack Query, ESLint/Next rules, Vitest/Testing Library).

## Testing (deterministic)

Run all commands from the project root `apps/`:

- Dedicated `siteseo_test` database; resolved DB name must end in `_test`.
- `globalSetup` applies migrations from `api/prisma/schema.prisma`; `setupEnv.ts` sets test env in one place; `setupCleanup.ts` truncates tables and deletes only this run's Redis keys (`test:ssa:<pid>:<ts>` prefix, DB 15) after every test and closes all handles in `afterAll`.
- Queue tests refuse to run unless `REDIS_URL` logical DB is 15 or `QUEUE_PREFIX` starts with `test:`. FakeConnector + Mock provider only.
- Default run: `cd api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test`
- Load test (separate, NOT in `npm test`): `cd api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm run test:load`
- Ops: `npm run secret:scan`, `npm run check:deploy-config`, `npm run backup:db`, `npm run restore:db -- <file>`, `npm run rotate:master-key -- --dry-run`.
- Latest totals: **API 358 passed | 2 skipped (360), 33 test files**; **web 67 passed (67), 12 test files** (3 consecutive identical runs, zero timeouts). The 2 skipped API tests are gated live tests (`LIVE_WOO_TEST=1`, `LLM_LIVE_TEST=1`).
- Checks: `npm run typecheck --workspaces && npm run lint --workspaces && npm run build -w web`.

### Prompt #30.6 results (pilot quality run — real LLM, three products)

- Ran `GenerationService` with `LLM_LIVE_TEST=1` against `openai/gpt-4o-mini` on three imported PENDING items (`186782` FOOD, `186740` TREAT, `186717` closest-to-medicine/supplement because no medicine/supplement exists in the 22-item imported pool). No `ProcessingList`/`ListBatch` or `ItemLinkTarget` rows exist locally, so there was no literal "list batch 0" and 0 RESOLVED link candidates. Read-only connector snapshot fetch for `186717` (`GET /wp-json/wc/v3/products/186717` → 200, original snapshot stored). No live site writes, no approvals/edits/publishes, `ALLOW_LIVE_PUBLISH` unset, key never printed, `.env` unchanged.
- **0 successful generations; all 3 items `FAILED` with safe reason.** Hard cap respected: 3 retries on the local `LLM_BASE_URL` double-`/v1` 404 config error (command-process override `LLM_BASE_URL=https://api.openai.com` only), then 3 retries on real responses that failed `aiGenerationOutputSchema` (`Required, Required, Required`, `Expected string, received array`). No auth/quota error occurred; stopped at cap. `docs/PILOT_QUALITY_REPORT.md` records full model inputs, exact errors, per-product checklists (N/A — no output), local cost `$0` (0 tokens logged; provider billing for 7 real responses unknown), `LlmCall` latencies, human-reviewer questions, and `getProjection` result `insufficient_data` (0 samples, 5 needed, 19 PENDING remaining). Docs only commit; no code changes.

## Last completed task

Prompt #30.6 — real-LLM pilot quality run: three imported products attempted with `LLM_LIVE_TEST=1` and hard cap 3 generations + 3 retries; 0 schema-valid generations (all three `FAILED` with safe reason). Root causes documented in `docs/PILOT_QUALITY_REPORT.md`: local `.env` `LLM_BASE_URL` ends in `/v1` (provider appends `/v1/chat/completions`), and the generation prompt/provider do not send the schema or `response_format` to the model. No live writes, approvals or publishes; docs-only commit. Prompt #29 remained the last code-bearing task (sheet upload, link cleaning and batch plan).

## Next prompt

**Prompt #33+ — More platforms.** Wait for the user's full prompt text; do not guess or implement ahead of it. Consult `docs/BATCH_REPORT.md` for the batch outcome and `docs/PILOT_QUALITY_REPORT.md` before any further real-LLM spend.

## Safety rules (standing)

- Never write to a live website and never call a real LLM in tests or verification. Do not set `LIVE_WOO_TEST`, `LLM_LIVE_TEST`, or `ALLOW_LIVE_PUBLISH` in committed files or the test env.
- Use `FakeConnector` and Mock provider only. Tests isolate Redis by logical DB + unique `test:` prefix; no secrets in files/logs/commits; never print or read `.env` values.
- `web` is UI only; business logic lives in `api`. New API routes call services.
- DONE = typecheck, lint, `next build`, and FULL api+web suites pass 3 runs in a row with identical totals. Never delete/skip/weaken tests. No dev server or worker left running (except when the user explicitly asks to start them, as in #28.6/#28.7).
- Stay on current branch (`master`). No new branches, merges or push. No real network deployment or image push.

## First live publish checklist (manual, by you)

Do not enable live writes until you have reviewed this. The app refuses to write through any non-fake connector unless `ALLOW_LIVE_PUBLISH=true` is set in the runtime environment (never committed). Expanded, ordered instructions are in `docs/MANUAL_LIVE_STEPS.md` (Prompt #27) and `docs/DEPLOYMENT.md` (Prompt #28).

1. Pick a draft or low-traffic product with PENDING/AWAITING_APPROVAL status and an original snapshot.
2. Set `ALLOW_LIVE_PUBLISH=true` in the runtime environment only; keep it false by default.
3. Approve content: `POST /api/content/:id/approve` (`acknowledge: true` when flagged). Hard validation errors block approval.
4. Dry run: `POST /api/items/:id/publish` `{ contentId, dryRun: true }`; review `wouldSend` and `diffAgainstLive`.
5. Publish: `POST /api/items/:id/publish` `{ contentId }` (force only with full understanding of the conflict).
6. Check the public page and target editor. Public-page mismatch is only a warning (cache); connector re-read mismatch triggers automatic restore.
7. Fix: `POST /api/items/:id/rollback` restores original values and verifies. Double rollback is a no-op.
8. Set `ALLOW_LIVE_PUBLISH` back to false.

**Bulk publish checklist:** start the worker (`npm run start:worker -w api`, or `docker compose -f docker-compose.prod.yml up -d worker`), check `GET /api/queues/status` shows `hasActiveWorker: true`, then `POST /api/batches` with `step: PUBLISH` and a small `maxItems`. Watch `GET /api/batches/:id`; pause/resume/cancel if needed. Conflicts appear as SKIPPED with a diff reason — the batch never forces.

## Live-generation step

Nothing in code performs a live LLM call by default (`LLM_PROVIDER` configured to `openai` in local `.env`, `LLM_LIVE_TEST` unset). Prompt #30.6 attempted three real `openai/gpt-4o-mini` generations with `LLM_LIVE_TEST=1`; all three failed local JSON schema validation and ended `FAILED`. See `docs/PILOT_QUALITY_REPORT.md` before any further real-LLM spend; switch `LLM_PROVIDER` to `mock` in `.env` to stop spend.

## Generic connector: import/export (Prompt #17)

GENERIC sites have no API: reads come from imported items; writes go to a configured webhook (`Site.webhookUrl` + encrypted `Site.webhookSecretEnc`). Full details and an HMAC verifier are in `docs/GENERIC_CONNECTOR.md`.

## Open problems

- Prompt #30.6 produced 0 schema-valid generations: `apps/api/src/ai/templates.ts` says "matching the provided schema" but no schema or `response_format` is sent by `OpenAICompatibleProvider`; `withResilience`'s repair retry is unreachable because the provider throws `LLMError` before returning text. Local `.env` `LLM_BASE_URL` also duplicates `/v1`. Fixing the generation-layer contract belongs to Prompt #13/#14 scope; do not retry the live run until fixed and `LLM_BASE_URL` corrected by the user.
- Local DB has no `ProcessingList`/`ListBatch` rows and 0 `ItemLinkTarget` rows (no pilot sheet uploaded), and no medicine/supplement product among the 22 PENDING items; upload a pilot sheet through Prompt #29 before evaluating link placement or medicine human-review flags.
- #33–#35 are TODO (More platforms); #29–#31 were renumbered when Prompt #29 took the sheet-upload slot.
- `pg_dump`/`pg_restore` are not installed locally, so the backup/restore cycle test prints `SKIP`; refusal guards are verified.
- `npm audit` high/critical findings are documented in `docs/SAFETY_AUDIT.md` without auto-upgrading (major-version migrations pending).
- Prompt #6 alt-text write side effect (description auto-updated) is handled by preserving the original description; public alt was not visible due to LiteSpeed caching.
- WooCommerce bulk update limits for ~13,599 products still need a careful live plan.
- Shopify auth flow untested; target-site CORS behavior unknown (server-to-server assumed).
- Approach B (`POST /rankmath/v1/updateMeta`) not tested; empty/deleted Rank Math meta key behavior not tested.
- Vercel/Render split deploy is not configured: `api` currently disables CORS (`origin: false`) and uses host-only `sameSite: "lax"` cookies, so separate domains need a same-origin `/api` proxy (e.g. Vercel rewrite to the Render API) or an explicit CORS/cookie design change. `packages/shared` is a local workspace package (not published), so both platforms should set Root Directory = `apps/` or the shared code must be duplicated/published.

## How to run the project (local dev)

From the project root `apps/`:

```
docker compose up -d                 # Postgres 127.0.0.1:5434 + Redis 127.0.0.1:6379 (project seo-automation)
cp api/.env.example api/.env
cd api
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

Production (local verification only; actual deployment is a manual operator action): see `docs/DEPLOYMENT.md`.

## Prompt #30
- Added guided run screen `/lists/[id]/run` with per-planned-batch gates and stepper; batches gain `listId`/`listBatchNumber`; `POST /api/batches` resolves items from `ListEntry`; `GET /api/lists/:id/batches`, confirm and pause endpoints; items and review queue accept list filters.
- Run `npx prisma migrate deploy` after pulling.
- 3x green: API 366 passed | 2 skipped (368), 34 files; web 72 passed (72), 13 files; typecheck/lint/next build PASS.
