# ARCHITECTURE

## Overview

SiteSEO Automator is a multi-site AI content and SEO automation platform. It connects to websites through authenticated APIs, generates SEO content with an LLM, routes it for human approval, then publishes and verifies. It never modifies target sites' code.

## Layout

- `apps/api` — Node, Express, Prisma, PostgreSQL. Holds all business logic, connectors, AI integration, publishing, verification. (PLANNED)
- `apps/web` — Next.js App Router UI only. Talks only to the Express API through a typed API client. (PLANNED)
- `packages/shared` — zod schemas, types shared between api and web. (PLANNED)
- `apps/api/scripts/` — throwaway feasibility tooling (independent from future app code). Contains `01-read-product.ts` and `02-inspect-seo.ts`. (BUILT)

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

- WooCommerce REST API — `GET /wp-json/wc/v3/products/{id}` Verified (200, product 186782); write/update untested. See FINDINGS.md.
- WordPress REST API — core index `/wp-json/` inaccessible with current WP app password (401 `incorrect_password`). PLANNED.
- Shopify Admin API (PLANNED — see FINDINGS.md).
- Rank Math / Yoast / native SeoAdapter — Rank Math SEO data confirmed in WooCommerce product `meta_data` (6 keys). Write path untested. See FINDINGS.md.
- LLM provider (PLANNED)
- BullMQ + Redis for queue and bulk (PLANNED, later)

## Security

- Per-site credentials encrypted at rest (AES-256-GCM, master key in env). Never returned to frontend, never in docs or logs. (PLANNED)
- Connector write allow-list enforced in code. (PLANNED)
- No hardcoded site or platform details outside connectors. (PLANNED)
- Server-side pagination everywhere. (PLANNED)
