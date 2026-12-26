# Prompt #9 — Connector interfaces

**Status:** DONE

> **Reconstructed summary** (from `src/connectors/`, `packages/shared/`, CHANGELOG).

Defined `Connector` interface, error taxonomy (`ConnectorError`, `AuthError`, `PermissionError`, `NotFoundError`, `RateLimitError`, `TransientError`, `ValidationError`, `ConflictError`), `BaseConnector` abstract class (request helper with timeout, retries/backoff/jitter, Retry-After, rate limiter, concurrency limiter, redacted logging, error mapping, write allow-list enforcement `assertWritable`, `doUpdateItem` pattern, dry-run), `ConnectorRegistry`, shared types (`NormalizedItem`, `WritableField`, `ItemPatch`, `Capabilities`, `ItemRef`, `SeoAdapter`, `DryRunResult`), `FakeConnector`, and tests.
