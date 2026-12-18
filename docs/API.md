# API

## Base URL

The Express API runs on `PORT` (default 4000). CORS is disabled by default; the Next.js web app communicates through a same-origin proxy.

## Endpoints

### GET /health

Returns service status, uptime, and database connectivity.

**Response (200):**
```json
{
  "status": "ok",
  "uptime": 123.456,
  "timestamp": "2026-12-18T22:00:00.000Z",
  "checks": {
    "database": {
      "status": "connected",
      "latencyMs": 5
    }
  }
}
```

**Response (503):**
```json
{
  "status": "degraded",
  "uptime": 123.456,
  "timestamp": "2026-12-18T22:00:00.000Z",
  "checks": {
    "database": {
      "status": "error",
      "latencyMs": null
    }
  }
}
```

**Database check**: Executes `SELECT 1` against the configured `DATABASE_URL`. Reports `connected` on success, `error` on failure.

**Note**: Redis connectivity is not yet checked (deferred to Prompt #23 when BullMQ is introduced).

## Middleware

- **helmet** — Security headers
- **pino-http** — Request logging with redaction of authorization headers, cookies, passwords, keys, secrets
- **request-id** — `x-request-id` header propagated through responses
- **CORS** — `origin: false` (disabled by default)
- **JSON body limit** — 1MB
- **404 handler** — Returns `{ error: "Not found" }` with status 404
- **Error handler** — Centralized error handling; returns error message and stack (stack only in non-production)

## Auth Endpoints

All auth endpoints are under `/api/auth`. All other `/api` routes require a valid session cookie by default (deny-by-default).

### POST /api/auth/login

Authenticates a user and sets an httpOnly session cookie.

**Request:**
```json
{
  "email": "admin@example.com",
  "password": "LongEnoughPass1!"
}
```

**Required headers:** `X-Requested-With: ssa` OR `Content-Type: application/json` (CSRF protection)

**Response (200):**
```json
{
  "user": {
    "id": "cmx...",
    "email": "admin@example.com",
    "role": "admin",
    "workspaceId": "cmx..."
  }
}
```

Sets cookie `ssa_session` (httpOnly, SameSite=Lax, Secure in production, path `/`).

**Response (401):** `{ "error": "Invalid email or password" }` — same message for wrong password, unknown email, or inactive user (no user enumeration).

**Response (429):** Rate limit exceeded (5 attempts per 15 minutes per IP + email).

### POST /api/auth/logout

Clears the session cookie. Requires a valid session.

**Response (200):** `{ "ok": true }`

### GET /api/auth/me

Returns the current user's profile. Requires a valid session.

**Response (200):**
```json
{
  "id": "cmx...",
  "email": "admin@example.com",
  "role": "admin",
  "workspaceId": "cmx..."
}
```

**Response (401):** `{ "error": "Unauthorized" }`

## CSRF Protection

State-changing requests (POST/PUT/PATCH/DELETE) under `/api` require either:
- Header `X-Requested-With: ssa`, OR
- Content-Type `application/json`

The Next.js API client must send `X-Requested-With: ssa` on all state-changing requests.

## Status Codes

- 200 — Success
- 401 — Unauthorized (missing or invalid session)
- 403 — Forbidden (CSRF missing, insufficient role)
- 404 — Not found
- 400 — Bad request (validation errors)
- 429 — Too many requests (rate limit exceeded)
- 500 — Internal server error (operational errors include message; non-operational return generic message in production)
- 503 — Service degraded (e.g. database unavailable)
