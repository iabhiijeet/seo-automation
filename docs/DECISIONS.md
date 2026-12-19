# DECISIONS

| ID | date | decision | alternatives | reason |
|----|------|----------|--------------|--------|
| 1 | 2026-12-18 | TypeScript monorepo (npm workspaces): apps/api, apps/web, packages/shared | Single repo per app; polyrepo | Shared types/schemas; unified tooling |
| 2 | 2026-12-18 | Next.js is UI only; Express API holds all logic | Full-stack Next.js with server actions | Clear separation; API is the single entry point |
| 3 | 2026-12-18 | Credentials encrypted at rest (AES-256-GCM, master key in env) | Plaintext; vault service | Simple, meets requirement; never in docs/logs/frontend |
| 4 | 2026-12-18 | Snapshot before overwrite; verify after publishing; abort on change | Overwrite without snapshot | Data safety for 70,000+ products |
| 5 | 2026-12-18 | Human approval by default | Auto-publish | Safety for SEO content |
| 6 | 2026-12-18 | onDelete: Restrict for Site → Item | Cascade | Prevents orphaned Items; blocks Site deletion when Items exist |
| 7 | 2026-12-18 | onDelete: Cascade for Item → Snapshot/GeneratedContent | SetNull | Child records are meaningless without parent Item |
| 8 | 2026-12-18 | onDelete: SetNull for User → GeneratedContent/PublishingLog | Cascade | Preserves history when user is removed |
| 9 | 2026-12-18 | Store references, not copies | Copy full catalogs | Item stores externalId + siteId only; never mirrors entire catalog |
| 10 | 2026-12-18 | CORS disabled by default | CORS enabled with specific origins | Web app uses same-origin proxy; reduces attack surface |
| 11 | 2026-12-18 | Prisma ORM with PostgreSQL | Raw SQL; other ORM | Type-safe DB access; migrations; fits Express + Node stack |
| 12 | 2026-12-18 | Pino logger with redaction | Console.log; Winston | Structured logging; automatic secret redaction; production-ready |
| 13 | 2026-12-18 | Zod for env validation | Manual validation; dotenv only | Fail-fast on missing config; type-safe env object |
| 14 | 2026-12-18 | Vitest for testing | Jest | Native ESM support; faster; TypeScript-first |
| 15 | 2026-12-18 | Docker Compose with Postgres + Redis (127.0.0.1 only) | External managed DB | Local development parity; ports bound to loopback only |
| 16 | 2026-12-18 | AES-256-GCM for credential encryption | Fernet; AWS KMS; HashiCorp Vault | Built into Node crypto; master key in env; versioned payloads for rotation |
| 17 | 2026-12-18 | Versioned crypto payload ("v1:<keyId>:<iv>:<tag>:<ciphertext>") | Single-key format | Supports future key rotation without re-encrypting all data |
| 18 | 2026-12-18 | JWT session in httpOnly cookie ("ssa_session") | JWT in localStorage; Bearer header | Cookie is not accessible to JavaScript; XSS-resistant; SameSite=Lax adds CSRF protection |
| 19 | 2026-12-18 | Deny-by-default auth on /api routes | Allow-list only | New routes are protected automatically; explicit allow-list for public routes |
| 20 | 2026-12-18 | CSRF via X-Requested-With: ssa header | SameSite=Strict; CSRF tokens | Simple header check; works with SameSite=Lax cookie; no token management |
| 21 | 2026-12-18 | In-memory rate limiting (5/15min per IP+email) | Redis; database | Simple for now; moves to Redis in Prompt #23 when BullMQ is introduced |
| 22 | 2026-12-18 | bcrypt cost 12 for password hashing | Argon2; scrypt | Widely supported; good security/performance balance |
| 23 | 2026-12-18 | JWT contains only userId, workspaceId, role | JWT with full user profile | Minimal token size; no sensitive data in token; user details fetched from DB on each request |
| 24 | 2026-12-18 | doUpdateItem pattern: BaseConnector.updateItem calls assertWritable before delegating to protected doUpdateItem | Subclass implements public updateItem directly | Ensures write allow-list can never be bypassed by subclasses |
| 25 | 2026-12-18 | SeoAdapter as mapping, not HTTP client | SeoAdapter as second HTTP client | buildSeoWrite returns a patch fragment for the connector to apply; avoids duplicate HTTP logic and credentials handling |
| 26 | 2026-12-18 | ConnectorError messages never contain credentials or raw upstream bodies | Include raw error bodies in messages | Prevents secret leakage through error messages and logs |
| 27 | 2026-12-18 | Credentials passed into Connector constructor from outside | Connector reads credentials from DB/master key itself | Connector never touches database or master key; credentials are decrypted at the service layer and passed in |
| 28 | 2026-12-18 | credentialStatus exposes boolean fields only (which fields set) | Return credential values, lengths, or partial masks | Never leak credential material; frontend only needs to know what's configured |
| 29 | 2026-12-18 | Site deletion refused (409) when items exist | Cascade delete site and items | Items reference external records; pausing via status is the normal way to stop a site |
| 30 | 2026-12-18 | Response serializer allow-list excludes encryptedCredentials | Return encryptedCredentials in responses | Ensures encrypted credential material never leaves the API |
| 31 | 2026-12-18 | Rate limit on /api/sites/:id/test: 6/min per site | Stricter or more lenient limits | Connection tests hit live sites; 6/min balances testing with not overwhelming targets |
| 32 | 2026-12-18 | ImportRun tracks cursor for resume; cursor preserved on CANCELLED/FAILED | Reset cursor on non-completed status | Enables resumable imports; keeps partial progress |
| 33 | 2026-12-18 | importFromListing limit caps total items processed (not per-page pageSize) | Limit per page | Prevents runaway imports; pageSize stays at LISTING_PAGE_SIZE (100) |
| 34 | 2026-12-18 | Snapshot raw JSON exceeds 256KB → store marker object {_truncated, originalBytes, keptKeys, data} with largest key subset that fits; normalized JSON never truncated (throws if too large) | Truncate mid-string; store full raw | Prevents oversized JSON in DB; stored JSON always valid; truncated flag and metadata reported for transparency |
| 35 | 2026-12-18 | Secret-like keys scrubbed from raw JSON before storage (camelCase + snake_case key/secret/token/password suffixes) | Only snake_case suffixes | Catches WooCommerce consumerKey/consumerSecret and similar credential fields |
| 36 | 2026-12-18 | Item status unchanged when snapshot fetched on AWAITING_APPROVAL items | Always set PENDING on fetch | Prevents overwriting human approval state with FETCHING/PENDING |
| 37 | 2026-12-18 | Vitest singleFork mode: all DB-backed tests run serially to prevent shared-database conflicts (unique constraint on workspaceId+baseUrl) | Parallel test files with unique data per file | Deterministic test results; no cross-file DB interference |
| 38 | 2026-12-18 | Provider-agnostic LLM abstraction with OpenAI-compatible adapter as the universal transport | SDK-per-provider (openai, anthropic, gemini packages) | One adapter using native fetch works with OpenAI, OpenRouter, Groq, Ollama, and any OpenAI-style endpoint; avoids heavy SDK dependencies; Anthropic and Gemini are thin fetch-based wrappers |
| 39 | 2026-12-18 | LLM resilience: retry only retryable errors (429/5xx/timeout), exponential backoff + jitter, concurrency limiter per provider, JSON schema validation with one repair retry | Retry all errors; no retry; per-provider retry logic | Keeps provider implementations simple; resilience concerns centralized in one wrapper; LlmCall table logs every call for cost tracking per purpose |
| 40 | 2026-12-19 | Dedicated `siteseo_test` database for tests; refuse to run if resolved DATABASE_URL database name does not end in `_test` | Share dev `siteseo` DB; sqlite in-memory | Prevents tests from touching development data; matches production Postgres behavior; safety guard fails fast |
| 41 | 2026-12-19 | Single-place test env (`vitest` setupFiles `setupEnv.ts`), `globalSetup` applies migrations, central TRUNCATE after each test, `fileParallelism: false` + singleFork | Per-file beforeEach/afterEach env resets and deletes | Deterministic serial runs; no env leakage or cross-file DB races; tests clean own data centrally |
| 42 | 2026-12-19 | Generic connector writes via HMAC-signed webhook (no direct API); 5xx retried, 4xx not, redirects not followed, SSRF guard with DNS resolution and private/loopback/link-local/metadata rejection, dry-run-without-webhook | Generic connector that writes directly to an arbitrary URL with no signing/SSRF protection, or imports/exports without audit marks | Generic sites have no API contract; signing + retries + SSRF + audit (PublishingLog) make webhook writes safe and observable; export is the manual fallback when no webhook is configured |
