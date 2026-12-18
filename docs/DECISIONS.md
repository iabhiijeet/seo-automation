# DECISIONS

| ID | date | decision | alternatives | reason |
|----|------|----------|--------------|--------|
| 1 | 2026-12-18 | TypeScript monorepo (npm workspaces): apps/api, apps/web, packages/shared | Single repo per app; polyrepo | Shared types/schemas; unified tooling |
| 2 | 2026-12-18 | Next.js is UI only; Express API holds all logic | Full-stack Next.js with server actions | Clear separation; API is the single entry point |
| 3 | 2026-12-18 | Credentials encrypted at rest (AES-256-GCM, master key in env) | Plaintext; vault service | Simple, meets requirement; never in docs/logs/frontend |
| 4 | 2026-12-18 | Snapshot before overwrite; verify after publishing; abort on change | Overwrite without snapshot | Data safety for 70,000+ products |
| 5 | 2026-12-18 | Human approval by default | Auto-publish | Safety for SEO content |
