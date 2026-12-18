# AGENT.md — SiteSEO Automator

## Project

**SiteSEO Automator** — a multi-site AI content and SEO automation platform. It connects to many different websites (WooCommerce, WordPress, Shopify, generic/custom) through authenticated APIs, generates SEO content with an LLM, lets a human review it, then publishes it back. It is a separate app; we never modify the target sites' code.

The first connected site is fifozone.com (WooCommerce + Rank Math, 70,000+ products) but **NOTHING in the code may be specific to it**. Site-specific values live only in DB records or config.

## Stack

TypeScript monorepo (npm workspaces):
- `apps/api` — Node, Express, Prisma, PostgreSQL, later BullMQ + Redis
- `apps/web` — React, Vite, Tailwind, React Router
- `packages/shared` — zod schemas, types

## Core concepts

Workspace, User, Site, Connector (platform adapter), SeoAdapter (Rank Math / Yoast / native), ContentType (defines output fields, limits and rules), Item (reference to an external record), Snapshot, GeneratedContent, PromptTemplate (per site and content type), PublishingLog, AuditLog.

## Hard rules

- No hardcoded domain, product names or platform assumptions outside a connector.
- Each connector declares an allow-list of writable fields; anything else is rejected in code.
- Per-site credentials are encrypted at rest (AES-256-GCM, master key in env) and never returned to the frontend.
- Always snapshot original content before overwriting; publish verifies by re-reading; abort if live content changed since the snapshot.
- Never assume an API works until tested; record in `docs/FINDINGS.md` as Verified, Assumed or Open.
- Work in small steps; don't build beyond the current prompt; explain what you did.
