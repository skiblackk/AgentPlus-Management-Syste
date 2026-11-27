#!/usr/bin/env bash
# Dump the AgentPlus database to backups/agentplus-<timestamp>.sql.gz
# Usage: bash scripts/backup-db.sh
# Restore: gunzip -c backups/<file>.sql.gz | mariadb <connection flags> agentsplus
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Load DATABASE_URL from the untracked .env without printing it.
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is not set (expected in .env)" >&2
  exit 1
fi

read -r DB_HOST DB_PORT DB_USER DB_PASS DB_NAME < <(node -e '
const u = new URL(process.env.DATABASE_URL.replace(/^mysql:\/\//, "http://"));
console.log([u.hostname, u.port || "3306", decodeURIComponent(u.username), decodeURIComponent(u.password), u.pathname.slice(1)].join(" "));
')

DUMP_BIN="${MARIADB_DUMP:-$ROOT/.local/mariadb/bin/mariadb-dump.exe}"
[ -x "$DUMP_BIN" ] || DUMP_BIN="mariadb-dump"

mkdir -p backups
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="backups/agentplus-$STAMP.sql.gz"

MYSQL_PWD="$DB_PASS" "$DUMP_BIN" \
  --host="$DB_HOST" --port="$DB_PORT" --user="$DB_USER" \
  --single-transaction --quick --routines --triggers \
  "$DB_NAME" | gzip -9 > "$OUT"

echo "Backup written: $OUT ($(du -h "$OUT" | cut -f1))"
