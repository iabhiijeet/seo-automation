# Batch Report — Prompts #14–#22

## Status
- #14 AI content generation — DONE (live-gen DEFERRED: manual run by user)
- #15 Internal link suggestions — DONE
- #16 Approve, publish, verify, rollback — DONE
- #17 Generic connector (GENERIC: webhook writes, CSV/JSON import, export) — DONE
- #18 Dashboard frontend shell — DONE
- #19 Sites page — DONE
- #20 Items page — DONE
- #21 Review screen — DONE
- #22 Publishing and failed pages — DONE

## Commits
- #14 code: `ff34a20`; #14 docs: `3d42318`
- #15: `e70b416`
- #16 code: `95537d5`; #16 docs: `ebb5498`
- #17 code: `9c6b9b4`; #17 docs: `49da8e6`
- #18: dashboard shell (commit history)
- #19: `fe0325a`
- #20: `4a5f907`
- #21: `d2849ae`
- #22: `eca22a5`

## Real test totals (final)
- Full API suite: **228 passed | 2 skipped (230 total), 17 files** — exit 0, run twice with identical totals.
- Web vitest: **52 passed | 0 skipped (8 files)** — exit 0.
- Typecheck (`cd apps/api && npm run typecheck`): clean, exit 0.
- Web typecheck (`cd apps/web && npx tsc --noEmit`): clean, exit 0.
- Web build (`cd apps/web && npx next build`): exit 0.
- Lint: not usable (ESLint 10, no flat config; script appends `|| true`). Pre-existing, unrelated.

## What was built — Prompts #18–#22 (frontend dashboard)
- #18: Next.js 15 App Router + Tailwind + shadcn/ui + TanStack Query. `/api/*` rewrites to API_URL. Typed `api` client (credentials include, `X-Requested-With: ssa`, `ApiError`, 401 → /login). `/login`, `middleware.ts` gates on `ssa_session` cookie. Protected layout: sidebar (Dashboard/Sites/Items/Review/Publishing/Settings/Failed), header (email, logout, SiteSwitcher via `ssa_site` cookie), SystemBanner from `/api/system/status`. Dashboard stats + progress bar from `/api/stats?siteId=`. Root layout split into server layout + `client-shell.tsx` to fix RSC prerender error. API added `GET /api/system/status` and `GET /api/stats`.
- #19: Sites page — list (credentialStatus badges, itemCount, allowImageAltWrite, webhookUrl), Test connection → capability report, add/edit form (credential passwords never prefilled, empty=keep, Remove=null, allowImageAltWrite switch), client validation (https, 1-600, 1-10). Pure logic in `src/lib/sites-form.ts`. 30 web tests.
- #20: Items page — server-paginated table via `GET /api/items`, debounced search, status multi-filter, sort, page size (URL query state, shareable), row selection + "select all N on page", bulk Generate/Fetch via `runBulkSequential` (progress bar, cancel, per-item results, cap 25), import dialog (CSV + generic mapping). Pure logic in `src/lib/items-utils.ts`. 45 web tests.
- #21: Review screen — `/review` queue (AWAITING_APPROVAL with next/prev nav) + `/review/[itemId]` detail. ORIGINAL vs GENERATED fields with char counters (title 60, meta 155, over-limit highlight), HTML preview sanitized + source toggle, keywords/FAQs/QA report/validator results (hard failures red, warnings amber). Inline edit (PATCH /api/content/:id, new version, revalidate), version selector. Actions: Approve (checkbox gate when flagged, `acknowledge: true`, disabled on hard failures), Reject (optional reason), Regenerate (refused for APPROVED/PUBLISHING/PUBLISHED), Publish (dry-run first, diff shown, explicit confirmation; disabled "Live publishing is off" when off but dry-run works; 409 shows field diff + "Force overwrite" with double confirmation), Rollback (published items, confirmation). History panel from `GET /api/items/:id/history`. Tests: char counters, approve gating, dry-run-before-publish, disabled publish when off, 409 diff + double confirmation, HTML sanitization (script/onerror never render), version selector.
- #22: Publishing page — tabs Approved/Publishing/Published/Failed, server-paginated tables with counts, last log time, verified flag, link to review. Row expander shows PublishingLog entries (redacted request summary, response status, warnings). Auto-refresh via `refetchInterval` (5s while visible, off when hidden — `typeof document` guard for SSR). Failed page — FAILED items with `lastError` (failing step), `lastProcessedAt` (time), actions: Retry (`POST /api/items/:id/retry`, API-only FAILED, resets to PENDING, keeps history, AuditLog), Open review. Bulk retry up to 25 via `runBulkSequential`. Added `/failed` to NAV. Dashboard counts reuse stats endpoint.

## Deviations / notes
- #14 live-generation deferred (manual run by user); no live LLM/network calls in code or tests.
- Publishing `refetchInterval` guarded with `typeof document !== "undefined"` to avoid SSR `document is not defined` error.
- `AWAITING_APPROVAL` is an `ItemStatus`, not a `GeneratedContentStatus` — dashboard `/api/content/pending` filters by `VALID`.

## Manual verifications remaining (by user)
- Live generation with a real LLM + real site (set provider/key, run `npm run ai:generate`), then approve/publish via #16.
- First real publish against a non-fake target requires `ALLOW_LIVE_PUBLISH=true` (see HANDOFF checklist), then set it back to false.
- Optional: webhook receiver against a real endpoint using the verifier in `docs/GENERIC_CONNECTOR.md`.

## Blocked
- (none)
