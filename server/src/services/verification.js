'use strict';
/** 6-digit email verification codes: hashed at rest, short expiry, limited attempts, resend cooldown. */
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const { sha256, safeEqual } = require('../lib/tokens');
const { sendMail } = require('../lib/mailer');
const { verificationEmail } = require('../lib/emailTemplates');
const { tooMany } = require('../errors');

const hashCode = (userId, code) => sha256(`${userId}:${code}`);
const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

/** Creates and emails a fresh code. Respects the resend cooldown unless force=true. */
async function issueCode({ id, email, fullName }, { force = false } = {}) {
  if (!force) {
    const { rows } = await db.query('SELECT created_at FROM email_verifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [id]);
    if (rows[0]) {
      const wait = config.security.verifyResendSeconds - (Date.now() - new Date(rows[0].created_at).getTime()) / 1000;
      if (wait > 0) throw tooMany(`Please wait ${Math.ceil(wait)} seconds before requesting another code.`);
    }
  }
  const code = newCode();
  await db.withTx(async (c) => {
    await c.query('UPDATE email_verifications SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [id]);
    await c.query(`INSERT INTO email_verifications (user_id, code_hash, expires_at) VALUES ($1,$2, now() + make_interval(mins => $3))`,
      [id, hashCode(id, code), config.security.verifyCodeMinutes]);
  });
  const mail = verificationEmail({ name: fullName, code, minutes: config.security.verifyCodeMinutes });
  return sendMail({ to: email, ...mail, kind: 'verification' });
}

/** Returns true when the code is right (and consumes it). Wrong guesses count; too many burn the code. */
async function checkCode(userId, code) {
  return db.withTx(async (c) => {
    const { rows } = await c.query(
      'SELECT * FROM email_verifications WHERE user_id=$1 AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [userId]);
    const v = rows[0];
    if (!v) return { ok: false, reason: 'expired' };
    if (v.attempts >= config.security.verifyMaxAttempts) {
      await c.query('UPDATE email_verifications SET used_at=now() WHERE id=$1', [v.id]);
      return { ok: false, reason: 'too_many' };
    }
    if (!safeEqual(hashCode(userId, code), v.code_hash)) {
      await c.query('UPDATE email_verifications SET attempts=attempts+1 WHERE id=$1', [v.id]);
      const left = config.security.verifyMaxAttempts - v.attempts - 1;
      if (left <= 0) await c.query('UPDATE email_verifications SET used_at=now() WHERE id=$1', [v.id]);
      return { ok: false, reason: left <= 0 ? 'too_many' : 'wrong', left };
    }
    await c.query('UPDATE email_verifications SET used_at=now() WHERE id=$1', [v.id]);
    return { ok: true };
  });
}

module.exports = { issueCode, checkCode };
