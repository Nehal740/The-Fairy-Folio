'use strict';
/**
 * Tiny, dependable migration runner.
 *   npm run migrate
 * Applies migrations/*.sql in filename order, each in its own transaction,
 * and records them in schema_migrations. Safe to run repeatedly and from several
 * instances at once (PostgreSQL advisory lock).
 */
const fs = require('fs');
const path = require('path');
const db = require('./db');
const log = require('./logger');

const DIR = path.join(__dirname, '..', 'migrations');
const LOCK_KEY = 726_001; // arbitrary, app-specific

async function migrate() {
  const client = await db.getPool().connect();
  const applied = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await client.query('SELECT filename FROM schema_migrations')).rows.map((r) => r.filename));
    const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(DIR, file), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
        log.info(`Applied migration ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        err.message = `Migration ${file} failed: ${err.message}`;
        throw err;
      }
    }
    return applied;
  } finally {
    try { await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]); } catch (_) { /* ignore */ }
    client.release();
  }
}

module.exports = { migrate };

if (require.main === module) {
  const config = require('./config');
  (async () => {
    try {
      config.validate();
      const applied = await migrate();
      console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
      await db.close();
    } catch (err) {
      console.error(err.message);
      process.exitCode = 1;
      await db.close();
    }
  })();
}
