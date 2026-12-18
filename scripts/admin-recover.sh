#!/bin/sh
# Prints a one-time recovery link (valid 60 minutes) for a server admin who
# lost their passkey. Runs INSIDE the app container:
#
#   docker compose exec app /app/scripts/admin-recover.sh <e-mail>
#
# Redeeming the link removes every passkey of that admin and ends all of
# their sessions; the passkey made there is the only one afterwards. Nothing
# changes until the link is opened.
set -eu
exec node /app/apps/api/dist/cli/admin-create.js --recover "$@"
