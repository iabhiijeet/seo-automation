# Prompt #22: Publishing and Failed pages

1. Publishing page with tabs: Approved (waiting), Publishing, Published, Publish failed. Each is a server-paginated table with counts, last log time, verified flag and a link to the review screen; a row expander shows the PublishingLog entries (redacted request summary, response status, warnings). Auto-refresh with TanStack Query refetchInterval (5 s while the tab is visible, off when hidden).
2. Failed page: items in FAILED with the failing step, the safe error message and time. Actions: Retry (add POST /api/items/:id/retry in apps/api: allowed only for FAILED items, resets the status to PENDING, keeps all history, writes an AuditLog entry, with tests) and Open review. Show bulk retry for up to 25 selected items using the sequential runner from #20.
3. Dashboard counts match these tabs (reuse the stats endpoint).
4. Tests: tab filtering, polling pause when hidden, retry flow, the retry route's guard (only FAILED), error and empty states.

FINISH — update docs/BATCH_REPORT.md and commit "Prompt #22: publishing and failed pages".
