'use strict';
const db = require('../db');
const config = require('../config');
const { notFound, forbidden, conflict, unavailable, badRequest } = require('../errors');
const { merchantOrderId } = require('../lib/tokens');
const { notify } = require('../lib/notify');
const payments = require('../payments');
const { loadCourse, createEnrollment } = require('./enrollment');
const { evaluateCoupon } = require('./coupons');
const { issueCertificate } = require('./certificates');
const { audit } = require('../lib/audit');

/** Starts a gateway payment for a course. Price is recomputed server-side, never taken from the browser. */
async function startCoursePayment(user, courseId, pricing) {
  const provider = payments.getOnlineProvider();
  if (!provider) throw unavailable('Online payment is not available yet.', 'PAYMENTS_UNAVAILABLE');
  const { rows } = await db.query(
    `INSERT INTO payments (user_id, purpose, course_id, provider, merchant_order_id, amount_cents, currency, status, raw)
     VALUES ($1,'course',$2,$3,$4,$5,$6,'created',$7::jsonb) RETURNING *`,
    [user.id, courseId, provider.name, merchantOrderId('FFC'), pricing.finalPriceCents, pricing.currency,
      JSON.stringify({ couponId: pricing.coupon ? pricing.coupon.id : null, discountCents: pricing.discountCents })]);
  const payment = rows[0];
  const out = await provider.initiate({ payment, user, returnUrl: `${config.publicBaseUrl}/api/payments/return` });
  await db.query("UPDATE payments SET status='pending', provider_ref=COALESCE($2, provider_ref) WHERE id=$1", [payment.id, out.providerRef || null]);
  return { payment: { id: payment.id, status: 'pending' }, checkout: out.checkout };
}

async function startCertificatePayment(user, requestId) {
  const provider = payments.getOnlineProvider();
  if (!provider) throw unavailable('Online payment is not available yet. You can pay by an administrator-verified method; see Certificate Policy.', 'PAYMENTS_UNAVAILABLE');
  const { rows: r } = await db.query('SELECT * FROM certificate_requests WHERE id=$1 AND user_id=$2', [requestId, user.id]);
  const req = r[0];
  if (!req) throw notFound('Certificate request not found');
  if (!['requested', 'payment_pending'].includes(req.status)) throw conflict('This request cannot be paid.', 'BAD_STATE');
  const { rows } = await db.query(
    `INSERT INTO payments (user_id, purpose, enrollment_id, certificate_request_id, provider, merchant_order_id, amount_cents, currency, status)
     VALUES ($1,'certificate',$2,$3,$4,$5,$6,$7,'created') RETURNING *`,
    [user.id, req.enrollment_id, req.id, provider.name, merchantOrderId('FFX'), req.price_cents, req.currency]);
  const out = await provider.initiate({ payment: rows[0], user, returnUrl: `${config.publicBaseUrl}/api/payments/return` });
  await db.query("UPDATE payments SET status='pending', provider_ref=COALESCE($2, provider_ref) WHERE id=$1", [rows[0].id, out.providerRef || null]);
  await db.query("UPDATE certificate_requests SET status='payment_pending' WHERE id=$1 AND status='requested'", [req.id]);
  return { payment: { id: rows[0].id, status: 'pending' }, checkout: out.checkout };
}

/**
 * The ONLY place a payment becomes "succeeded". Idempotent; checks amount and currency against our record.
 * `result` comes from provider.verify() (server-to-server) or from an admin recording a manual payment.
 */
async function confirmPayment(paymentId, result, { adminId = null } = {}) {
  return db.withTx(async (client) => {
    const { rows } = await client.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [paymentId]);
    const p = rows[0];
    if (!p) throw notFound('Payment not found');
    if (p.status === 'succeeded') return { payment: p, already: true };
    if (['refunded', 'refund_pending'].includes(p.status)) return { payment: p, already: true };
    if (result.status === 'pending') return { payment: p, pending: true };
    if (result.status !== 'succeeded') {
      await client.query("UPDATE payments SET status='failed', failure_reason=$2, raw=COALESCE($3::jsonb, raw) WHERE id=$1",
        [p.id, result.reason || 'Payment was not completed', result.raw ? JSON.stringify(result.raw) : null]);
      await notify(client, p.user_id, 'payment_failed', 'Payment not completed', 'Your payment could not be completed. No charge was confirmed. You can try again.', '#/dashboard', { email: true });
      if (p.purpose === 'certificate') await client.query("UPDATE certificate_requests SET status='requested' WHERE id=$1 AND status='payment_pending'", [p.certificate_request_id]);
      return { payment: { ...p, status: 'failed' }, failed: true };
    }
    if (Number(result.amountCents) !== p.amount_cents || String(result.currency).toUpperCase() !== String(p.currency).toUpperCase()) {
      // Commit the failure (do not throw: that would roll the status change back) and never grant access.
      await client.query("UPDATE payments SET status='failed', failure_reason='Amount or currency mismatch', raw=$2::jsonb WHERE id=$1", [p.id, JSON.stringify(result.raw || {})]);
      await audit({ actorId: p.user_id }, 'payment.amount_mismatch', 'payment', p.id, { expected: p.amount_cents, got: result.amountCents }, client);
      if (p.purpose === 'certificate') await client.query("UPDATE certificate_requests SET status='requested' WHERE id=$1 AND status='payment_pending'", [p.certificate_request_id]);
      return { payment: { ...p, status: 'failed' }, failed: true, mismatch: true };
    }
    await client.query(
      "UPDATE payments SET status='succeeded', verified_at=now(), verified_by=$2, provider_ref=COALESCE($3, provider_ref), raw=COALESCE($4::jsonb, raw) WHERE id=$1",
      [p.id, adminId, result.providerRef || null, result.raw ? JSON.stringify(result.raw) : null]);
    const { rows: u } = await client.query('SELECT id, email FROM users WHERE id=$1', [p.user_id]);
    if (p.purpose === 'course') {
      const course = await loadCourse(client, p.course_id);
      const meta = p.raw || {};
      let coupon = null;
      if (meta.couponId) {
        const { rows: c } = await client.query('SELECT id FROM coupons WHERE id=$1', [meta.couponId]);
        coupon = c[0] || null;
      }
      const { rows: ex } = await client.query('SELECT id FROM enrollments WHERE user_id=$1 AND course_id=$2', [p.user_id, p.course_id]);
      if (!ex[0]) {
        const e = await createEnrollment(client, { user: u[0], course, source: 'payment', pricePaidCents: p.amount_cents, coupon, discountCents: meta.discountCents || 0 });
        await client.query('UPDATE payments SET enrollment_id=$2 WHERE id=$1', [p.id, e.id]);
      }
    } else {
      await client.query("UPDATE certificate_requests SET status='paid' WHERE id=$1 AND status IN ('requested','payment_pending')", [p.certificate_request_id]);
      await issueCertificate(client, { requestId: p.certificate_request_id, issuedBy: adminId });
    }
    return { payment: { ...p, status: 'succeeded' } };
  });
}

/** Browser return or gateway callback. Treated as a hint only: we re-verify with the gateway. */
async function handleGatewayNotification(providerName, req) {
  const adapter = payments.getAdapter(providerName);
  if (!adapter) throw badRequest('Unknown provider');
  const hint = adapter.parseCallback(req);
  const { rows } = await db.query('SELECT * FROM payments WHERE merchant_order_id=$1 AND provider=$2', [hint.merchantOrderId, providerName]);
  const p = rows[0];
  if (!p) throw notFound('Payment not found');
  if (hint.eventId) {
    const ins = await db.query(
      `INSERT INTO payment_events (payment_id, provider, event_id, kind, payload) VALUES ($1,$2,$3,'callback',$4::jsonb)
       ON CONFLICT DO NOTHING RETURNING id`, [p.id, providerName, hint.eventId, JSON.stringify({ merchantOrderId: hint.merchantOrderId })]);
    if (!ins.rows[0] && p.status === 'succeeded') return { payment: p, already: true };
  }
  const result = await adapter.verify({ payment: p });
  await db.query(`INSERT INTO payment_events (payment_id, provider, kind, payload) VALUES ($1,$2,'verify',$3::jsonb)`,
    [p.id, providerName, JSON.stringify({ status: result.status })]);
  return confirmPayment(p.id, result);
}

/** Admin records an offline payment (bank transfer etc.) for a certificate request after checking it. */
async function recordManualCertificatePayment(adminCtx, requestId, { reference, note }) {
  const { rows: r } = await db.query('SELECT * FROM certificate_requests WHERE id=$1', [requestId]);
  const req = r[0];
  if (!req) throw notFound('Certificate request not found');
  if (!['requested', 'payment_pending'].includes(req.status)) throw conflict('Request is not awaiting payment.', 'BAD_STATE');
  if (req.price_cents <= 0) throw badRequest('This request is free.');
  const { rows } = await db.query(
    `INSERT INTO payments (user_id, purpose, enrollment_id, certificate_request_id, provider, merchant_order_id, provider_ref, amount_cents, currency, status, note)
     VALUES ($1,'certificate',$2,$3,'manual',$4,$5,$6,$7,'pending',$8) RETURNING id`,
    [req.user_id, req.enrollment_id, req.id, merchantOrderId('FFM'), reference || null, req.price_cents, req.currency, note || '']);
  const res = await confirmPayment(rows[0].id, { status: 'succeeded', amountCents: req.price_cents, currency: req.currency, providerRef: reference || null, raw: { manual: true } }, { adminId: adminCtx.user.id });
  await audit(adminCtx, 'payment.manual_recorded', 'payment', rows[0].id, { requestId, reference });
  return res;
}

async function markRefund(adminCtx, paymentId, status, note) {
  if (!['refund_pending', 'refunded'].includes(status)) throw badRequest('Invalid refund status');
  const { rows } = await db.query("UPDATE payments SET status=$2, note=CASE WHEN $3='' THEN note ELSE $3 END WHERE id=$1 AND status IN ('succeeded','refund_pending') RETURNING *", [paymentId, status, note || '']);
  if (!rows[0]) throw conflict('Only succeeded payments can be marked for refund.', 'BAD_STATE');
  await audit(adminCtx, 'payment.refund_status', 'payment', paymentId, { status });
  return rows[0];
}

module.exports = { startCoursePayment, startCertificatePayment, confirmPayment, handleGatewayNotification, recordManualCertificatePayment, markRefund };
