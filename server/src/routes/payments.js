'use strict';
const express = require('express');
const config = require('../config');
const db = require('../db');
const { requireAuth } = require('../middleware/session');
const svc = require('../services/payments');
const payments = require('../payments');
const log = require('../logger');
const { notFound } = require('../errors');

const router = express.Router();

router.get('/config', (req, res) => {
  const p = payments.getOnlineProvider();
  res.json({ onlinePaymentsAvailable: !!p, provider: p ? p.name : null });
});

// Gateway server-to-server callback and browser return. Both are HINTS: the server re-verifies with the gateway.
router.all('/callback/:provider', express.urlencoded({ extended: false, limit: '50kb' }), async (req, res) => {
  try { await svc.handleGatewayNotification(req.params.provider, req); } catch (err) { log.warn('Gateway callback not applied', { err }); }
  res.status(200).json({ received: true });
});
router.all('/return', express.urlencoded({ extended: false, limit: '50kb' }), async (req, res) => {
  const provider = config.payments.provider;
  let target = '#/dashboard';
  try {
    const out = await svc.handleGatewayNotification(provider, req);
    target = out.payment && out.payment.status === 'succeeded' ? '#/dashboard?payment=success' : '#/dashboard?payment=pending';
    if (out.failed) target = '#/dashboard?payment=failed';
  } catch (err) { log.warn('Payment return not verified', { err }); target = '#/dashboard?payment=unverified'; }
  res.redirect(303, `${config.publicBaseUrl}/${target}`);
});

router.get('/mine', requireAuth, async (req, res) => {
  const { rows } = await db.query(
    `SELECT id, purpose, provider, amount_cents, currency, status, created_at FROM payments WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`, [req.user.id]);
  res.json({ payments: rows.map((p) => ({ id: p.id, purpose: p.purpose, provider: p.provider, amountCents: p.amount_cents, currency: p.currency, status: p.status, createdAt: p.created_at })) });
});
router.get('/:id', requireAuth, async (req, res) => {
  const { rows } = await db.query('SELECT id, status FROM payments WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!rows[0]) throw notFound('Payment not found');
  res.json({ payment: rows[0] });
});

module.exports = router;
