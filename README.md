# SiteSEO Automator

Multi-site AI content and SEO automation. It talks to a store through the store's own API (WooCommerce REST, or a signed webhook for sites that have none), generates SEO copy with an LLM, puts every generated item through human approval, publishes it, reads the live record back to verify, and can roll it back. It never edits a target site's code, and it never writes to prices, stock, SKUs, slugs or categories.

The project is built like something that could run in production: an Express API with PostgreSQL, a separate BullMQ worker on Redis, a Next.js UI, per-site credentials encrypted at rest, a write allow-list enforced in code, cost caps, and an audit log.

> **Repository layout:** `apps/` is the project root. The repository root holds only `.git` and this README. Every command below runs from `apps/`.

---

## Contents

- [What it does](#what-it-does)
- [The pipeline](#the-pipeline)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Data model](#data-model)
- [API surface](#api-surface)
- [Running it locally](#running-it-locally)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Testing](#testing)
- [Deployment](#deployment)
- [Safety model](#safety-model)
- [Known gaps and what is not built](#known-gaps-and-what-is-not-built)
- [Documentation](#documentation)

---

## What it does

A shop with thousands of products has thousands of thin product pages. Writing SEO titles, meta descriptions, descriptions and image alt text by hand does not scale, and letting a script write straight to a live store is dangerous. This tool sits in the middle: it reads the catalogue, drafts content with an LLM against the product's own data, checks the draft against hard rules, holds it for a human, then writes only the fields it is allowed to write, and proves the write landed.

It is multi-site. One workspace can hold several stores on different platforms, each with its own credentials, rate limit, concurrency, brand voice and link-cleaning rules.

| Stage | What happens | Where |
| --- | --- | --- |
| Import | Items come from the connector's listing, a CSV/JSON upload, or a spreadsheet of product URLs | `services/import.ts`, `services/processingList.ts`, `routes/import.ts` |
| Snapshot | The live record is read and stored as the original before anything is overwritten | `services/snapshot.ts` |
| Generate | Prompts are built from the snapshot plus site config and supplied internal links; the LLM returns a strict JSON object | `ai/inputBuilder.ts`, `ai/templates.ts`, `services/llm/` |
| Validate | Length, keyword, HTML allow-list, link allow-list, risky-claim and number checks run on the output | `ai/validators.ts` |
| Review | A human approves, rejects, or edits (an edit creates a new version) | `services/publish.ts`, `routes/publish.ts` |
| Publish | Only approved content, only allow-listed fields, only with live publishing switched on | `services/publish.ts` |
| Verify | The record is read back and compared; a mismatch restores the original | `services/publish.ts` |
| Roll back | Any published version can be restored from its snapshot | `services/publish.ts` |

## The pipeline

1. **Import.** `POST /api/sites/:id/import/listing` pages through the platform listing and upserts `Item` rows. CSV and JSON uploads go through one shared parser (`services/csv.ts`) that handles a BOM, CRLF, quoted commas and multi-line cells, and reports the real file line number of every row. A sheet of URLs (up to 25 MB) becomes a `ProcessingList` that is planned into batches.
2. **Snapshot.** `POST /api/items/:id/fetch` (or a FETCH batch) reads the item from the platform, scrubs secret-looking keys, stores the normalized and raw payload, and marks the snapshot as the original if it is the first one.
3. **Generate.** `POST /api/items/:id/generate` builds a system prompt and a user prompt from the snapshot, asks the provider for JSON that matches a schema derived from a zod object, validates the result, and stores it as a `GeneratedContent` version. Identical inputs return the stored version instead of paying for a second call; `force` overrides that.
4. **Validate.** Six validators run on the output. Failures are hard: an SEO title over 60 characters or a meta description over 155, a primary keyword that is missing from the title, a tag outside the allow-list (as well as an inline style, an event handler, a script tag or an `h1`), and any link that was not in the supplied list. Risky claim wording ("cures", "guaranteed", "clinically proven") and any dosage, percentage or measurement that does not appear in the product data are recorded as warnings and unverified facts instead; they do not fail the item, but they follow it into review.
5. **Approve.** `POST /api/content/:id/approve` moves the item to `APPROVED`. Content with validation errors cannot be approved at all, and content carrying warnings or unverified facts needs `acknowledge: true`, so the reviewer has to accept them explicitly. There is no bulk approve.
6. **Publish.** `POST /api/items/:id/publish` refuses unless the content is the latest approved version, the item is in `APPROVED`, `ALLOW_LIVE_PUBLISH=true`, and the live record still matches the snapshot. A changed record returns `409` with a diff and the item is skipped. `dryRun` shows the exact request without sending it.
7. **Verify.** After the write the item is re-read. A mismatch restores the original and marks the item `FAILED`.
8. **Roll back.** `POST /api/items/:id/rollback` restores the snapshot and verifies the restore.

## Architecture

```
                       browser
                          │  httpOnly session cookie
              ┌───────────▼────────────┐
              │  web  (apps/web)       │   Next.js 15 App Router, UI only
              │  /api/* → API origin   │   no secrets, no business logic
              └───────────┬────────────┘
                          │
              ┌───────────▼────────────┐        ┌──────────────────────┐
              │  api  (apps/api)       │ Prisma │  PostgreSQL 15       │
              │  Express routes        ├───────▶│  workspace, sites,   │
              │  → services            │        │  items, content,     │
              │  → connectors          │        │  batches, lists      │
              │  → LLM providers       │        └──────────────────────┘
              └───────┬────────┬───────┘
                      │        │ enqueue jobs (BullMQ)
                      │        ▼
                      │  ┌──────────────────────┐
                      │  │  Redis 7             │  queues, per-site token
                      │  │  fetch/generate/     │  buckets, concurrency
                      │  │  publish             │  slots, heartbeats
                      │  └──────────┬───────────┘
                      │             │
                      │  ┌──────────▼───────────┐
                      │  │  worker (apps/api/   │──▶ target site API / webhook
                      │  │  src/worker.ts)      │──▶ LLM provider
                      │  └──────────────────────┘
                      └──────────▶ target site API and LLM provider
                                   (single-item actions run in-process)
```

### API (`apps/api`)

Express 4 on Node 20, Prisma 5 over PostgreSQL, zod for request validation and for every environment variable.

- `src/app.ts` mounts helmet, pino-http logging, request ids, a CSRF check on state-changing `/api` calls, then `loadUser` and `requireAuth` for everything under `/api` (deny by default, with `/health` and `POST /api/auth/login` as the only public routes).
- `src/config/env.ts` validates the environment with zod and fails fast. `src/server.ts` checks for pending Prisma migrations at startup; `/health` reports `503` when the database or the migration check fails.
- Routes stay thin: parse with zod, resolve the workspace, call a service, return a status and a body.
- `src/lib/crypto.ts` holds AES-256-GCM encryption with a key id so the master key can be rotated. `src/services/masterKeyRotation.ts` re-encrypts every site credential and webhook secret in one verified transaction.

### Connector layer (`src/connectors`)

A `Connector` interface with a `BaseConnector` that owns the shared behaviour: a per-site token bucket, a per-site concurrency limiter, retries with exponential backoff and jitter, `Retry-After` handling, a 10 MB response cap, redacted logging, and error mapping (401 auth, 403 permission, 404 not found, 429 rate limit, 5xx transient, other 4xx validation). Each platform implements only the read, resolve, write and image-alt primitives.

- **WooCommerce** (`woocommerce.ts`) reads products and writes an allow-listed patch through `wc/v3`. SEO fields go through the **Rank Math** adapter (`seo/rank-math.ts`), which maps `rank_math_title`, `rank_math_description` and `rank_math_focus_keyword` into the product's `meta_data` and verifies them after the write.
- **Generic** (`generic.ts`) is for sites with no API. Items are populated by CSV/JSON import, writes go out as an HMAC-SHA256 signed webhook (`timestamp.signature` over the body) with an idempotency key, retries on 5xx only, and every URL passes an SSRF guard (`lib/ssrf.ts`: https only, no credentials in the URL, no redirects, private and link-local addresses rejected). Without a webhook it works in export mode: `GET /api/sites/:id/export` streams approved content as CSV or JSON with formula-injection escaping.

`getCapabilityDetails()` reports `read`/`write`/`seo`/`imageAlt` as `ok`, `unverified`, `failed` or `skipped` with evidence, so the Sites page can show what has actually been proven against that store rather than what the code hopes.

### LLM layer (`src/ai`, `src/services/llm`)

- `shared/ai.ts` is the single source of truth for the generation output: a strict zod object (`seoTitle`, `metaDescription`, `primaryKeyword`, `secondaryKeywords`, `longTailQueries`, `descriptionHtml`, `shortDescriptionHtml`, `imageAlt`, `faqs`, `qa`). Every field carries a description with its type, limits and whether it may be empty.
- `ai/schemaContract.ts` derives a strict JSON Schema and a concrete example from that same zod object, so the schema the model is given cannot drift from the schema its answer is validated against. `AI_PROMPT_VERSION` is `2`.
- `services/llm/` has one provider interface with four implementations: OpenAI-compatible (OpenAI, OpenRouter, Groq, Ollama), Anthropic, Gemini, and a deterministic mock. Structured output is `json_schema` for OpenAI-compatible, a tool call for Anthropic, `responseSchema` for Gemini, with a one-time fallback to `json_object` when the provider rejects strict mode. A resilience wrapper adds a timeout, bounded concurrency, retries, centralized schema validation, one repair attempt, aggregated token counts, and scrubbed debug output capped at 20 KB.
- `ai/cost.ts` is an indicative price table per provider and model. A model with no entry returns a null cost and shows as `unknown` rather than `$0`.

### Queue and batch control (`src/queue`)

- Three BullMQ queues (`fetch`, `generate`, `publish`) and a separate worker process (`src/worker.ts`). Job payloads carry ids and the step only, never credentials or config. The job id is `${siteId}:${step}:${itemId}`, so the same work cannot be queued twice while a job is waiting or running.
- Per-site limits live in Redis, not in process memory, so they hold across restarts and across several workers: a Lua token bucket for `rateLimitPerMin` and Redis-backed concurrency slots for `concurrency`.
- A `Batch` is one step over many items, with a `BatchItem` per item. Create, pause, resume, cancel and retry-failed are API calls. Before a GENERATE batch runs, the cost is estimated and compared with a cap; mid-run a guard can stop the batch (`STOPPED_BY_GUARD`), and a circuit breaker stops it after too many consecutive failures or too high a failure rate. Defaults live in the `Settings` row: 500 fetch, 200 generate, 50 publish items per batch, a $5 generation cap, and a breaker at 5 consecutive failures or 30% of at least 10 samples.
- Transient errors retry with jittered exponential backoff; validation, auth, permission and conflict errors are marked unrecoverable; a `429` with `Retry-After` delays the job; repeated auth failures or rate limits pause the site.

### Processing lists and the guided runner (`src/services/processingList.ts`, `guidedRunner.ts`)

Uploading a sheet of product URLs starts a resumable, phase-based job on the existing fetch queue (no extra queue): build a catalogue index from the platform listing, match rows to items locally by slug and permalink, clean the link column with configurable rules, then plan batches (a pilot of 10 chosen for variety, then 50, 200 or 500). `ListEntry` and `ListBatch` store the plan. The run screen at `/lists/[id]/run` steps through the plan one batch at a time and gates each batch on review: 100% review for the pilot, 20% (minimum 10) afterwards, every flagged item, and a failure-rate stop. Confirming a gate writes an audit entry. The runner has no publish step and no auto-publish.

### Web (`apps/web`)

Next.js 15 App Router, React 19, Tailwind 3, TanStack Query 5, Radix primitives. UI only: no database access, no secrets, no connector or LLM calls. A typed client (`src/lib/api.ts`) sends `credentials: include` and `X-Requested-With: ssa` on state-changing calls, turns any non-2xx into an `ApiError`, and redirects to `/login` on 401. `src/middleware.ts` gates pages on the `ssa_session` cookie; the API stays the real gatekeeper.

Pages: `/login`, `/dashboard`, `/sites`, `/items`, `/lists`, `/lists/[id]`, `/lists/[id]/run`, `/review`, `/review/[itemId]`, `/publishing`, `/failed`, `/batches`, `/batches/[id]`, `/settings`. The header carries a site switcher and a banner that says whether live publishing is on.

## Tech stack

| Area | What is used |
| --- | --- |
| Language | TypeScript 5 (API), TypeScript 6 (web) |
| API | Node 20, Express 4, Prisma 5, PostgreSQL 15, zod 3 |
| Queue | BullMQ 6 on Redis 7, ioredis 6 |
| LLM | OpenAI, OpenRouter, Groq, Ollama (OpenAI-compatible), Anthropic, Gemini, or a built-in mock, selected by `LLM_PROVIDER` |
| Web | Next.js 15 App Router, React 19, Tailwind CSS 3, TanStack Query 5, Radix UI, zod 4 |
| Auth | JWT in an httpOnly cookie, bcrypt (cost 12), CSRF header check, Redis-backed login rate limit |
| Crypto | AES-256-GCM with key ids for site credentials and webhook secrets |
| Tests | Vitest 3 + Supertest (API), Vitest 5 + Testing Library (web) |
| Logging | pino + pino-http with a redaction list |
| Deploy | Docker Compose with Caddy, or Vercel (web) plus Render (API and worker) |

The two apps install and deploy independently. There is no npm workspace and no shared package: `api/src/shared/` and `web/src/lib/shared/` each hold the small type set they need, and `apps/package.json` only carries convenience scripts that call into each app with `npm --prefix`.

## Data model

`apps/api/prisma/schema.prisma`, applied through 12 migrations in `apps/api/prisma/migrations/`. Nineteen models and fourteen enums.

**Tenancy and sites**

| Model | Table | What it holds |
| --- | --- | --- |
| `Workspace` | `workspaces` | Top-level tenant; every site, list and audit row hangs off it |
| `User` | `users` | Email, bcrypt hash, role, active flag; unique email |
| `Site` | `sites` | Base URL, platform, SEO plugin, encrypted credentials, `rateLimitPerMin`, `concurrency`, brand voice, `allowImageAltWrite`, webhook URL and encrypted secret, link-cleaning rules, status; unique per workspace and base URL |

**Content**

| Model | Table | What it holds |
| --- | --- | --- |
| `Item` | `items` | One external record: `externalId`, `contentType`, URL, slug, title, image, status, last error; unique per site, external id and content type |
| `Snapshot` | `snapshots` | Normalized and raw payload with `capturedAt`; the earliest one is the original |
| `ItemLinkTarget` | `item_link_targets` | Internal links suggested for an item, with resolution status and reason |
| `ImportRun` | `import_runs` | One listing import: cursor, totals, status, timings |
| `ContentType` | `content_types` | Output field definitions, limits and rules per content type |
| `PromptTemplate` | `prompt_templates` | Versioned prompt body per site and content type |
| `GeneratedContent` | `generated_content` | One version of generated fields with provider, model, prompt version, token counts, issues (validation results, input hash, cost estimate) and status |
| `PublishingLog` | `publishing_logs` | Every publish, rollback, verify and export attempt with request summary, status and error |
| `LlmCall` | `llm_calls` | One row per provider call: tokens, latency, success, error code |
| `AuditLog` | `audit_logs` | Who did what to which entity, with a JSON detail blob |

**Batches and lists**

| Model | Table | What it holds |
| --- | --- | --- |
| `Batch` | `batches` | One step (`FETCH`, `GENERATE`, `PUBLISH`) over many items: status, totals, filter, caps, cost estimate and cap, stop reason, optional list and batch number |
| `BatchItem` | `batch_items` | Per-item status, attempts and error inside a batch |
| `ProcessingList` | `processing_lists` | An uploaded sheet: source file, phase, cursor, totals, settings |
| `ListEntry` | `list_entries` | One sheet row: source URL, position, matched item, batch number, status and reason |
| `ListBatch` | `list_batches` | A planned batch inside a list: number, label, size, status, review gate data |
| `Settings` | `settings` | The single global row of caps and breaker thresholds |

**Enums**

| Enum | Values |
| --- | --- |
| `Platform` | `WOOCOMMERCE`, `WORDPRESS`, `SHOPIFY`, `GENERIC` |
| `SeoPlugin` | `RANKMATH`, `YOAST`, `NATIVE`, `NONE` |
| `SiteStatus` | `ACTIVE`, `PAUSED`, `ERROR` |
| `ItemStatus` | `PENDING`, `FETCHING`, `GENERATING`, `VALIDATING`, `AWAITING_APPROVAL`, `APPROVED`, `PUBLISHING`, `PUBLISHED`, `FAILED` |
| `GeneratedContentStatus` | `DRAFT`, `VALID`, `INVALID`, `APPROVED`, `REJECTED`, `PUBLISHED` |
| `ImportSource` | `CSV`, `LISTING` |
| `ImportStatus` | `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED` |
| `LinkTargetStatus` | `PENDING`, `RESOLVED`, `UNRESOLVED`, `EXCLUDED` |
| `BatchStep` | `FETCH`, `GENERATE`, `PUBLISH` |
| `BatchStatus` | `QUEUED`, `RUNNING`, `PAUSED`, `COMPLETED`, `CANCELLED`, `FAILED`, `STOPPED_BY_GUARD` |
| `BatchItemStatus` | `QUEUED`, `RUNNING`, `DONE`, `FAILED`, `SKIPPED` |
| `ProcessingListStatus` | `IMPORTING`, `READY`, `FAILED` |
| `ListEntryStatus` | `OK`, `DUPLICATE`, `UNRESOLVED` |
| `ListBatchStatus` | `NOT_STARTED`, `IN_PROGRESS`, `DONE` |

**Item status as the code actually writes it**

```
PENDING ──fetch──▶ FETCHING ──▶ PENDING    (snapshot stored)
                            └─▶ FAILED     (connector error, with lastError)

PENDING ──generate──▶ AWAITING_APPROVAL    (validation passed)
                    └▶ FAILED              (validation failed, or provider error)

AWAITING_APPROVAL ──approve──▶ APPROVED ──publish──▶ PUBLISHING ──verify ok──▶ PUBLISHED
                                          │                    └─mismatch──▶ FAILED (original restored)
                                          └─guard or conflict──▶ stays APPROVED, item skipped in the batch

APPROVED ──reject──▶ PENDING        PUBLISHED ──rollback──▶ PUBLISHING ──▶ PENDING
```

`GENERATING` and `VALIDATING` are in the enum and in the UI filters, but nothing sets them. Generation goes straight from `PENDING` to `AWAITING_APPROVAL` or `FAILED`, so a dashboard count for those two statuses will always be zero. See [Known gaps](#known-gaps-and-what-is-not-built).

## API surface

All routes except `GET /health` and `POST /api/auth/login` require the session cookie, are scoped to the caller's workspace, and (for POST/PUT/PATCH/DELETE) require the CSRF header.

| Group | Endpoints |
| --- | --- |
| Health | `GET /health` |
| Auth | `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` |
| Sites | `POST /api/sites`, `GET /api/sites`, `GET /api/sites/:id`, `PATCH /api/sites/:id`, `DELETE /api/sites/:id`, `POST /api/sites/:id/test`, `GET /api/sites/:id/projection` |
| Import and export | `POST /api/sites/:id/import/csv`, `POST /api/sites/:id/import/generic`, `POST /api/sites/:id/import/listing`, `GET /api/sites/:id/import/runs`, `GET /api/sites/:id/counts`, `GET /api/sites/:id/export` |
| Items | `GET /api/items`, `GET /api/items/:id`, `GET /api/items/:id/snapshot`, `POST /api/items/:id/fetch` |
| Links | `GET /api/items/:id/links`, `POST /api/items/:id/links`, `POST /api/items/:id/links/resolve`, `PATCH /api/items/:id/links/:linkId` |
| Review and publish | `POST /api/content/:id/approve`, `POST /api/content/:id/reject`, `PATCH /api/content/:id`, `POST /api/items/:id/publish`, `POST /api/items/:id/rollback`, `GET /api/items/:id/history` |
| Dashboard | `GET /api/system/status`, `GET /api/stats`, `GET /api/content/pending`, `GET /api/content/:id`, `POST /api/items/:id/generate`, `POST /api/items/:id/retry` |
| Batches and queues | `POST /api/batches`, `GET /api/batches`, `GET /api/batches/:id`, `POST /api/batches/:id/pause`, `POST /api/batches/:id/resume`, `POST /api/batches/:id/cancel`, `POST /api/batches/:id/retry-failed`, `GET /api/queues/status` |
| Settings | `GET /api/settings`, `PATCH /api/settings` (admin only) |
| Lists | `POST /api/sites/:id/lists`, `GET /api/lists`, `GET /api/lists/:id`, `GET /api/lists/:id/entries`, `GET /api/lists/:id/report.csv`, `PATCH /api/lists/:id/settings`, `POST /api/lists/:id/replan`, `GET /api/lists/:id/batches`, `POST /api/lists/:id/batches/:number/confirm`, `POST /api/lists/:id/pause`, `DELETE /api/lists/:id` |

Payloads, status codes and error shapes are in [`apps/docs/API.md`](apps/docs/API.md).

## Running it locally

Requirements: Node 20 or newer, npm, Docker (or your own PostgreSQL 15 and Redis 7).

```bash
cd apps
```

1. **Start PostgreSQL and Redis.** The dev compose file binds both to loopback only, Postgres on 5434 and Redis on 6379:

   ```bash
   docker compose up -d
   ```

2. **Install dependencies.** Each app has its own lockfile; there is no workspace root install:

   ```bash
   npm run install:all
   ```

3. **Create the API environment file:**

   ```bash
   cp api/.env.example api/.env
   ```

   At minimum set `DATABASE_URL` (`postgresql://siteseo:siteseo@127.0.0.1:5434/siteseo?schema=public`), `REDIS_URL` (`redis://127.0.0.1:6379`), a `JWT_SECRET` of 32 or more characters, a `MASTER_KEY` of 32 random bytes in base64 (`openssl rand -base64 32`), and `ADMIN_EMAIL` / `ADMIN_PASSWORD` for the seeded admin. Leave `LLM_PROVIDER=mock` for a dry run.

4. **Migrate and seed.** The seed is idempotent: one workspace, one admin user, and a WooCommerce site only if the `WOOCOMMERCE_*` variables are set.

   ```bash
   cd api
   npm run db:migrate
   npm run db:seed
   cd ..
   ```

5. **Start the three processes.**

   ```bash
   npm run dev:api     # API on http://127.0.0.1:4000
   npm run dev:web     # UI on http://127.0.0.1:3000
   npm --prefix api run start:worker
   ```

   Without the worker, batches stay queued and the UI shows a no-worker banner. The web app calls `/api` on its own origin, which `web/next.config.js` rewrites to `http://127.0.0.1:4000/api` in development.

6. **Check it is alive.** `curl http://127.0.0.1:4000/health` returns database connectivity and pending-migration state, and `503` when either is unhealthy. Then open `http://127.0.0.1:3000` and sign in with the seeded admin.

## Configuration

API variables, validated by `api/src/config/env.ts` (a missing or malformed value stops the process at startup):

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development` | `development`, `production` or `test` |
| `PORT` | no | `4000` | |
| `DATABASE_URL` | yes | | PostgreSQL connection string |
| `REDIS_URL` | no | | Required for queues, the worker, and Redis-backed login limits |
| `LOG_LEVEL` | no | `info` | pino level |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | yes | | Seed account; password at least 12 characters |
| `JWT_SECRET` | yes | | At least 32 characters |
| `MASTER_KEY` | yes | | Base64 that decodes to exactly 32 bytes; encrypts site credentials. Losing it makes stored credentials unrecoverable |
| `COOKIE_SECURE` | no | `true` | Set `false` for plain-HTTP local work |
| `JWT_EXPIRES_IN` | no | `12h` | |
| `LLM_PROVIDER` | no | `mock` | `openai`, `openrouter`, `groq`, `ollama`, `anthropic`, `gemini`, `mock` |
| `LLM_MODEL` | no | `mock-model` | Should have an entry in `api/src/ai/cost.ts` |
| `LLM_API_KEY` | no | | Required by the hosted providers |
| `LLM_BASE_URL` | no | | Optional OpenAI-compatible base URL; a trailing `/v1` and slash are normalized away |
| `LLM_JSON_MODE` | no | `auto` | `json_schema` with a one-time `json_object` fallback, or force either |
| `LLM_TIMEOUT_MS` | no | `30000` | |
| `LLM_MAX_RETRIES` | no | `3` | |
| `LLM_MAX_CONCURRENCY` | no | `2` | |
| `ALLOW_LIVE_PUBLISH` | no | unset | Read directly by `services/publish.ts`. Anything other than `true` blocks every live write |
| `QUEUE_PREFIX` | no | `ssa:` | Read directly by `queue/redis.ts`. Keeps test keys separate from development keys |

Web variables (`web/.env.example`):

| Variable | Notes |
| --- | --- |
| `API_ORIGIN` | Production only. On Vercel this is the API origin that `/api/*` is rewritten to, which keeps the browser same-origin so the host-only session cookie works |
| `NEXT_PUBLIC_API_URL` | Listed in the example file, but no code reads it. The client always calls `/api` on its own origin. See [Known gaps](#known-gaps-and-what-is-not-built) |

`apps/.env.production.example` is the template for the production compose stack, with a comment on how to generate each secret.

## Scripts

From `apps/`:

| Command | What it does |
| --- | --- |
| `npm run dev:api` / `npm run dev:web` | Start the API or the UI in watch mode |
| `npm run build:web` | Production build of the web app |
| `npm run test:api` | API test suite |
| `npm run typecheck` / `npm run lint` | Both apps |
| `npm run secret:scan` | Scans the tree for committed secrets |
| `npm run check:deploy-config` | Guards the production compose file and images |
| `npm run backup:db` / `npm run restore:db` | Database backup and restore |
| `npm run rotate:master-key` | Re-encrypts stored credentials with a new master key |

Inside `apps/api`:

| Command | What it does |
| --- | --- |
| `npm run start:worker` | Run the BullMQ worker |
| `npm run test:load` | 2,000-item, 2-site load test with fakes |
| `npm run site:test` | Test a site's connection and print the capability report |
| `npm run import:all`, `npm run import:csv` | Import a listing, or a CSV file |
| `npm run site:counts` | Item counts per site |
| `npm run snapshot:fetch` | Snapshot items that have no original snapshot yet |
| `npm run ai:generate`, `npm run ai:batch` | Generate for one item, or for a batch of items, from the CLI |
| `npm run db:migrate`, `npm run db:seed`, `npm run db:studio` | Prisma helpers |

`api/scripts/01-read-product.ts` through `05-test-alt-text.ts` are the original feasibility probes: read a product, inspect Rank Math meta, test a safe product write, test an SEO write, test an image alt write. They are kept as evidence of what the platform APIs actually accept.

## Testing

The API suite runs against a real PostgreSQL database and a real Redis, not mocks of them. `src/test/testDatabaseUrl.ts` refuses any database whose name does not end in `_test`, `globalSetup` creates it and runs `prisma migrate deploy`, and `setupCleanup` truncates every table and deletes only this run's Redis keys (logical database 15, prefix `test:ssa:<pid>:<ts>`). Database and Redis files run serially on one fork so handles never leak between files.

The last totals recorded in `docs/PROGRESS.md` (Prompt #30.65) are **384 passed, 2 skipped (386) in 36 API files** and **74 passed in 14 web files**, with typecheck, lint, `next build`, the secret scan and the compose build all green. I have not re-run them for this README.

The load test (`npm run test:load`) is separate from `npm test`: 2,000 items across two sites with the fake connector and the mock provider, checking that limits hold, no item is processed twice, a restart resumes, and the run finishes under three minutes.

## Deployment

Two shapes are set up in the repository. Neither has been run against a real host from this repository.

**Docker Compose with Caddy** (`apps/docker-compose.prod.yml`, `apps/Caddyfile.prod`): Postgres and Redis on an internal network with no published ports, a one-shot `migrate` service that runs `prisma migrate deploy` and must exit 0 before the API and worker start, the API and worker from the same non-root image with different commands, the web app as a Next.js standalone server, and Caddy terminating TLS for `{$DOMAIN}` and proxying `/api` to the API and everything else to the web app. Every service has a health check and a restart policy; logs rotate. `docker compose config` and `docker compose build` were both verified.

**Split deploy**: `apps/api/render.yaml` describes the API, the worker, Postgres and Redis on Render, and `apps/web/vercel.json` plus `API_ORIGIN` describe the web app on Vercel with `/api` rewritten to the API origin. `apps/docs/DEPLOYMENT.md` walks through both.

`ALLOW_LIVE_PUBLISH` defaults to `false` everywhere, including the production compose file. Turning it on is a deliberate step with a procedure in `docs/MANUAL_LIVE_STEPS.md`.

## Safety model

The constraints are deliberate, because the tool writes to live shops.

- **Credentials at rest** are encrypted with AES-256-GCM under `MASTER_KEY`, tagged with a key id so keys can be rotated. The API never returns a credential: it returns booleans such as "is a consumer secret set". Connector request logs redact secret query keys, headers and body fields.
- **A write allow-list, enforced in code.** `BaseConnector.assertWritable` rejects any field outside `descriptionHtml`, `shortDescription`, `seoTitle`, `seoDescription`, `imageAlt`. Slug, price, stock, SKU, images and categories are never in a patch. Image alt text also needs `Site.allowImageAltWrite` and a connector that has proven the capability.
- **Snapshot first.** The live record is stored before any overwrite, and the earliest snapshot is kept as the original.
- **Nothing publishes without a human.** Publishing accepts only the latest approved version of the content. There is no bulk approve and no automatic publish path, including from the guided runner.
- **A global live-publish switch.** Without `ALLOW_LIVE_PUBLISH=true` every write is refused, and `dryRun` returns the exact request that would have been sent.
- **Conflicts are not forced.** If the live record changed since the snapshot, the publish returns `409` with a field-level diff and the item is skipped rather than overwritten.
- **Batches are capped and observable.** An up-front cost estimate against a cap, a mid-run guard, a circuit breaker, and pause/resume/cancel/retry-failed.
- **The webhook connector is signed and fenced.** HMAC-SHA256 over timestamp and body, an idempotency key, retries on 5xx only, and an SSRF guard that requires https, rejects credentials in the URL, refuses redirects, and resolves the hostname to reject private, loopback, link-local and metadata addresses.
- **Session and input hygiene.** JWT in an httpOnly, SameSite=Lax cookie, bcrypt at cost 12, CSRF header required on state-changing calls, login limited to 5 attempts per 15 minutes per IP and email in Redis, zod validation on every body, helmet headers, and an audit log for logins, approvals, publishes and list gate confirmations.
- **Workspace isolation.** Every query is scoped to the caller's workspace, and a cross-workspace id returns `404` rather than leaking existence.

## Known gaps and what is not built

Stated plainly, because a README that hides these is worse than none.

- **`GENERATING` and `VALIDATING` are dead statuses.** Both exist in `ItemStatus`, both are counted on the dashboard and offered as item filters, and no code ever sets them. An item moves from `PENDING` to `AWAITING_APPROVAL` or `FAILED` in one step.
- **`NEXT_PUBLIC_API_URL` is documented but unused.** `web/.env.example` lists it, no code reads it, and `API_ORIGIN` is the variable that actually matters in production.
- **Only two connectors are registered: WooCommerce and Generic.** `WORDPRESS` and `SHOPIFY` exist in the `Platform` enum and have credential schemas, but no connector implementation, so creating a site on either platform fails at the registry with "Unknown or unregistered platform". The WordPress REST and media-alt paths were probed by hand and recorded in `docs/FINDINGS.md`; Shopify was not.
- **Real-model generation quality has not been re-verified since the contract was rewritten.** The pilot run on 2026-12-28 (Prompt #30.6, `docs/PILOT_QUALITY_REPORT.md`) produced zero schema-valid generations with `gpt-4o-mini`. Prompt #30.65 then replaced the generation contract with a zod-derived strict JSON Schema plus provider-native structured outputs, and the tests pass, but no new real-model quality run is recorded after it. Treat the mock provider as the only proven path until that run exists.
- **Nothing has been deployed to a real host from this repository.** The compose stack and the split deploy are configured and build cleanly; there is no running instance.
- **No bulk approval.** Approval is one content version at a time by design, so a 5,000-item run still needs a human per item, or an export and a manual import elsewhere.
- **Estimates need history.** `GET /api/sites/:id/projection` needs at least 5 samples for the configured provider and model before it will project cost or time, and it reports `insufficient_data` until then. Prices in `ai/cost.ts` are indicative and dated; a model missing from the table returns an unknown cost, not zero.
- **The Generic connector has no live read.** Its items come from an import, not from a site API, so its "test connection" only checks that items or a webhook exist.
- **Rate limits and login limits are per process for the connector layer** (the queue layer's limits are in Redis, but the in-process token bucket and concurrency limiter inside a connector instance do not coordinate across processes). Running several workers multiplies a site's effective burst.
- **`CLAUDE.md` still describes the older layout** (npm workspaces, `packages/shared`) from before Prompt #28.8 removed them. The code and `docs/ARCHITECTURE.md` are current; that file is not.

## Documentation

`apps/docs/` holds the build record and the operator material.

| File | What is in it |
| --- | --- |
| `ARCHITECTURE.md` | Component by component, with build status per component |
| `API.md` | Endpoints, payloads, status codes, cost table notes |
| `DATA_MODEL.md` | Schema, relations and lifecycle |
| `DEPLOYMENT.md` | Production compose, Caddy, sizing, Vercel and Render split |
| `RUNBOOK.md` | Operations: backups, restore, master key rotation, incident steps |
| `MANUAL_LIVE_STEPS.md` | The human-only steps before the first supervised live publish |
| `GENERIC_CONNECTOR.md` | The webhook contract for sites with no API |
| `SAFETY_AUDIT.md` | Security review and the reasoning behind each guard |
| `FINDINGS.md` | What was actually verified against live platform APIs, marked Verified, Assumed or Open |
| `PILOT_QUALITY_REPORT.md` | The real-model pilot run, its inputs, cost and findings |
| `PROGRESS.md` | The build log, prompt by prompt, with commits and test totals |
| `DECISIONS.md` | Numbered decisions and the alternatives that were rejected |
| `HANDOFF.md`, `CHANGELOG.md`, `BATCH_REPORT.md`, `PROMPTS.md` | Handoff notes, change log, batch reports, prompt index |
| `prompts/` | The 43 task prompts the project was built from, kept as a record of scope per step |

`apps/CLAUDE.md` (with `AGENTS.md` and `AGENT.md` as pointers) is the working protocol used while building: the hard rules, the layout, and the start and end checklist for each task. It is worth reading for the reasoning behind the constraints in the safety model.
