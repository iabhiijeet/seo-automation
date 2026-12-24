# BATCH REPORT

## Scope (queued unattended batch)
- TASK 0 (required): read-only live check — **DONE**
- #25 (required): cost/time estimates and projections — **DONE**
- #26 (required): hardening (E2E smoke, load, security, backups, secret scan, audit) — **DONE**
- #27 (required): RUNBOOK, MANUAL_LIVE_STEPS, master key rotation — **DONE**
- #28 (required): Hardening — **BLOCKED (prompt text truncated)**

## Status
- **DONE:** TASK 0, #25, #26, #27
- **BLOCKED:** #28 — full prompt text is truncated mid-sentence in the batch input: `"1. Dockerfiles for api, worker (same image as api with a different command is"`. Stopped before #28 as required. No #28 code/docs were guessed or implemented.

## Commits
- `775301c` — `TASK 0: read-only live check` (docs/FINDINGS.md, PROMPTS, prompt file)
- `8c421c8` — `Prompt #25: Estimates and projections`
- `fba8dc0` — `Prompt #26: Hardening — E2E smoke, load, security, backups`
- `PENDING` — `Prompt #27: Hardening — RUNBOOK, manual live steps, master key rotation` (this commit; see git log)

## Verification (real totals)

### Commands
- `npm run typecheck --workspaces && npm run lint --workspaces && npm run build -w apps/web` — PASS
- `cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test` — full suite, 3 runs
- `cd apps/web && npm test` — full suite, 3 runs
- `cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm run test:load` — separate load test (not in default suite)

### Results
- **Web (3 consecutive runs, identical):** `Test Files 12 passed (12), Tests 67 passed (67)` (exit 0, runs 1/2/3).
- **API (runs 2–4 consecutive, identical):** `Test Files 32 passed (32), Tests 353 passed | 2 skipped (355)` (exit 0). The 2 skipped tests are gated live tests (`LIVE_WOO_TEST=1`, `LLM_LIVE_TEST=1`).
- **API run 1 (same code, transient timeout flake):** exit 1 with `3 failed | 350 passed | 2 skipped (355)` — `batches-api.test.ts` beforeEach hook timeout (10s), `dashboard.test.ts` beforeEach hook timeout (10s), `estimates.test.ts` projection test timeout (5s) during a 353.85s full run. The same 3 tests/files passed in runs 2–4; no code change made. Recorded as a deviation (timing flake under load, not a regression).
- **Load test (#26, separate):** `1 passed (1)`, 131.20s, 2000 items / 2 sites / 2 phases (fetch + generate), FakeConnector + Mock only, worker stopped/restarted mid-phase, `concPeak=3/3`, `rateDenied=35737/35763`, `concDenied=3641/3574`, 4000 DONE, 0 duplicates, RSS 240 MB, < 3 min.
- **Typecheck:** all workspaces PASS.
- **Lint:** all workspaces PASS (`eslint .`, no `|| true`).
- **Next build:** PASS (`apps/web`).

## Safety / constraints honored
- No live website writes. No real LLM calls. No contact with real external hosts except the TASK 0 read-only check (`site:test` + `site:counts`) which performed live GETs only.
- `LIVE_WOO_TEST`, `LLM_LIVE_TEST`, and `ALLOW_LIVE_PUBLISH` were not set in committed files or test env.
- No `.env` values read or printed; no secrets in files/logs/commits. Secret scan added (`npm run secret:scan`).
- `apps/web` remains UI only; business logic in `apps/api`.
- Tests use FakeConnector + Mock provider only; Redis isolated by logical DB 15 + unique `test:ssa:<pid>:<ts>` prefix.
- No dev server or worker left running. Stayed on `master`; no new branches, merges, or push.

## Deviations / notes
- API full-suite run 1 had 3 transient timeout failures (see above); runs 2–4 passed identically (353 passed | 2 skipped). Root cause appears to be test timeout/hook timeout under full-suite load, not product-code regression.
- `pg_dump`/`pg_restore` are not installed locally; backup/restore cycle test prints `SKIP: pg_dump/pg_restore not installed; backup-restore cycle not executed.` Refusal guards for non-`_test` DB are verified.
- `npm audit --json` (2026-12-23): 2 critical, 4 high, 2 moderate. High/critical reported in `docs/SAFETY_AUDIT.md` with no auto-upgrade (majors: vitest/tinypool, zod, next/postcss/jsdom/parse5).
- Prompt #28 text truncated in batch input; batch stopped before #28 as required.

## Manual checks (for human operator)
- Follow `docs/MANUAL_LIVE_STEPS.md` in exact order (fresh WP Application Password + `users/me`, Prompt #6 alt-text test on low-traffic product, import `test-items.csv`/`test-links.csv` with `--url-col`/`--links-col`, live generation on 3 products with spending-limited key, first hand publish with dry run + `ALLOW_LIVE_PUBLISH=true` + verify + rollback + flag off, 10-item fetch then generate with cost cap, `allowImageAltWrite` gating, scaling 50/200/1,000/all with sample review).
- Operational reference: `docs/RUNBOOK.md` (connect site, rotate credentials/master key, imports, batches, pause/cancel/rollback, circuit breaker, cost caps, cache delays, common errors, GSC checks, backups).
- Before first live use: take DB backup, run `npx prisma migrate deploy`, confirm `GET /health` is OK and `GET /api/queues/status` shows `hasActiveWorker: true`.
