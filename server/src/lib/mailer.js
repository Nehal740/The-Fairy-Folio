'use strict';
/**
 * Email integration point.
 * Every outgoing message is written to the `email_outbox` table first.
 *  - If SMTP_* variables are set, it is sent with nodemailer (HTML + plain-text) and marked sent/failed.
 *  - If not, it stays "queued" (nothing is sent, nothing is faked) and, in development,
 *    is printed to the server console so you can follow verification codes and reset links.
 * No email credentials are invented or bundled.
 * Messages of kind 'verification' never keep the code in the outbox table (it is only in the email itself).
 */
const config = require('../config');
const db = require('../db');
const log = require('../logger');

let transport = null;
function isConfigured() { return !!config.mail.smtpHost; }
function getTransport() {
  if (!isConfigured()) return null;
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: config.mail.smtpHost,
      port: config.mail.smtpPort,
      secure: config.mail.smtpSecure,
      auth: config.mail.smtpUser ? { user: config.mail.smtpUser, pass: config.mail.smtpPass } : undefined,
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
    });
  }
  return transport;
}

// Tests read the most recent message per recipient from here (only when NODE_ENV=test).
const captured = new Map();

async function sendMail({ to, subject, text, html, kind = 'transactional', headers }) {
  let id;
  try {
    const hide = kind === 'verification';
    const { rows } = await db.query(
      'INSERT INTO email_outbox (to_email, subject, body_text, body_html, kind) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [to, subject, hide ? '(verification code hidden)' : text, hide ? null : (html || null), kind]);
    id = rows[0].id;
    if (config.isTest) captured.set(to, { subject, text, html, kind });
    if (config.mail.logToConsole) console.log(`\n--- EMAIL (dev console) -----------------\nTo: ${to}\nSubject: ${subject}\n\n${text}\n-----------------------------------------\n`);
    const t = getTransport();
    if (!t) return { queued: true, sent: false };
    try {
      await t.sendMail({ from: config.mail.from, to, subject, text, html, headers });
      await db.query("UPDATE email_outbox SET status='sent', sent_at=now(), attempts=attempts+1 WHERE id=$1", [id]);
      return { queued: true, sent: true };
    } catch (err) {
      await db.query("UPDATE email_outbox SET status='failed', error=$2, attempts=attempts+1 WHERE id=$1", [id, String(err.message).slice(0, 500)]);
      log.warn('Email send failed', { err });
      return { queued: true, sent: false };
    }
  } catch (err) {
    log.error('Could not queue email', { err });
    return { queued: false, sent: false };
  }
}

module.exports = { sendMail, isConfigured, captured };
