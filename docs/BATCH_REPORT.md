# BATCH REPORT

## Scope
- Task #23 (Queue and bulk) — DONE
- Task #24 (Bulk UI and settings) — DONE

## Status
- DONE: #23 Queue and bulk
- DONE: #24 Bulk UI and settings
- BLOCKED: none

## Commits
- `faa5c3c` — Prompt #23: Queue and bulk
- `1f5fc95` — feat: add Batches page with create and detail functionality (Prompt #24 implementation; committed on master)
- Pending local follow-up (not committed in this session): #24 test/doc cleanup (`apps/web` batches/settings tests + unused-import fix, PROGRESS/PROMPTS/CHANGELOG/ARCHITECTURE/API/HANDOFF/BATCH_REPORT updates, `docs/BATCH_REPORT.md` recreated).

## Verification (real totals, 3 consecutive runs, identical)
- API (`cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test`): **Test Files 24 passed (24), Tests 298 passed | 2 skipped (300)** — exit 0, runs 1/2/3 identical.
- Web (`cd apps/web && npm test`): **Test Files 11 passed (11), Tests 63 passed (63)** — exit 0, runs 1/2/3 identical.
- Typecheck: `apps/api npm run typecheck` PASS; `apps/web npm run typecheck` PASS.
- Build: `apps/web npm run build` (Next build) PASS.
- Lint: `apps/api npm run lint` exits 0 (script uses `|| true`; ESLint 10 has no flat config — pre-existing, non-blocking).

## Notes / deviations
- No live site writes and no real LLM calls. `LIVE_WOO_TEST`, `LLM_LIVE_TEST`, and `ALLOW_LIVE_PUBLISH` were not set. Tests used FakeConnector/Mock provider only; queue tests used real Redis on logical DB 15 with a unique per-run `QUEUE_PREFIX`.
- Task #24 also added a small API-side batch-list `step` filter to make the Batches UI filter server-side/correct for pagination (covered by batches API test).
- The 2 skipped API tests are the existing gated live tests (require `LIVE_WOO_TEST=1` / `LLM_LIVE_TEST=1`).

## Manual checklist
- Start infra: `docker compose up -d` (Postgres 5434, Redis 6379). Run API (`npm run dev`) and worker (`npm run start:worker`) in `apps/api`, web (`npm run dev`) in `apps/web`.
- Confirm `/api/queues/status` shows `hasActiveWorker: true` when worker is running; Batches page shows the no-worker banner when it is not.
- Create a FETCH/GENERATE batch with dryRun preview, then create for real; watch progress/ETA and pause/resume/cancel/retry-failed on batch detail.
- Bulk actions on Items/Failed create a batch (no 25-cap sequential runner) and link to batch detail.
- Settings page shows redacted values only (`hasLlmKey` boolean, no secrets), "live publishing off" indicator, and admin-only PATCH.
- First real publish remains manual and guarded: keep `ALLOW_LIVE_PUBLISH=false` by default; only enable it briefly for an explicit reviewed publish, then disable it.
