# Prompt #7 — API and database foundation

**Status:** DONE

> **Reconstructed summary** (from `apps/api/src/app.ts`, `server.ts`, `prisma/schema.prisma`, CHANGELOG).

Built the Express + TypeScript app with helmet, CORS disabled by default, pino-http logging with redaction, request-id, JSON body limit, centralized error/404 handlers, zod-validated env config, Prisma client singleton, Postgres + Redis `docker-compose.yml`, full Prisma data model + initial migration, idempotent seed script, and `/health` with DB check. Vitest tests for env validation and `/health`.
