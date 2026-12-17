#!/bin/sh
# Creates a server admin and prints a one-time setup link (valid 60 minutes).
# Runs INSIDE the app container:
#
#   docker compose exec app /app/scripts/admin-create.sh <e-mail> [<name>]
#
# Run it again for an admin who has not finished the setup, and the old link
# stops working. Set PUBLIC_URL in .env to get the link with the address.
set -eu
exec node /app/apps/api/dist/cli/admin-create.js "$@"
