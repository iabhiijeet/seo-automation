# MANUAL LIVE STEPS — ordered operator checklist

**For the human operator only.** This agent never performs these live steps: no live site writes, no real LLM calls, no external hosts, no `LIVE_WOO_TEST`, `LLM_LIVE_TEST`, or `ALLOW_LIVE_PUBLISH` in committed files. Complete the steps **in exact order**; stop and fix at the first failed expected result. Keep every secret in the runtime environment / secret manager, never in files, logs or commits. See `docs/RUNBOOK.md` for operational background.

---

## 1. Fresh WordPress Application Password + `users/me` test

**Commands / clicks**
1. WP Admin → Users → Profile (or the dedicated automation user) → **Application Passwords** → add a new password named e.g. `siteseo-live-<date>`; copy it once into the runtime secret store.
2. Create or rotate a fresh **WooCommerce REST API key** (Read/Write) for the same user if not already rotated for this run.
3. Test the Application Password directly:
   ```
   curl -s -o /dev/null -w "%{http_code}\n" \
     -u "<wpUsername>:<wpAppPassword>" \
     "https://<site>/wp-json/wp/v2/users/me"
   ```
4. In the app UI (**Sites → Edit**), enter the new credentials and click **Save → Test connection**; also run `cd apps/api && npm run site:test -- <siteId> [productId]`.

**Expected result**
- `curl` prints `200`; `site:test` prints `ok: true`, with `capabilitiesDetail` showing `read: ok`, `seo: ok`, `imageAlt: ok` (because live `users/me` and media GET succeeded) and `write: unverified` (no write done).
- `npm run site:counts -- <siteId>` returns real status counts.

**Failure action**
- `401`: password revoked/typo or user lacks permissions — generate a new Application Password and update the site credentials. `403`: user role/plugin permission issue — grant the role or enable Application Passwords in WP settings. `429`/timeout: wait and retry with lower `rateLimitPerMin`. Do **not** proceed until `users/me` returns 200.

---

## 2. Re-run Prompt #6 alt-text test on a low-traffic product

**Commands / clicks**
1. Pick a **low-traffic product** with an attached media image (record its product ID and media attachment ID to a private note). Take a DB/file backup beforehand per `docs/RUNBOOK.md` §10.
2. From `apps/api` with the live WP/WC env vars loaded in the runtime environment:
   ```
   cd apps/api
   npx tsx scripts/05-test-alt-text.ts <media-id> --confirm
   ```
   *(This is the Prompt #6 script: reads `wp/v2/media/{id}`, writes `alt_text`, verifies, and restores the original. `--confirm` is mandatory.)*
3. Confirm the media backup file written to `apps/api/scripts/out/media-backup-*.json` exists and the script reports restore PASS.

**Expected result**
- Media GET 200, `alt_text` write 200, verification matches, restore PASS. Known side effect: WP may auto-update `description` from alt/title; the app's connector preserves the original description. Public alt may still be stale due to LiteSpeed page cache — treat that as a cache warning, not a write failure.

**Failure action**
- If the script fails before restoring, immediately restore `alt_text` (and `description` if changed) from the timestamped `media-backup-*.json` via WP Admin or `wp/v2/media/{id}`, then re-check `users/me` (step 1) and retry on another low-traffic product. Do **not** enable `allowImageAltWrite` until this step passes cleanly.

---

## 3. Import `test-items.csv` and `test-links.csv`

**Layout**
- `test-items.csv` — one row per product with a header: `id,title[,url]` where `id` is the WooCommerce product ID (or full product URL/slug), `title` is a reference label, and optional extra columns are preserved in `Item.sourceMeta`. Example:
  ```csv
  id,title
  186782,Test product A
  59788,Test product B
  ```
- `test-links.csv` — one row per source product with an `id` column matching `test-items.csv` and a `links` column containing approved internal link URLs/IDs (separated by `|`, `;`, commas or newlines; quoted multi-line cells supported). Example:
  ```csv
  id,links
  186782,"https://<site>/product/target-one|https://<site>/product/target-two"
  59788,https://<site>/product/target-three
  ```
- `--url-col <name|index>` tells the shared CSV planner which column holds the external ID/URL (use when the first column is not `id`/`url`/`slug`/`product_url`). `--links-col <name|index|range>` (repeatable, e.g. `--links-col links` or `--links-col D:`) stores approved link targets as `ItemLinkTarget` rows (`PENDING`) and extra columns in `Item.sourceMeta`; only same-host URLs are kept, duplicates/self-links are dropped, max 50 per item.

**Commands / clicks**
1. Create the two CSVs in `apps/api/scripts/out/` (gitignored) with 3–5 low-traffic test product IDs.
2. Import items, then links (or combine link column into `test-items.csv`):
   ```
   cd apps/api
   npm run import:csv -- <siteId> apps/api/scripts/out/test-items.csv --url-col id
   npm run import:csv -- <siteId> apps/api/scripts/out/test-links.csv --url-col id --links-col links
   ```
3. Resolve links read-only for the imported items (UI: Items → row → Links → Resolve, or `POST /api/items/:id/links/resolve`).

**Expected result**
- Summary shows `imported` = number of rows, `linksStored` > 0, no duplicate rows on a second run; `GET /api/items?siteId=<siteId>` shows `PENDING` items; `GET /api/items/:id/links` shows `RESOLVED` targets with target titles (non-published or not-found targets are `EXCLUDED`/`UNRESOLVED`).

**Failure action**
- Duplicate/header-as-data or "expected 2 rows, got 5": re-check the CSV header and `--url-col`; the shared `csv-parse/sync` parser handles CRLF/BOM/quoted commas. Unresolved links: verify target URL is same-host and published, then re-run resolution (it is idempotent). If `site:test` fails, go back to step 1.

---

## 4. Live generation on 3 products (food, treat, medicine) with real model and spending-limited key

**Commands / clicks**
1. Configure a **spending-limited** API key for the real model in the runtime environment (`LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`, optional `LLM_BASE_URL`, `LLM_TIMEOUT_MS`, `LLM_MAX_RETRIES`, `LLM_MAX_CONCURRENCY`) — set a hard dollar cap at the provider console. `LLM_LIVE_TEST` stays unset for normal app use.
2. Pick 3 imported low-traffic products: one **food**, one **treat**, one **medicine/pet-medicine** (risky-claim category). Ensure each has an original snapshot (`npm run snapshot:fetch -- --item <itemId>` if needed).
3. Dry run first, then generate each:
   ```
   cd apps/api
   npm run ai:generate -- <siteId> <foodProductId> --dry-run
   npm run ai:generate -- <siteId> <foodProductId>
   npm run ai:generate -- <siteId> <treatProductId>
   npm run ai:generate -- <siteId> <medicineProductId>
   ```
   Or use the UI: Review → item → **Generate** (and inspect prompt/validators before approving).

**Expected result**
- Three `GeneratedContent` rows with `status: VALID` (or flagged for human review with warnings), correct title/meta lengths, primary keyword in title, no unverified factual/risky claims (medicine product should trigger careful review), only approved internal links used, `LlmCall` cost well within the provider cap.

**Failure action**
- Hard validation errors (`INVALID`): do **not** approve; inspect `GET /api/content/:id` `issues.errors`, revise prompts/templates or edit the content to create a new version (`PATCH /api/content/:id`). Provider 401/429: check key/quotas and lower concurrency. Unexpected cost: revoke the key immediately and review `LlmCall` rows. Never bypass validators.

---

## 5. First live publish by hand (dry run → publish → check → rollback → flag off)

**Commands / clicks**
1. Approve the 3 reviewed items in the UI (**Review → Approve**, tick acknowledgement when flagged).
2. Dry run the first (food) item — UI **Publish → Dry run** or:
   ```
   POST /api/items/:id/publish  { "contentId": "<approvedContentId>", "dryRun": true }
   ```
3. Inspect `wouldSend` and `diffAgainstLive`. Only if everything is correct, enable live publishing **in the runtime environment only** (never commit):
   ```
   ALLOW_LIVE_PUBLISH=true
   ```
   restart the API so it picks up the env var.
4. Publish that one item: `POST /api/items/:id/publish { "contentId": "<approvedContentId>" }`.
5. Check the public product page (bypass cache / wait for LiteSpeed TTL), then WP Admin → Product → SEO tab (Rank Math) and the WooCommerce REST `GET`. Inspect `GET /api/items/:id/history` and `PublishingLog` (`verified: true`).
6. Roll back: `POST /api/items/:id/rollback {}` and verify the page/SEO fields are restored and `verified: true`.
7. **Immediately set `ALLOW_LIVE_PUBLISH=false` (or unset it) and restart the API.** Verify the UI banner reads "Live publishing is OFF (safe mode)".

**Expected result**
- Dry run sends no write; publish returns 200 with `status: PUBLISHED` and `verified: true`; live page + WP Admin match generated fields after cache delay; rollback restores originals and verifies; safe mode is back ON by the end of this step.

**Failure action**
- Any 409 conflict: stop, inspect the diff, do **not** use `force`; check whether someone edited the live product since the snapshot. Publish error or connector re-read mismatch: the app auto-restores; confirm with `POST /api/items/:id/rollback`, then `ALLOW_LIVE_PUBLISH=false` and investigate `PublishingLog` before retrying. Public page stale but connector re-read verified: wait for cache, do not force-publish.

---

## 6. 10-item fetch batch then 10-item generate batch with cost cap

**Commands / clicks**
1. Start the worker (`cd apps/api && npm run start:worker`) and confirm `GET /api/queues/status` → `hasActiveWorker: true`.
2. Set a conservative `generateCostCapUsd` via **Settings** admin form (or `PATCH /api/settings` with `X-Requested-With: ssa`).
3. Create a **FETCH** batch for 10 items (`POST /api/batches` `{ siteId, step: "FETCH", maxItems: 10 }`, or UI Batches → New batch); watch `GET /api/batches/:id` until `COMPLETED`.
4. Create a **GENERATE** batch for those 10 items with dry run first, then `maxItems: 10` and `costCapUsd` set; watch progress, ETA, per-item results and `projection`.

**Expected result**
- 10 original snapshots (one per item, no duplicates); 10 generated contents with acceptable sample quality; `STOPPED_BY_GUARD` not triggered; spend under the cap; no 401/403/429 or circuit-breaker stop.

**Failure action**
- `STOPPED_BY_GUARD` (cost cap or circuit breaker): inspect `stopReason` and failed items, lower `maxItems`/concurrency or fix content/prompt issues before retrying `POST /api/batches/:id/retry-failed`. Site paused (`Site.status = ERROR`): fix root cause (step 1/8 in RUNBOOK), restore status to `ACTIVE`, then retry. Never raise the cap just to push through bad output.

---

## 7. Decide when to enable `allowImageAltWrite`

**Commands / clicks**
- Leave **Sites → Edit → Allow image ALT write** `OFF` by default.
- Enable it **only after**: (a) step 2 alt-text write + restore PASS on a low-traffic product, (b) step 1 `imageAlt: ok` in the capability report, (c) step 6 generated `imageAlt` values reviewed on ≥10 products for accuracy and no risky claims, and (d) you accept WP's `description` side-effect handling (the connector preserves the original description).
- Toggle `ON` for one site at a time, then publish a single item with alt enabled and verify media alt + description in WP Admin.

**Expected result**
- `imageAlt` updates only on approved content, with original media description preserved, verified by connector re-read; no unexpected side effects.

**Failure action**
- Incorrect alt text or description changed: toggle `OFF`, restore media from snapshot/backup, and review generated alt text before re-enabling. Do not bulk-enable across sites.

---

## 8. Scale 50 → 200 → 1,000 → all, with sample review after each

**Commands / clicks**
For each size, run **FETCH → GENERATE → review sample → approve → PUBLISH (only with `ALLOW_LIVE_PUBLISH=true` during the publish window, then off again)** via `POST /api/batches` (or UI Batches), starting with a dry run each time:

1. `maxItems: 50` → review ≥5 random generated + published items, check `PublishingLog`, error/skip rate, cost vs `projection`.
2. `maxItems: 200` → review ≥10 random items, check GSC URL inspection on 5–10 URLs (`docs/RUNBOOK.md` §9), cache delays, rate/concurrency limits.
3. `maxItems: 1,000` → review ≥20 random items, check GSC indexing/errors, cost cap headroom, Redis/DB load, circuit breaker thresholds.
4. Only when 1,000 is clean, run the remaining products (chunked per site; avoid multiple simultaneous large PUBLISH batches).

**Expected result**
- Error/skip rate stays low (<1%), no duplicate jobs, no `STOPPED_BY_GUARD` surprises, spend within caps, verified publishes, GSC shows no new errors, and sampled pages match approved content.

**Failure action**
- Stop scaling immediately; pause/cancel active batches (`POST /api/batches/:id/pause|cancel`), roll back affected published items if needed, review `GET /api/batches/:id` `stopReason`, `FAILED` items and `PublishingLog`, adjust `rateLimitPerMin`/`concurrency`/caps, and repeat the previous smaller size before continuing. Restore `ALLOW_LIVE_PUBLISH=false` at the end of every publish window.
