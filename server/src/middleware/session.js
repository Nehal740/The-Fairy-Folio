'use strict';
/**
 * Server-side sessions.
 * The browser holds only a random, HttpOnly cookie. PostgreSQL stores a SHA-256 of it,
 * so a database leak cannot be replayed as a login.
 */
const config = require('../config');
const db = require('../db');
const { randomToken, sha256 } = require('../lib/tokens');
const { unauthorized, forbidden } = require('../errors');

const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: config.secureCookies,
  path: '/',
  maxAge: config.sessionAbsoluteDays * 24 * 3600 * 1000,
});

async function createSession(req, res, userId, client = null) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  await (client || db).query(
    `INSERT INTO sessions (user_id, token_hash, csrf_token, ip, user_agent, expires_at)
     VALUES ($1,$2,$3,$4,$5, now() + make_interval(days => $6))`,
    [userId, sha256(token), csrf, req.ip || null, String(req.get('user-agent') || '').slice(0, 300), config.sessionAbsoluteDays]);
  res.cookie(config.cookieName, token, cookieOptions());
  return csrf;
}

function clearCookie(res) {
  const { maxAge, ...opts } = cookieOptions();
  res.clearCookie(config.cookieName, opts);
}

async function destroySession(req, res) {
  const token = req.cookies && req.cookies[config.cookieName];
  if (token) await db.query('DELETE FROM sessions WHERE token_hash=$1', [sha256(token)]);
  clearCookie(res);
}

async function revokeUserSessions(userId, exceptSessionId = null, client = null) {
  await (client || db).query('DELETE FROM sessions WHERE user_id=$1 AND ($2::uuid IS NULL OR id <> $2)', [userId, exceptSessionId]);
}

/** Attach req.user / req.session when the cookie maps to a valid, unexpired session. */
async function loadSession(req, res, next) {
  req.user = null;
  req.session = null;
  const token = req.cookies && req.cookies[config.cookieName];
  if (!token || typeof token !== 'string' || token.length > 200) return next();
  try {
    const { rows } = await db.query(
      `SELECT s.id AS session_id, s.csrf_token,
              (s.expires_at > now() AND s.last_seen_at > now() - make_interval(mins => $2)) AS valid,
              (now() - s.last_seen_at) > interval '60 seconds' AS stale,
              u.id, u.email, u.is_active, r.name AS role, p.full_name
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         JOIN roles r ON r.id = u.role_id
         LEFT JOIN user_profiles p ON p.user_id = u.id
        WHERE s.token_hash = $1`, [sha256(token), config.sessionIdleMinutes]);
    const row = rows[0];
    if (!row || !row.valid || !row.is_active) {
      if (row) await db.query('DELETE FROM sessions WHERE id=$1', [row.session_id]);
      clearCookie(res);
      return next();
    }
    if (row.stale) await db.query('UPDATE sessions SET last_seen_at = now() WHERE id=$1', [row.session_id]);
    req.user = { id: row.id, email: row.email, role: row.role, fullName: row.full_name || '' };
    req.session = { id: row.session_id, csrfToken: row.csrf_token };
    return next();
  } catch (err) {
    return next(err);
  }
}

const requireAuth = (req, res, next) => (req.user ? next() : next(unauthorized()));
const requireAdmin = (req, res, next) => {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== 'admin') return next(forbidden('Administrator access is required.'));
  return next();
};

module.exports = { createSession, destroySession, revokeUserSessions, loadSession, requireAuth, requireAdmin };
