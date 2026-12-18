# ARCHITECTURE

## Overview

SiteSEO Automator is a multi-site AI content and SEO automation platform. It connects to websites through authenticated APIs, generates SEO content with an LLM, routes it for human approval, then publishes and verifies. It never modifies target sites' code.

## Layout

- `apps/api` — Node, Express, Prisma, PostgreSQL. Holds all business logic, connectors, AI integration, publishing, verification. (PLANNED)
- `apps/web` — Next.js App Router UI only. Talks only to the Express API through a typed API client. (PLANNED)
- `packages/shared` — zod schemas, types shared between api and web. (PLANNED)
- `apps/api/scripts/` — throwaway feasibility tooling (independent from future app code). Contains `01-read-product.ts`, `02-inspect-seo.ts`, `03-test-write.ts`, `04-test-seo-write.ts`, and `05-test-alt-text.ts`. (BUILT)

## Components

- Workspace, User, Site — multi-tenancy. (PLANNED)
- Connector — platform adapter (WooCommerce, WordPress, Shopify, generic). Declares write allow-list. Never touches slug, price, stock, SKU, images, categories. (PLANNED)
- SeoAdapter — Rank Math / Yoast / native. (PLANNED)
- ContentType — defines output fields, limits, rules. (PLANNED)
- Item — reference to an external record. (PLANNED)
- Snapshot — original content before overwrite. (PLANNED)
- GeneratedContent — LLM output awaiting review. (PLANNED)
- PromptTemplate — per site and content type. (PLANNED)
- PublishingLog — publish attempts and results. (PLANNED)
- AuditLog — immutable audit trail. (PLANNED)

## Item lifecycle

1. Import item from site via connector (PLANNED)
2. Generate SEO content via LLM + PromptTemplate (PLANNED)
3. Human review and approval (PLANNED)
4. Snapshot original content (PLANNED)
5. Publish via connector (PLANNED)
6. Verify by re-reading; abort if live content changed since snapshot (PLANNED)
7. Log to PublishingLog and AuditLog (PLANNED)

## Integrations

- WooCommerce REST API — `GET` Verified (200, product 186782); `PUT` write/update Verified (short_description and Rank Math meta keys modify + restore, all field diff checks PASS). See FINDINGS.md.
- WordPress REST API — core index `/wp-json/` public (200, no auth). `wp/v2/users/me` returns 200 with valid app password (user ID 53). Media attachment write `POST /wp/v2/media/{id}` Verified (alt_text write + restore PASS). Side effect: `description` auto-updated from alt/title. PLANNED.
- Shopify Admin API (PLANNED — see FINDINGS.md).
- Rank Math / Yoast / native SeoAdapter — Rank Math SEO data confirmed in WooCommerce product `meta_data` (6 keys). Write path Verified via WooCommerce product `meta_data` PUT (rank_math_title, rank_math_description, rank_math_focus_keyword all writable, public page reflects changes, no side effects). See FINDINGS.md.
- LLM provider (PLANNED)
- BullMQ + Redis for queue and bulk (PLANNED, later)

## Security

- Per-site credentials encrypted at rest (AES-256-GCM, master key in env). Never returned to frontend, never in docs or logs. (PLANNED)
- Connector write allow-list enforced in code. (PLANNED)
- No hardcoded site or platform details outside connectors. (PLANNED)
- Server-side pagination everywhere. (PLANNED)
