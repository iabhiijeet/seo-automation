#!/usr/bin/env bash
# Prompt #26: restore a pg_dump custom-format backup into a _test database.
# Usage: scripts/restore-db.sh <path-to-db.dump> [--i-know-this-is-production]
# Target DB comes from RESTORE_DATABASE_URL or DATABASE_URL; secrets are never printed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DUMP=""
ALLOW_PROD=0
for arg in "$@"; do
  case "$arg" in
    --i-know-this-is-production) ALLOW_PROD=1 ;;
    -*) echo "Unknown argument: $arg" >&2; exit 2 ;;
    *) if [[ -z "$DUMP" ]]; then DUMP="$arg"; else echo "Unexpected argument: $arg" >&2; exit 2; fi ;;
  esac
done

if [[ -z "$DUMP" ]]; then
  echo "Usage: scripts/restore-db.sh <path-to-db.dump> [--i-know-this-is-production]" >&2
  exit 2
fi
DB_URL="${RESTORE_DATABASE_URL:-${DATABASE_URL:-}}"
if [[ -z "$DB_URL" ]]; then
  echo "ERROR: set RESTORE_DATABASE_URL or DATABASE_URL (from apps/api/.env) before restoring." >&2
  exit 1
fi
DB_NAME="${DB_URL%%\?*}"
DB_NAME="${DB_NAME##*/}"
if [[ -z "$DB_NAME" ]]; then
  echo "ERROR: could not determine database name from URL." >&2
  exit 1
fi
if [[ "$DB_NAME" != *_test && "$ALLOW_PROD" -ne 1 ]]; then
  echo "REFUSED: database '$DB_NAME' is not a _test database. Pass --i-know-this-is-production to restore a production database." >&2
  exit 1
fi

if ! command -v pg_restore >/dev/null 2>&1; then
  echo "SKIP: pg_restore not installed; no restore performed." >&2
  exit 0
fi
if [[ ! -f "$DUMP" ]]; then
  echo "ERROR: dump file not found: $DUMP" >&2
  exit 1
fi

echo "Restoring $(basename "$DUMP") into database '$DB_NAME' (credentials redacted)..."
pg_restore --clean --if-exists --no-owner --no-acl --single-transaction --dbname="$DB_URL" "$DUMP"
echo "Restore complete."
