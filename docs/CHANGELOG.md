# CHANGELOG

- Prompt #0: docs and protocol (CLAUDE.md, AGENTS.md, AGENT.md, docs/*.md, .gitignore, git init)
- Prompt #1: monorepo skeleton (npm workspaces, tsconfig.base.json, apps/api, apps/web placeholder, packages/shared, src/http.ts helper, scripts/ folder, .env.example)
- Prompt #2: scripts/01-read-product.ts (read WooCommerce product by ID, save raw JSON, print summary); scripts/02-inspect-seo.ts initial version (inspect /wp-json/ SEO namespaces, print product SEO meta_data)
- Prompt #3: scripts/02-inspect-seo.ts fixed — /wp-json/ with NO auth, rankmath/v1 route enumeration with methods, raw index saved to scripts/out/wp-index.json, product SEO meta_data check, WP app password check via wp/v2/users/me
- Prompt #4: scripts/03-test-write.ts — safe WooCommerce PUT write test (short_description modify + restore, all field diff checks PASS)
- Prompt #5: scripts/04-test-seo-write.ts — Rank Math SEO meta write via wc/v3 meta_data (Approach A works; rank_math_title/description/focus_keyword all writable, public page reflects changes, restore PASS, no side effects)
- Prompt #6: scripts/05-test-alt-text.ts — media alt_text write via wp/v2/media/{id} with app password (200 OK); alt_text changed, restore PASS; description side-effect detected; public alt not visible (LiteSpeed cache)
- Prompt #7: Express + TypeScript app (src/app.ts, src/server.ts), centralized error handler, 404 handler, request-id middleware, helmet, CORS disabled by default, config with zod validation (src/config/env.ts), pino logging with redaction, GET /health with DB check, docker-compose.yml (Postgres + Redis), Prisma schema with full data model, Prisma client singleton, initial migration, idempotent seed script, vitest tests (env validation, /health)
