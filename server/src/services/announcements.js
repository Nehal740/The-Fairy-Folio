'use strict';
/** Welcome email and announcement emails (new books / updates) to verified, opted-in users. */
const db = require('../db');
const config = require('../config');
const log = require('../logger');
const mailer = require('../lib/mailer');
const { welcomeEmail, announcementEmail } = require('../lib/emailTemplates');

const unsubUrl = (token) => `${String(config.publicBaseUrl).replace(/\/$/, '')}/api/auth/unsubscribe?token=${token}`;
const listHeaders = (url) => ({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Sent once, right after the email is verified. Safe to call twice. */
async function sendWelcome(userId) {
  const { rows } = await db.query(
    `UPDATE users SET welcome_sent_at = now() WHERE id=$1 AND welcome_sent_at IS NULL AND email_verified_at IS NOT NULL
     RETURNING email, unsubscribe_token, (SELECT full_name FROM user_profiles WHERE user_id=users.id) AS full_name`, [userId]);
  if (!rows[0]) return { sent: false };
  const u = rows[0];
  const url = unsubUrl(u.unsubscribe_token);
  const mail = welcomeEmail({ name: u.full_name, unsubscribeUrl: url });
  return mailer.sendMail({ to: u.email, ...mail, kind: 'welcome', headers: listHeaders(url) });
}

async function subscribers() {
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.unsubscribe_token FROM users u
     WHERE u.is_active AND u.email_verified_at IS NOT NULL AND u.marketing_opt_in ORDER BY u.created_at LIMIT $1`, [config.announce.maxRecipients]);
  return rows;
}
async function countSubscribers() {
  const { rows } = await db.query('SELECT count(*)::int AS n FROM users WHERE is_active AND email_verified_at IS NOT NULL AND marketing_opt_in');
  return rows[0].n;
}

/**
 * Emails every subscriber (one message each, never a visible list of addresses).
 * Resolves when all messages were handed to the mail server.
 */
async function sendAnnouncement({ subject, headline, body, linkPath = null, imageUrl = null, items = [], source = 'admin', createdBy = null }) {
  const subs = await subscribers();
  const { rows } = await db.query(
    'INSERT INTO announcements (subject, headline, body, link_path, image_url, source, recipients, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
    [subject, headline, body, linkPath, imageUrl, source, subs.length, createdBy]);
  let sent = 0; let failed = 0;
  for (const s of subs) {
    const url = unsubUrl(s.unsubscribe_token);
    const mail = announcementEmail({ subject, headline, body, linkPath, imageUrl, items, unsubscribeUrl: url });
    const r = await mailer.sendMail({ to: s.email, ...mail, kind: 'announcement', headers: listHeaders(url) });
    if (r.sent) sent++; else failed++;
    if (mailer.isConfigured() && config.announce.sendDelayMs > 0) await sleep(config.announce.sendDelayMs);
  }
  log.info(`Announcement "${subject}": ${subs.length} recipient(s), ${sent} sent, ${failed} not sent`);
  return { id: rows[0].id, recipients: subs.length, sent, failed };
}

/**
 * Called by `npm run import:portfolio`: when NEW projects appeared, send one digest email.
 * Projects older than 7 days (e.g. the first import into an empty database) are marked as announced silently.
 * Without SMTP nothing is marked, so the announcement still goes out once email is set up.
 */
async function announceNewProjects() {
  if (!config.announce.autoNewProjects) return { skipped: 'disabled' };
  await db.query("UPDATE portfolio_projects SET announced_at = now() WHERE announced_at IS NULL AND created_at < now() - interval '7 days'");
  const { rows } = await db.query(
    `SELECT id, slug, title, category_slug, (SELECT src FROM project_images WHERE project_id=p.id ORDER BY sort_order LIMIT 1) AS image
     FROM portfolio_projects p WHERE announced_at IS NULL ORDER BY sort_order, title`);
  if (!rows.length) return { skipped: 'nothing new' };
  if (!mailer.isConfigured()) return { skipped: 'SMTP not configured', pending: rows.length };
  const cats = new Set(rows.map((r) => r.category_slug));
  const idOf = (r) => `${['childrens-book', 'book-cover'].includes(r.category_slug) ? 'book' : 'work'}-${r.slug}`;
  const one = rows.length === 1;
  const items = rows.map((r) => ({ title: r.title, path: `/#/project/${idOf(r)}` }));
  const res = await sendAnnouncement({
    subject: one ? `New from The Fairy Folio: ${rows[0].title}` : `${rows.length} new works from The Fairy Folio`,
    headline: one ? `Just added: ${rows[0].title}` : 'Fresh artwork has just landed ✨',
    body: one ? 'We’ve added a new piece to our portfolio. Take a look at the full gallery, credits and details.'
      : 'We’ve added new books and illustrations to our portfolio. Here’s what’s new:',
    linkPath: one ? items[0].path : (cats.size === 1 ? `/#/category/${[...cats][0]}` : '/#/'),
    imageUrl: one ? rows[0].image : null, items: one ? [] : items, source: 'portfolio',
  });
  await db.query('UPDATE portfolio_projects SET announced_at = now() WHERE id = ANY($1::bigint[])', [rows.map((r) => r.id)]);
  return { announced: rows.length, ...res };
}

module.exports = { sendWelcome, sendAnnouncement, announceNewProjects, countSubscribers, unsubUrl };
