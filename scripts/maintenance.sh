#!/bin/sh
# Switches maintenance mode by hand: the API and the admin area answer 503
# with the code `maintenance` until it is switched off; the health check and
# the web app's files stay up. Runs INSIDE the app container:
#
#   docker compose exec app /app/scripts/maintenance.sh on|off|status
#
# restore.sh switches it on its own. The flag is a file in the container's
# /tmp, so a restart of the container switches it off as well.
set -eu

FLAG="${MAINTENANCE_FILE:-/tmp/sevenbowls-maintenance}"
case "${1:-status}" in
  on) touch "$FLAG" && echo "Maintenance mode on." ;;
  off) rm -f "$FLAG" && echo "Maintenance mode off." ;;
  status) if [ -e "$FLAG" ]; then echo on; else echo off; fi ;;
  *) echo "Usage: maintenance.sh on|off|status" >&2 && exit 2 ;;
esac
