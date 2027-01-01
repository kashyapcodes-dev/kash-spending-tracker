#!/bin/sh
# 1. Refuse to start with bad configuration, naming each bad variable.
# 2. Apply pending migrations (guarded by a Postgres advisory lock) unless AUTO_MIGRATE=false.
# 3. Start the server.
set -e
node ./check-config.mjs
if [ "${AUTO_MIGRATE:-true}" != "false" ]; then
  node ./migrate.mjs ./drizzle
fi
exec node apps/web/server.js
