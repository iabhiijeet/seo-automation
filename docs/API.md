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

## Status Codes

- 200 — Success
- 404 — Not found
- 400 — Bad request (validation errors)
- 500 — Internal server error (operational errors include message; non-operational return generic message in production)
- 503 — Service degraded (e.g. database unavailable)
