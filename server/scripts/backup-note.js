'use strict';
console.log(`Backups are not automated by this app. Run (on the server):

  pg_dump --format=custom --file=ff_lms_$(date +%F).dump "$DATABASE_URL"
  tar czf ff_storage_$(date +%F).tgz server/storage/private server/storage/public

Back up BOTH: the database (progress, payments, certificates) and server/storage (uploaded videos, resources, submissions).
Test a restore with pg_restore into an empty database before you rely on it. See docs/DEPLOYMENT.md.`);
