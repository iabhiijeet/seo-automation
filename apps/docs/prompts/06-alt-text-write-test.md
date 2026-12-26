# Prompt #6 — Alt-text write test

**Status:** DONE

> **Reconstructed summary** (from `scripts/05-test-alt-text.ts`, CHANGELOG, FINDINGS, and `scripts/out/`).

Added `apps/api/scripts/05-test-alt-text.ts`: reads media attachment via `wp/v2/media/{id}`, writes `alt_text` via application password, verifies, and restores the original. Evidence of a passing run: `docs/FINDINGS.md` (Verified: media GET 200, `alt_text` write 200, restore PASS, `description` side-effect noted), `scripts/out/media-backup-186783-2026-12-18T13-05-39-532Z.json` (backup captured before write), and `scripts/out/backup-186782-2026-12-18T11-54-42-993Z.json`. No script was re-run during Prompt #13.5.
