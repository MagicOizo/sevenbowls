#!/usr/bin/env bash
#
# One-command local dev environment: starts the PostgreSQL container, then runs
# the API and web dev servers with hot reload. Ctrl-C stops the API and web
# servers; the database keeps running (stop it with `npm run dev:down`).
#
# All config here is DEVELOPMENT-ONLY and deliberately non-secret.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

COMPOSE=(docker compose -f docker-compose.dev.yml)

export NODE_ENV=development
export DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=sevenbowls DB_PASSWORD=sevenbowls DB_NAME=sevenbowls
export PORT=3000

echo "▶ Datenbank starten…"
"${COMPOSE[@]}" up -d

printf "▶ Warte auf die Datenbank"
until [ "$(docker inspect -f '{{.State.Health.Status}}' sevenbowls-dev-db 2>/dev/null || echo starting)" = "healthy" ]; do
  printf "."
  sleep 1
done
echo " ✓"

# The API integration tests wipe their database, so they get one of their own
# next to the dev database (DEV.md, "Database"). Created once; a volume made
# before this line existed gets it here too.
if [ -z "$("${COMPOSE[@]}" exec -T db psql -U sevenbowls -d sevenbowls -tAc \
  "SELECT 1 FROM pg_database WHERE datname = 'sevenbowls_test'")" ]; then
  echo "▶ Testdatenbank anlegen…"
  "${COMPOSE[@]}" exec -T db psql -U sevenbowls -d sevenbowls -qc 'CREATE DATABASE sevenbowls_test'
fi

# The apps import @sevenbowls/shared as a compiled package; tsx and Vite resolve it
# through its dist, and neither watches node_modules. So it is built once here —
# whoever edits the package rebuilds it (see DEV.md).
echo "▶ Geteiltes Paket bauen…"
npm run build --workspace packages/shared

echo ""
echo "───────────────────────────────────────────────"
echo "  Web-App:  http://localhost:5173"
# Extra host names (DEV_HOSTS, comma-separated) that Vite lets through.
IFS=',' read -ra dev_hosts <<<"${DEV_HOSTS:-}"
for host in "${dev_hosts[@]}"; do
  host="${host// /}"
  if [ -n "$host" ]; then echo "            http://${host}:5173"; fi
done
echo "  API:      http://localhost:3000/api/v1/version"
echo "  (Strg-C beendet API + Web; DB läuft weiter)"
echo "───────────────────────────────────────────────"
echo ""

# Kill the whole process group (API + web) when this script exits.
trap 'kill 0' EXIT
npm run dev --workspace apps/api &
npm run dev --workspace apps/web -- --host &
wait
