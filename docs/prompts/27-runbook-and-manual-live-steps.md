# Prompt #27 — Hardening: RUNBOOK, manual live steps and master key rotation

1. `docs/RUNBOOK.md`: connect site, rotate credentials and master key (incl. re-encryption; implement `scripts/rotate-master-key.ts` with dry run and tests, never printing secrets), import (CSV/listing/generic), batches of 10/100/1,000 (what to check between sizes), pause/cancel, rollback a batch, circuit-breaker stops, cost caps, cache delays as warning, common errors (401/403/429/timeouts/pending migrations), GSC checks after first batch, backups.
2. `docs/MANUAL_LIVE_STEPS.md`: numbered checklist in exact order with commands/clicks, expected result, failure action:
   1. fresh WordPress Application Password + test users/me;
   2. re-run Prompt #6 alt-text test on low-traffic product;
   3. import `test-items.csv` and `test-links.csv` explaining layout and `--url-col`/`--links-col`;
   4. live generation on 3 products (food, treat, medicine) with real model and spending-limited key;
   5. first live publish by hand: dry run, `ALLOW_LIVE_PUBLISH=true`, publish, check page/WP Admin, rollback, flag back to false;
   6. 10-item fetch batch then 10-item generate batch with cost cap;
   7. when to enable `allowImageAltWrite`;
   8. scaling 50, 200, 1,000, then all with sample review after each.
3. Link both from `docs/HANDOFF.md` and `CLAUDE.md`.
