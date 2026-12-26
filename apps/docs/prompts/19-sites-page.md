# Prompt #19: Sites page

Use existing endpoints (GET, POST, PATCH /api/sites, POST /api/sites/:id/test).
1. Sites list: name, base URL, platform, SEO plugin, status badge, credential status as set or not set badges (never values), item counts by status, and a "Test connection" button showing the capability report (read, write, seo, imageAlt: ok, unverified, failed or skipped, with the detail text).
2. Add and edit form: name, base URL, platform select, SEO plugin select, rate limit per minute, concurrency, brand voice textarea, the allowImageAltWrite switch (only if the backend field exists; show a note that it should stay off until the alt-text write is verified), and credential fields that change per platform (WooCommerce: consumer key, consumer secret, optional WordPress username and application password; GENERIC: webhook URL and webhook secret if the API supports them). Credential inputs are password type, never prefilled; empty on edit means "keep existing"; a "Remove" action sends null for that field. Client-side validation matching the API (https URL, ranges).
3. States: loading, empty, error, success toasts, buttons disabled while requests run, friendly message on a rate-limited test.
4. Tests: form validation, credential fields never show stored values, partial update payloads (empty omitted, remove sends null), capability report rendering.

FINISH — update docs/BATCH_REPORT.md and commit "Prompt #19: sites page".
