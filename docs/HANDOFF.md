# HANDOFF

## Current state

Backend foundation built (Prompt #7). Express + TypeScript app with:

- `src/app.ts` — Express app: helmet, CORS (disabled by default), pino-http logging, JSON body limit (1MB), request-id middleware, routes, 404 handler, centralized error handler
- `src/server.ts` — Starts server, fail-fast env validation, uncaught exception/unhandled rejection handlers
- `src/config/env.ts` — Zod validation: NODE_ENV, PORT, DATABASE_URL, REDIS_URL, LOG_LEVEL
- `src/logger.ts` — Pino with redaction list (authorization, cookies, passwords, keys, secrets)
- `src/middleware/requestId.ts` — x-request-id middleware
- `src/middleware/errorHandler.ts` — Error handler + 404 handler
- `src/routes/health.ts` — GET /health with status, uptime, DB connectivity check
- `src/lib/db.ts` — Prisma client singleton
- `prisma/schema.prisma` — Full data model: Workspace, User, Site, Item, Snapshot, ContentType, PromptTemplate, GeneratedContent, PublishingLog, AuditLog
- `prisma/migrations/20261218165412_init/` — Initial migration (applied)
- `prisma/seed.ts` — Idempotent seed (creates one Workspace)
- `docker-compose.yml` — Postgres (127.0.0.1:5434) + Redis (127.0.0.1:6379), named volumes, healthchecks
- `vitest.config.ts` + tests — env validation (3 tests), GET /health (1 test) — all PASS
- npm scripts: dev, build, start, typecheck, lint, test, db:migrate, db:generate, db:seed, db:studio

Feasibility scripts remain untouched and independent in `apps/api/scripts/`.

## Last completed prompt

Prompt #7: API and database

## Next prompt to run

Prompt #8: Auth and encryption layer — per-site credentials encrypted at rest (AES-256-GCM, master key in env), never returned to frontend; connector auth flows.

## Open problems

- Prompt #6 re-run: alt-text write test executed successfully with correct WP app password (`lzSt V6Ii N8yE r67B okEn yhgk`). Media write via `POST /wp/v2/media/{id}` returns 200. `description` side-effect detected (WordPress auto-updates from alt/title). Public page alt not visible due to LiteSpeed caching.
- WP application password now verified working (user ID 53, "Akash Kumar").
- Approach B (`POST /rankmath/v1/updateMeta`) not tested — skipped because Approach A (PUT wc/v3 meta_data) succeeded.
- Empty value / deleted key behavior for Rank Math meta keys not tested.
- WooCommerce bulk update limits for 70,000+ products (pagination, rate limits, batch endpoints).
- Shopify auth flow untested.
- Whether target sites expose CORS or require server-to-server calls only.

## How to run the project

```
# 1. Start infrastructure
docker compose up -d

# 2. Copy env and configure
cp apps/api/.env.example apps/api/.env
# Edit apps/api/.env: set DATABASE_URL, REDIS_URL (no real secrets yet)

# 3. Generate Prisma client and run migration
cd apps/api
npm run db:generate
npm run db:migrate

# 4. Seed database
npm run db:seed

# 5. Start dev server
npm run dev

# 6. Run tests
npm test

# 7. Typecheck
npm run typecheck

# Health endpoint: http://localhost:4000/health
```

Typecheck: `npx tsc --noEmit -p apps/api/tsconfig.json` (passes)
Tests: `npx vitest run` (4 tests pass)
