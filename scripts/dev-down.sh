#!/usr/bin/env bash
#
# Tears down the local dev environment started by scripts/dev.sh. Only removes
# what dev.sh created: the dev database container/network and any stray API/web
# dev servers of THIS repository. The named data volume is kept by default so
# your test data survives; pass --wipe to delete it too.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT="$(pwd -P)"

# A plain `pkill -f vite` would also stop the dev servers of any other project
# on this machine. Only processes whose working directory lies inside this
# repository are ours.
echo "▶ Dev-Server beenden (falls noch aktiv)…"
for pid in $(pgrep -f 'tsx watch src/index.ts|vite' 2>/dev/null); do
  cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
  case "$cwd" in
    "$ROOT" | "$ROOT"/*) kill "$pid" 2>/dev/null || true ;;
  esac
done

if [ "${1:-}" = "--wipe" ]; then
  echo "▶ Datenbank + Daten-Volume entfernen…"
  docker compose -f docker-compose.dev.yml down -v
  echo "✓ Alles entfernt (inkl. Testdaten)."
else
  echo "▶ Datenbank stoppen (Daten bleiben erhalten)…"
  docker compose -f docker-compose.dev.yml down
  echo "✓ Gestoppt. Testdaten bleiben erhalten (mit '--wipe' auch die löschen)."
fi
