# DEPLOYMENT (Prompt #28)

Production deployment of SiteSEO Automator with Docker Compose and Caddy. This document describes how to operate a real server; **no deployment was performed during Prompt #28 verification** — only `docker compose config`, `docker compose build`, local config guards and offline image checks.

## Architecture

```
Internet (80/443 only)
        |
     Caddy  -- automatic HTTPS for {$DOMAIN}, reverse proxy
        |            \
        | /api        \ /
        v              v
   api:4000       web:3000 (Next.js standalone, UI only)
     |    \
     |     +--> redis:6379 (internal, password required, BullMQ queues + limiters)
     v
 postgres:5432 (internal, named volume)

migrate (one-shot): `npx prisma migrate deploy` -> api and worker wait for
service_completed_successfully.
worker (same siteseo-api:prod image, `node dist/worker.js`): BullMQ jobs only.
```

- `api/Dockerfile` and `web/Dockerfile` are multi-stage builds on `node:20-bookworm-slim`, final stage runs as non-root `appuser` (uid 1001), no `.env` or secrets are copied into any layer (enforced by `npm run check:deploy-config`).
- Postgres and Redis publish **no host ports**; only Caddy publishes 80 and 443.
- `COOKIE_SECURE=true` is fixed in compose (HTTPS required); `ALLOW_LIVE_PUBLISH` defaults to `false`.
- Compose sets `json-file` log rotation (`max-size=10m`, `max-file=3`) on every service.
- Named volumes: `postgres_data`, `redis_data`, `caddy_data`, `caddy_config`.

## Server sizing

| Workload | CPU | RAM | Disk | Notes |
|---|---|---|---|---|
| Small / evaluation (≤2,000 items, Mock provider) | 2 vCPU | 4 GB | 30 GB SSD | 2 GB swap; measured worker RSS ~240 MB under the 2,000-item load test (`npm run test:load`) |
| Production (70,000+ catalog, 3 concurrent requests/site, real LLM) | 4 vCPU | 8 GB | 80 GB SSD | Postgres indexes + WAL + 14 daily custom-format dumps dominate disk; 2–4 GB swap |
| Multiple sites / large batches | 8 vCPU | 16 GB | 160 GB+ NVMe | Consider separating Postgres to a managed instance with backups; keep Redis internal |

Keep headroom of at least 30% RAM and 40% disk so backups and `next build` during updates do not exhaust the host. Use a 64-bit Linux host with Docker Engine 24+ and Docker Compose v2.

## Initial setup

1. Point DNS `A`/`AAAA` records for your `DOMAIN` at the server. Caddy obtains and renews TLS certificates automatically via ACME; ports 80 and 443 must be reachable from the internet.
2. Install Docker Engine + Compose plugin and `postgresql-client` on the host if you want host-side inspection tools (backups via `--compose` use `pg_dump` inside the `postgres` container, so host `pg_dump` is optional).
3. Create the environment file from the template and fill in every blank value:

   ```bash
   cd /srv/siteseo   # or your checkout directory
   cp .env.production.example .env
   chmod 600 .env
   ```

   Secret generation (run locally, never commit or print the results):
   - `JWT_SECRET`: `openssl rand -base64 48` (≥32 characters)
   - `MASTER_KEY`: `openssl rand -base64 32` (decodes to exactly 32 bytes for AES-256-GCM)
   - `POSTGRES_PASSWORD` / `REDIS_PASSWORD`: `openssl rand -hex 32` (URL-safe hex; avoid `@ : / # ?`)
   - `ADMIN_PASSWORD`: strong unique password stored in a password manager

   Back up `MASTER_KEY` offline in an encrypted vault: all site API credentials are encrypted with it; losing it makes them unrecoverable. See `docs/RUNBOOK.md` for rotation (`npm run rotate:master-key`).
4. Validate configuration and secrets before starting anything:

   ```bash
   npm run check:deploy-config
   docker compose -f docker-compose.prod.yml config --quiet
   ```

   `docker compose config` prints resolved environment values — run it only in a private shell, never paste its output into tickets or logs.
5. Build and start:

   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   docker compose -f docker-compose.prod.yml ps
   docker compose -f docker-compose.prod.yml logs -f --tail=100
   ```

   `migrate` runs `npx prisma migrate deploy` once; `api` and `worker` wait for `service_completed_successfully`, then `web` and `caddy` come up. On first boot allow a few minutes for Caddy's certificate issuance.
6. Verify: `curl -fsS https://$DOMAIN/health` returns `status: "ok"` with `checks.migrations.ok: true`; log in through `https://$DOMAIN/login`; check `GET /api/queues/status` shows `hasActiveWorker: true`; change the admin password immediately.

## Firewall

Only application ports 80 and 443 are exposed publicly. Postgres (5432), Redis (6379), the API (4000) and Next.js (3000) stay on the internal Docker network and **must never be published** (enforced by `scripts/check-deployment-config.mjs`).

Example with UFW (replace `<ADMIN_IP>` with your fixed management IP):

```bash
ufw default deny incoming
ufw default allow outgoing
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow from <ADMIN_IP> to any port 22 proto tcp
ufw enable
ufw status verbose
```

Optionally open `443/udp` for HTTP/3 (the compose file publishes it). Verify from another host that `5432`, `6379`, `4000` and `3000` are refused. Do not enable Docker's `iptables` bypass to expose internal services.

## Scheduled backups

`scripts/backup-db.sh --compose --i-know-this-is-production` runs `pg_dump` inside the `postgres` container (custom format) and writes `backups/<UTC timestamp>/db.dump` plus `manifest.txt` on the host. `backups/` is gitignored; the explicit `--i-know-this-is-production` flag is required because the production stack is not a `_test` database.

Cron example (daily 03:00 UTC, 14-day retention, off-server copy):

```cron
0 3 * * * cd /srv/siteseo && bash scripts/backup-db.sh --compose --i-know-this-is-production >> /var/log/siteseo-backup.log 2>&1
0 4 * * * find /srv/siteseo/backups -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} +
0 5 * * * rsync -a --delete /srv/siteseo/backups/ offsite-backup-host:siteseo-backups/
```

Also back up `.env` (especially `MASTER_KEY`) and the Caddy `caddy_data` volume (ACME certificates) through your encrypted secrets/certificate backup process; a DB dump alone cannot decrypt site credentials without `MASTER_KEY`.

**Test restores before go-live** (and quarterly afterwards):

1. `bash scripts/restore-db.sh --compose backups/<timestamp>/db.dump --i-know-this-is-production` restores into the production DB (`--clean --if-exists --single-transaction`); take a fresh backup immediately before any restore.
2. Or restore a copy into a separate `_test` database via `scripts/restore-db.sh <dump>` to verify dump integrity without touching production.
3. Confirm row counts (`Site`, `Item`, `GeneratedContent`, `PublishingLog`) and that `GET /health` returns `status: ok`.

## Log rotation

- Container stdout/stderr: compose applies the `json-file` driver with `max-size=10m` and `max-file=3` to every service. Inspect with `docker compose -f docker-compose.prod.yml logs --tail=200 <service>`.
- Host cron backup log `/var/log/siteseo-backup.log`: `/etc/logrotate.d/siteseo`:

  ```
  /var/log/siteseo-backup.log {
      daily
      rotate 14
      compress
      missingok
      notifempty
      copytruncate
  }
  ```

- Caddy access logs live in the `caddy_data` named volume; prune old files periodically or ship them to your log collector. Pino logs redact authorization headers, cookies, passwords and keys.

## Update procedure

Zero-downtime-ish in-place update (schedule a short maintenance window if schema migrations are included):

```bash
cd /srv/siteseo
bash scripts/backup-db.sh --compose --i-know-this-is-production   # always back up first
git pull --ff-only
npm run check:deploy-config
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml build                  # no image push
docker compose -f docker-compose.prod.yml run --rm migrate       # applies new migrations explicitly
docker compose -f docker-compose.prod.yml up -d                  # recreates changed services
docker compose -f docker-compose.prod.yml ps
curl -fsS https://$DOMAIN/health
```

A plain `up -d --build` also starts the one-shot `migrate` service automatically because `api` and `worker` depend on its successful completion. Verify `GET /api/queues/status` shows `hasActiveWorker: true`, then check one supervised batch before resuming normal volume.

## Rollback procedure

1. Stop writes: set `ALLOW_LIVE_PUBLISH=false` in `.env`, pause sites in the UI / set site `status: PAUSED`, and `docker compose -f docker-compose.prod.yml stop worker api` (Caddy returns 502 while the API is down — inform operators first).
2. Restore the database to the last known-good backup if a migration or bad data caused the issue:

   ```bash
   bash scripts/restore-db.sh --compose backups/<good-timestamp>/db.dump --i-know-this-is-production
   ```

   Use the `MASTER_KEY` that was active when that backup was taken (see `docs/RUNBOOK.md` for key rotation). Never roll back to a schema newer than the code you are about to start.
3. Roll back the code/image: check out the previous commit (`git log --oneline`, `git checkout <previous-sha>`), rebuild from that commit (`docker compose -f docker-compose.prod.yml build`) and start (`docker compose -f docker-compose.prod.yml up -d`). No image registry push or pull is required — both images are built locally.
4. Verify `GET /health`, admin login, `GET /api/queues/status` (`hasActiveWorker: true`), and a read-only site test before re-enabling `ALLOW_LIVE_PUBLISH` for a supervised publish.

## Running the worker separately

The worker is a separate container using the same `siteseo-api:prod` image with command `node dist/worker.js`, so it can be managed or scaled independently of the HTTP API:

```bash
docker compose -f docker-compose.prod.yml up -d worker          # start/restart worker only
docker compose -f docker-compose.prod.yml stop worker           # stop queue processing; API stays up
docker compose -f docker-compose.prod.yml logs -f worker
```

To run an extra worker process for higher throughput (each worker owns its own heartbeats and BullMQ concurrency):

```bash
docker compose -f docker-compose.prod.yml run -d --name siteseo-worker-2 worker
```

All workers share `QUEUE_PREFIX` (default `ssa`), Postgres and Redis; per-site concurrency and token limits are enforced in Redis Lua regardless of worker count. Check `GET /api/queues/status` (`hasActiveWorker`) and `docker compose ps` for health. For local development outside Docker, run `npm run start:worker -w api` in a dedicated terminal.

## Pre-go-live checklist

- [ ] `.env` created from `.env.production.example` with every blank filled; `chmod 600 .env`; never committed; `npm run secret:scan` clean.
- [ ] All secrets **rotated and different from development**: `JWT_SECRET`, `MASTER_KEY`, `ADMIN_PASSWORD`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `LLM_API_KEY`; `MASTER_KEY` stored offline in an encrypted vault.
- [ ] `COOKIE_SECURE=true` (enforced by compose), valid HTTPS certificate from Caddy for `DOMAIN`, HTTP redirects to HTTPS.
- [ ] `ALLOW_LIVE_PUBLISH=false` in `.env` until the **first supervised live publish**; follow `docs/MANUAL_LIVE_STEPS.md` in exact order and turn it back off afterwards.
- [ ] Admin password changed from the initial seed value; admin account email verified.
- [ ] Backups **tested**: one full `--compose` backup + verified restore (or restore into a `_test` database), cron installed, offsite copy verified.
- [ ] Firewall verified: only 80/443 publicly open (plus SSH from a trusted IP); `docker compose -f docker-compose.prod.yml config` shows no `ports:` on `postgres` or `redis`.
- [ ] `GET /health` returns `status: ok` with `checks.migrations.ok: true`; `GET /api/queues/status` shows `hasActiveWorker: true`.
- [ ] LLM provider/model price tier present in `api/src/ai/cost.ts`; hosted LLM key has a spending cap; `LLM_PROVIDER=mock` only for dry runs.
- [ ] Log rotation and backup log rotation installed; monitoring/alerting on `docker compose ps` health and disk usage.
- [ ] Human review of `docs/MANUAL_LIVE_STEPS.md` and `docs/RUNBOOK.md` completed; no bulk live publishing while unattended.

## Split deploy: Vercel (web) + Render (api)

`api/` and `web/` are independent apps: no npm workspace and no `packages/shared` (Prompt #28.8). Shared types/schemas are copied into `api/src/shared/` and `web/src/lib/shared/`.

1. **Render (backend)**: create a Blueprint from `api/render.yaml` with Root Directory `apps/api`. It creates `siteseo-api` (`/health` check, `npx prisma migrate deploy` before deploy), `siteseo-worker` (`node dist/worker.js`), Postgres and a private Key Value (Redis) instance. In the Render dashboard set the `sync: false` values: `MASTER_KEY` (`openssl rand -base64 32`), `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `LLM_API_KEY` (if a real LLM is used). Copy the public API URL, for example `https://siteseo-api.onrender.com`.
2. **Vercel (frontend)**: import the repository with Root Directory `apps/web`. Vercel reads `web/vercel.json` and uses `web/package-lock.json`. Add the environment variable `API_ORIGIN` = the Render API URL. Deploy.
3. **How requests flow**: the browser calls `https://<vercel-host>/api/*`. Vercel rewrites that path to `$API_ORIGIN/api/*` on the server. The browser never calls the Render host directly, so the host-only `ssa_session` cookie and `cors({ origin: false })` work unchanged. Do not set `NEXT_PUBLIC_API_URL` to the Render host in production; it would make cross-site requests that the host-only cookie and CORS settings reject.
4. **Local Compose is unchanged**: Caddy still proxies `/api` to the `api` container, and `web` uses the Docker image built from `apps/web`.

## Verification performed (no network deployment)

- `docker compose -f docker-compose.prod.yml config --quiet` — PASS (with placeholder environment values supplied in a shell only; no `.env` values read or printed).
- `docker compose -f docker-compose.prod.yml build` — PASS; `siteseo-api:prod` **615 MB** (api, worker, migrate share this image), `siteseo-web:prod` **377 MB**. No images pushed.
- `npm run check:deploy-config` and `api/src/__tests__/deployment-config.test.ts` — PASS; guards fail on any `COPY .env`, published Postgres `5432`, or published Redis `6379`.
- Offline image checks (`--network=none`): api runtime dependencies (15 modules incl. `bcrypt`, `jsonwebtoken`, `cookie-parser`, `@prisma/client`), `npx prisma --version` (`debian-openssl-3.0.x`), API and worker startup without module errors, non-root `appuser`, Next.js standalone `server.js` + static assets present.
