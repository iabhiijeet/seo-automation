# SiteSEO Automator web app

Frontend (Next.js App Router, UI only) of SiteSEO Automator, rooted at `apps/`.
It is an independent app with its own `package.json` and `package-lock.json`.

Deploy to Vercel with Root Directory `apps/web` and set `API_ORIGIN` to the
Render API origin (for example `https://siteseo-api.onrender.com`). The
production `/api` rewrite keeps the browser on the Vercel origin, so the
host-only session cookie still works.
