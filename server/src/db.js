'use strict';
const { Pool, types } = require('pg');
const config = require('./config');
const log = require('./logger');

// numeric -> JS number, bigint -> JS number (values here are far below 2^53)
types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));

let pool = null;

function getPool() {
  if (!pool) {
    if (!config.databaseUrl) throw new Error('DATABASE_URL is not set');
    pool = new Pool({
      connectionString: config.databaseUrl,
      max: config.dbPoolMax,
      ssl: config.databaseSsl ? { rejectUnauthorized: config.databaseSslRejectUnauthorized } : undefined,
      idleTimeoutMillis: 30000,
      statement_timeout: 30000,
    });
    pool.on('error', (err) => log.error('Unexpected PostgreSQL pool error', { err }));
  }
  return pool;
}

const query = (text, params) => getPool().query(text, params);

/** Run `fn(client)` inside a transaction. Commits on success, rolls back on any error. */
async function withTx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* connection already broken */ }
    throw err;
  } finally {
    client.release();
  }
}

async function close() {
  if (pool) { const p = pool; pool = null; await p.end(); }
}

module.exports = { query, withTx, getPool, close };
