#!/bin/sh
# Writes a complete, consistent backup of the database to STDOUT, while the
# app keeps running. Runs INSIDE the app container, which has the DB_* login
# and the PostgreSQL client:
#
#   docker compose exec -T app /app/scripts/backup.sh > sevenbowls.sql
#
# The output is plain, uncompressed SQL on purpose: a backup tool that
# deduplicates (borg, restic) finds the unchanged parts of last night's dump
# only in uncompressed data, and compresses on its own. For a single file,
# compress and encrypt on the host — README, "Backup & restore".
#
# pg_dump reads one MVCC snapshot: a consistent state, without locking anyone
# out. It runs as the owner (superuser of the db container), so row-level
# security does not narrow it — the backup holds every family, which is what
# makes it a backup. That is also why it is a secret: it holds every family.
#
# Without owner and grants: restore.sh puts the dump into a schema the owner
# creates, and the app role gets its grants from migrate.js afterwards.
set -eu

export PGPASSWORD="$DB_PASSWORD"
exec pg_dump --no-owner --no-privileges \
  -h "$DB_HOST" -p "${DB_PORT:-5432}" -U "$DB_USER" -d "$DB_NAME"
