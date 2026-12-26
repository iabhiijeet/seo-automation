# CLAUDE.md — SiteSEO Automator

See also `AGENTS.md` (pointer to this file), `docs/DEPLOYMENT.md` (production Docker/Caddy deployment) and `docs/RUNBOOK.md` / `docs/MANUAL_LIVE_STEPS.md` (operator and human-only live procedures).

## Project

**SiteSEO Automator** — a multi-site AI content and SEO automation platform. It connects to many websites (WooCommerce, WordPress, Shopify, generic/custom) through authenticated APIs, generates SEO content with an LLM, gets human approval, then publishes and verifies. It is a separate app; we never modify the target sites' code.

The first connected site is fifozone.com (WooCommerce + Rank Math, 70,000+ products) but **NOTHING in the code may be specific to it**. Site-specific values live only in DB records or config.

## Stack

TypeScript monorepo (npm workspaces):
- `api` — Backend: Node, Express, Prisma, PostgreSQL, BullMQ + Redis
- `web` — Frontend: Next.js App Router, TypeScript, Tailwind, shadcn/ui, TanStack Query (UI only)
- `packages/shared` — zod schemas, types
- `apps/` is the project root: all workspace code, dependencies, Docker/compose files, scripts and docs live here.

## Core concepts

Workspace, User, Site, Connector (platform adapter), SeoAdapter (Rank Math / Yoast / native), ContentType (defines output fields, limits and rules), Item (reference to an external record), Snapshot, GeneratedContent, PromptTemplate (per site and content type), PublishingLog, AuditLog.

## Hard rules

- Next.js (`web`) is UI only: no business logic, no connector or AI calls, no secrets, no database access. It talks only to the Express API through a typed API client.
- No hardcoded domain, product names or platform assumptions outside a connector.
- Connectors declare a write allow-list; anything else is rejected in code. Connectors never touch slug, price, stock, SKU, images or categories.
- Per-site credentials are encrypted at rest (AES-256-GCM, master key in env) and never returned to the frontend, never written to docs or logs.
- Always snapshot original content before overwriting; publish verifies by re-reading; abort if live content changed since the snapshot.
- Never assume an external API works until tested; record results in `docs/FINDINGS.md` under Verified / Assumed / Open.
- Server-side pagination everywhere; never load all items at once (70,000+ rows).
- Human approval by default.
- Work in small steps; don't build beyond the current prompt; explain what you did.

## Working Protocol

For every task ("Prompt #N: title"):

**START** — Read `CLAUDE.md`, `docs/HANDOFF.md`, `docs/PROGRESS.md` and relevant docs. At the START of every task, save the full text of the prompt I give you to `docs/prompts/NN-short-title.md` (NN is the prompt number), and link it from `docs/PROMPTS.md`. State in 2-3 lines what you understood and which files you'll touch.

**DURING** — Stay in scope. Put out-of-scope findings under Open problems in `docs/HANDOFF.md`. Log choices in `docs/DECISIONS.md` and external API facts in `docs/FINDINGS.md`.

**END** — The task is not done until all of this is finished:
1. Run type-check, lint and tests and report real results.
2. Update `docs/PROGRESS.md` (never mark DONE if my check failed).
3. Add 3-6 lines to `docs/CHANGELOG.md`.
4. Update `docs/ARCHITECTURE.md`, `docs/API.md` and `docs/DATA_MODEL.md` to match the code.
5. Rewrite `docs/HANDOFF.md` completely with the exact next prompt.
6. Commit as "Prompt #N: title" and record the hash.
7. Tell me which docs changed and anything unfinished.

Docs must match the code; if they disagree, fix the docs and tell me.
