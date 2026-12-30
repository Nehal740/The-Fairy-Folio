#!/bin/sh
# Start-up steps for the container. Everything here is safe to repeat.
set -e
cd /app/server

# 1) first administrator (only when ADMIN_EMAIL and ADMIN_PASSWORD are set in .env)
if [ -n "$ADMIN_EMAIL" ] && [ -n "$ADMIN_PASSWORD" ]; then
  node scripts/create-admin.js || echo "WARNING: administrator was not created (see message above)."
else
  echo "ADMIN_EMAIL / ADMIN_PASSWORD not set: skipping administrator creation."
fi

# 2) load the portfolio into the database (idempotent)
if [ -f /app/content/portfolio/build/projects.generated.json ]; then
  node scripts/import-portfolio.js || echo "WARNING: portfolio import failed (the website still works from its static data)."
fi

# 3) run the server (it applies database migrations itself because AUTO_MIGRATE=true)
exec node src/server.js
