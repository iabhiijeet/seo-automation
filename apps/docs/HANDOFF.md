# HANDOFF

## Current state

- Project root is `apps/` (run commands from here). `seo-automation/` holds only `.git` and local harness metadata.
- `api/` is the backend (Express + Prisma + BullMQ worker). `web/` is the frontend (Next.js). They are **independent apps** (no npm workspaces, no `packages/shared`); shared code is duplicated in `api/src/shared/` and `web/src/lib/shared/` and must be kept in sync.
- Local dev services: Postgres `127.0.0.1:5434` (container `siteseo-postgres`), Redis `127.0.0.1:6379` (`siteseo-redis`). Production split deploy: Vercel serves `web/` (rewrites `/api/*` to Render via `web/vercel.json` + `API_ORIGIN`); Render runs `api/` web + worker + Postgres + Key Value (`api/render.yaml`). Docker Compose prod files also exist under `apps/`.
- Safety defaults remain: `ALLOW_LIVE_PUBLISH=false`, do not commit `.env`, never print secrets.

## What was done

- Prompts #0–#28.8, #29, #30, #30.6, #30.65 are DONE (see `docs/PROGRESS.md`, `docs/PROMPTS.md`, `docs/CHANGELOG.md`, `docs/DECISIONS.md`).
- Prompt #30.65 (this commit): fixed generation contract for real-LLM JSON output.
  - `api/src/ai/schemaContract.ts` derives strict JSON Schema + concrete example from `aiGenerationOutputSchema` (`z.strictObject`, `AI_PROMPT_VERSION=2`, `imageAlt` is one main-image string). Prompt includes required keys/types/limits, JSON Schema and example; safety rules unchanged.
  - OpenAI-compatible provider sends `response_format: json_schema` (strict) with one-time fallback to `json_object` on 400 unsupported/invalid-response-format (or `LLM_JSON_MODE=json_object`). Anthropic uses forced tool; Gemini uses `responseSchema` + JSON mime. Mock simulates modes.
  - `api/src/services/llm/resilience.ts` centralizes parse/validate (code fences stripped), one repair retry (exact field-path errors + scrubbed previous output <=20 KB + schema/example), aggregated token/cost accounting, and safe `LlmCall` logging. On failure item becomes `FAILED`; `GeneratedContent` stores scrubbed `issues.debugOutput`/`issues.validationErrors`/`issues.costEstimate: null` (no migration). No secrets/full prompts logged.
  - `LLM_BASE_URL` normalized (trailing slash / duplicate `/v1` stripped). API/worker log final endpoint path once at startup without credentials.
  - Cost honesty: `estimateCost` returns `null` for unpriced models (mock explicit `$0`); UI/API/projections/batch dry runs show "unknown" (never `$0`). Guided batch `costSoFar` is `null`/`costUnknown` when any priced sample is unknown.
  - Small test-infra hardening discovered during required 3x runs: `api/src/test/setupCleanup.ts` runs `CHECKPOINT` after TRUNCATE in the dedicated `*_test` DB to prevent dead-relation-file accumulation (observed 15,666 files causing TRUNCATE stalls on Docker Desktop VM); test-only, no production behavior change.

## Verification (Prompt #30.65)

Run from `apps/` unless noted.

- Static checks (pass): `npm run typecheck`, `npm run lint` (0 errors, 1 pre-existing warning in `web/src/components/sheet-upload-dialog.tsx`), `npm run build:web`, `npm run secret:scan`, `npm run check:deploy-config`.
- API full suite (`cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test`): **3 consecutive identical clean runs** = `Test Files 36 passed (36)`, `Tests 384 passed | 2 skipped (386)`.
- Web full suite (`cd apps/web && npm test`): **3 consecutive identical clean runs** = `Test Files 14 passed (14)`, `Tests 74 passed (74)`.
- Before the 3 clean runs, one API run hit a pre-existing local infra flake (TRUNCATE 30s timeout caused by Postgres dead-relation-file accumulation in test DB; fixed by test-only CHECKPOINT in `setupCleanup.ts`), and one isolated rerun of `import.test.ts` passed (`45 passed | 1 skipped`).

## How to run

From `apps/`:
- Install: `npm run install:all` (or `npm --prefix api install && npm --prefix web install`)
- Typecheck: `npm run typecheck`
- Lint: `npm run lint`
- Web build: `npm run build:web`
- Secret scan: `npm run secret:scan`
- Deploy config guard: `npm run check:deploy-config`
- Dev API: `npm run dev:api` (or `cd api && npm run dev`)
- Dev web: `npm run dev:web` (or `cd web && npm run dev`)
- Worker: `cd api && npm run start:worker`

Tests:
- API (must use test DB): `cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test`
- Web: `cd apps/web && npm test`

## Environment / safety notes

- Never commit `.env`. Never print secret values.
- `LLM_LIVE_TEST=1` and `ALLOW_LIVE_PUBLISH=true` are dangerous live flags; keep unset unless explicitly instructed.
- Local `.env` may still contain a real-looking `LLM_BASE_URL` ending with `/v1`; code now normalizes this, but do not trust `.env` as evidence. Before any real-LLM retry, confirm spend approval and set provider/model intentionally (`LLM_PROVIDER=mock` to stop spend).
- `npm run secret:scan` covers obvious private-key/JWT/Woo `ck_`/`cs_` patterns but is not a full secret audit.

## Known problems / unfinished

- No live real-LLM pilot rerun after #30.65 (tests used Mock + local fake HTTP server only). The #30.6 contract failure should be re-validated only with explicit user instruction and spend approval.
- `docs/READINESS_REPORT.md` is referenced by superseded prompt #30.5 but is not present; do not invent it unless requested.
- `docs/PILOT_QUALITY_REPORT.md` still records the #30.6 failure (historical evidence).
- `api/src/test/setupCleanup.ts` now issues `CHECKPOINT` after TRUNCATE (test DB only) to mitigate local Docker VM dead-file accumulation; this is safe but couples cleanup to Postgres behavior.
- Repo has unrelated modified/untracked files in other areas? (check `git status` before committing; this session only touched #30.65 files plus this handoff/test-cleanup fix.)
- npm audit still reports existing high vulnerabilities in dev/build chains (eslint/vitest toolchain) from prior audits; not auto-upgraded.

## Next prompt

- The next planned rows in `docs/PROGRESS.md` are #33–#35 "More platforms" (TODO), but their prompt text is not defined in this repo. Do **not** guess prompt text.
- Recommended next step (requires explicit user instruction): run a small real-LLM pilot retry for the same 3 products with spend approval and `LLM_LIVE_TEST=1`, then produce an updated pilot quality report. Keep `ALLOW_LIVE_PUBLISH` unset and do not approve/publish.
