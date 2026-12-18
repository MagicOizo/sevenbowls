#!/bin/sh
# Replaces all uploaded files with an archive of backup-files.sh read from
# STDIN. Runs INSIDE the app container, after restore.sh:
#
#   docker compose exec -T app /app/scripts/restore.sh < sevenbowls.sql
#   docker compose exec -T app /app/scripts/restore-files.sh < sevenbowls-files.tar
#
# What happens, in this order:
#   1. maintenance mode on: the API answers 503 until the end of this script;
#   2. the archive is unpacked next to the current files — a broken or foreign
#      archive stops here, before anything is touched;
#   3. the current families' directories are moved aside, the unpacked ones
#      take their place, the old ones are removed;
#   4. maintenance mode off — also when anything above failed.
#
# Needs room for the files twice while it runs. Files no row names any more
# (an archive newer than the database) are removed by the app a day later.
set -eu

DIR="${FILES_DIR:-/data/files}"
FLAG="${MAINTENANCE_FILE:-/tmp/sevenbowls-maintenance}"
NEW="$DIR/.restore-new"
OLD="$DIR/.restore-old"
# A family directory, as the app names them (lib/ids.ts).
FAMILY='^f[23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz]\{11\}$'

touch "$FLAG"
trap 'rm -f "$FLAG"; rm -rf "$NEW" "$OLD"' EXIT
trap 'exit 130' INT TERM

rm -rf "$NEW" "$OLD"
mkdir "$NEW" "$OLD"
if ! tar -xf - -C "$NEW"; then
  echo "Not a readable tar archive (compressed or encrypted? unpack it on the host first). Nothing was changed." >&2
  exit 1
fi
for entry in "$NEW"/* "$NEW"/.[!.]*; do
  [ -e "$entry" ] || continue
  name="$(basename "$entry")"
  if [ ! -d "$entry" ] || ! echo "$name" | grep -q "$FAMILY"; then
    echo "Not an archive of backup-files.sh ($name does not belong there). Nothing was changed." >&2
    exit 1
  fi
done

for entry in "$DIR"/f*; do
  [ -d "$entry" ] && echo "$(basename "$entry")" | grep -q "$FAMILY" && mv "$entry" "$OLD/"
done
for entry in "$NEW"/f*; do
  [ -d "$entry" ] && mv "$entry" "$DIR/"
done
echo "Files restored." >&2
