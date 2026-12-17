#!/usr/bin/env bash
#
# Fills the local development database with the demo families, without
# starting the dev servers. With --reset it first deletes every row, so the
# test data that piled up while clicking around is gone and the database holds
# exactly the seed set again:
#
#   npm run dev:seed     # add the seed rows (repeat runs change nothing)
#   npm run dev:reset    # wipe everything, then seed
#
# Never touches production: the DB_* values below point at the dev container,
# and the seed itself refuses to run with NODE_ENV=production.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

export NODE_ENV=development
export DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=sevenbowls DB_PASSWORD=sevenbowls DB_NAME=sevenbowls

if [ "$(docker inspect -f '{{.State.Running}}' sevenbowls-dev-db 2>/dev/null || echo false)" != "true" ]; then
  echo "Die Dev-Datenbank läuft nicht — starte sie mit 'npm run dev:up'." >&2
  exit 1
fi

# The seed imports API code, which imports the compiled @sevenbowls/shared.
npm run build --workspace packages/shared
npm run seed --workspace apps/api -- "$@"
