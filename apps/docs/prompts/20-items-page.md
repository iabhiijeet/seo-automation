# Prompt #20: Items page

1. Table using GET /api/items (siteId required): image thumbnail, title, external id, slug, content type, status badge, last processed. Search (debounced), status multi-filter, sort, server-side pagination, all state kept in URL query params so links are shareable.
2. Row selection on the current page plus a visible "select all N matching the filter" option that stores the filter (not the ids). Bulk actions in this task apply only to the current page selection and call single-item endpoints sequentially with a progress indicator, a cancel button and a per-item result list; a hard cap of 25 items per bulk action in the UI (bulk at scale arrives with the queue prompt). Actions: Fetch snapshot, Generate (use the existing generation endpoint; if there is only a CLI, add a thin POST /api/items/:id/generate route calling the existing generation service, tests included; it must refuse when the item status is APPROVED, PUBLISHING or PUBLISHED).
3. Import dialog with three tabs: CSV (url/slug/id columns, shows the returned summary: imported, duplicates, unresolved with reasons), generic mapping import (uses the existing generic import route), and a note that Google Sheets arrives later. Files above the API limit show the API's message pointing to the CLI.
4. Item detail drawer: summary, latest snapshot info, latest generated content status, link targets list (GET /api/items/:id/links) with their status and reason, and a button to open the review screen.
5. Tests: URL-state round trip, selection logic including "select all matching", the 25-item cap, sequential bulk runner with cancel, import summary rendering.

FINISH — update docs/BATCH_REPORT.md and commit "Prompt #20: items page".
