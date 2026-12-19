# Prompt #12 — Import and snapshots

**Status:** DONE

> **Reconstructed summary** (from `src/services/import.ts`, `src/services/snapshot.ts`, `src/routes/import.ts`, CLI scripts, CHANGELOG).

Added `ImportService` (`upsertItemRef`, `importFromListing` with cursor pagination/limit/cancel-resume, `importFromRows`, `countByStatus`, `scrubRaw`, `MAX_RAW_SIZE`), `SnapshotService` (`fetchAndSnapshot`, original snapshot preservation, secret scrubbing, oversized raw truncation marker, never-truncated normalized JSON), item/import routes (`GET/POST /api/items`, `GET/POST /api/items/:id`, snapshot/fetch, listing import, import runs, counts), `ImportRun` model + enums + Snapshot index migration, CLI scripts (`import-all`, `import-csv`, `site-counts`, `snapshot-fetch`), FakeConnector extensions, and tests. Tested only with `FakeConnector`; live verification is pending Prompt #10.
