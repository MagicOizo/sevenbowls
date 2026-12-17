#!/usr/bin/env bash
#
# The development twin of scripts/admin-create.sh: creates a server admin in
# the local dev database and prints the setup link.
#
#   npm run admin:create -- admin@example.test [Name]
#
# Production runs the same code inside the container (README, "Admin area").
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

export NODE_ENV=development
export DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=sevenbowls DB_PASSWORD=sevenbowls DB_NAME=sevenbowls
export PUBLIC_URL="${PUBLIC_URL:-http://localhost:5173}"

if [ "$(docker inspect -f '{{.State.Running}}' sevenbowls-dev-db 2>/dev/null || echo false)" != "true" ]; then
  echo "Die Dev-Datenbank läuft nicht — starte sie mit 'npm run dev:up'." >&2
  exit 1
fi

npm run build --workspace packages/shared >/dev/null
npm run --silent admin:create --workspace apps/api -- "$@"
