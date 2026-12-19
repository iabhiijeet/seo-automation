# Batch Report — Prompts #14–#17

## Status
- #14 AI content generation — DONE (live-gen DEFERRED: manual run by user)
- #15 Internal link suggestions — DONE
- #16 Approve, publish, verify, rollback — DONE
- #17 Generic connector (GENERIC: webhook writes, CSV/JSON import, export) — DONE

## Commits
- #14 code: `ff34a20`; #14 docs: `3d42318`
- #15: `e70b416`
- #16 code: `95537d5`; #16 docs: `ebb5498`
- #17 code: `9c6b9b4`; #17 docs: `49da8e6`

## Real test totals (final)
- Full API suite: **228 passed | 2 skipped (230 total), 17 files** — exit 0, run twice with identical totals.
- #17 added: `apps/api/src/__tests__/generic.test.ts` — 15 tests (all passing).
- Typecheck (`cd apps/api && npm run typecheck`): clean, exit 0.
- Lint: not usable (ESLint 10, no flat config; script appends `|| true`). Pre-existing, unrelated.

## What was built
- #14: `ai/service.ts` persists to `GeneratedContent` (versioning via issues.inputHash, VALID/INVALID, Item AWAITING_APPROVAL/FAILED, cost estimate via `ai/cost.ts`, low-trust description prefix, context-aware risky-claim validator). Removed `generation` queue/model (`drop_generation` migration). Live generation deferred.
- #15: `ItemLinkTarget` + `LinkTargetStatus`, `ai/links.ts`, `services/linkTargets.ts`, `importFromRowsMapped` (link targets + sourceMeta), routes `/api/items/:id/links`, `scripts/import-csv.ts` `--url-col/--links-col`.
- #16: `services/publish.ts` (ALLOW_LIVE_PUBLISH guard, approve/reject/edit-new-version, publish with conflict 409+diff/force/dry-run/idempotent/auto-restore/verify/imageAlt gating), `rollbackItem`, `getItemHistory`; routes `/api/content/:id/approve|reject`, `PATCH /api/content/:id`, `/api/items/:id/publish|rollback`, `/api/items/:id/history`; `Site.allowImageAltWrite`.
- #17: `connectors/generic.ts` (HMAC webhook: timestamp/signature/idempotency-key, 5xx retry/no 4xx retry/timeout, no redirects, dry-run-without-webhook), `lib/ssrf.ts` (https-only, no credentials, DNS private/loopback/link-local/metadata rejection, injectable lookup), `routes/generic.ts` (generic import with column mapping + link targets; export CSV/JSON with formula-injection escaping + multi-line + PublishingLog export/export-publish + markPublished), `buildGenericConnectorWithWebhook`, `Site.webhookUrl/webhookSecretEnc`, `parseCsvContent` duplicate-line bug fix. Tests: HMAC independent verify, retry/no-retry/timeout, SSRF rejections, import mapping, export escaping/multi-line/JSON/markPublished, secret-not-in-responses.

## Deviations / notes
- #14 live-generation "done when" is DEFERRED (manual run by the user); no live LLM/network calls in code or tests.
- #17 publish-through-generic uses dry-run in tests; a real webhook publish is covered by `GenericConnector.updateItem` against a local fake HTTP server (independent HMAC verification). Conflict-detection is N/A for generic (no read-before-write in the webhook path) — documented.
- Fixed a real bug found while testing: `parseCsvContent` emitted newline-terminated lines twice (now fixed); no test regressions.

## Manual verifications remaining (by user)
- Live generation with a real LLM + real site (set provider/key, run `npm run ai:generate`), then approve/publish via #16.
- First real publish against a non-fake target requires `ALLOW_LIVE_PUBLISH=true` (see HANDOFF checklist), then set it back to false.
- Optional: webhook receiver against a real endpoint using the verifier in `docs/GENERIC_CONNECTOR.md`.

## Blocked
- (none)
