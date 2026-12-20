# PROGRESS

| # | title | status | date | commit | notes |
|---|-------|--------|------|--------|-------|
| 0 | Setup — docs and protocol | DONE | 2026-12-18 | 190b6a7 | docs and protocol; reconstructed summary in docs/prompts/00 |
| 1 | Scaffold monorepo | DONE | 2026-12-18 | bfb5607 | monorepo workspaces, apps/api, apps/web placeholder, packages/shared, scripts folder exist |
| 2 | Feasibility — inspect SEO routes and meta | DONE | 2026-12-18 | ac0b22f | 02-inspect-seo.ts initial |
| 3 | Feasibility — fix SEO inspection script | DONE | 2026-12-18 | f28e00d | /wp-json/ index (no auth), rankmath/v1 routes, product SEO meta, app password check |
| 4 | Feasibility — safe product write test | DONE | 2026-12-18 | 2c26d86 | 03-test-write.ts: safe WooCommerce PUT write test (all checks PASS) |
| 5 | Feasibility — Rank Math SEO write test | DONE | 2026-12-18 | 7d632e8 | 04-test-seo-write.ts: Rank Math meta write via wc/v3 meta_data (all PASS) |
| 6 | Feasibility — alt-text write test | DONE | 2026-12-18 | 3335f37 | evidence: FINDINGS.md Verified (media GET, alt write 200, restore PASS), scripts/out/media-backup-186783-2026-12-18T13-05-39-532Z.json, scripts/out/backup-186782-2026-12-18T11-54-42-993Z.json; not re-run in #13.5 |
| 7 | API and database | DONE | 2026-12-18 | 3c10648 | Express API, Prisma schema, migration, health endpoint |
| 8 | Crypto and auth | DONE | 2026-12-18 | 3ab4653 | Crypto, auth, JWT, RBAC, CSRF, rate limiting |
| 9 | Connector interfaces | DONE | 2026-12-18 | cbb6b4e | Connector interfaces, BaseConnector, registry, FakeConnector, tests |
| 10 | WooCommerce connector and Rank Math SeoAdapter | DONE | 2026-12-19 | ec73d50 | WooCommerceConnector + RankMathSeoAdapter implemented; WOOCOMMERCE registered in ConnectorRegistry; site:test / /api/sites/:id/test / import:all / import:csv / site:counts / snapshot:fetch verified live against seeded fifozone.com site; --from-env kept; imageAlt capability only true when live users/me + media GET checks pass |
| 11 | Sites API | DONE | 2026-12-18 | ac21bcf | Site CRUD, encrypted credentials, credentialStatus, test connection, AuditLog, seed, site:test CLI |
| 12 | Import and snapshots | DONE | 2026-12-18 | d3b5e5f | ImportService (listing/CSV, cursor pagination, upsertItemRef), SnapshotService, item/import routes, CLI scripts, tests; tested with FakeConnector only — live verification after #10 |
| 13 | LLM provider abstraction | DONE | 2026-12-18 | a0d7975 | LLMProvider interface, OpenAI-compatible/Anthropic/Gemini/Mock providers, withResilience, LlmCall model + migration, zod env config, tests |
| 13.5 | Stabilize tests and reconcile docs | DONE | 2026-12-19 | (this commit) | dedicated siteseo_test DB forced by tests, single-place test env, globalSetup migrations, central TRUNCATE cleanup, serial DB tests; docs/prompts + PROMPTS.md; full suite 3x 136 passed / 2 skipped |
| 14 | AI content generation layer | DONE | 2026-12-19 | ff34a20 | Uses GeneratedContent + Item lifecycle (no new Generation model, no BullMQ); cost table, low-trust description, context-aware risky-claim validator; ai:generate/ai:batch CLI; 9 service tests on GeneratedContent; full suite 175 passed | 2 skipped | Live-gen step deferred to manual run by user |
| 15 | Internal link suggestions | DONE | 2026-12-19 | e70b416 | ItemLinkTarget + LinkTargetStatus, link resolution (ambiguous/notFound/non-published), importFromRowsMapped link-target columns, ai/links.ts, routes /api/items/:id/links, scripts/import-csv.ts --url-col/--links-col; 25 tests. Full suite 200 passed | 2 skipped |
| 16 | Approve, publish, verify, rollback | DONE | 2026-12-19 | 95537d5 | ALLOW_LIVE_PUBLISH guard, approve/reject/edit (new version), publish (conflict 409+diff, force, dryRun, idempotent, auto-restore, verify, imageAlt gated), rollback, history; Site.allowImageAltWrite; 13 tests | 2 skipped |
| 17 | Generic connector (GENERIC: webhook writes, CSV/JSON import, export) | DONE | 2026-12-19 | 9c6b9b4 | GenericConnector (HMAC webhook w/ timestamp+signature+idempotency key, 5xx retry/no 4xx retry/timeout, SSRF guard https-only/no credentials/no redirects/private-IP rejection, dry-run-without-webhook); POST /api/sites/:id/import/generic (CSV/JSON column mapping via planCsvColumns + import pipeline + link targets); GET /api/sites/:id/export?format=csv|json&status=APPROVED (streamed, formula-injection escaping, multi-line, PublishingLog export/export-publish + optional markPublished); Site.webhookUrl/webhookSecretEnc; lib/ssrf; fixed parseCsvContent duplicate-line bug; 15 tests. Full suite 228 passed | 2 skipped |
| 18 | Dashboard — frontend shell (#18) | DONE | 2026-12-20 | <PENDING> | apps/web scaffold, api.ts client (credentials+X-Requested-With+ApiError+401 redirect), login page, middleware (ssa_session gate), protected layout (sidebar/header/logout/site switcher cookie+URL, SystemBanner from /api/system/status), dashboard (stats progress+counts), placeholders; web tests 13 (api client, middleware, banner); next build green |
| 19 | Sites page (#19) | DONE | 2026-12-20 | <PENDING> | apps/web/sites/page.tsx: list (credentialStatus badges, itemCount, allowImageAltWrite, webhookUrl), Test connection → capability report (read/write/seo/imageAlt ok/unverified/failed/skipped+detail), add/edit form (per-platform credential password inputs never prefilled, empty=keep, Remove sends null, allowImageAltWrite switch with note), client-side validation (https, 1-600, 1-10), partial payloads via buildSitePayload (empty omitted, remove null). Pure logic in src/lib/sites-form.ts; web tests 30 total incl. form validation, creds never prefilled, capability report rendering. next build green, tsc clean
| 20 | Items page (#20) | DONE | 2026-12-20 | <PENDING> | apps/web/items/page.tsx: server-paginated table via GET /api/items (siteId required) with thumbnail/title/externalId/slug/contentType/status/lastProcessedAt; debounced search, status multi-filter, sort, page-size, all state in URL query params (shareable); row selection + "select all N on page" (stores filter not ids); bulk actions (Generate/Fetch snapshot) sequential via runBulkSequential with progress bar, cancel button, per-item result list, hard cap 25 (BULK_CAP); import dialog (CSV file upload to /api/sites/:id/import/csv, generic mapping to /api/sites/:id/import/generic, Sheets note) with summary rendering. Pure logic in src/lib/items-utils.ts; web tests 45 total (URL round trip, select-all, 25 cap, sequential runner w/ cancel, import summary, status filter). next build green, tsc clean
| 20 | Dashboard | TODO | | | |
| 27 | 21 | Review screen | DONE | 2026-12-20 | d2849ae | /review queue + /review/[itemId] detail; inline edit, approve/reject/regenerate/publish/rollback, history panel, character counters, dry-run-before-publish; tsc clean, next build green, web tests pass |
| 28 | 22 | Publishing and failed pages | DONE | 2026-12-20 | eca22a5 | Publishing tabs (Approved/Publishing/Published/Failed) with pagination, row expander logs, retry/rollback, refetchInterval visibility-guarded; /failed page with retry + open review + bulk retry (cap 25) via runBulkSequential; added /failed to NAV; tsc clean, next build green, 52 web tests pass |
| 23 | Queue and bulk | TODO | | | |
| 24 | Queue and bulk | TODO | | | |
| 25 | Hardening | TODO | | | |
| 26 | Hardening | TODO | | | |
| 27 | Hardening | TODO | | | |
| 28 | Hardening | TODO | | | |
| 29 | More platforms | TODO | | | |
| 30 | More platforms | TODO | | | |
| 31 | More platforms | TODO | | | |
