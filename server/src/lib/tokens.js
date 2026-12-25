'use strict';
const crypto = require('crypto');

const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function safeEqual(a, b) {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

// No 0/O/1/I/L to keep certificate IDs readable when typed from a printout.
const ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** e.g. FF-7K3M-9QXA-2PD4  (12 random characters ≈ 59 bits — not guessable) */
function certificateId() {
  let s = '';
  for (let i = 0; i < 12; i++) s += ID_ALPHABET[crypto.randomInt(ID_ALPHABET.length)];
  return `FF-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}
const CERT_ID_RE = /^FF-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

function merchantOrderId(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

module.exports = { randomToken, sha256, safeEqual, certificateId, CERT_ID_RE, merchantOrderId };
