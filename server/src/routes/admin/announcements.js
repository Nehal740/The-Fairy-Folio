'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../../db');
const log = require('../../logger');
const { validate } = require('../../middleware/validate');
const { audit } = require('../../lib/audit');
const { sendAnnouncement, countSubscribers } = require('../../services/announcements');
const mailer = require('../../lib/mailer');

const router = express.Router();
const body = z.object({
  subject: z.string().trim().min(3).max(150),
  headline: z.string().trim().min(3).max(120),
  body: z.string().trim().min(10).max(4000),
  linkPath: z.string().trim().max(300).regex(/^\/(#\/[\w\-./?=&%]*)?$|^$/, 'Use a path on this site such as /#/category/book-cover').optional().or(z.literal('')),
  imageUrl: z.string().trim().max(300).regex(/^\/assets\/[\w\-./]+$/, 'Use an image path on this site such as /assets/img/portfolio/...').optional().or(z.literal('')),
  dryRun: z.boolean().optional(),
});

router.get('/announcements', async (req, res) => {
  const { rows } = await db.query('SELECT id, subject, headline, source, recipients, created_at FROM announcements ORDER BY created_at DESC LIMIT 50');
  res.json({ announcements: rows, subscribers: await countSubscribers(), smtpConfigured: mailer.isConfigured() });
});

/** Send to everyone who verified their email and kept "email me about new books and updates" on. dryRun only counts. */
router.post('/announcements', validate(body), async (req, res) => {
  const { dryRun, ...a } = req.body;
  const subscribers = await countSubscribers();
  if (dryRun) return res.json({ dryRun: true, recipients: subscribers, smtpConfigured: mailer.isConfigured() });
  if (!mailer.isConfigured()) return res.status(409).json({ error: { code: 'SMTP_NOT_CONFIGURED', message: 'Email (SMTP) is not configured on this server, so nothing can be sent. See docs/EMAIL_SETUP.md.' } });
  await audit(req, 'announcement.send', 'announcement', null, { subject: a.subject, recipients: subscribers });
  // Sending is paced (about 1 email per 1.5 s) so it continues in the background.
  sendAnnouncement({ ...a, linkPath: a.linkPath || null, imageUrl: a.imageUrl || null, createdBy: req.user.id })
    .catch((e) => log.error('Announcement failed', { err: e }));
  res.status(202).json({ ok: true, recipients: subscribers, message: `Sending to ${subscribers} subscriber(s) in the background.` });
});

module.exports = router;
