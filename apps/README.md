# SiteSEO Automator

A multi-site AI content and SEO automation platform. It connects to websites through their own authenticated APIs, generates SEO content with an LLM, routes every piece of content through human approval, then publishes it and verifies the result. It never edits a target site's code.

The pipeline for one item: **import → snapshot the original → generate → validate → review and approve → publish → verify → roll back if needed**. Work runs through Redis-backed batches with per-site rate limits and concurrency, and a cost/time projection is available before a batch starts.

## Status

Built and tested locally:

- Express API with PostgreSQL, Prisma migrations, JWT auth, RBAC, CSRF protection, encrypted site credentials and an audit log
- WooCommerce connector with a Rank Math SEO adapter (verified against a live WooCommerce store during development)
- Generic connector for sites without an API: CSV/JSON import, HMAC-signed webhook writes, CSV/JSON export, SSRF guard
- AI generation with input building, output validators, internal link suggestions, cost table and per-site projections
- Approval, publish, verify, conflict detection with diff, rollback, and full version history
- BullMQ queues (`fetch`, `generate`, `publish`) with a separate worker process, per-site token bucket and concurrency slots, retries with jitter, circuit breaker, and batch pause/resume/cancel/retry
- Next.js UI: login, dashboard, sites, items, review, publishing, failed, batches, settings
- Production Docker Compose with Caddy, a one-shot migration service and non-root images

Not built yet, and the README will not pretend otherwise:

- WordPress and Shopify connectors (only WooCommerce and Generic are registered)
- No live deployment. `docs/DEPLOYMENT.md` describes the server setup; nothing has been deployed to a real host from this repository
- The LLM provider defaults to `mock`, so a real key is needed for real generations

## Stack

| Area | What is used |
| --- | --- |
| Language | TypeScript |
| API | Node, Express 4, Prisma 5, PostgreSQL 15 |
| Queue | BullMQ on Redis 7 |
| LLM | OpenAI, OpenRouter, Groq, Ollama, Anthropic, Gemini or a built-in mock, selected by `LLM_PROVIDER` |
| Web | Next.js 15 App Router, React 19, Tailwind CSS 3, TanStack Query, Radix UI |
| Validation | zod (API env config and shared schemas) |
| Tests | Vitest, Supertest, Testing Library |
| Deploy | Docker Compose + Caddy, or Vercel (web) + Render (api) split deploy |

## Repository layout

`apps/` is the project root (the Git repository lives one level above it only to hold `.git`). All workspace code, dependencies, Docker/compose files, scripts and docs live under `apps/`.

```
api                      Backend: Express API and BullMQ worker (all backend dependencies and Prisma)
  prisma/schema.prisma   Data model
  prisma/migrations/     SQL migrations
  prisma/seed.ts         Idempotent seed: one workspace and one admin user
  src/app.ts             Express app: helmet, logging, request ids, routes, error handler
  src/server.ts          HTTP entrypoint, fail-fast env validation, pending-migration check
  src/worker.ts          Standalone worker entrypoint
  src/routes/            auth, sites, import, publish, batches, links, dashboard, settings, projection, generic, health
  src/services/          credentials, import, snapshot, publishing, estimates, csv, audit log
  src/connectors/        Connector interface, registry, WooCommerce, Generic
  src/ai/                prompt building, providers, validators, generation service, cost table
  src/queue/             Redis client, queues, rate limiter, batches, worker
  src/lib/               Prisma client, AES-256-GCM crypto, auth helpers, SSRF guard
  src/shared/            Types and zod schemas owned by the API
  render.yaml            Render blueprint (api, worker, Postgres, Redis)
  scripts/               Backend CLI scripts, including master key rotation
web                      Frontend: Next.js UI only, talks to the API (all frontend dependencies)
  next.config.js         Dev /api rewrite, production standalone output
  src/app/page.tsx       Root redirect to /dashboard
  src/app/(auth)/login
  src/app/(protected)/   dashboard, sites, items, review, publishing, failed, batches, settings
  src/middleware.ts      Session gate
  src/lib/shared/        Types owned by the web app
  vercel.json            Vercel config (Root Directory = apps/web)
scripts/                 Repo-wide ops: secret scan, deploy config check, DB backup/restore
docs/                    architecture, API, data model, deployment, runbook, progress log
```

## Running it locally

Requirements: Node 20+, npm, and Docker (or your own PostgreSQL 15 and Redis 7).

1. Start PostgreSQL and Redis. The dev compose file binds both to loopback only, Postgres on port 5434 and Redis on 6379:

   ```bash
   docker compose up -d
   ```

2. Install dependencies for each independent app from `apps/` (there is no npm workspace):

   ```bash
   npm run install:all
   ```

   Or run `npm install` inside `api/` and `web/` separately.

3. Create the API environment file and fill it in:

   ```bash
   cp api/.env.example api/.env
   ```

   The values that must be set for a local run:

   - `DATABASE_URL`, for the compose database: `postgresql://siteseo:siteseo@127.0.0.1:5434/siteseo?schema=public`
   - `REDIS_URL`, for the compose cache: `redis://127.0.0.1:6379`
   - `JWT_SECRET`, at least 32 characters
   - `MASTER_KEY`, 32 random bytes, base64 encoded (AES-256-GCM key for site credentials). Losing it makes stored site credentials unrecoverable
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD` for the seeded admin user
   - `LLM_PROVIDER` and `LLM_MODEL` if you want real generations; leave them at `mock` for a dry run

4. Run the migrations and seed:

   ```bash
   cd api
   npm run db:migrate
   npm run db:seed
   ```

5. Start the API, the web app and, if you want batches to actually process, the worker. From the project root `apps/`:

   ```bash
   npm run dev:api      # API on http://127.0.0.1:4000
   npm run dev:web      # UI on http://127.0.0.1:3000
   ```

   and in `api`:

   ```bash
   npm run start:worker
   ```

   The web app calls the API at `/api`, which `web/next.config.js` proxies to `http://127.0.0.1:4000/api`. `web/.env.example` sets `NEXT_PUBLIC_API_URL` for anything that needs the API origin directly.

6. Check it is alive: `curl http://127.0.0.1:4000/health` returns database connectivity and pending-migration state, and answers 503 when either is unhealthy.

### Useful scripts

From the project root `apps/`:

| Command | What it does |
| --- | --- |
| `npm run test:api` | API test suite (Vitest) |
| `npm run build:web` | Production build of the web app |
| `npm run secret:scan` | Scans the tree for committed secrets |
| `npm run check:deploy-config` | Guards the production compose and image configuration |
| `npm run backup:db` / `npm run restore:db` | Database backup and restore |
| `npm run rotate:master-key` | Re-encrypts stored site credentials with a new master key |

Inside `api`: `test:load` (2,000-item, 2-site load test with fakes), `lint`, `typecheck`, `db:studio`, plus CLI scripts for `site:test`, `import:all`, `import:csv`, `site:counts`, `snapshot:fetch`, `ai:generate` and `ai:batch`.

## Safety model

The constraints are deliberate, because this tool writes to live shops:

- **Credentials at rest** are encrypted with AES-256-GCM using `MASTER_KEY`, with a key id so keys can be rotated. Secrets are never returned by the API, only a `hasLlmKey`-style boolean or a credential status.
- **Managed fields only.** Connectors write an allow-list of SEO fields. Slug, price, stock, SKU, images and categories are never touched.
- **Originals are snapshotted** before any overwrite, so content can be restored.
- **Nothing publishes without approval.** Publishing accepts only approved content, and live writes are refused unless `ALLOW_LIVE_PUBLISH=true`. There is no bulk approval and no automatic publishing.
- **Conflicts are not forced.** If the remote record changed since the snapshot, publishing returns a 409 with a diff and the item is skipped.
- **Batches are capped and observable**: cost estimate and cap before a run, a circuit breaker, a mid-run guard that stops the batch, and pause/resume/cancel/retry-failed.
- **The generic webhook connector** signs requests with HMAC-SHA256, sends an idempotency key, retries only on 5xx, and refuses non-https targets, credentials in the URL, redirects and private IP ranges.

## Tests

The API suite runs against a dedicated database whose name must end in `_test` (set `TEST_DATABASE_URL`), and queue tests use a separate Redis logical database with a per-run key prefix, so tests never touch development data. Last recorded full run, from `docs/PROGRESS.md`: API 353 passed with 2 skipped, web 67 passed.

## Documentation

- `docs/ARCHITECTURE.md` component by component
- `docs/API.md` endpoints, payloads and status codes
- `docs/DATA_MODEL.md` schema and lifecycle
- `docs/DEPLOYMENT.md` production Compose, Caddy and sizing
- `docs/RUNBOOK.md` operations, backups, master key rotation
- `docs/GENERIC_CONNECTOR.md` webhook contract
- `docs/SAFETY_AUDIT.md` security review
- `docs/PROGRESS.md` build log, step by step
