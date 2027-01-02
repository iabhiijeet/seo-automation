# SiteSEO Automator

`apps/` is the project root: `api/` (Express API, BullMQ worker, Prisma schema and migrations), `web/` (Next.js UI), `docs/`, and the repo-wide `scripts/`.

The main documentation is the repository root README: [`../README.md`](../README.md). It covers what the project does, the pipeline, the architecture, the tech stack, the data model, the API surface, local setup, configuration, scripts, testing, deployment, the safety model and the known gaps.

Quick start from this directory:

```bash
docker compose up -d
npm run install:all
cp api/.env.example api/.env        # then fill in the values
cd api && npm run db:migrate && npm run db:seed && cd ..
npm run dev:api                     # http://127.0.0.1:4000
npm run dev:web                     # http://127.0.0.1:3000
npm --prefix api run start:worker   # required for batches
```

Deep dives live in `docs/`: `ARCHITECTURE.md`, `API.md`, `DATA_MODEL.md`, `DEPLOYMENT.md`, `RUNBOOK.md`, `SAFETY_AUDIT.md`, `FINDINGS.md` and `PROGRESS.md`. The frontend has its own short notes in `web/README.md`.
