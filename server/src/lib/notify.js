'use strict';
/** In-portal notification (always) + optional email through the mailer integration point. */
const db = require('../db');
const log = require('../logger');
const { sendMail } = require('./mailer');

/**
 * @param {object|null} client  pg client inside a transaction (so the notification commits with the change), or null
 */
async function notify(client, userId, type, title, body = '', link = null, { email = false } = {}) {
  const runner = client || db;
  try {
    await runner.query(
      'INSERT INTO notifications (user_id, type, title, body, link) VALUES ($1,$2,$3,$4,$5)', [userId, type, title, body, link]);
    if (email) {
      const { rows } = await runner.query('SELECT email FROM users WHERE id=$1', [userId]);
      if (rows[0]) {
        // Email is best-effort and never blocks or fails the business operation.
        sendMail({ to: rows[0].email, subject: `The Fairy Folio — ${title}`, text: `${body}\n\n— The Fairy Folio` }).catch(() => {});
      }
    }
  } catch (err) {
    // A client inside a failed transaction cannot continue; callers must not rely on notify() succeeding.
    log.warn('Notification failed', { err, type });
    if (client) throw err;
  }
}

module.exports = { notify };
