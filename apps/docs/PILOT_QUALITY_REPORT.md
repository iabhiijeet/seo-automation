# Pilot quality report (Prompt #30.6)

Date: 2026-12-28 · Site: `fifozone.com` (`cmxu86qrk0004yfe6i5rth1fm`, WooCommerce + Rank Math) · Provider/model: `openai` / `gpt-4o-mini` · `LLM_LIVE_TEST=1` for the pilot process only.

**Outcome: 0 successful generations, 3 items ended `FAILED` with the safe reason (provider JSON did not match `aiGenerationOutputSchema`).** Nothing was approved, edited or published; `ALLOW_LIVE_PUBLISH` was unset throughout, no credentials or API keys were printed or committed, `.env` was not modified, and only read-only site GETs plus local database writes occurred.

## Product selection (printed before generating)

The local dev database has **no `ProcessingList` / `ListBatch` rows**, so there is no literal "imported pilot list (list batch 0)". The 22 imported PENDING items (from the earlier CSV import) are the closest available pilot pool. **None of those 22 items is a MEDICINE or SUPPLEMENT** (tablets, vitamins, calcium or similar), so the closest ingestible nutrition product was chosen and is flagged below.

| Slot | Product name | External ID | Local Item ID | Snapshot |
|---|---|---|---|---|
| FOOD (dry) | Drools Focus Super Premium Puppy Dog Dry Food \| Corn & Wheat Free Formula | `186782` | `cmxu8945v000313y5fo3my58m` | existing original snapshot |
| TREAT | Purepet 100% Vegeterian Biscuit Dog Treats | `186740` | `cmxu8947t000713y591w85fay` | existing original snapshot |
| Closest to MEDICINE / SUPPLEMENT (**none in pool**) | Purepet Chicken & Vegetable Puppy Dog Dry Food | `186717` | `cmxu89485000913y52vr6bpne` | **fetched read-only through the connector** (`npm run snapshot:fetch -- --item ...`, `GET /wp-json/wc/v3/products/186717` → 200, `Authorization: [REDACTED]`), original snapshot `cmy70lkyj0001330suto1hy3g` |

## Hard-cap accounting and run log

Cap: at most 3 successful generations + at most 3 retries in total; stop immediately on provider auth/quota errors.

1. **Pass 1 (config error, 6 calls, 0 spend):** `.env` has `LLM_BASE_URL` ending in `/v1`; `OpenAICompatibleProvider` appends `/v1/chat/completions`, so every call hit `https://api.openai.com/v1/v1/chat/completions` → **404** (verified independently: `/v1/chat/completions` → 401, `/v1/v1/chat/completions` → 404). 1 initial attempt + 3 retries used.
2. **Pass 2 (0 calls):** idempotency cache (`inputHash` in `GeneratedContent.issues`) returned the earlier INVALID rows; no LLM calls.
3. **Pass 3 (1 real call, 0 retries):** with `LLM_BASE_URL=https://api.openai.com` overridden **in the command's process env only** and `force: true`, the real provider responded but failed local JSON schema validation (`Required, Required, Required, Expected string, received array`).
4. **Pass 4 (5 real calls, 3 retries):** normal generation service with a provider retry wrapper bounded to the remaining cap. All responses failed `aiGenerationOutputSchema` validation (`Required, Required, Required`, `Expected string, received array`). Retries reached 3/3; runner stopped automatically.

No 401/403/429 or auth/quota message occurred. **Total: 0 successful generations / 3 successful-generation budget unused, 6 retries used (3 on 404, 3 on real responses), 10 `LlmCall` rows logged, all `success: false`.** No further LLM calls were made.

## Data given to the model

Built by `apps/api/src/ai/inputBuilder.ts` + `buildUserPrompt()` (`apps/api/src/ai/templates.ts`, `AI_PROMPT_VERSION = 1`) from the earliest original snapshot and `getLinkCandidates(itemId, 8)`. `ItemLinkTarget` has **0 rows** in the local DB (no sheet uploaded through Prompt #29), so `linkCandidates` was **empty** for all three products: `Internal links (use ONLY these exact URLs; skip irrelevant ones and say why in QA): - (none supplied)`. Site config: store name `fifozone.com`, no brand voice/language/tone/currency overrides.

### 1. FOOD — `186782` / `cmxu8945v000313y5fo3my58m`

- **Name:** Drools Focus Super Premium Puppy Dog Dry Food | Corn & Wheat Free Formula
- **Brand:** *(absent in snapshot)*
- **Categories:** Dog Food, Dog Food, DOGS, FOOD, Puppy Food
- **Attributes:** Size: 12kg+1kg(Free Inside), 8kg, 4kg, 3kg, 1.2kg, 13kg+150g(Fresh Food Free)
- **Link candidates with anchor text:** none (0 RESOLVED `ItemLinkTarget` rows)
- **Other input given:** existing SEO title `"Drools Focus Puppy Food | Super Premium Dry Dog Food India"`, description `"Buy Drools Focus Super Premium Puppy Dry Dog Food at Fifozone. Made with over 40% real chicken, it has no wheat, corn or soya. Shop puppy food online in India."`, focus keyword `"Drools Focus Puppy Food | Super Premium Dry Dog Food"`; low-trust existing description (5,629 chars after noise stripping, used as weak prior); main image ref `186783` (alt set to product name); 10 image refs total.

### 2. TREAT — `186740` / `cmxu8947t000713y591w85fay`

- **Name:** Purepet 100% Vegeterian Biscuit Dog Treats
- **Brand:** *(absent in snapshot)*
- **Categories:** Biscuits &amp; Cookies, Dog Treats &amp; Chews, DOGS
- **Attributes:** Size: 6x905g, 3x905g, 905g, 800g
- **Link candidates with anchor text:** none (0 RESOLVED `ItemLinkTarget` rows)
- **Other input given:** existing SEO title `"Purepet 100% Vegetarian Biscuit Dog Treats Online | FifoZone"`, description `"Shop Purepet 100% Vegetarian Biscuit Dog Treats at FifoZone. Find vegetarian dog biscuits for rewarding your pet and order these tasty treats online today."`, focus keyword empty; low-trust existing description (2,640 chars after stripping); main image ref `186741` (alt empty); 8 image refs total.

### 3. Closest to MEDICINE / SUPPLEMENT — `186717` / `cmxu89485000913y52vr6bpne`

- **Name:** Purepet Chicken & Vegetable Puppy Dog Dry Food *(puppy nutrition food; not a tablet, vitamin, calcium or supplement)*
- **Brand:** *(absent in snapshot)*
- **Categories:** Dog Food, Dog Food, DOGS, FOOD, Puppy Food
- **Attributes:** Size: 10kg, 9kg, 3kg+3kg(Free), 2.8kg, 1.1kg+1.1kg(Free), 1kg
- **Link candidates with anchor text:** none (0 RESOLVED `ItemLinkTarget` rows)
- **Other input given:** existing SEO title `"Purepet Chicken &amp; Vegetable Puppy Dog Food – Buy Online"`, description `"Shop Purepet Chicken &amp; Vegetable Puppy Dog Food at Fifozone. Complete and balanced puppy food with chicken, vegetables, vitamins, minerals and antioxidants"`, focus keyword empty; low-trust existing description (800 chars after stripping); main image ref `186718` (alt empty); 10 image refs total.

## Per-product results, validator results and automated checklist

Because no response passed `aiGenerationOutputSchema` (`apps/api/src/shared/ai.ts`), **there is no full generated output** (SEO title, meta description, description HTML, short description, alt text, FAQs, QA report) to display for any product. `apps/api/src/ai/validators.ts` was never reached. All three items were set to `FAILED` with `lastError` recording the safe reason; `GeneratedContent` rows are `INVALID` with empty `fields` and `tokensIn/tokensOut: null`.

| Automated check | FOOD `186782` | TREAT `186740` | Closest to medicine `186717` |
|---|---|---|---|
| SEO title <= 60 chars | N/A — no output | N/A — no output | N/A — no output |
| Meta description <= 155 chars | N/A — no output | N/A — no output | N/A — no output |
| Exactly one primary keyword in title | N/A — no output | N/A — no output | N/A — no output |
| No `<h1>` | N/A — no output | N/A — no output | N/A — no output |
| Every `href` in candidate list | PASS vacuously: 0 candidates supplied, 0 hrefs produced | PASS vacuously: 0 candidates supplied, 0 hrefs produced | PASS vacuously: 0 candidates supplied, 0 hrefs produced |
| Links used vs excluded, with model's reasons | None given / none excluded (0 candidates; no QA report produced) | None given / none excluded (0 candidates; no QA report produced) | None given / none excluded (0 candidates; no QA report produced) |
| Numbers or units in output absent from input | None to inspect (no output) | None to inspect (no output) | None to inspect (no output) |
| Risky-claim hits | None to inspect (no output) | None to inspect (no output) | None to inspect (no output) |
| Medicine flagged for human review | N/A — not a medicine | N/A — not a treat-medicine | **N/A — no medicine/supplement in the pool**; no `needsHumanReview` flags produced because generation failed |
| Final item status | `FAILED` | `FAILED` | `FAILED` |
| Safe failure reason (`lastError`) | `Retry cap reached (3) after: JSON validation failed: Required, Required, Required` | `Retry cap reached (3) after: JSON validation failed: Required, Required, Required, Expected string, received array, Required` | `Retry cap reached (3) after: JSON validation failed: Required, Required, Required, Required` |
| Validator errors / warnings / `needsHumanReview` | Not run (schema parse failed before `validateGeneration`) | Not run | Not run |
| Token usage (logged) | 0 in / 0 out (all failure rows) | 0 in / 0 out | 0 in / 0 out |
| Real latency | 404: 805 ms; real responses: 10,874 / 12,301 / 12,427 / 12,862 / 11,035 ms | 404: 344 ms; real response: 9,591 ms | 404: 354 ms; real response: 6,635 ms |

## For the human reviewer

Since no content was generated, these are the questions to apply to the first three **successful** outputs once the schema contract is fixed:

1. Invented facts? (ingredients, specifications, benefits, certifications, dosage, medical claims not present in the snapshot)
2. Natural link placement? (with a real RESOLVED link list uploaded, descriptive anchors, no forced/excluded-link stuffing)
3. Repetitive phrasing?
4. Right tone for Indian pet owners?
5. Useful FAQs?

## Real cost and projection for remaining items

- **Cost per product from local records:** `$0.000000` each — `GeneratedContent.issues.costEstimate = 0`, `tokensIn/Out = null`, and all `LlmCall` failure rows logged `0/0` tokens (the OpenAI-compatible provider throws on schema validation before returning `usage`). **The provider may still bill input/output tokens for the 7 real responses that returned JSON**, so actual OpenAI spend cannot be derived from the local DB; check the provider usage dashboard for the exact amount. The 3 `/v1/v1` 404 calls were rejected before model execution and incurred no generation cost.
- **Estimates service (`getProjection` / `getGenerationStats` for `cmxu86qrk0004yfe6i5rth1fm`):** `status: insufficient_data`, `samplesUsed: 0`, `samplesNeeded: 5`, `remainingItems: 19` (PENDING), `isMock: false`, `estimate: null`, message: `"insufficient data: at least 5 generation samples are needed for openai/gpt-4o-mini; 5 more needed."` Site limits: concurrency 2, rateLimitPerMin 30. Price tier in `api/src/ai/cost.ts`: $0.00015/1K input, $0.0006/1K output.
- **Projection caution:** even if three samples had succeeded, **three samples are far too few** for a reliable cost/time projection (the service requires at least 5, and category/link-count variance across 70,000+ products is large). Do not extrapolate a full-catalog budget from this pilot.

## Open problems / blockers for the next pilot run

1. **Prompt/schema contract gap (root cause of 0 successes):** `apps/api/src/ai/templates.ts` says "Output must be valid JSON matching the provided schema only", but neither the system/user prompt nor `apps/api/src/services/llm/providers/openai-compatible.ts` sends the schema or `response_format` to the model; the provider only validates the returned JSON locally against `aiGenerationOutputSchema`. `gpt-4o-mini` repeatedly returned missing/misnamed fields and an array where a string was expected. The resilience wrapper's JSON "repair retry" is also unreachable on this path because `OpenAICompatibleProvider` throws `LLMError` before returning the text. Fixing this belongs to the generation-layer prompt (Prompt #13/#14) scope, not this read-only pilot run.
2. **`LLM_BASE_URL` misconfiguration in local `.env`:** it ends in `/v1` while `OpenAICompatibleProvider` appends `/v1/chat/completions`. Either remove `/v1` from `LLM_BASE_URL` in `.env` (manual, by you) or fix the provider's URL joining code in a later prompt.
3. **No `ProcessingList` / `ListBatch` and 0 `ItemLinkTarget` rows locally:** upload the pilot sheet through Prompt #29's dialog to get `list batch 0` and RESOLVED link candidates; until then link allowlist checks are vacuous.
4. **No medicine/supplement in the imported pool**; a category-representative item must be imported before that part of the pilot can be evaluated.

No code or `.env` changes were made; only docs were committed for this prompt. The live local DB now holds the three `FAILED` items and their `INVALID` `GeneratedContent`/`LlmCall` audit rows (no approvals, no edits, no publishes).
