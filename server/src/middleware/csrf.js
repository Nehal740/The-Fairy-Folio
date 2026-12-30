'use strict';
/**
 * CSRF defence, in layers:
 *  1. SameSite=Lax session cookie (browsers will not send it on cross-site POSTs).
 *  2. originGuard: a state-changing request whose Origin header is not this site is rejected.
 *  3. csrfGuard: every state-changing request from a signed-in user must carry the
 *     per-session token in the X-CSRF-Token header (the SPA reads it from /api/auth/me).
 */
const config = require('../config');
const { forbidden } = require('../errors');
const { safeEqual } = require('../lib/tokens');

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

// Pre-login endpoints: no session exists yet, protected by originGuard + rate limits.
const CSRF_EXEMPT = new Set(['/auth/login', '/auth/register', '/auth/forgot-password', '/auth/reset-password', '/auth/verify-email', '/auth/resend-verification', '/auth/unsubscribe']);

function originOf(url) { try { return new URL(url).origin; } catch (_) { return null; } }

function originGuard(req, res, next) {
  if (SAFE.has(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next(); // non-browser client (curl, server-to-server callback) — cannot be a CSRF vector
  const allowed = new Set([originOf(config.publicBaseUrl), `${req.protocol}://${req.get('host')}`, ...config.corsOrigins]);
  if (allowed.has(origin)) return next();
  return next(forbidden('Cross-site request blocked.', 'CSRF_ORIGIN'));
}

function csrfGuard(req, res, next) {
  if (SAFE.has(req.method) || !req.session || CSRF_EXEMPT.has(req.path)) return next();
  const sent = req.get('x-csrf-token');
  if (!sent || !safeEqual(sent, req.session.csrfToken)) return next(forbidden('Missing or invalid security token. Please refresh the page.', 'CSRF_TOKEN'));
  return next();
}

module.exports = { originGuard, csrfGuard };
