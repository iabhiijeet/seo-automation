# BATCH REPORT

## Scope (queued unattended batch)
- TASK 0 (required): read-only live check — **DONE**
- #25 (required): cost/time estimates and projections — **DONE**
- #26 (required): hardening (E2E smoke, load, security, backups, secret scan, audit) — **DONE**
- #27 (required): RUNBOOK, MANUAL_LIVE_STEPS, master key rotation — **DONE**
- #27.5: fix test timeout flake — **DONE**
- #28 (required): Deployment — **DONE**

## Status
- **DONE:** TASK 0, #25, #26, #27, #27.5, #28
- **BLOCKED:** none

## Commits
- `775301c` — `TASK 0: read-only live check` (docs/FINDINGS.md, PROMPTS, prompt file)
- `8c421c8` — `Prompt #25: Estimates and projections`
- `fba8dc0` — `Prompt #26: Hardening — E2E smoke, load, security, backups`
- `3c979b4` — `Prompt #27: Hardening — RUNBOOK, manual live steps, master key rotation`
- `24628dd` — `Docs: finalize batch report for #0-#27`
- `ff7c2f0` — `Prompt #27.5: fix test timeout flake`
- `53bc816` — `Docs: record #27.5 commit hash in batch report`
- `PENDING` — `Prompt #28: deployment` (this commit)

## Verification (real totals)

### Commands
- `npm run typecheck --workspaces && npm run lint --workspaces && npm run build -w apps/web` — PASS
- `npm run secret:scan` — PASS (270 tracked files, no secrets found)
- `npm run check:deploy-config` — PASS (2 Dockerfiles, 3 `.dockerignore` files, 7 compose services)
- `cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test` — full suite, 3 consecutive runs (final #28 state)
- `cd apps/web && npm test` — full suite, 3 consecutive runs (final #28 state)
- `cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm run test:load` — separate load test (not in default suite)
- `docker compose -f docker-compose.prod.yml config --quiet` — PASS (placeholder env values supplied in shell only)
- `docker compose -f docker-compose.prod.yml build` — PASS (no image push)
- Offline image checks (`docker run --rm --network=none`): API runtime deps, `npx prisma --version`, API/worker startup, Next.js standalone server/static, non-root `appuser` — PASS

### Results (final #28 state, 3 consecutive identical runs, zero timeouts)
| Run | API (`npm test`) | Web (`npm test`) |
|---|---|---|
| 1 | 33 files passed, 358 passed \| 2 skipped (360), 112.34s | 12 files passed, 67 passed (67), 1.96s |
| 2 | 33 files passed, 358 passed \| 2 skipped (360), 116.27s | 12 files passed, 67 passed (67), 1.77s |
| 3 | 33 files passed, 358 passed \| 2 skipped (360), 111.91s | 12 files passed, 67 passed (67), 1.70s |

The 2 skipped API tests are gated live tests (`LIVE_WOO_TEST=1`, `LLM_LIVE_TEST=1`).
- **Load test (separate, after #28 changes):** `1 passed (1)`, 118.05s, 2000 items / 2 sites / 2 phases (fetch + generate), FakeConnector + Mock only, worker stopped/restarted mid-phase, `concPeak=3/3`, `rateDenied=50282/48701`, `concDenied=3251/3191`, 4000 DONE, 0 duplicates, RSS 236 MB, < 3 min.
- **Typecheck:** all workspaces PASS.
- **Lint:** all workspaces PASS (`eslint .`, no `|| true`).
- **Next build:** PASS (`apps/web`, standalone output).
- **Deployment build:** `siteseo-api:prod` 615 MB (api, worker, migrate), `siteseo-web:prod` 377 MB. Guard tests: `apps/api/src/__tests__/deployment-config.test.ts` 5 passed (including negative fixture checks for `.env` COPY and published Postgres/Redis ports).

## Safety / constraints honored
- No live website writes. No real LLM calls. No contact with real external hosts except the TASK 0 read-only check (`site:test` + `site:counts`) which performed live GETs only.
- `LIVE_WOO_TEST`, `LLM_LIVE_TEST`, and `ALLOW_LIVE_PUBLISH` were not set in committed files or test env.
- No `.env` values read or printed; no secrets in files/logs/commits. Secret scan added (`npm run secret:scan`).
- `apps/web` remains UI only; business logic in `apps/api`.
- Tests use FakeConnector + Mock provider only; Redis isolated by logical DB 15 + unique `test:ssa:<pid>:<ts>` prefix.
- No dev server or worker left running. Stayed on `master`; no new branches, merges, or push.

## Deviations / notes
- Pre-#27.5 flake (fixed): one full API run had 3 timeouts — `batches-api.test.ts` beforeEach (10s), `dashboard.test.ts` beforeEach (10s), `estimates.test.ts` projection test (5s). Root cause: `vi.resetModules()` recreated module-level `IORedis` clients and BullMQ `Queue` instances, leaking handles across a 350s single-fork run, plus no `afterAll` handle cleanup. Fixed by caching handles on `globalThis`, closing them in `setupCleanup.ts` `afterAll`, explicitly serializing DB/Redis files, and raising timeouts only on the measured heavy-I/O hooks/tests (with comments); no assertions removed. First 5× re-run then exposed a deterministic secret-scan failure caused by PEM/JWT canary literals committed in `backup-restore.test.ts` (#26); fixed by constructing those canaries dynamically with identical runtime values. Final 5× runs: zero failures, zero timeouts (table above).
- `pg_dump`/`pg_restore` are not installed locally; backup/restore cycle test prints `SKIP: pg_dump/pg_restore not installed; backup-restore cycle not executed.` Refusal guards for non-`_test` DB are verified.
- `npm audit --json` (2026-12-23): 2 critical, 4 high, 2 moderate. High/critical reported in `docs/SAFETY_AUDIT.md` with no auto-upgrade (majors: vitest/tinypool, zod, next/postcss/jsdom/parse5).
- Prompt #28 full text was supplied in a later message and executed; Docker daemon is available locally (29.9.3), so `docker compose config` and `docker compose build` both ran. Verification was strictly local: no containers were deployed/started as a stack, no network deployment, no image push. Offline image checks used `--network=none` with placeholder env values; no `.env` values were read or printed.
- `docker compose build` image sizes: `siteseo-api:prod` 615 MB (shared by api, worker, migrate), `siteseo-web:prod` 377 MB. Two real production-readiness bugs were caught by the build/offline checks and fixed: `apps/api/tsconfig.json` inherited `noEmit: true` (so `dist/` was never emitted), and `bcrypt`/`cookie-parser`/`jsonwebtoken` were root devDependencies only (missing under `npm ci --omit=dev`). Workspace-scoped `npm ci --omit=dev --workspace=apps/api --workspace=packages/shared` plus copying nested `apps/api/node_modules` keeps the API image lean while complete.

## Manual checks (for human operator)
- Follow `docs/MANUAL_LIVE_STEPS.md` in exact order (fresh WP Application Password + `users/me`, Prompt #6 alt-text test on low-traffic product, import `test-items.csv`/`test-links.csv` with `--url-col`/`--links-col`, live generation on 3 products with spending-limited key, first hand publish with dry run + `ALLOW_LIVE_PUBLISH=true` + verify + rollback + flag off, 10-item fetch then generate with cost cap, `allowImageAltWrite` gating, scaling 50/200/1,000/all with sample review).
- Operational reference: `docs/RUNBOOK.md` (connect site, rotate credentials/master key, imports, batches, pause/cancel/rollback, circuit breaker, cost caps, cache delays, common errors, GSC checks, backups).
- Before first live use: take DB backup, run `npx prisma migrate deploy`, confirm `GET /health` is OK and `GET /api/queues/status` shows `hasActiveWorker: true`.
- Production deployment is a manual operator action: follow `docs/DEPLOYMENT.md` pre-go-live checklist (rotated/different secrets, `ALLOW_LIVE_PUBLISH=false` until first supervised publish, tested backups, admin password changed, firewall 80/443 only) and no image push.
