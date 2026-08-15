#!/usr/bin/env bash
# Loads the Linode export into a target database.
#   ./migrate.sh "postgres://user:pass@host/db"
set -euo pipefail
DB="${1:?usage: migrate.sh <connection-string>}"
HERE="$(cd "$(dirname "$0")" && pwd)"

echo "==> clearing any staging schema from a previous run"
psql "$DB" -v ON_ERROR_STOP=1 -q -c "DROP SCHEMA IF EXISTS linode CASCADE;"

echo "==> staging schema"
psql "$DB" -v ON_ERROR_STOP=1 -q -f "$HERE/stage-schema.sql"
echo "==> staging data"
psql "$DB" -v ON_ERROR_STOP=1 -q -f "$HERE/stage-data.sql"
echo "==> transform + load"
psql "$DB" -v ON_ERROR_STOP=1 -q -f "$HERE/load.sql"
echo "==> dropping staging schema"
psql "$DB" -v ON_ERROR_STOP=1 -q -c "DROP SCHEMA linode CASCADE;"
echo "done"
