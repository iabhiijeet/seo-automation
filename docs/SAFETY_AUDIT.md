# SAFETY AUDIT — Prompts #24.5 and #26

Read-only report. No code changes were made for this audit. Each item is answered yes/no with the proving file and test name.

## Method

Source reviewed: `apps/api/src/services/publish.ts`, `apps/api/src/queue/batches.ts`, `apps/api/src/queue/worker.ts`, `apps/api/src/queue/queues.ts`, `apps/api/src/routes/batches.ts`, `apps/api/src/routes/publish.ts`, test files under `apps/api/src/__tests__/`, `apps/api/src/queue/__tests__/`, `apps/api/src/services/__tests__/publish.test.ts`, `apps/api/src/connectors/__tests__/base.test.ts`. Tests use FakeConnector + Mock provider only; no live site/LLM writes.

## Findings

| # | Question | Answer | Proof (file) | Proof (test name / lines) |
|---|----------|--------|--------------|---------------------------|
| (a) | Do publish batches refuse to start when `ALLOW_LIVE_PUBLISH` is false with a non-fake connector? | **Yes** | `apps/api/src/queue/batches.ts:163-179` — `createBatch` throws 409 for `step === "PUBLISH"` when `!livePublishAllowed()` and the connector is not fake. `apps/api/src/services/publish.ts:99-106` `assertLivePublishAllowed` throws `PublishGuardError` for non-fake connectors when `ALLOW_LIVE_PUBLISH` is not `"true"`. | `apps/api/src/queue/__tests__/batches.test.ts:126` "PUBLISH refuses when ALLOW_LIVE_PUBLISH is false for a non-fake connector" (expects reject matching `/ALLOW_LIVE_PUBLISH/`). |
| (b) | Can batches ever force a publish? | **No** | `apps/api/src/queue/worker.ts:227-232` `handlePublish`: a 409 conflict is returned as `{ skipped: "conflict: ..." }`, never retried with `force: true`. `createBatch`/`enqueueJob` never set `force`. | `apps/api/src/queue/__tests__/worker.test.ts:312` "publishes only APPROVED items using the latest approved version, without force" (line 331: `expect(opts.force).toBeUndefined()`); `:339` "skips conflicts with the diff reason and never forces" (line 354: `force` undefined). |
| (c) | Are only APPROVED items with the approved content version published? | **Yes** | `apps/api/src/services/publish.ts:252` rejects unless `content.status === "APPROVED"` (or PUBLISHED idempotent re-run). `apps/api/src/queue/worker.ts:194-201` `handlePublish` only processes items with `status === "APPROVED"` and selects the latest `status === "APPROVED"` content by `version desc`. | `apps/api/src/queue/__tests__/worker.test.ts:312` "publishes only APPROVED items using the latest approved version, without force"; `apps/api/src/services/__tests__/publish.test.ts:187` "publish success writes and verifies, sets PUBLISHED"; `apps/api/src/services/publish.ts:244-254` guard. |
| (d) | Does the generate cost cap stop a batch? | **Yes** | `apps/api/src/queue/batches.ts:184-192` `createBatch` refuses to start when `costEstimate > cap`. `apps/api/src/queue/worker.ts:160-165` `handleGenerate` stops mid-run via `markBatchStopped(..., "STOPPED_BY_GUARD", ...)` when `spent > cap`. | `apps/api/src/queue/__tests__/worker.test.ts:244` describe "Circuit breaker and cost caps" (line 206: batch status `STOPPED_BY_GUARD`); `apps/api/src/queue/batches.ts:189-191`. |
| (e) | Does the circuit breaker stop a batch? | **Yes** | `apps/api/src/queue/worker.ts:84-107` `checkCircuitBreaker` (consecutive failures / failure rate). Invoked pre-run `:277-282` and post-run `:298-299`, both calling `markBatchStopped(..., "STOPPED_BY_GUARD", cb)`. | `apps/api/src/queue/__tests__/worker.test.ts:244` describe "Circuit breaker and cost caps" (line 206 / 307: `STOPPED_BY_GUARD`). |
| (f) | Does any route or job enqueue a publish step without an explicit PUBLISH batch request? | **No** | `apps/api/src/queue/batches.ts:234` is the only enqueue of publish jobs and only inside `createBatch` for `step === "PUBLISH"` (user-requested). Resume/retry `:313`, `:344` re-enqueue only an existing batch's own step. `apps/api/src/routes/batches.ts:23-34` `createBatchHandler` is the sole HTTP entry and requires `step: "PUBLISH"` in the body. No other route enqueues publish. | Source review: only `createBatch` (batches.ts:156-240) calls `enqueueJob(..., step: "publish")`. |
| (g) | Do job payloads contain only ids and options? | **Yes** | `apps/api/src/queue/queues.ts:4-9` `JobPayload = { batchId, itemId, siteId, step }` — ids/step only, no secrets or config. | `apps/api/src/queue/__tests__/queues.test.ts:38` "job payloads contain only ids/step (no secrets or config)" (lines 48-50: expects keys exactly `[batchId, itemId, siteId, step]` and no canary secret in JSON). |
| (h) | Does no secret appear in responses or logs (canary tests)? | **Yes** | Connectors redact secrets in logs (`BaseConnector` logging redactor). `apps/api/src/connectors/__tests__/base.test.ts:378-425` asserts canary keys/secrets/passwords are not in log output. `apps/api/src/__tests__/batches-api.test.ts:205` "never leaks a canary secret in API responses". `apps/api/src/sites.test.ts:454` "database column holds ciphertext that does not contain the canary". `apps/api/src/queue/__tests__/queues.test.ts:38-49` canary not in job data. | `apps/api/src/connectors/__tests__/base.test.ts` (lines 378-425, `expect(logOutput).not.toContain(...)`); `apps/api/src/__tests__/batches-api.test.ts:205`; `apps/api/src/sites.test.ts:454`; `apps/api/src/queue/__tests__/queues.test.ts:48-49`. |

## Summary

All eight safety properties hold: **yes for (a), (c), (d), (e), (g), (h); no for (b) and (f)** (i.e. batches cannot force a publish, and no publish step is enqueued without an explicit PUBLISH batch request). No behaviour or code was changed by this audit.

## Queue test isolation (item 4)

- `apps/api/src/test/setupEnv.ts` sets `REDIS_URL` to `process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379/15"` (logical DB 15, reserved for tests) and `QUEUE_PREFIX` to `test:ssa:<pid>:<timestamp>` (unique per run, starts with `test:`). `apps/api/src/queue/redis.ts` reads both env vars; every queue key is prefixed with `QUEUE_PREFIX + ":"`.
- `apps/api/src/test/setupCleanup.ts` deletes only keys matching `${QUEUE_PREFIX}*` on that logical DB after each test.
- Guard `assertTestRedis()` in `apps/api/src/test/setupEnv.ts` throws before any test runs unless `REDIS_URL` points to logical DB 15 or `QUEUE_PREFIX` starts with `test:`. Development keys use logical DB 0 and prefix `ssa:`, so tests can never touch them.
- `apps/api/src/queue/__tests__/queues.test.ts` asserts the prefix matches `/^test:/` and `REDIS_URL` ends in `/15`.

## Prompt #26 — hardening, E2E, load and security verification

All flows used FakeConnector + Mock provider only; no live sites, no real LLM, no external hosts, no secrets in files/logs/commits.

| Area | Result | Proof |
|---|---|---|
| API E2E smoke (import CSV with link columns → fetch snapshot → resolve links → generate + validators → approve with acknowledge → publish dry run → publish + verify → rollback + verify → history; canary credentials absent from responses and logs) | **Pass** | `apps/api/src/__tests__/e2e-smoke.test.ts` (1 test) |
| Queue load: 2,000 items / 2 sites, 2 phases (fetch via FakeConnector, generate via Mock provider), worker stopped and restarted mid-phase, <3 min, bounded memory, no duplicates, per-site concurrency/rate limits enforced | **Pass** | `apps/api/src/__tests__/queue.load.ts` via `npm run test:load` (excluded from `npm test` by `apps/api/vitest.load.config.ts`); observed 131 s, RSS 240 MB, concurrency peak 3/3 (limit 3), rate/concurrency denials exercised |
| Route enumeration: every Express route except `GET /health` and `POST /api/auth/login` returns 401 without session; every state-changing `/api` route rejects missing `X-Requested-With` with 403; admin-only rejects non-admin; every parameterized id route returns 404 across workspaces | **Pass** | `apps/api/src/__tests__/security.test.ts` (7 tests); enumeration is done at test time from `app._router.stack` |
| SSRF protections, helmet headers, `httpOnly` + `SameSite=Lax` session cookie | **Pass** | `apps/api/src/__tests__/security.test.ts` + existing SSRF suite |
| Canary secrets in responses and logs for full smoke flow | **Pass** | `apps/api/src/__tests__/e2e-smoke.test.ts` (canary consumer key/secret and WP app password never appear in response bodies, headers or captured console logs) |
| Secret scan (`ck_`/`cs_` + 20+ hex, private keys, JWT-like tokens outside `.env*`) | **Pass** | `scripts/secret-scan.mjs`, `npm run secret:scan`, `apps/api/src/__tests__/backup-restore.test.ts` |
| Backup / restore scripts and cycle test | **Pass (guards tested; cycle skipped: `pg_dump`/`pg_restore` not installed)** | `scripts/backup-db.sh`, `scripts/restore-db.sh`, `apps/api/src/__tests__/backup-restore.test.ts` — non-`_test` database refusal verified; explicit `SKIP` message when tools unavailable |
| `npm audit` | **Reported only, no auto-upgrade** | totals: 2 critical, 4 high, 2 moderate; see below |

### Bugs found and fixed during #26 security verification

1. `apps/api/src/services/publish.ts`: `publishItem` and `rollbackItem` built the connector before checking that the item belonged to the caller's workspace, allowing a cross-workspace request to reach connector construction and return 400 instead of 404. Added `itemInWorkspace()` guard before any connector work.
2. `apps/api/src/app.ts`: `/api/content/:id` was registered before `/api/content/pending`, so the literal path could be shadowed by the parameterized route. Registered `/api/content/pending` first.

### `npm audit` high/critical findings (2026-12-23, report only)

`npm audit --json` reports **2 critical, 4 high, 2 moderate** (no automatic upgrades performed):

| Severity | Package | Advisory / reason | Available fix (major, not applied) |
|---|---|---|---|
| critical | `tinypool` | Prototype pollution gadget in worker options → RCE (two advisories) | `vitest@5.1.2` |
| critical | `vitest` | Path traversal / arbitrary file read via `@vitest/mocker` redirect mock; depends on `tinypool` | `vitest@5.1.2` |
| high | `zod` | Memory exhaustion on oversized constrained collections | `zod@4.6.7` |
| high | `postcss` | XSS via unescaped `</style>` in stringify output; `sourceMappingURL` arbitrary `.map` file read / path traversal (4 advisories) | `next@16.5.3` |
| high | `jsdom` | Via `parse5` | `jsdom@31.3.0` |
| high | `parse5` | Denial of service through incorrect low-surrogate pairing | `jsdom@31.3.0` |

Assessment: the critical `tinypool`/`vitest` issues affect the test runner only (dev dependency, never loaded by the API/worker runtime). `postcss`/`jsdom` are transitive dev/build dependencies of Next.js; `zod` is used at runtime with request size limits from Express. Upgrading requires major-version migrations (`vitest@5`, `zod@4`, `next@16`) and is left as a deliberate follow-up rather than an unreviewed auto-upgrade.
