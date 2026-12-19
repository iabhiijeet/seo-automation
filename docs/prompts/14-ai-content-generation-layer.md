# Prompt #14: AI content generation layer

## Goal

Given a product (from the stored snapshot) plus optional internal-link URLs, generate: SEO title, meta description, primary/secondary keywords, product description HTML, short description HTML, main image alt text, FAQs, and a short QA report. The layer must be generic (not FifoZone-specific) and provider-modular. Generation results are saved as drafts in the local DB for human review (status NEEDS_REVIEW). Do NOT write anything to the live site.

## Constraints / rules

- Provider abstraction already exists (Prompt #13): LLMProvider interface with `generate({ system, prompt, jsonSchema, ... })` returning `{ text, parsed, usage, model, latencyMs, provider }`, plus withResilience (retries on 429/5xx, timeout, concurrency, JSON schema repair retry, LlmCall logging). Build the generation layer on top of it; do not rebuild providers.
- `generateStructured`-style input: system + user + schema + maxTokens + temperature.
- Input builder: build LLM input ONLY from stored product snapshot (name, brand, categories, attributes, variants, existing description, existing SEO fields), site-level config (language, tone, currency, store name), and supplied internal-link list (url + title if known). Strip HTML noise, nav/footers, prices and offers. Missing fields passed as absent; never let the model fill gaps.
- Prompt templates: versioned files. Base system prompt = senior e-commerce SEO strategist + AEO/GEO optimizer, people-first, never invent claims; category-aware structure (model classifies category then selects relevant sections); rules (primary keyword natural, no stuffing, H2/H3 only, question-style headings, FAQs from real intent, descriptive anchor text, no "click here"); internal links = use ONLY supplied URLs, skip irrelevant and say why in QA report.
- Output schema (zod, shared): seoTitle(max60), metaDescription(max155), primaryKeyword, secondaryKeywords[], longTailQueries[], descriptionHtml, shortDescriptionHtml, imageAlt, faqs[{question,answer}], qa{category, searchIntent, sourcesUsed[], linksUsed[], linksExcluded[{url,reason}], unverified[], needsHumanReview[]}.
- Reject and retry once with validation error fed back if schema fails; after that mark FAILED with reason.
- Validators (deterministic, no LLM): title/meta length limits; exactly one primary keyword in title; HTML allowlist sanitizer (p,h2,h3,ul,ol,li,table,thead,tbody,tr,th,td,strong,em,a,br; no h1/scripts/inline styles); every <a href> must be in supplied link list; flag risky claims ("cures","treats","guaranteed","100% safe", dosages/certifications not in input); numbers check (ingredient/%/size must exist in input else qa.unverified).
- Persistence: Generation model (siteId, itemId, snapshotId, status QUEUED/RUNNING/NEEDS_REVIEW/FAILED, provider, model, promptVersion, inputHash, output JSON, validator results, token usage, cost estimate, timestamps). BullMQ "generate" queue with concurrency + rate-limit per provider. Idempotent: same product+snapshot+promptVersion+inputHash does not generate twice unless forced. Statuses stop at NEEDS_REVIEW.
- CLI: `npm run ai:generate -- <siteId> <productId> [--dry-run]`; `npm run ai:batch -- <siteId> --limit N [--status publish]`; --dry-run prints built prompt and validators without calling LLM.
- Live test gated by LLM_LIVE_TEST=1 (single product, read-only against site, writes to local DB only). Default provider is mock.
- Keep existing 153 tests green; add unit tests (input builder, schema, validators, link allowlist, HTML sanitizer, retry logic w/ mock provider) and integration tests (happy path, schema failure+recovery, hard failure, idempotency).

## Definition of done

1. `cd apps/api && npm run typecheck` passes (exit 0)
2. `cd apps/api && TEST_DATABASE_URL=.../siteseo_test npm test` passes (existing + new tests)
3. `npm run ai:generate -- <siteId> 186782 --dry-run` works
4. One live generation (LLM_LIVE_TEST=1 via mock provider) lands as NEEDS_REVIEW with passing validator report
5. Commit as "Prompt #14: AI content generation layer"
