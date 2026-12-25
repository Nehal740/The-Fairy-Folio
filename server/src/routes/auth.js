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

const router = express.Router();
const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254);
const name = z.string().trim().min(2, 'Enter your full name.').max(120);
const pub = (u, role = 'student') => ({ id: u.id, email: u.email, fullName: u.full_name || u.fullName || '', role: u.role || role });

router.post('/register', rl.register, validate(z.object({ fullName: name, email, password: z.string().max(200) })), async (req, res) => {
  const { fullName, email: em, password } = req.body;
  const problem = passwordProblem(password, em);
  if (problem) throw badRequest(problem, { password: problem }, 'VALIDATION');
  const hash = await hashPassword(password);
  const user = await db.withTx(async (c) => {
    try {
      const { rows } = await c.query('INSERT INTO users (email, password_hash, role_id) VALUES ($1,$2,1) RETURNING id, email', [em, hash]);
      await c.query('INSERT INTO user_profiles (user_id, full_name) VALUES ($1,$2)', [rows[0].id, fullName]);
      await notify(c, rows[0].id, 'welcome', 'Welcome to The Fairy Folio', 'Your account is ready. Browse the Career & Internship programme to get started.', '#/careers');
      return rows[0];
    } catch (e) {
      if (e.code === '23505') throw conflict('An account with this email already exists. Try signing in.', 'EMAIL_TAKEN', { email: 'Already registered' });
      throw e;
    }
  });
  const csrf = await createSession(req, res, user.id);
  res.status(201).json({ user: pub({ ...user, fullName }), csrfToken: csrf });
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
