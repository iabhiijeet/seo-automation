# Task #26 (REQUIRED): Hardening — E2E smoke, load test, security tests, backup/restore

1. API-level end-to-end smoke with fakes: import CSV (link columns) → fetch snapshot → resolve links → generate (mock) → validators → approve (acknowledge when flagged) → publish dry run → publish → verify → rollback → history.
2. Queue load test with FakeConnector + Mock provider: 2,000 items across 2 sites in one process; assert per-site concurrency/rate limits never exceeded, nothing processed twice, bounded memory, killed/restarted worker finishes batch; under 3 minutes; separate `npm run test:load` script NOT in default test run.
3. Security tests: every Express route enumerated at test time returns 401 without session (except `/health`, `POST /api/auth/login`); every state-changing route rejects missing `X-Requested-With`; admin-only rejects non-admin; cross-workspace id routes return 404; SSRF suite green; canary secrets never in responses/logs for whole smoke flow; helmet headers; cookies httpOnly + SameSite.
4. `npm audit` (report high/critical in `docs/SAFETY_AUDIT.md`, no auto-upgrade) and secret-scan test/script failing on `ck_`/`cs_` + 20+ hex, private keys, JWT-like tokens outside `.env`.
5. `scripts/backup-db.sh` (pg_dump timestamped gitignored folder) and `scripts/restore-db.sh` refusing non-`_test` DB unless `--i-know-this-is-production`; test cycle when pg_dump available, skip with clear message otherwise.
6. Update `docs/SAFETY_AUDIT.md`.
