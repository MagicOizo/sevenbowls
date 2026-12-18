#!/bin/sh
# Writes the uploaded files (pictures, recipe PDFs) as one tar archive to
# STDOUT, while the app keeps running. Runs INSIDE the app container, next to
# backup.sh:
#
#   docker compose exec -T app /app/scripts/backup.sh > sevenbowls.sql
#   docker compose exec -T app /app/scripts/backup-files.sh > sevenbowls-files.tar
#
# Database first, then the files: a file is written before the row that names
# it and removed only after that row is gone, so an archive taken after the
# dump holds every file the dump names.
#
# Uncompressed on purpose, like the dump: stored files never change (a new
# picture is a new file), so a deduplicating tool like borg stores each one
# once. Unfinished uploads (.tmp-*) stay out.
#
# With FILES_DATA as a host path, backing up that folder directly works just
# as well (README, "Backup & restore").
set -eu

DIR="${FILES_DIR:-/data/files}"
cd "$DIR"
# Only the families' directories, sorted, so the archive is the same when
# nothing changed.
set --
for entry in f*; do
  [ -d "$entry" ] && set -- "$@" "$entry"
done
if [ "$#" -eq 0 ]; then
  # No files yet: an empty archive (the end-of-archive blocks of zeros), so
  # a restore of it is still a valid restore. busybox tar will not write one.
  exec head -c 10240 /dev/zero
fi
exec tar -cf - --exclude='.tmp-*' "$@"
