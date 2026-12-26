# Prompt #24: Bulk UI and settings

> Reconstructed from the queued batch task record in `docs/HANDOFF.md` (the exact user text is preserved in the session history). No behaviour beyond that record is assumed.

## Task
1. Add a **Batches** page (new protected route in `apps/web`, add it to `NAV`), UI only, backed by the Prompt #23 API:
   - List batches with workspace-site scoping, status/step filters, server-side pagination, and a link to each batch's detail page.
   - Create-batch form: choose step (FETCH / GENERATE / PUBLISH), provide `itemIds` or a `filter` (`status[]`, `q`), `maxItems`, optional `costCap`, and a **dryRun** preview showing eligible/skipped counts and the cost estimate before enqueuing.
   - Batch detail: progress counts, rate, ETA, `stopReason`, a pageable per-item result table with an item-status filter, and pause / resume / cancel / retry-failed controls.
   - Show a clear **"no worker running"** banner based on `GET /api/queues/status` (`hasActiveWorker`, queue depths), so bulk actions are not attempted silently.
2. Replace the 25-cap sequential bulk actions on `/items` and `/failed` with batch-based flows: call `POST /api/batches` and link to the new batch detail page. Keep/reuse `src/lib/items-utils.ts` helpers where useful. Do not keep a duplicate sequential runner.
3. Replace the `/settings` placeholder with a real settings page:
   - Render `GET /api/settings` values (guard defaults/current values, `llmProvider`, `llmModel`, boolean `hasLlmKey`, `autoPublishEnabled: false`). Never render secret values — only the `hasLlmKey` boolean.
   - Admin-only `PATCH /api/settings` form with client-side validation and clear success/error states; non-admins see a read-only view.
   - Show a persistent "live publishing is off" indicator (bulk publish is refused until `ALLOW_LIVE_PUBLISH=true` is set in the runtime environment).
4. Add typed client methods in `src/lib/api.ts`, keep pure logic in `src/lib/*.ts` and UI-only components; no business logic, no database access, no secrets in `apps/web`.
5. Tests: cover the new typed client calls, batch create/dryRun/detail flows, lifecycle controls, no-worker banner, settings form validation and read-only admin handling, and that secret values are never rendered. Add web tests; run type-check, lint, `next build` and the FULL api+web suites 3 runs in a row with identical totals.

## Standing rules
- Use FakeConnector and Mock provider only. No real LLM/site writes. Never set `LIVE_WOO_TEST`, `LLM_LIVE_TEST` or `ALLOW_LIVE_PUBLISH` in committed files or test env.
- No secrets in files/logs/commits.
- `apps/web` is UI only; business logic stays in `apps/api`. New API routes call services.
- DONE means typecheck, lint, `next build`, FULL test suites (api+web) pass 3 runs in a row with identical totals. Never delete/skip/weaken tests.
- Stay on current branch (`master`); no new branches, merges or push. No dev server or worker left running.
