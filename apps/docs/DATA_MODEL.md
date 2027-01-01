# DATA MODEL

SiteSEO Automator data model implemented in Prisma with PostgreSQL. Every model has `createdAt`/`updatedAt` and uses `cuid` IDs.

## Models

### Workspace
Top-level tenant. Contains Users and Sites.

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| name | String | |
| createdAt | DateTime @default(now()) | |
| updatedAt | DateTime @updatedAt | |

Relations: users (User[]), sites (Site[]), auditLogs (AuditLog[])

### User
Belongs to a Workspace. Can create GeneratedContent, PublishingLog, AuditLog.

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| workspaceId | String | FK to Workspace |
| email | String @unique | |
| passwordHash | String | |
| role | String @default("member") | |
| isActive | Boolean @default(true) | |
| createdAt | DateTime @default(now()) | |
| updatedAt | DateTime @updatedAt | |

Relations: workspace (Workspace), generatedContent (GeneratedContent[]), publishingLogs (PublishingLog[]), auditLogs (AuditLog[])
OnDelete: workspace → Cascade

### Site
Belongs to a Workspace. Represents a connected external website.

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| workspaceId | String | FK to Workspace |
| name | String | |
| baseUrl | String | |
| platform | Platform enum | WOOCOMMERCE, WORDPRESS, SHOPIFY, GENERIC |
| encryptedCredentials | String? | AES-256-GCM encrypted, nullable |
| seoPlugin | SeoPlugin @default(NONE) | RANKMATH, YOAST, NATIVE, NONE |
| rateLimitPerMin | Int @default(30) | |
| concurrency | Int @default(2) | |
| brandVoice | String? | |
| status | SiteStatus @default(ACTIVE) | ACTIVE, PAUSED, ERROR |
| createdAt | DateTime @default(now()) | |
| updatedAt | DateTime @updatedAt | |

Relations: workspace (Workspace), items (Item[]), promptTemplates (PromptTemplate[]), auditLogs (AuditLog[])
Constraints: @@unique([workspaceId, baseUrl]) — one site per base URL per workspace
OnDelete: workspace → Cascade

### Item
Reference to an external record on a Site. One per (siteId, externalId, contentType).

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| siteId | String | FK to Site |
| externalId | String | External system's ID |
| contentType | String | e.g. "product", "post", "page" |
| url | String? | |
| slug | String? | |
| title | String? | |
| imageUrl | String? | |
| status | ItemStatus | PENDING, FETCHING, GENERATING, VALIDATING, AWAITING_APPROVAL, APPROVED, PUBLISHING, PUBLISHED, FAILED |
| lastError | String? | |
| lastProcessedAt | DateTime? | |
| createdAt | DateTime @default(now()) | |
| updatedAt | DateTime @updatedAt | |

Relations: site (Site), snapshots (Snapshot[]), generatedContent (GeneratedContent[]), publishingLogs (PublishingLog[])
Constraints: @@unique([siteId, externalId, contentType]), @@index([siteId, status]), @@index([siteId, slug]), @@index([siteId, updatedAt])
OnDelete: site → Restrict (prevents deleting a Site that has Items)

### Snapshot
Original content captured before overwrite. One per Item version.

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| itemId | String | FK to Item |
| normalized | Json | Normalized content fields |
| raw | Json | Raw API response |
| capturedAt | DateTime @default(now()) | |
| createdAt | DateTime @default(now()) | |
| updatedAt | DateTime @updatedAt | |

Relations: item (Item)
OnDelete: item → Cascade (snapshots deleted when item deleted)
Index: @@index([itemId])
Index: @@index([itemId, capturedAt])

### ImportRun
Records an import execution (listing or CSV) for a Site.

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| siteId | String | FK to Site |
| source | ImportSource | CSV, LISTING |
| status | ImportStatus @default(RUNNING) | RUNNING, COMPLETED, FAILED, CANCELLED |
| cursor | String? | Pagination cursor for resume |
| totals | Json? | Aggregated totals (e.g. per-status counts) |
| startedAt | DateTime @default(now()) | |
| finishedAt | DateTime? | |
| lastError | String? | Error message if status is FAILED |

Relations: site (Site)
OnDelete: site → Cascade

### ContentType
Defines output fields, limits, and rules for a content type.

| Field | Type | Notes |
|-------|------|-------|
| key | String @id | Unique key, e.g. "product_seo" |
| name | String | Human-readable name |
| fields | Json | Output field definitions |
| limits | Json? | Field limits |
| rules | Json? | Validation rules |
| createdAt | DateTime @default(now()) | |
| updatedAt | DateTime @updatedAt | |

Relations: promptTemplates (PromptTemplate[])

### PromptTemplate
SEO prompt template per Site and ContentType.

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| siteId | String? | FK to Site (nullable = global default) |
| contentTypeKey | String | FK to ContentType.key |
| version | Int | Template version |
| body | String | Prompt text |
| active | Boolean @default(false) | Whether this is the active template |
| createdAt | DateTime @default(now()) | |
| updatedAt | DateTime @updatedAt | |

Relations: site (Site?), contentType (ContentType)
Constraints: @@unique([siteId, contentTypeKey, version])
OnDelete: site → Cascade, contentType → Cascade

### GeneratedContent
LLM-generated SEO content awaiting review.

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| itemId | String | FK to Item |
| version | Int | Version number |
| fields | Json | Generated field values |
| provider | String | LLM provider name |
| model | String | LLM model name |
| promptVersion | Int | PromptTemplate version used |
| tokensIn | Int? | Input tokens |
| tokensOut | Int? | Output tokens |
| issues | Json? | Validation/cost/debug metadata (see below) |
| status | GeneratedContentStatus | DRAFT, VALID, INVALID, APPROVED, REJECTED, PUBLISHED |
| createdAt | DateTime @default(now()) | |
| updatedAt | DateTime @updatedAt | |

Relations: item (Item), user (User?), publishingLogs (PublishingLog[])
Constraints: @@unique([itemId, version])
OnDelete: item → Cascade, user → SetNull

`issues` JSON (additive, no migration): `inputHash`, `errors[]`, `warnings[]`/`unverified[]` when present, `costEstimate: number | null` (`null` when the model has no price tier; never a fake `$0`). On schema-validation failure after repair (Prompt #30.65): `debugOutput` (secret-scrubbed raw model output, capped at 20 KB) and `validationErrors[]` (field-path messages). Debug output is stored for Review/history debugging and must never be logged or exposed in public responses.

### PublishingLog
Records of publish attempts and results.

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| itemId | String | FK to Item |
| generatedContentId | String? | FK to GeneratedContent |
| action | String | e.g. "publish", "unpublish", "update" |
| requestSummary | Json? | Sanitized request summary |
| responseStatus | Int? | HTTP status from target site |
| error | String? | Error message if failed |
| verified | Boolean @default(false) | Whether publish was verified |
| createdAt | DateTime @default(now()) | |

Relations: item (Item), generatedContent (GeneratedContent?), user (User?)
OnDelete: item → Cascade, generatedContent → SetNull, user → SetNull

### AuditLog
Immutable audit trail.

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| workspaceId | String? | FK to Workspace |
| userId | String? | FK to User |
| action | String | e.g. "site.create", "item.publish" |
| entityType | String | e.g. "Site", "Item" |
| entityId | String | ID of affected entity |
| details | Json? | Additional details |
| createdAt | DateTime @default(now()) | |

Relations: workspace (Workspace?), user (User?), site (Site?)
OnDelete: workspace → SetNull, user → SetNull, site → SetNull

### Batch
A bulk operation over a set of items for one step (Prompt #23).

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| siteId | String | FK to Site |
| step | BatchStep | FETCH, GENERATE, PUBLISH |
| status | BatchStatus @default(QUEUED) | QUEUED, RUNNING, PAUSED, COMPLETED, CANCELLED, FAILED, STOPPED_BY_GUARD |
| requestedBy | String? | user id (nullable) |
| totals | Json | {requested, succeeded, failed, skipped} |
| filter | Json? | original filter, when ids resolved server-side |
| maxItems | Int | effective cap |
| costEstimate | Decimal? | GENERATE only |
| costCap | Decimal? | GENERATE only |
| stopReason | String? | safe text (guard/cancel reason) |
| createdAt / startedAt / finishedAt | DateTime | |

Relations: site (Site), items (BatchItem[])
Indexes: `@@index([siteId, createdAt])`, `@@index([status, createdAt])`
OnDelete: site → Cascade

### BatchItem
One item's outcome in a batch.

| Field | Type | Notes |
|-------|------|-------|
| id | String @id @default(cuid()) | |
| batchId | String | FK to Batch |
| itemId | String | FK to Item |
| status | BatchItemStatus @default(QUEUED) | QUEUED, RUNNING, DONE, FAILED, SKIPPED |
| error | String? | safe, truncated error text (no secrets) |
| attempts | Int @default(0) | |
| updatedAt | DateTime @updatedAt | |

Constraints: `@@unique([batchId, itemId])`, `@@index([batchId, status])`
OnDelete: batch → Cascade, item → Cascade

### Settings
Single global row (`id = "global"`) holding guard defaults (Prompt #23/24).

| Field | Type | Default | Notes |
|-------|------|---------|-------|
| fetchMaxItemsPerBatch | Int | 500 | |
| generateMaxItemsPerBatch | Int | 200 | |
| publishMaxItemsPerBatch | Int | 50 | |
| generateCostCapUsd | Decimal | 5.00 | |
| circuitBreakerConsecutive | Int | 5 | |
| circuitBreakerRatePct | Int | 30 | |
| circuitBreakerMinSamples | Int | 10 | |

## Enums

### BatchStep
FETCH, GENERATE, PUBLISH

### BatchStatus
QUEUED, RUNNING, PAUSED, COMPLETED, CANCELLED, FAILED, STOPPED_BY_GUARD

### BatchItemStatus
QUEUED, RUNNING, DONE, FAILED, SKIPPED

### Platform
WOOCOMMERCE, WORDPRESS, SHOPIFY, GENERIC

### SeoPlugin
RANKMATH, YOAST, NATIVE, NONE

### SiteStatus
ACTIVE, PAUSED, ERROR

### ItemStatus
PENDING, FETCHING, GENERATING, VALIDATING, AWAITING_APPROVAL, APPROVED, PUBLISHING, PUBLISHED, FAILED

### GeneratedContentStatus
DRAFT, VALID, INVALID, APPROVED, REJECTED, PUBLISHED

### ImportSource
CSV, LISTING

### ImportStatus
RUNNING, COMPLETED, FAILED, CANCELLED

## Item Lifecycle

1. **Import** — Item created from external record via connector (status: PENDING)
2. **Fetch** — Connector fetches current content (status: FETCHING)
3. **Generate** — LLM generates SEO content (status: GENERATING)
4. **Validate** — GeneratedContent validated (status: VALIDATING)
5. **Approve** — Human approves content (status: AWAITING_APPROVAL → APPROVED)
6. **Snapshot** — Original content snapshotted before overwrite
7. **Publish** — Connector publishes content (status: PUBLISHING → PUBLISHED)
8. **Verify** — Re-read live content; abort if changed since snapshot
9. **Log** — PublishingLog and AuditLog entries written

## Design Decisions

- **References, not copies**: Item stores only references (externalId, siteId) — never copies whole catalogs.
- **Snapshots before overwrite**: Snapshot model captures normalized + raw content before any overwrite.
- **onDelete: Restrict** for Site → Item — prevents orphaned Items by blocking Site deletion when Items exist.
- **onDelete: Cascade** for Item → Snapshot/GeneratedContent — child records deleted with parent Item.
- **onDelete: SetNull** for User → GeneratedContent/PublishingLog — preserves history when user is removed.
- **cuid IDs** — URL-safe, sortable, collision-resistant identifiers.
- **Json fields** for flexible content (fields, limits, rules, normalized, raw, details, issues, requestSummary).
- **No new tables for projections (Prompt #25)**: `LlmCall` (latencyMs, inputTokens, outputTokens, success, purpose) and `GeneratedContent` (tokensIn, tokensOut, createdAt/updatedAt, issues.costEstimate) are sampled on demand with bounded `take`; `purpose = ai:generate:item=<itemId>` attributes `LlmCall` rows to a site via `Item.siteId`. Price tiers live in code (`api/src/ai/cost.ts`), not in the DB.

### LlmCall (existing table, Prompt #13 / #30.65 accounting)
Tracks provider calls for usage/cost monitoring. Columns: `id`, `provider`, `model`, `purpose`, `inputTokens`, `outputTokens`, `latencyMs`, `success`, `errorCode?`, `createdAt` (index). Invalid structured output logs a failed call with `errorCode: "json_validation"` and token/latency counts; the single repair attempt logs its own row. `GenerationService` stores aggregated input/output tokens on the final `GeneratedContent` row (including failed-validation rows when calls ran) so token accounting is not lost.
- **@@unique([workspaceId, baseUrl])** on Site — prevents duplicate sites per workspace; returns 409 on conflict.
- **No schema changes in Prompts #25–#28**: cost/time estimates, projections, E2E smoke, load test, security hardening, operator docs/rotation and production deployment all use existing models and `test:`-prefixed isolated Redis keys; production schema changes are applied by the one-shot `migrate` service (`npx prisma migrate deploy`) before api/worker start.

## Processing lists (Prompt #29 migration `20261226120000_sheet_upload_and_batch_plan`)

- `ProcessingList` (`processing_lists`): `workspaceId`, `siteId`, `name`, `sourceFileName`, `status` (`IMPORTING`, `READY`, `FAILED`), `totals` Json (summary), `settings` Json (`linkCleaning`, `linkMax`, `batchSizes`, `catalogFreshnessHours`, plus internal mapping/file path), `createdBy`, `phase`, `cursor`, timestamps.
- `ListEntry` (`list_entries`): `listId`, nullable `itemId`, `rowNumber`, `sourceUrl`, `position`, nullable `batchNumber`, `status` (`OK`, `DUPLICATE`, `UNRESOLVED`), `reason`, `sourceMeta` Json. Unique `(listId, rowNumber)`, index `(listId, batchNumber)` and `(listId, status)`.
- `ListBatch` (`list_batches`): `listId`, `number`, `label`, `size`, `status` (`NOT_STARTED`, `IN_PROGRESS`, `DONE`), `gate` Json. Unique `(listId, number)`.
- `Site.linkCleaningRules` Json nullable holds per-site cleaning overrides; defaults apply when null.

## Guided batch runner (Prompt #30 migration `20261227090000_guided_batch_runner`)
- `Batch` gained nullable `listId` and `listBatchNumber`, with index `(listId, listBatchNumber)`, to link batches to planned list batches.
- `ListBatch.gate` may store `reviewConfirmed`, `reviewedAt`, `reviewedBy` plus the existing gate JSON; confirmation is also recorded in `AuditLog` action `list.batch.reviewed`.
- `ProcessingList.settings` may store `gates` (`pilotReviewPct`, `reviewPct`, `reviewMin`, `failureRatePct`) in addition to earlier settings.
