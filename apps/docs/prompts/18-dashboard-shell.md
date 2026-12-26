# Prompt #18: Frontend shell (apps/web)

Next.js (App Router, TypeScript), Tailwind, shadcn/ui, TanStack Query.

1. Scaffold in apps/web (empty placeholder today). next.config rewrites proxy /api/* to the Express API URL from env API_URL (default http://127.0.0.1:4000). Document env in .env.example.
2. Typed API client src/lib/api.ts: fetch with credentials included, JSON handling, an ApiError type with status and a safe message, automatic "X-Requested-With: ssa" header on POST, PUT, PATCH and DELETE, types from packages/shared where they exist.
3. /login page (posts to /api/auth/login, generic error message, redirect on success). Middleware redirecting to /login when the "ssa_session" cookie is missing (the API stays the real gatekeeper). A 401 from any API call redirects to /login.
4. Protected layout: sidebar (Dashboard, Sites, Items, Review, Publishing, Failed, Settings), header with the user's email and a logout button, and a site switcher (selected site stored in a cookie and mirrored in the URL where useful). A persistent top banner reads GET /api/system/status (add this route: returns livePublishEnabled boolean, llmProvider name and whether a key is configured as a boolean, never values; auth required): when live publishing is disabled show "Live publishing is OFF (safe mode)"; when enabled show a prominent warning "Live publishing is ON".
5. Dashboard page: status counts and an overall progress bar for the selected site, from GET /api/stats?siteId=<id> (add it in apps/api if missing: auth, workspace scoped, one grouped query, tests). Loading, empty and error states.
6. Other pages are placeholders naming the prompt that builds them (Settings stays a placeholder after this batch).
7. Root scripts: npm run dev:web, build:web, and update HANDOFF.md with how to run API and web together and log in with the seeded admin.
8. Tests (vitest + testing library): API client (CSRF header only on state-changing methods, 401 handling, ApiError), middleware logic, banner states. No end-to-end tests.

FINISH — update docs/BATCH_REPORT.md and commit "Prompt #18: frontend shell".
