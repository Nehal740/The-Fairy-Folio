'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { requireAuth } = require('../middleware/session');
const { validate } = require('../middleware/validate');
const { notFound, forbidden } = require('../errors');
const certs = require('../services/certificates');
const { renderCertificatePdf } = require('../services/certificatePdf');
const { CERT_ID_RE } = require('../lib/tokens');
const pay = require('../services/payments');

const router = express.Router();
router.use(requireAuth);
const courseParam = z.object({ courseId: z.string().uuid() });

router.get('/eligibility/:courseId', validate(courseParam, 'params'), async (req, res) => {
  const el = await certs.eligibility(db, req.user, req.params.courseId);
  res.json({ eligible: el.eligible, reason: el.reason, certificate: el.certificate, request: el.request, price: el.pricing });
});

router.post('/request', validate(courseParam), async (req, res) => {
  const out = await db.withTx((c) => certs.requestCertificate(c, req.user, req.body.courseId));
  res.status(out.created ? 201 : 200).json({ request: { id: out.request.id, status: out.request.status, priceCents: out.request.price_cents, currency: out.request.currency }, issued: !!out.certificate });
});

// Online payment for a certificate (only works when a real gateway is configured; otherwise an honest 503).
router.post('/request/:id/pay', validate(z.object({ id: z.string().uuid() }), 'params'), async (req, res) => {
  res.json(await pay.startCertificatePayment(req.user, req.params.id));
});

router.get('/:publicId/pdf', async (req, res) => {
  const id = String(req.params.publicId).toUpperCase();
  if (!CERT_ID_RE.test(id)) throw notFound('Certificate not found');
  const { rows } = await db.query('SELECT * FROM certificates WHERE public_id=$1', [id]);
  const c = rows[0];
  if (!c || (c.user_id !== req.user.id && req.user.role !== 'admin')) throw notFound('Certificate not found');
  if (c.status !== 'valid') throw forbidden('This certificate has been revoked.', 'REVOKED');
  const pdf = await renderCertificatePdf(c);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Fairy-Folio-Certificate-${c.public_id}.pdf"`, 'X-Content-Type-Options': 'nosniff' });
  res.send(pdf);
});

module.exports = router;
