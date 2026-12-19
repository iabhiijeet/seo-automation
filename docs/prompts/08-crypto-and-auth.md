# Prompt #8 — Crypto and authentication

**Status:** DONE

> **Reconstructed summary** (from `src/lib/crypto.ts`, `src/lib/auth.ts`, `src/middleware/auth.ts`, `src/routes/auth.ts`, CHANGELOG).

Added AES-256-GCM encryption with versioned payloads and keyId rotation support; bcrypt password hashing (cost 12); JWT HS256 session in httpOnly `ssa_session` cookie; auth routes `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`; deny-by-default auth middleware; CSRF protection via `X-Requested-With: ssa`; in-memory login rate limiting (5/15 min); AuditLog entries for auth events; and auth/crypto tests.
