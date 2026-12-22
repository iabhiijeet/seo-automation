# Prompt #16: Approve, publish, verify, rollback

Goal: human approval by default — generated content moves NEEDS_REVIEW → APPROVED → published (with verification) and can be rolled back. Nothing is published to a live site unless ALLOW_LIVE_PUBLISH=true and the connector is non-fake. Reconstructed from PROGRESS.md (commit 95537d5).

1. Approve/reject/edit:
   - POST /api/content/:id/approve with { acknowledge: true } when the validator flagged risky claims. Hard validation errors block approval.
   - POST /api/content/:id/reject — returns to NEEDS_REVIEW with a reason.
   - Editing approved content creates a new version; only the latest approved version is publishable.
2. Publish:
   - POST /api/items/:id/publish { contentId, dryRun?, force? }.
   - Refuses unless content status is APPROVED and content.version matches the approved content version.
   - Refuses when ALLOW_LIVE_PUBLISH is false and the connector is not fake (throws, never falls back to fake).
   - Conflict: if live content changed since the snapshot → 409 with diffAgainstLive; never auto-overwrite. force=true proceeds with full understanding.
   - dryRun=true returns wouldSend + diffAgainstLive without writing.
   - Idempotent: same contentId+version publishes once; repeat is a no-op / already-published.
   - imageAlt writes gated on Site.allowImageAltWrite.
   - After publishing: verify by re-reading live content; if it differs from what was sent, auto-restore from snapshot and mark failed.
3. Rollback:
   - POST /api/items/:id/rollback restores the snapshot values and verifies. Double rollback is a no-op.
   - PublishingLog + AuditLog record every action.
4. Site.allowImageAltWrite flag (per-site, default false).
5. Tests: 13 tests (2 skipped gated on LIVE_WOO_TEST / LLM_LIVE_TEST). FakeConnector only; no live site writes. ALLOW_LIVE_PUBLISH never set to true in committed files or test env.

## Definition of done

1. `cd apps/api && npm run typecheck` passes (exit 0)
2. `cd apps/api && TEST_DATABASE_URL=.../siteseo_test npm test` passes (existing + new tests)
3. No live site write occurs with ALLOW_LIVE_PUBLISH unset/false and a non-fake connector
4. Commit as "Prompt #16: Approve, publish, verify, rollback"
