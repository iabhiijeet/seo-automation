# TASK #28 (REQUIRED): Deployment

Same standing rules as the batch (no live writes, no real network deployment, no pushing images, follow the Working Protocol, 3 identical full runs, never weaken tests).

1. Dockerfiles for api, worker (the same image as api with a different command is fine) and web (Next.js standalone output). Multi-stage builds, non-root user, small final images, no secrets baked in, and .dockerignore files that exclude .env, node_modules, .next, scripts/out and docs/ from the build context.

2. docker-compose.prod.yml with: postgres (no published port), redis (no published port, password from env), api, worker, web, and a Caddy reverse proxy that serves web on / and proxies /api to the api on the same domain with automatic HTTPS (domain from a DOMAIN env var). Health checks for every service, restart policies, named volumes, and a one-shot migration service running "prisma migrate deploy" that api and worker wait for.

3. .env.production.example documenting every variable with NO values (COOKIE_SECURE=true, how to generate JWT_SECRET and MASTER_KEY, REDIS password, DATABASE_URL, DOMAIN, ALLOW_LIVE_PUBLISH=false, LLM variables). Write docs/DEPLOYMENT.md: server sizing for this workload, firewall (only 80 and 443 open), scheduled backups with scripts/backup-db.sh, log rotation, the update procedure (pull, build, migrate, restart), the rollback procedure, how to run the worker separately, and a pre-go-live checklist (secrets rotated and different from development, ALLOW_LIVE_PUBLISH false until the first supervised publish, backups tested, admin password changed).

4. Verification without any network deployment: run "docker compose -f docker-compose.prod.yml config" and report the result; if the Docker daemon is available, also run "docker compose -f docker-compose.prod.yml build" and report image sizes and the result. Never push images. If Docker is unavailable, say so in the report and rely on the config check. Add a test or script that fails if a Dockerfile copies .env or if docker-compose.prod.yml publishes the Postgres or Redis ports.

5. Commit as "Prompt #28: deployment". Then stop and wait for my next message.
