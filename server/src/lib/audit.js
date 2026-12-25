'use strict';
const db = require('../db');
const log = require('../logger');

/**
 * Record a sensitive action. `ctx` is an Express request (actor + IP are read from it)
 * or a plain { actorId, ip }. Pass `client` to make the entry part of a transaction.
 */
async function audit(ctx, action, entity, entityId = null, details = null, client = null) {
  const actorId = ctx && (ctx.actorId || (ctx.user && ctx.user.id)) || null;
  const ip = ctx && ctx.ip || null;
  try {
    await (client || db).query(
      'INSERT INTO audit_log (actor_id, action, entity, entity_id, details, ip) VALUES ($1,$2,$3,$4,$5,$6)',
      [actorId, action, entity, entityId ? String(entityId) : null, details ? JSON.stringify(details) : null, ip]);
  } catch (err) {
    log.error('Audit write failed', { err, action });
    if (client) throw err;
  }
}

module.exports = { audit };
