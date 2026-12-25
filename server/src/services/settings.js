'use strict';
const db = require('../db');

async function getSetting(key, client = db) {
  const { rows } = await client.query('SELECT value FROM settings WHERE key=$1', [key]);
  return rows[0] ? rows[0].value : null;
}

async function setSetting(key, value, userId, client = db) {
  await client.query(
    `INSERT INTO settings (key, value, updated_by) VALUES ($1,$2::jsonb,$3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [key, JSON.stringify(value), userId || null]);
}

/** Current certificate price (configurable by an administrator; default USD 20 = 2000 cents). */
async function certificatePricing(client = db) {
  const [cents, currency] = await Promise.all([getSetting('certificate_price_cents', client), getSetting('certificate_currency', client)]);
  return { priceCents: Number.isInteger(cents) ? cents : 2000, currency: typeof currency === 'string' ? currency : 'USD' };
}

module.exports = { getSetting, setSetting, certificatePricing };
