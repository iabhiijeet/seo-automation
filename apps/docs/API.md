# API

## Base URL

The Express API runs on `PORT` (default 4000). CORS is disabled by default; the Next.js web app communicates through a same-origin proxy.

## Endpoints

### GET /health

Returns service status, uptime, database connectivity, and pending Prisma migration state. The API and worker also check pending migrations at startup and log a clear error naming `npx prisma migrate deploy` when any are pending.

**Response (200):**
```json
{
  "status": "ok",
  "uptime": 123.456,
  "timestamp": "2026-12-18T22:00:00.000Z",
  "checks": {
    "database": {
      "status": "connected",
      "latencyMs": 5
    },
    "migrations": {
      "status": "ok",
      "pending": []
    }
  }
}
```

**Response (503):**
```json
{
  "status": "degraded",
  "uptime": 123.456,
  "timestamp": "2026-12-18T22:00:00.000Z",
  "checks": {
    "database": {
      "status": "connected",
      "latencyMs": 5
    },
    "migrations": {
      "status": "pending",
      "pending": ["20261223120000_example"],
      "error": "DATABASE MIGRATION CHECK FAILED: ..."
    }
  }
}
```

`status` is `"ok"` only when the database is connected **and** no migrations are pending; otherwise it is `"degraded"` with HTTP 503.

**Database check**: Executes `SELECT 1` against the configured `DATABASE_URL`. Reports `connected` on success, `error` on failure.

**Note**: Redis connectivity is checked by the worker (`REDIS_URL` required at worker start) and by `/api/queues/status` (degrades to `hasActiveWorker: false` when Redis is unavailable).

## Middleware

- **helmet** — Security headers
- **pino-http** — Request logging with redaction of authorization headers, cookies, passwords, keys, secrets
- **request-id** — `x-request-id` header propagated through responses
- **CORS** — `origin: false` (disabled by default)
- **JSON body limit** — 1MB
- **404 handler** — Returns `{ error: "Not found" }` with status 404
- **Error handler** — Centralized error handling; returns error message and stack (stack only in non-production)

## Auth Endpoints

All auth endpoints are under `/api/auth`. All other `/api` routes require a valid session cookie by default (deny-by-default).

### POST /api/auth/login

Authenticates a user and sets an httpOnly session cookie.

**Request:**
```json
{
  "email": "admin@example.com",
  "password": "LongEnoughPass1!"
}
```

**Required headers:** `X-Requested-With: ssa` OR `Content-Type: application/json` (CSRF protection)

**Response (200):**
```json
{
  "user": {
    "id": "cmx...",
    "email": "admin@example.com",
    "role": "admin",
    "workspaceId": "cmx..."
  }
}
```

Sets cookie `ssa_session` (httpOnly, SameSite=Lax, Secure in production, path `/`).

**Response (401):** `{ "error": "Invalid email or password" }` — same message for wrong password, unknown email, or inactive user (no user enumeration).

**Response (429):** Rate limit exceeded (5 attempts per 15 minutes per IP + email).

### POST /api/auth/logout

Clears the session cookie. Requires a valid session.

**Response (200):** `{ "ok": true }`

### GET /api/auth/me

Returns the current user's profile. Requires a valid session.

**Response (200):**
```json
{
  "id": "cmx...",
  "email": "admin@example.com",
  "role": "admin",
  "workspaceId": "cmx..."
}
```

**Response (401):** `{ "error": "Unauthorized" }`

## CSRF Protection

State-changing requests (POST/PUT/PATCH/DELETE) under `/api` require either:
- Header `X-Requested-With: ssa`, OR
- Content-Type `application/json`

The Next.js API client must send `X-Requested-With: ssa` on all state-changing requests.

## Sites Endpoints

All sites endpoints are under `/api/sites`. All require a valid session cookie and are scoped to the user's workspace. A site from another workspace returns 404. Credential values are never returned in responses; `credentialStatus` exposes boolean fields only.

### POST /api/sites

Create a site (with optional credentials).

**Request:**
```json
{
  "name": "My Store",
  "baseUrl": "https://example.com",
  "platform": "WOOCOMMERCE",
  "seoPlugin": "RANKMATH",
  "rateLimitPerMin": 30,
  "concurrency": 2,
  "brandVoice": "Professional and friendly",
  "status": "ACTIVE",
  "credentials": {
    "consumerKey": "ck_xxx",
    "consumerSecret": "cs_xxx",
    "wpUsername": "admin",
    "wpAppPassword": "xxxxx xxxxx xxxxx xxxxx xxxxx xxxxx"
  }
}
```

**Required headers:** `X-Requested-With: ssa` AND `Content-Type: application/json` (CSRF protection)

**Response (201):**
```json
{
  "id": "cmx...",
  "workspaceId": "cmx...",
  "name": "My Store",
  "baseUrl": "https://example.com",
  "platform": "WOOCOMMERCE",
  "seoPlugin": "RANKMATH",
  "rateLimitPerMin": 30,
  "concurrency": 2,
  "brandVoice": "Professional and friendly",
  "status": "ACTIVE",
  "credentialStatus": {
    "consumerKey": true,
    "consumerSecret": true,
    "wpUsername": true,
    "wpAppPassword": true
  },
  "itemCount": 0,
  "itemCountByStatus": {},
  "createdAt": "2026-12-18T22:00:00.000Z",
  "updatedAt": "2026-12-18T22:00:00.000Z"
}
```

**Response (400):** Validation error (invalid URL, bad ranges, missing required credential fields, wpUsername without wpAppPassword)
**Response (409):** A site with this baseUrl already exists in your workspace
**Response (401):** Unauthorized

### GET /api/sites

List all sites in the user's workspace, with credential status and item counts (single grouped query, not N+1).

**Response (200):**
```json
{
  "sites": [
    {
      "id": "cmx...",
      "name": "My Store",
      "baseUrl": "https://example.com",
      "platform": "WOOCOMMERCE",
      "seoPlugin": "RANKMATH",
      "rateLimitPerMin": 30,
      "concurrency": 2,
      "brandVoice": "Professional and friendly",
      "status": "ACTIVE",
      "credentialStatus": {
        "consumerKey": true,
        "consumerSecret": true,
        "wpUsername": false,
        "wpAppPassword": false
      },
      "itemCount": 0,
      "itemCountByStatus": {},
      "createdAt": "2026-12-18T22:00:00.000Z",
      "updatedAt": "2026-12-18T22:00:00.000Z"
    }
  ]
}
```

**Response (401):** Unauthorized

### GET /api/sites/:id

Get a single site by ID with credential status.

**Response (200):** Same site object as in list response
**Response (404):** Site not found or not in your workspace

### PATCH /api/sites/:id

Update site settings and/or credentials. Only provided fields are updated.

**Request (partial):**
```json
{
  "name": "Updated Store",
  "concurrency": 5,
  "credentials": {
    "wpUsername": "admin",
    "wpAppPassword": "xxxxx xxxxx xxxxx xxxxx xxxxx xxxxx"
  }
}
```

**Response (200):** Updated site object
**Response (400):** Validation error
**Response (404):** Site not found
**Response (401):** Unauthorized

Credential partial updates: merge with existing decrypted values, re-validate, re-encrypt. Sending a field as `null` removes it. `wpUsername` and `wpAppPassword` must be both set or both absent.

### DELETE /api/sites/:id

Delete a site. Refused (409) if the site has items — pause via status instead.

**Response (200):** `{ "ok": true }`
**Response (409):** `{ "error": "Cannot delete site with existing items. Pause the site instead." }`
**Response (404):** Site not found
**Response (401):** Unauthorized

### POST /api/sites/:id/test

Test the connection to a site by building its connector and calling `testConnection()`. Updates Site.status (ACTIVE when read works, ERROR when auth fails). Rate limited: 6 attempts per minute per site.

`capabilities` and `capabilitiesDetail` are evidence-based: `write` is reported `false` / `unverified` until a write has actually succeeded on this connection (`testConnection` performs read-only checks), and `imageAlt` is reported `ok` only if a live `GET /wp-json/wp/v2/users/me` with the Application Password returned 200 during this check (plus a readable media endpoint). Statuses are `ok`, `unverified`, `failed`, or `skipped` with a human-readable `detail`.

**Response (200) — example WOOCOMMERCE read-only check:**
```json
{
  "siteId": "cmx...",
  "platform": "WOOCOMMERCE",
  "status": "ACTIVE",
  "ok": true,
  "capabilities": {
    "read": true,
    "write": false,
    "seo": true,
    "imageAlt": true
  },
  "capabilitiesDetail": [
    {
      "name": "read",
      "status": "ok",
      "detail": "Verified: live GET /wp-json/wc/v3/products?per_page=1 succeeded."
    },
    {
      "name": "write",
      "status": "unverified",
      "detail": "Not verified: testConnection performs read-only checks; write is verified on the first successful write."
    },
    {
      "name": "seo",
      "status": "ok",
      "detail": "Rank Math SEO adapter active (read from product meta)."
    },
    {
      "name": "imageAlt",
      "status": "ok",
      "detail": "Verified: live GET /wp-json/wp/v2/users/me with Application Password returned 200 and media is readable."
    }
  ],
  "writableFields": [
    "descriptionHtml",
    "shortDescription",
    "seoTitle",
    "seoDescription",
    "imageAlt"
  ]
}
```

**Response (400):** No credentials configured, or connector not implemented for platform
**Response (404):** Site not found
**Response (429):** Rate limit exceeded
**Response (401):** Unauthorized

No credentials, ciphertext, or master key ever appear in responses, logs, or error messages.

### GET /api/sites/:id/projection (Prompt #25)

Workspace-scoped. Returns cost/time statistics and an estimate for the items still `PENDING` at the site's configured concurrency and rate limit, derived from `GeneratedContent` and successful `LlmCall` records for that site/model. At least 5 samples of the configured `LLM_PROVIDER`/`LLM_MODEL` are required; otherwise `status: "insufficient_data"`, `estimate: null`, and `samplesNeeded` say how many more are required. When the price table lacks the model, `status: "cost_unknown"` and no number is quoted. With a mock provider, `isMock: true` and `mockWarning: "mock data, not real"`.

Prompt #30.65: unpriced cost is represented as `null` / "unknown" everywhere (never `$0`). The estimate message for an unpriced model starts with `cost unknown:`. Price-table entries live in `api/src/ai/cost.ts` (manual, with a "Last updated" comment); add/update model rows there when prices change.

```json
{
  "siteId": "site-1",
  "status": "ok",
  "remainingItems": 18,
  "samplesUsed": 12,
  "samplesNeeded": 0,
  "insufficientData": false,
  "isMock": false,
  "mockWarning": null,
  "message": null,
  "assumptions": {
    "provider": "openai",
    "model": "gpt-4o",
    "concurrency": 2,
    "rateLimitPerMin": 60,
    "priceTable": "api/src/ai/cost.ts (USD per 1K tokens; see docs/API.md to update)",
    "percentileMethod": "linear interpolation over observed per-generation samples",
    "costBasis": "estimateCost(provider, model, inputTokens, outputTokens) from the price table",
    "timeBasis": "remainingItems / min(concurrency / secondsPerGeneration, rateLimitPerMin / 60), with secondsPerGeneration floored at 0.001s",
    "rangeBasis": "low = p50 per item, expected = average per item, high = p90 per item",
    "remainingStatus": "PENDING"
  },
  "estimate": {
    "costUsd": { "low": 0.135, "expected": 0.18, "high": 0.27 },
    "seconds": { "low": 60, "expected": 90, "high": 120 },
    "effectiveRatePerSec": 0.2,
    "perItem": {
      "costUsd": { "p50": 0.0075, "avg": 0.01, "p90": 0.015 },
      "seconds": { "p50": 2, "avg": 3, "p90": 4 }
    }
  }
}
```

**Response (404):** Site not in the user's workspace. **Response (401):** Unauthorized. The same projection is included as `projection` on `GENERATE` dry runs (see `POST /api/batches`); existing cost-cap guards are unchanged.

**Updating the price table:** edit `COST_TABLE` in `api/src/ai/cost.ts` (USD per 1K input and output tokens, keyed by `provider` and `model`; `provider: "*"` matches any model of that provider). Prices are indicative and should be refreshed against each provider's current pricing page; `hasPriceTier` decides whether a model is priced, and unknown models return `cost_unknown` instead of a `$0` estimate.

## Import Endpoints

All import endpoints are under `/api/sites/:id/import` and `/api/items`. All require a valid session cookie and are scoped to the user's workspace.

### POST /api/sites/:id/import/listing

Import items from a connected site via connector `listItems()` pagination. Creates an ImportRun record and upserts items as PENDING.

**Request:**
```json
{
  "limit": 10
}
```

**Required headers:** `X-Requested-With: ssa` AND `Content-Type: application/json` (CSRF protection)

**Response (200):**
```json
{
  "importRunId": "cmx...",
  "status": "COMPLETED",
  "source": "LISTING",
  "imported": 10,
  "updated": 0,
  "cursor": "10"
}
```

**Response (400):** `limit` above 100
**Response (404):** Site not found
**Response (401):** Unauthorized

### GET /api/sites/:id/import/runs

List latest ImportRun records for a site.

**Response (200):**
```json
{
  "importRuns": [
    {
      "id": "cmx...",
      "source": "LISTING",
      "status": "COMPLETED",
      "cursor": "10",
      "totals": {},
      "startedAt": "2026-12-18T22:00:00.000Z",
      "finishedAt": "2026-12-18T22:01:00.000Z",
      "lastError": null,
      "createdAt": "2026-12-18T22:00:00.000Z"
    }
  ]
}
```

**Response (404):** Site not found
**Response (401):** Unauthorized

### GET /api/sites/:id/counts

Get item counts by status for a WooCommerce site (via connector `getTotals()`).

**Response (200):**
```json
{
  "publish": 1200,
  "draft": 300,
  "private": 50,
  "pending": 100
}
```

**Response (404):** Site not found
**Response (401):** Unauthorized

## Item Endpoints

### GET /api/items

List items for a site with pagination, filtering, and search. Snapshots and raw JSON are not included in the list response.

**Query parameters:**
- `siteId` (required) — filter by site
- `page` (default 1) — page number
- `pageSize` (default 50) — items per page
- `status` — filter by item status (can repeat for multiple statuses)
- `contentType` — filter by content type (e.g. "product")
- `q` — search by title, slug, or externalId

**Response (200):**
```json
{
  "items": [
    {
      "id": "cmx...",
      "siteId": "cmx...",
      "externalId": "ext-1",
      "contentType": "product",
      "title": "Alpha Product",
      "slug": "alpha-product",
      "url": "https://example.com/1",
      "imageUrl": null,
      "status": "PENDING",
      "lastError": null,
      "lastProcessedAt": null,
      "createdAt": "2026-12-18T22:00:00.000Z",
      "updatedAt": "2026-12-18T22:00:00.000Z"
    }
  ],
  "page": 1,
  "pageSize": 50,
  "total": 1
}
```

**Response (400):** Missing `siteId` parameter
**Response (404):** Site not found or not in your workspace
**Response (401):** Unauthorized

### GET /api/items/:id

Get a single item by ID, with latest snapshot summary.

**Response (200):**
```json
{
  "id": "cmx...",
  "siteId": "cmx...",
  "externalId": "ext-1",
  "contentType": "product",
  "title": "Alpha Product",
  "slug": "alpha-product",
  "url": "https://example.com/1",
  "imageUrl": null,
  "status": "PENDING",
  "lastError": null,
  "lastProcessedAt": null,
  "createdAt": "2026-12-18T22:00:00.000Z",
  "updatedAt": "2026-12-18T22:00:00.000Z",
  "latestSnapshot": {
    "id": "cmx...",
    "capturedAt": "2026-12-18T22:00:00.000Z"
  },
  "snapshotCount": 1
}
```

**Response (404):** Item not found or not in your workspace
**Response (401):** Unauthorized

### GET /api/items/:id/snapshot

Get the original snapshot for an item.

**Query parameters:**
- `raw` (optional) — set to `true` to return raw JSON instead of normalized

**Response (200):**
```json
{
  "snapshotId": "cmx...",
  "itemId": "cmx...",
  "normalized": { "title": "...", "slug": "...", ... },
  "raw": { ... },
  "capturedAt": "2026-12-18T22:00:00.000Z"
}
```

**Response (404):** No snapshot exists for this item
**Response (401):** Unauthorized

### POST /api/items/:id/fetch

Fetch current content from the connector and create a new snapshot. Does not change status of AWAITING_APPROVAL items.

**Response (200):**
```json
{
  "snapshotId": "cmx...",
  "isOriginal": true,
  "truncated": false,
  "rawSize": 1234,
  "item": { ... }
}
```

**Response (404):** Item not found
**Response (401):** Unauthorized

## Batches and queues (Prompt #23)

All endpoints require authentication, are workspace-scoped, enforce CSRF on state-changing requests (`X-Requested-With: ssa` or JSON content type) and validate input with zod. Job payloads contain only ids/step — never credentials or configuration.

### POST /api/batches

Create a batch and enqueue its jobs. `step` is one of `FETCH`, `GENERATE`, `PUBLISH`. Provide `itemIds` or a `filter` (`status[]`, `q`); `maxItems` is capped per step (FETCH 500, GENERATE 200, PUBLISH 50 by default). `costCap` and `dryRun` apply mainly to GENERATE.

- `dryRun: true` creates no batch and no jobs; returns `{ dryRun: true, eligible, skipped, costEstimate, costUnknown, projection, maxItems }`, where `projection` (GENERATE only) is the same cost/time range object as `GET /api/sites/:id/projection`.
- Eligibility: FETCH → PENDING/FAILED; GENERATE → PENDING/FAILED (APPROVED/PUBLISHING/PUBLISHED refused); PUBLISH → APPROVED only.
- PUBLISH is refused (409) when `ALLOW_LIVE_PUBLISH` is false and the connector is not the test fake.
- Cost honesty (Prompt #30.65): when the model has no price table entry, dry-run `costEstimate` is `null` and `costUnknown: true` (never `$0`); the UI shows "unknown". The dry-run guard still refuses an unbounded GENERATE when the model is unpriced.

**Response (201):** `{ dryRun: false, batch: { id, siteId, step, status, counts, progress, ... } }`; **Response (200)** for dryRun. **400** invalid body / generate estimate over cap; **404** site not in workspace; **409** publish guard.

### GET /api/batches

List batches for the workspace. Query: `siteId`, `status`, `step` (`FETCH|GENERATE|PUBLISH`), `limit`, `cursor`. Returns `{ items, nextCursor }`.

### GET /api/batches/:id

Batch detail with counts, rate, ETA, stopReason and a page of results. Query: `page`, `pageSize`, `itemStatus`.

### POST /api/batches/:id/pause | /resume | /cancel | /retry-failed

Lifecycle controls. `cancel` removes queued jobs and lets running jobs finish; `retry-failed` only re-enqueues FAILED BatchItems (refused while RUNNING/QUEUED).

### GET /api/queues/status

Returns `{ queues: [{ name, counts }], workers, hasActiveWorker, checkedAt }`. Workers write a heartbeat key with a TTL, so the UI can show "no worker running".

### GET /api/settings

Returns the safe guard defaults/current values, plus `llmProvider`, `llmModel`, a boolean `hasLlmKey` and `autoPublishEnabled: false`. No secret values are ever returned.

## LLM generation contract (Prompt #30.65)

- **Config**: `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY` (required for non-mock), `LLM_BASE_URL` (optional), `LLM_JSON_MODE` (`auto` default | `json_schema` | `json_object`). `LLM_BASE_URL` is normalized (trailing slash and a trailing `/v1` removed); accepted forms include `https://api.openai.com`, `https://api.openai.com/`, `https://api.openai.com/v1`, `https://api.openai.com/v1/`. The API/worker log the final endpoint path once at startup (no credentials).
- **Prompt/schema**: `api/src/ai/schemaContract.ts` derives strict JSON Schema and a concrete example from `aiGenerationOutputSchema` (`z.strictObject`, `AI_PROMPT_VERSION=2`, `imageAlt` is one string for the main image). The prompt contains required keys, types/limits, JSON Schema and example; safety/QA rules are unchanged.
- **Provider modes**: OpenAI-compatible sends `response_format: json_schema` (strict) and falls back once per provider+model to `json_object` after a 400 unsupported/invalid-response-format error; `LLM_JSON_MODE=json_object` forces the fallback mode. Anthropic uses a forced tool; Gemini uses `responseSchema` + JSON mime type.
- **Validation/repair**: providers return raw text; resilience strips code fences, validates against the zod schema, and on failure makes one repair attempt containing exact field-path errors, the prior output (scrubbed, max 20 KB) and the schema/example. Repair tokens/cost are counted. If still invalid, generation fails with a safe non-retryable reason (HTTP 422 at provider layer) and the item becomes `FAILED`.
- **Debug/history**: failed `GeneratedContent` rows are stored as `status: INVALID` with `issues.debugOutput` (scrubbed, <=20 KB), `issues.validationErrors[]`, and `issues.costEstimate: null`; exposed via existing `GET /api/items/:id/history` / `GET /api/content/:id` history surfaces. No secrets or full prompts are logged. Review page shows the failed debug output and disables approve on hard failures.

### PATCH /api/settings (admin only)

Updates guard settings: `fetchMaxItemsPerBatch`, `generateMaxItemsPerBatch`, `publishMaxItemsPerBatch`, `generateCostCapUsd`, `circuitBreakerConsecutive`, `circuitBreakerRatePct`, `circuitBreakerMinSamples`. **403** for non-admin, **400** for invalid values.

## Hardening and verification (Prompt #26)

- Runtime route enumeration in `api/src/__tests__/security.test.ts` verifies that every Express route except `GET /health` and `POST /api/auth/login` returns **401** without a session, every state-changing `/api` route rejects a missing `X-Requested-With` header with **403**, admin-only routes (e.g. `PATCH /api/settings`) reject non-admins with **403**, and every parameterized id route returns **404** for cross-workspace ids.
- `/api/content/pending` is registered before `/api/content/:id` so the literal path is never shadowed.
- `publishItem` and `rollbackItem` check item workspace membership before constructing a connector, so cross-workspace requests always return **404** without touching a connector.
- Operational scripts (not HTTP routes): `npm run test:load` (heavy queue load test), `npm run secret:scan`, `npm run check:deploy-config` (fails on Dockerfile `.env` copies or published Postgres/Redis ports), `npm run backup:db`, `npm run restore:db` (both support `--compose` for the internal-only prod database), `npm run rotate:master-key -- --dry-run` / `npm run rotate:master-key` (`MASTER_KEY` + `NEW_MASTER_KEY` env only, never printed). Master key rotation is a CLI operation because it must re-encrypt DB rows with both keys; there is no HTTP endpoint for secrets. See `docs/SAFETY_AUDIT.md`, `docs/RUNBOOK.md`, `docs/MANUAL_LIVE_STEPS.md` (Prompt #27) and `docs/DEPLOYMENT.md` (Prompt #28) for details.
- Production routing (Prompt #28): Caddy serves `{$DOMAIN}` over automatic HTTPS, proxies `/api` (and `/api/*`) to `api:4000` and everything else to `web:3000` on the same origin. `GET /health` is the API health check (returns 503 degraded when migrations are pending); the worker health check verifies Redis connectivity and active worker heartbeat keys; the one-shot `migrate` service runs `npx prisma migrate deploy` before api/worker start.

## Status Codes

- 200 — Success
- 201 — Created
- 401 — Unauthorized (missing or invalid session)
- 403 — Forbidden (CSRF missing, insufficient role)
- 404 — Not found
- 400 — Bad request (validation errors)
- 409 — Conflict (duplicate baseUrl, site has items)
- 429 — Too many requests (rate limit exceeded)
- 500 — Internal server error (operational errors include message; non-operational return generic message in production)
- 503 — Service degraded (e.g. database unavailable)

## Processing lists (Prompt #29)

All routes require auth, are workspace scoped, and use the standard CSRF rule (`X-Requested-With: ssa` or JSON) for state changes.

- `POST /api/sites/:id/lists` — multipart upload (field `file`, up to 25 MB; optional `name`, `mapping`, `batchSizes`/`sizes`, `cleaningRules`/`linkCleaning`, `linkMax`). Stores the file in a temp location, creates a `ProcessingList` with status `IMPORTING`, enqueues an import-list job on the existing fetch queue, then returns **201** `{ id, status }` without doing long work.
- `GET /api/lists` — lists the workspace's processing lists (optional `?siteId=`). Returns `{ lists }`.
- `GET /api/lists/:id` — returns the list plus `progress: { phase, counts, etaSeconds }`, `totals` (summary), `settings` and `batches`.
- `GET /api/lists/:id/entries` — paginated entries (`page`, `pageSize`, filters `status`, `batchNumber`, `search`). Returns `{ items, total, page, pageSize, totalPages }`.
- `GET /api/lists/:id/report.csv` — streamed CSV of unresolved rows and excluded links with reasons, with formula-injection escaping.
- `PATCH /api/lists/:id/settings` — updates `batchSizes`/`sizes` and `cleaningRules`/`linkCleaning` (and `linkMax`).
- `POST /api/lists/:id/replan` — re-runs planning; **409** if any batch is `IN_PROGRESS` or `DONE`.
- `DELETE /api/lists/:id` — deletes the list; **409** if any batch has started.
- `PATCH /api/items/:id/links/:linkId` remains the way to include or exclude a single link.

Worker phases for an import-list job (resumable by saved cursor/phase): `indexing` (listing import, 100 per page, only when the published catalog is missing or older than `catalogFreshnessHours`, default 24 h), `matching` (local match by slug and permalink path), `cleaning` (local link cleaning and `ItemLinkTarget` upsert, no per-row or per-link site calls), `planning` (pilot + batches), then status `READY` with a summary in `totals`.

## Guided batch runner (Prompt #30)

- `GET /api/lists/:id/batches` — returns `{ batches, gates }`. Each planned batch includes `size`, per-step counts (`fetched`, `generated`, `flaggedForReview`, `approved`, `rejected`, `published`, `failed`), `costSoFar` (number or `null` when any generation cost is unknown), `costUnknown`, `sample` (random review sample plus all flagged items), `stepBatches` and `gate` (`locked`, exact `missing` reasons, review counts, `failureRatePct`, `reviewConfirmed`/`reviewedAt`/`reviewedBy`).
- `POST /api/lists/:id/batches/:number/confirm` — records the explicit "I reviewed this batch" confirmation in `AuditLog` (`list.batch.reviewed`) with the user and time.
- `POST /api/lists/:id/pause` — pauses all active (`QUEUED`/`RUNNING`/`PAUSED`) batches of the list.
- `POST /api/batches` accepts `{ listId, listBatchNumber, step }` (plus `siteId`/`dryRun`/`maxItems`) and resolves the exact `ListEntry` items for that planned batch. **409** with the exact missing reasons if the planned batch gate is locked. No `skipGates`/`force` parameter exists; the existing eligibility, cost cap, circuit breaker, `APPROVED`-only and `ALLOW_LIVE_PUBLISH` guards still apply.
- `GET /api/items` and the review queue accept `listId` and `listBatchNumber` filters.
- Gate defaults (configurable per list via `PATCH /api/lists/:id/settings` `gates`): pilot batch 100% review sample, later batches 20% with a minimum of 10 items, ALL flagged items, failure rate below 20%, and explicit review confirmation before the next batch unlocks. The wizard never auto-approves or auto-publishes; publishing remains on the Review/Publishing screens with dry run and confirmation.
