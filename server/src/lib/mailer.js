'use strict';
/**
 * Email integration point.
 * Every outgoing message is written to the `email_outbox` table first.
 *  - If SMTP_* variables are set, it is sent with nodemailer and marked sent/failed.
 *  - If not, it stays "queued" (nothing is sent, nothing is faked) and, in development,
 *    is printed to the server console so you can follow password-reset links.
 * No email credentials are invented or bundled.
 */
const config = require('../config');
const db = require('../db');
const log = require('../logger');

let transport = null;
function getTransport() {
  if (!config.mail.smtpHost) return null;
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: config.mail.smtpHost,
      port: config.mail.smtpPort,
      secure: config.mail.smtpSecure,
      auth: config.mail.smtpUser ? { user: config.mail.smtpUser, pass: config.mail.smtpPass } : undefined,
    });
  }
  return transport;
}

async function sendMail({ to, subject, text }) {
  let id;
  try {
    const { rows } = await db.query(
      'INSERT INTO email_outbox (to_email, subject, body_text) VALUES ($1,$2,$3) RETURNING id', [to, subject, text]);
    id = rows[0].id;
    if (config.mail.logToConsole) console.log(`\n--- EMAIL (dev console) -----------------\nTo: ${to}\nSubject: ${subject}\n\n${text}\n-----------------------------------------\n`);
    const t = getTransport();
    if (!t) return { queued: true, sent: false };
    try {
      await t.sendMail({ from: config.mail.from, to, subject, text });
      await db.query("UPDATE email_outbox SET status='sent', sent_at=now() WHERE id=$1", [id]);
      return { queued: true, sent: true };
    } catch (err) {
      await db.query("UPDATE email_outbox SET status='failed', error=$2 WHERE id=$1", [id, String(err.message).slice(0, 500)]);
      log.warn('Email send failed', { err });
      return { queued: true, sent: false };
    }
  } catch (err) {
    log.error('Could not queue email', { err });
    return { queued: false, sent: false };
  }
}

module.exports = { sendMail };
