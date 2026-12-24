#!/usr/bin/env bash
# Prompt #26/#28: timestamped PostgreSQL backup into gitignored backups/<timestamp>/.
# Usage:
#   scripts/backup-db.sh [--i-know-this-is-production]
#   scripts/backup-db.sh --compose --i-know-this-is-production
# With --compose, dumps directly from the prod compose `postgres` container
# (which publishes no host port) without needing host pg_dump or DATABASE_URL.
# DB URL comes from BACKUP_DATABASE_URL or DATABASE_URL; secrets are never printed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ALLOW_PROD=0
COMPOSE=0
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
for arg in "$@"; do
  case "$arg" in
    --i-know-this-is-production) ALLOW_PROD=1 ;;
    --compose) COMPOSE=1 ;;
    *) echo "Unknown argument: $arg" >&2; exit 2 ;;
  esac
done

if [[ "$COMPOSE" -eq 1 ]]; then
  if [[ "$ALLOW_PROD" -ne 1 ]]; then
    echo "REFUSED: --compose targets the production stack; pass --i-know-this-is-production explicitly." >&2
    exit 1
  fi
  DB_NAME="$(docker compose -f "$COMPOSE_FILE" exec -T postgres printenv POSTGRES_DB | tr -d '\r\n')"
  if [[ -z "$DB_NAME" ]]; then
    echo "ERROR: could not read POSTGRES_DB from the compose postgres container." >&2
    exit 1
  fi
  STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  OUT="$ROOT/backups/$STAMP"
  mkdir -p "$OUT"
  echo "Backing up production compose database '$DB_NAME' to backups/$STAMP/db.dump (credentials redacted)..."
  docker compose -f "$COMPOSE_FILE" exec -T postgres \
    sh -c 'pg_dump --format=custom --no-owner --no-acl -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
    > "$OUT/db.dump"
  {
    echo "createdAtUtc: $STAMP"
    echo "database: $DB_NAME"
    echo "source: docker compose -f $COMPOSE_FILE postgres"
    echo "format: custom (restore with scripts/restore-db.sh --compose backups/$STAMP/db.dump --i-know-this-is-production)"
  } > "$OUT/manifest.txt"
  echo "Backup complete: backups/$STAMP/db.dump"
  exit 0
fi

DB_URL="${BACKUP_DATABASE_URL:-${DATABASE_URL:-}}"
if [[ -z "$DB_URL" ]]; then
  echo "ERROR: set BACKUP_DATABASE_URL or DATABASE_URL (from apps/api/.env) before backing up." >&2
  exit 1
fi

# Extract DB name from postgresql://user:pass@host:port/dbname?params without printing credentials.
DB_NAME="${DB_URL%%\?*}"
DB_NAME="${DB_NAME##*/}"
if [[ -z "$DB_NAME" ]]; then
  echo "ERROR: could not determine database name from URL." >&2
  exit 1
fi
if [[ "$DB_NAME" != *_test && "$ALLOW_PROD" -ne 1 ]]; then
  echo "REFUSED: database '$DB_NAME' is not a _test database. Pass --i-know-this-is-production to back it up explicitly." >&2
  exit 1
fi
if ! command -v pg_dump >/dev/null 2>&1; then
  echo "SKIP: pg_dump not installed; no backup created." >&2
  exit 0
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$ROOT/backups/$STAMP"
mkdir -p "$OUT"
echo "Backing up database '$DB_NAME' to backups/$STAMP/db.dump (credentials redacted)..."
pg_dump --format=custom --no-owner --no-acl --dbname="$DB_URL" --file="$OUT/db.dump"
{
  echo "createdAtUtc: $STAMP"
  echo "database: $DB_NAME"
  echo "pg_dump: $(pg_dump --version)"
  echo "format: custom (restore with scripts/restore-db.sh backups/$STAMP/db.dump)"
} > "$OUT/manifest.txt"
echo "Backup complete: backups/$STAMP/db.dump"
