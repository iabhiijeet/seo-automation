# RUNBOOK — SiteSEO Automator

Operational guide for connecting sites, rotating secrets, importing, running batches safely, handling errors, checking GSC, and backing up. **Never enable live writes until you have completed `docs/MANUAL_LIVE_STEPS.md`.** No secret values belong in this document, logs, or commits.

## 0. Prerequisites and safety defaults

- Start dependencies: `docker compose up -d` (Postgres `127.0.0.1:5434`, Redis `127.0.0.1:6379`).
- API: `cd apps/api && cp .env.example .env && npm run db:generate && npx prisma migrate deploy && npm run db:seed && npm run dev` (`:4000`).
- Worker (separate process for batch jobs): `cd apps/api && npm run start:worker`. Confirm `GET /api/queues/status` reports `hasActiveWorker: true`.
- Web UI: `cd apps/web && npm run dev`. UI is **read/write via the API only**; no DB, connectors or secrets in `apps/web`.
- Safe defaults: `ALLOW_LIVE_PUBLISH` unset (or `"false"`), `LLM_PROVIDER=mock`, `LIVE_WOO_TEST` and `LLM_LIVE_TEST` unset. The app refuses live writes through any non-fake connector unless `ALLOW_LIVE_PUBLISH=true` is set in the runtime environment only.
- Always run `npx prisma migrate deploy` after pulling or finishing prompts. API and worker fail fast on pending migrations; `GET /health` returns `503 degraded` with `checks.migrations.status: "pending"`.

## 1. Connect a site

1. Generate a fresh **WooCommerce REST API key** (Read/Write) and a separate **WordPress Application Password** (for `wp/v2/users/me` and media alt checks) in the target WP Admin. Keep both out of git.
2. In the UI: **Sites → Add site** — name, `baseUrl` (https), platform `WOOCOMMERCE`, SEO plugin `RANKMATH`, `rateLimitPerMin`, `concurrency`, and credentials (`consumerKey`, `consumerSecret`, optional `wpUsername` + `wpAppPassword`). Credentials are AES-256-GCM encrypted with `MASTER_KEY` and never returned to the frontend.
3. Click **Test connection**. Read the evidence-based capability report (`capabilitiesDetail`): `read`/`seo`/`imageAlt` show `ok`/`unverified`/`failed`/`skipped` with detail; `write` stays `unverified` until a real write succeeds. `imageAlt` is `ok` only when live `wp/v2/users/me` and a media GET succeed.
4. CLI equivalent: `cd apps/api && npm run site:test -- <siteId> [productId]` and `npm run site:counts -- <siteId>`. Authorization headers are redacted in output.

**GENERIC sites** have no API: reads come from imported items, writes go to an HMAC-signed webhook configured via `webhookUrl` + `webhookSecret` (stored as `webhookSecretEnc`). See `docs/GENERIC_CONNECTOR.md`.

## 2. Rotate credentials and master key

### Rotate site credentials (WooCommerce / WordPress)

1. Create new keys/passwords in the target site (do not delete the old ones until rotation succeeds).
2. UI: **Sites → Edit →** enter new values in the credential password fields (blank = keep existing, "Remove" sends `null`) → Save → **Test connection**.
3. Verify a read: `npm run site:test -- <siteId> [productId]` returns `ok: true`. Then revoke the old keys/passwords in WP Admin.
4. For GENERIC webhook secret rotation, set both `webhookUrl` and the new `webhookSecret` in the same edit; HMAC consumers must switch at the same time.

### Rotate `MASTER_KEY` (re-encrypt all stored secrets)

`MASTER_KEY` encrypts `Site.encryptedCredentials` and `Site.webhookSecretEnc`. Rotation uses `apps/api/src/services/masterKeyRotation.ts` via `apps/api/scripts/rotate-master-key.ts`, which decrypts with the current key, re-encrypts with the new key, and verifies every row inside a single transaction. **It never prints key material or decrypted values.**

1. Take a backup first (section 10).
2. Generate a new 32-byte key: `node -e 'console.log(require("crypto").randomBytes(32).toString("base64"))'` — store it in your secret manager, never in a file or commit.
3. Dry run (validates decryption and new ciphertext construction, writes nothing):
   ```
   cd apps/api && MASTER_KEY=<old> NEW_MASTER_KEY=<new> npm run rotate:master-key -- --dry-run
   ```
   *(from repo root: `MASTER_KEY=<old> NEW_MASTER_KEY=<new> npm run rotate:master-key -- --dry-run`)*
4. Apply:
   ```
   MASTER_KEY=<old> NEW_MASTER_KEY=<new> npm run rotate:master-key
   ```
   Expect counts of scanned sites, re-encrypted credentials and webhook secrets, and zero errors. The script exits non-zero and rolls back all rows on any mismatch.
5. Update `MASTER_KEY` in the runtime environment of **both API and worker** to the new key, unset `NEW_MASTER_KEY`, then restart API + worker and run `npm run site:test -- <siteId> [productId]`.
6. Only after successful reads, revoke the old key from your secret manager. Keep one recent DB backup until the next successful backup.

## 3. Import items

### CSV (`import:csv`, or UI: Items → Import → CSV)

`npm run import:csv -- <siteId> <file.csv> [--url-col <name|index>] [--links-col <name|index|range>]... [--header|--no-header]`

- Header is on by default; the first column may be `id`, `url`, `slug`, or `product_url`. Use `--url-col` to name the column holding external IDs / URLs explicitly.
- One or more `--links-col` columns hold internal link URLs/IDs (separated by `|`, `;` or newlines); they are stored as `ItemLinkTarget` rows (`PENDING`) and resolved read-only via `--links` resolution. Extra columns are preserved in `Item.sourceMeta`.
- Parser supports LF/CRLF, BOM, quoted commas, multi-line quoted cells and missing trailing newline; the header is never imported as a data row. Re-running is idempotent (duplicate rows are skipped).
- Example: `npm run import:csv -- <siteId> apps/api/scripts/out/test-items.csv --url-col id --links-col links`

### Listing (`import:all`)

`npm run import:all -- <siteId> [--status publish] [--limit N] [--resume]`

Server-side cursor pagination (page size 100), never loads the full catalog. `--limit` caps total items processed; `--resume` continues from `ImportRun.cursor`. Cancelling keeps the cursor so the next run continues.

### GENERIC (`POST /api/sites/:id/import/generic`)

CSV/JSON upload with explicit column mapping in the UI (Items → Import → Generic mapping) or API; reuses the same import + link target pipeline and stores unmatched columns in `sourceMeta`. See `docs/API.md` and `docs/GENERIC_CONNECTOR.md`.

### Snapshots

`npm run snapshot:fetch -- --site <siteId> --limit N` (or `--item <itemId>`) fetches originals for items **without** an original snapshot, applying `NOT EXISTS` before `LIMIT`; safe to re-run (no duplicate originals).

## 4. Batches: 10 → 100 → 1,000

Create a batch via UI (**Batches → New batch**) or `POST /api/batches` with `{ siteId, step: "FETCH"|"GENERATE"|"PUBLISH", maxItems, dryRun?, costCapUsd? }`. Start with a **dry run** to inspect eligibility and cost estimate/projection.

| Size | Step order | What to check before scaling up |
|---|---|---|
| **10** | FETCH → GENERATE (review each) → PUBLISH (manual first, then batch) | 10 original snapshots (1 per item), 10 valid `GeneratedContent` rows, no validator hard errors, approved content quality, no link/QA hallucinations, publish dry run diff, live page + WP Admin re-read verification, no 401/403/429, rate/concurrency counters, actual cost per item vs projection, cache delay behavior |
| **100** | FETCH → GENERATE → review sample (≥10) → approve → PUBLISH | Error/skip rate <1% (circuit breaker not tripped), no duplicate `<siteId>:<step>:<itemId>` jobs, `GET /api/batches/:id` progress/ETA sane, worker heartbeats active, cost under cap, public-page spot checks (5–10 items), GSC indexing/coverage spot check |
| **1,000** | Same steps, `maxItems: 1000` | Cost cap and rate limit headroom (site `rateLimitPerMin`, `concurrency`), Redis memory, DB size and snapshot JSON sizes, circuit breaker thresholds in `/api/settings`, pause/cancel responsiveness, batch item failure reasons, sample review after completion |
| **All** | Only after 1,000 is clean | Repeat the 1,000 checklist per site; avoid running multiple huge PUBLISH batches simultaneously |

Between sizes, review a random sample of **published pages** (title/meta/body/alt), check **PublishingLog** entries (`verified: true`), and check `GET /api/queues/status` for `hasActiveWorker: true`.

## 5. Pause, resume, cancel, retry, rollback a batch

- `POST /api/batches/:id/pause` — jobs already running finish; further jobs are delayed until resumed.
- `POST /api/batches/:id/resume` — continues a `PAUSED` batch.
- `POST /api/batches/:id/cancel` — removes queued jobs and marks remaining `QUEUED` BatchItems `SKIPPED: cancelled`; running jobs finish.
- `POST /api/batches/:id/retry-failed` — re-enqueues only `FAILED` BatchItems (refused while `RUNNING`/`QUEUED`).
- Single-item undo: `POST /api/items/:id/rollback` restores original snapshot values and verifies by re-reading; double rollback is a no-op.
- **There is no bulk forced rollback/force publish**: publish conflicts are `SKIPPED` with a diff reason; the batch never forces an overwrite. To undo a published batch, roll back affected items individually (or via the UI review/publishing pages) after reviewing their logs.

## 6. Circuit-breaker stops and cost caps

- Circuit breaker (`apps/api/src/queue/worker.ts`): stops a batch with `STOPPED_BY_GUARD` after `circuitBreakerConsecutive` consecutive failures or failure rate > `circuitBreakerRatePct` once ≥ `circuitBreakerMinSamples` items are processed. Repeated 401/403 or 429-after-retries also pauses **all** queues for that site (`Site.status = ERROR`). Inspect `GET /api/batches/:id` `stopReason` and `GET /api/items?status=FAILED` `lastError` before resuming.
- Cost caps: `generateCostCapUsd` in `GET/PATCH /api/settings` (admin-only) and per-batch `costCapUsd`. `POST /api/batches` GENERATE dry runs include the statistical `projection` (low/expected/high, assumptions, `mockWarning` when mock, `insufficient_data` with `<5` samples). Up-front cap guard and mid-run spend check keep using the conservative estimator; exceeding the cap marks the batch `STOPPED_BY_GUARD`.
- Tune `fetchMaxItemsPerBatch`, `generateMaxItemsPerBatch`, `publishMaxItemsPerBatch`, `circuitBreaker*` via `PATCH /api/settings` (admin only). Never raise caps to mask repeated failures.

## 7. Cache delays as a warning

LiteSpeed / page caches can make the public HTML page lag behind the API write even when the connector re-read verified successfully. `publishItem` treats public-page mismatch as a **warning**, not a failure, while a connector re-read mismatch aborts and auto-restores. When checking a publish, wait for cache TTL, hard-refresh or bypass cache with a query parameter, and compare against WP Admin and the WooCommerce REST `GET` re-read. Do not force-republish just to beat the cache.

## 8. Common errors

| Error | Meaning | Action |
|---|---|---|
| **401** | Missing/invalid session or target API auth failure | Browser: log in again. Target 401: check WooCommerce consumer key/secret or WP Application Password, rotate credentials (section 2); 3 consecutive 401/403 pause the site queues (`Site.status = ERROR`) — fix credentials, then set site status back to `ACTIVE` and retry failed batch items. |
| **403** | Missing `X-Requested-With: ssa` / non-admin PATCH / target permission | API clients must send `X-Requested-With: ssa` on POST/PUT/PATCH/DELETE; admin-only settings require an admin session; target 403 means key lacks Read/Write or Application Password permissions. |
| **429** | Target rate limit (or login rate limit 5/15min) | Lower `rateLimitPerMin` and `concurrency` for the site; `RateLimitError.retryAfterMs` delays jobs automatically; repeated 429 pauses the site. Wait 15 min for login throttling. |
| **Timeouts / network errors** | Slow WooCommerce responses (live GETs of ~1–15 s observed) | `BaseConnector` retries with exponential backoff; keep `LLM_TIMEOUT_MS` and connector timeouts sane; check target server load; do not raise concurrency to compensate. |
| **Pending migrations** | `503 degraded` with `checks.migrations.status: "pending"` or startup error | Run `npx prisma migrate deploy`, then restart API/worker. |
| **No worker running** | `GET /api/queues/status` `hasActiveWorker: false` | Start `npm run start:worker` with the same `REDIS_URL` and `QUEUE_PREFIX` as the API. |
| **Conflict 409 on publish** | Live content changed since original snapshot | Inspect the returned field diff and live page; never force blindly; resolve manually or roll back. |
| **Cost cap stop** | `STOPPED_BY_GUARD: Cost cap exceeded` | Review `GET /api/batches/:id/projection` / dry run, inspect generated content quality, raise cap deliberately if justified. |

## 9. Google Search Console checks after the first batch

After the first successful publish batch (and again after each scale step), in GSC for the target property:

1. **URL Inspection** on 5–10 published URLs → check "Indexing allowed?", canonical, and "Crawled – currently indexed" / "Discovered – currently not indexed"; request indexing for a few samples.
2. **Page indexing → Excluded / Errors** → watch for "Duplicate without user-selected canonical", "Soft 404", "Blocked by robots.txt", or structured-data errors introduced by edited descriptions.
3. **Performance → Search results** (Queries, Pages, CTR, average position) → compare 3–7 days before vs after; look for unexpected title/meta regressions, not just impressions.
4. **Sitemaps** → verify WooCommerce/Rank Math sitemap still lists the updated products and no URL was accidentally changed (the app never touches slug, price, stock, SKU, images or categories).

## 10. Backups and restore

- Backup: `npm run backup:db` (root) → `scripts/backup-db.sh` uses `pg_dump` into a timestamped folder under gitignored `backups/`.
- Restore to a **test** database: `npm run restore:db -- backups/<timestamp>/<dump>` → `scripts/restore-db.sh` uses `pg_restore` and only permits databases whose name ends in `_test` unless `--i-know-this-is-production` is explicitly passed.
- **Never** restore over a production DB without an explicit decision, a fresh backup, and downtime coordination.
- If `pg_dump`/`pg_restore` are not installed on the host, the backup/restore cycle test prints a clear `SKIP`; install the PostgreSQL client tools on the host before relying on backups in production.
- Before any master key rotation or major upgrade: take a backup, verify its file size and timestamp, and confirm restore into a `_test` DB.

## 11. Verification and safety scripts

```
cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm test
cd apps/api && TEST_DATABASE_URL=postgresql://siteseo:siteseo@localhost:5434/siteseo_test npm run test:load
cd apps/web && npm test
npm run secret:scan           # fails on ck_/cs_ + 20+ hex, private keys, JWT-like tokens outside .env*
npm audit                     # reported in docs/SAFETY_AUDIT.md, no auto-upgrade
```
