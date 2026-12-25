'use strict';
/**
 * Password hashing with scrypt (Node built-in, memory-hard, no native modules).
 * Stored format:  scrypt$<log2 N>$<r>$<p>$<salt b64>$<hash b64>
 * Parameters follow OWASP guidance (N=2^16, r=8, p=2 ≈ 64 MiB).
 */
const crypto = require('crypto');
const { promisify } = require('util');
const config = require('../config');

const scrypt = promisify(crypto.scrypt);
const PARAMS = { logN: 16, r: 8, p: 2 };
const KEYLEN = 64;
const maxmem = (logN, r) => 128 * (2 ** logN) * r * 2 + 1024 * 1024;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const { logN, r, p } = PARAMS;
  const key = await scrypt(password, salt, KEYLEN, { N: 2 ** logN, r, p, maxmem: maxmem(logN, r) });
  return ['scrypt', logN, r, p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  try {
    const [scheme, logN, r, p, saltB64, hashB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(hashB64, 'base64');
    const key = await scrypt(password, salt, expected.length, {
      N: 2 ** Number(logN), r: Number(r), p: Number(p), maxmem: maxmem(Number(logN), Number(r)),
    });
    return key.length === expected.length && crypto.timingSafeEqual(key, expected);
  } catch (_) {
    return false;
  }
}

// A real hash of a throw-away value, used so "unknown email" takes as long as "wrong password".
let dummy;
async function dummyVerify(password) {
  if (!dummy) dummy = await hashPassword('not-a-real-password-' + crypto.randomBytes(8).toString('hex'));
  await verifyPassword(password, dummy);
}

const COMMON = new Set(['password', 'password1', '1234567890', 'qwertyuiop', 'iloveyou12', 'letmein123', 'welcome123',
  'admin12345', 'fairyfolio', 'fairyfolio1', 'password123', 'qwerty12345', 'abc1234567', '0123456789']);

/** Returns an error message, or null if the password is acceptable. */
function passwordProblem(password, email = '') {
  const min = config.security.passwordMinLength;
  if (typeof password !== 'string') return 'Password is required.';
  if (password.length < min) return `Password must be at least ${min} characters long.`;
  if (password.length > 128) return 'Password must be 128 characters or fewer.';
  if (/^\d+$/.test(password)) return 'Password cannot be only numbers.';
  if (COMMON.has(password.toLowerCase())) return 'That password is too common. Please choose another.';
  if (email && password.toLowerCase() === String(email).toLowerCase()) return 'Password cannot be your email address.';
  return null;
}

module.exports = { hashPassword, verifyPassword, dummyVerify, passwordProblem };
