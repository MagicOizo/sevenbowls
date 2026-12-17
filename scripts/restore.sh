#!/bin/sh
# Replaces the whole database with a backup read from STDIN, while the app
# keeps running. Runs INSIDE the app container:
#
#   docker compose exec -T app /app/scripts/restore.sh < sevenbowls.sql
#
# Expects what backup.sh wrote: plain SQL. A compressed or encrypted backup is
# unpacked on the host and piped in from there (README, "Backup & restore").
#
# What happens, in this order:
#   1. maintenance mode on: the API answers 503 until the end of this script;
#   2. the dump is checked for pg_dump's first and last line, so a truncated
#      or foreign file stops here, before anything is dropped;
#   3. ONE transaction drops the schema, recreates it and reads the dump —
#      it either replaces everything or nothing; until it commits, the app
#      still sees the old data;
#   4. migrate.js brings an older backup up to the current schema and gives
#      the app role its grants back (its password stays, so the app's
#      connections keep working);
#   5. maintenance mode off — also when anything above failed.
set -eu

FLAG="${MAINTENANCE_FILE:-/tmp/sevenbowls-maintenance}"
DUMP="$(mktemp)"
touch "$FLAG"
trap 'rm -f "$FLAG" "$DUMP"' EXIT
trap 'exit 130' INT TERM

# Buffered in /tmp (tmpfs, i.e. memory): the checks need the last line before
# the first statement runs.
cat > "$DUMP"
if ! head -n 5 "$DUMP" | grep -q '^-- PostgreSQL database dump$' \
  || ! tail -n 5 "$DUMP" | grep -q '^-- PostgreSQL database dump complete$'; then
  echo "Not a complete plain pg_dump (compressed or encrypted? unpack it on the host first). Nothing was changed." >&2
  exit 1
fi

export PGPASSWORD="$DB_PASSWORD"
# --single-transaction wraps every -c and -f in one BEGIN … COMMIT.
psql -X -q -v ON_ERROR_STOP=1 --single-transaction \
  -h "$DB_HOST" -p "${DB_PORT:-5432}" -U "$DB_USER" -d "$DB_NAME" \
  -c 'SET client_min_messages = warning' \
  -c 'DROP SCHEMA public CASCADE' -c 'CREATE SCHEMA public' -f "$DUMP" >/dev/null

node /app/apps/api/dist/db/migrate.js
echo "Restore complete." >&2
