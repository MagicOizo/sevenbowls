#!/usr/bin/env bash
#
# DEVELOPMENT ONLY: an admin session without a passkey, until Slice 7 brings
# the real sign-in. Prints the admin refresh cookie to set in the browser.
#
#   npm run admin:session -- admin@example.test
#
# Create the admin first with `npm run admin:create`. Not part of the image.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

export NODE_ENV=development
export DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=sevenbowls DB_PASSWORD=sevenbowls DB_NAME=sevenbowls
export CONFIG_ENCRYPTION_KEY=c2V2ZW5ib3dscy1kZXYtb25seS1ub3QtYS1zZWNyZXQ=

if [ "$(docker inspect -f '{{.State.Running}}' sevenbowls-dev-db 2>/dev/null || echo false)" != "true" ]; then
  echo "Die Dev-Datenbank läuft nicht — starte sie mit 'npm run dev:up'." >&2
  exit 1
fi

npm run build --workspace packages/shared >/dev/null
npm run --silent admin:session --workspace apps/api -- "$@"
