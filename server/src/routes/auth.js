'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const rl = require('../middleware/rateLimit');
const { validate } = require('../middleware/validate');
const { hashPassword, verifyPassword, dummyVerify, passwordProblem } = require('../lib/password');
const { createSession, destroySession, revokeUserSessions, requireAuth } = require('../middleware/session');
const { randomToken, sha256 } = require('../lib/tokens');
const { sendMail } = require('../lib/mailer');
const { badRequest, unauthorized, conflict, tooMany } = require('../errors');
const { notify } = require('../lib/notify');
const { audit } = require('../lib/audit');
const { issueCode, checkCode } = require('../services/verification');
const { sendWelcome } = require('../services/announcements');
const { isConfigured } = require('../lib/mailer');
const { forbidden } = require('../errors');

const router = express.Router();
const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254);
const name = z.string().trim().min(2, 'Enter your full name.').max(120);
const pub = (u, role = 'student') => ({ id: u.id, email: u.email, fullName: u.full_name || u.fullName || '', role: u.role || role });

router.post('/register', rl.register, validate(z.object({ fullName: name, email, password: z.string().max(200), marketingOptIn: z.boolean().optional() })), async (req, res) => {
  const { fullName, email: em, password } = req.body;
  const optIn = req.body.marketingOptIn !== false;
  const problem = passwordProblem(password, em);
  if (problem) throw badRequest(problem, { password: problem }, 'VALIDATION');
  const hash = await hashPassword(password);
  const user = await db.withTx(async (c) => {
    const { rows: ex } = await c.query('SELECT id, email_verified_at FROM users WHERE email=$1 FOR UPDATE', [em]);
    if (ex[0]) {
      if (ex[0].email_verified_at) throw conflict('An account with this email already exists. Try signing in.', 'EMAIL_TAKEN', { email: 'Already registered' });
      // An earlier sign-up was never verified: let the real owner of the address start over (nobody could have used it).
      await c.query('UPDATE users SET password_hash=$2, marketing_opt_in=$3 WHERE id=$1', [ex[0].id, hash, optIn]);
      await c.query('UPDATE user_profiles SET full_name=$2 WHERE user_id=$1', [ex[0].id, fullName]);
      return { id: ex[0].id, email: em };
    }
    const { rows } = await c.query('INSERT INTO users (email, password_hash, role_id, marketing_opt_in) VALUES ($1,$2,1,$3) RETURNING id, email', [em, hash, optIn]);
    await c.query('INSERT INTO user_profiles (user_id, full_name) VALUES ($1,$2)', [rows[0].id, fullName]);
    return rows[0];
  });
  // The account exists but cannot sign in until the emailed code is entered.
  await issueCode({ id: user.id, email: user.email, fullName }, { force: true });
  res.status(202).json({ verificationRequired: true, email: user.email, emailConfigured: isConfigured(),
    message: 'We sent a 6-digit code to your email. Enter it to finish creating your account.' });
});

router.post('/verify-email', rl.verifyCode, validate(z.object({ email, code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.') })), async (req, res) => {
  const { email: em, code } = req.body;
  const { rows } = await db.query(
    `SELECT u.*, r.name AS role, p.full_name FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.email=$1`, [em]);
  const u = rows[0];
  const bad = (msg, c = 'INVALID_CODE') => badRequest(msg, { code: msg }, c);
  if (!u || !u.is_active) throw bad('That code is not correct. Check the email and try again.');
  if (u.email_verified_at) throw bad('This email is already verified. Please sign in.', 'ALREADY_VERIFIED');
  const r = await checkCode(u.id, code);
  if (!r.ok) {
    if (r.reason === 'wrong') throw bad(`That code is not correct. ${r.left} attempt${r.left === 1 ? '' : 's'} left.`);
    throw bad('This code has expired or was used too many times. Request a new code.', 'CODE_EXPIRED');
  }
  await db.withTx(async (c) => {
    await c.query('UPDATE users SET email_verified_at=now(), last_login_at=now() WHERE id=$1', [u.id]);
    await notify(c, u.id, 'welcome', 'Welcome to The Fairy Folio', 'Your account is ready. Browse the Career & Internship programme to get started.', '#/careers');
    await audit({ actorId: u.id, ip: req.ip }, 'auth.email_verified', 'user', u.id, null, c);
  });
  sendWelcome(u.id).catch((e) => require('../logger').warn('Welcome email failed', { err: e }));
  const csrf = await createSession(req, res, u.id);
  res.json({ user: pub(u), csrfToken: csrf });
});

router.post('/resend-verification', rl.forgot, validate(z.object({ email })), async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.email, p.full_name FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.email=$1 AND u.is_active AND u.email_verified_at IS NULL`, [req.body.email]);
  if (rows[0]) await issueCode({ id: rows[0].id, email: rows[0].email, fullName: rows[0].full_name });   // throws 429 during the cooldown
  res.json({ ok: true, message: 'If this email is waiting for verification, a new code has been sent.' });
});

// Unsubscribe from announcement emails: a confirmation page (GET), and the actual change (POST, also used by mail apps' one-click button).
const unsubPage = (inner) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The Fairy Folio — email updates</title></head>
<body style="margin:0;background:#fff8ec;font-family:Segoe UI,Arial,sans-serif;color:#3b2a4a"><div style="max-width:460px;margin:60px auto;background:#fff;border:1px solid #eadfcf;border-radius:16px;padding:32px;text-align:center">
<div style="font-family:Georgia,serif;font-size:24px;font-weight:bold">The Fairy Folio</div>${inner}</div></body></html>`;
const TOKEN_RE = /^[a-f0-9]{64}$/;
router.get('/unsubscribe', async (req, res) => {
  const t = String(req.query.token || '');
  res.type('html').send(unsubPage(!TOKEN_RE.test(t)
    ? '<p>This link is not valid.</p>'
    : `<p>Stop receiving emails about new books and updates?</p><form method="post" action="/api/auth/unsubscribe?token=${t}"><button style="background:#6b4a86;color:#fff;border:0;border-radius:999px;padding:12px 26px;font-weight:bold;font-size:15px;cursor:pointer">Yes, unsubscribe me</button></form>
      <p style="font-size:13px;color:#7a6a88">You will still get essential emails such as verification codes and password resets.</p>`));
});
router.post('/unsubscribe', async (req, res) => {
  const t = String(req.query.token || '');
  if (TOKEN_RE.test(t)) await db.query('UPDATE users SET marketing_opt_in=false WHERE unsubscribe_token=$1', [t]);
  if (req.is('json') || !req.accepts('html')) return res.json({ ok: true });
  res.type('html').send(unsubPage('<p>You’re unsubscribed. We won’t send you updates about new books any more.</p><p style="font-size:13px;color:#7a6a88">You will still get essential emails such as password resets.</p>'));
});

router.post('/login', rl.login, validate(z.object({ email, password: z.string().min(1).max(200) })), async (req, res) => {
  const { email: em, password } = req.body;
  const { rows } = await db.query(
    `SELECT u.*, r.name AS role, p.full_name FROM users u JOIN roles r ON r.id=u.role_id LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.email=$1`, [em]);
  const u = rows[0];
  const fail = () => unauthorized('Incorrect email or password.', 'BAD_CREDENTIALS');
  if (!u) { await dummyVerify(password); throw fail(); }
  if (u.locked_until && u.locked_until > new Date()) {
    await dummyVerify(password);
    throw tooMany('This account is temporarily locked after too many failed attempts. Please try again later or reset your password.');
  }
  const ok = await verifyPassword(password, u.password_hash);
  if (!ok || !u.is_active) {
    if (!ok) {
      const { rows: f } = await db.query(
        `UPDATE users SET failed_login_count = failed_login_count + 1,
           locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
         WHERE id=$1 RETURNING failed_login_count`, [u.id, config.security.loginMaxFailures, config.security.loginLockMinutes]);
      if (f[0].failed_login_count >= config.security.loginMaxFailures) await db.query('UPDATE users SET failed_login_count=0 WHERE id=$1', [u.id]);
    }
    throw fail();
  }
  if (!u.email_verified_at) {
    // Right password, but the email was never verified: send a fresh code (if the cooldown allows) and ask for it.
    try { await issueCode({ id: u.id, email: u.email, fullName: u.full_name }); } catch (_) { /* cooldown: the previous code is still valid */ }
    throw forbidden('Please verify your email first. We sent a 6-digit code to your inbox.', 'EMAIL_NOT_VERIFIED');
  }
  await db.query('UPDATE users SET failed_login_count=0, locked_until=NULL, last_login_at=now() WHERE id=$1', [u.id]);
  const csrf = await createSession(req, res, u.id);
  res.json({ user: pub(u), csrfToken: csrf });
});

router.post('/logout', async (req, res) => { await destroySession(req, res); res.json({ ok: true }); });

router.get('/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json({ user: pub(req.user), csrfToken: req.session.csrfToken });
});

router.post('/forgot-password', rl.forgot, validate(z.object({ email })), async (req, res) => {
  const { rows } = await db.query('SELECT id, email FROM users WHERE email=$1 AND is_active', [req.body.email]);
  if (rows[0]) {
    const token = randomToken(32);
    await db.query(
      `INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2, now() + make_interval(mins => $3))`,
      [rows[0].id, sha256(token), config.security.resetTokenMinutes]);
    const link = `${config.publicBaseUrl}/#/reset-password?token=${token}`;
    await sendMail({ to: rows[0].email, subject: 'The Fairy Folio — reset your password',
      text: `We received a request to reset your password. Open this link within ${config.security.resetTokenMinutes} minutes:\n\n${link}\n\nIf you did not ask for this, ignore this email.` });
  }
  res.json({ ok: true, message: 'If an account exists for that email, a reset link has been sent.' });
});

router.post('/reset-password', rl.forgot, validate(z.object({ token: z.string().min(20).max(200), password: z.string().max(200) })), async (req, res) => {
  const { token, password } = req.body;
  await db.withTx(async (c) => {
    const { rows } = await c.query(
      'SELECT * FROM password_resets WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now() FOR UPDATE', [sha256(token)]);
    if (!rows[0]) throw badRequest('This reset link is invalid or has expired. Please request a new one.', undefined, 'INVALID_TOKEN');
    const { rows: u } = await c.query('SELECT email FROM users WHERE id=$1', [rows[0].user_id]);
    const problem = passwordProblem(password, u[0].email);
    if (problem) throw badRequest(problem, { password: problem }, 'VALIDATION');
    await c.query('UPDATE users SET password_hash=$2, failed_login_count=0, locked_until=NULL WHERE id=$1', [rows[0].user_id, await hashPassword(password)]);
    await c.query('UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [rows[0].user_id]);
    await revokeUserSessions(rows[0].user_id, null, c);
    await audit({ actorId: rows[0].user_id, ip: req.ip }, 'auth.password_reset', 'user', rows[0].user_id, null, c);
  });
  res.json({ ok: true });
});

router.post('/change-password', requireAuth, validate(z.object({ currentPassword: z.string().max(200), newPassword: z.string().max(200) })), async (req, res) => {
  const { rows } = await db.query('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
  if (!(await verifyPassword(req.body.currentPassword, rows[0].password_hash))) throw badRequest('Your current password is incorrect.', { currentPassword: 'Incorrect' }, 'VALIDATION');
  const problem = passwordProblem(req.body.newPassword, req.user.email);
  if (problem) throw badRequest(problem, { newPassword: problem }, 'VALIDATION');
  await db.query('UPDATE users SET password_hash=$2 WHERE id=$1', [req.user.id, await hashPassword(req.body.newPassword)]);
  await revokeUserSessions(req.user.id, req.session.id);
  res.json({ ok: true });
});

module.exports = router;
