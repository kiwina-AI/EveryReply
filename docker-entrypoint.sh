#!/bin/sh
# Started as root: the data folder is prepared by the shared ownership check,
# then the command runs as the node user. Started as any other user: the
# command runs unchanged.
set -euo pipefail

if [ "$(id -u)" = "0" ]; then
  node /app/packages/server/src/util/own-data-dir.js "${JSON_STORE_PATH:-/data/everyreply.json}" "$(id -u node)" "$(id -g node)"
  exec su-exec node "$@"
fi
exec "$@"
