'use strict';
const db = require('../db');
const { notFound, conflict, forbidden } = require('../errors');
const { certificateId } = require('../lib/tokens');
const { notify } = require('../lib/notify');
const { certificatePricing } = require('./settings');
const { courseState } = require('./progress');

/** Eligibility is computed from backend facts only. */
async function eligibility(q, user, courseId) {
  const { rows } = await q.query(
    `SELECT e.*, c.title, c.slug, c.certificate_enabled FROM enrollments e JOIN courses c ON c.id=e.course_id
      WHERE e.user_id=$1 AND e.course_id=$2`, [user.id, courseId]);
  const e = rows[0];
  if (!e) throw notFound('Enrolment not found');
  const { state } = await courseState(q, e);
  const { rows: cert } = await q.query('SELECT public_id, status FROM certificates WHERE enrollment_id=$1', [e.id]);
  const { rows: req } = await q.query(
    `SELECT id, status, price_cents, currency FROM certificate_requests WHERE enrollment_id=$1 ORDER BY created_at DESC LIMIT 1`, [e.id]);
  const pricing = await certificatePricing(q);
  const eligible = e.certificate_enabled && e.status === 'completed' && state.complete;
  return {
    enrollment: e, eligible,
    reason: !e.certificate_enabled ? 'This course does not offer a certificate.' : !eligible ? 'Complete every mandatory lesson, quiz and assignment first.' : null,
    certificate: cert[0] ? { publicId: cert[0].public_id, status: cert[0].status } : null,
    request: req[0] ? { id: req[0].id, status: req[0].status, priceCents: req[0].price_cents, currency: req[0].currency } : null,
    pricing,
  };
}

async function requestCertificate(client, user, courseId) {
  const el = await eligibility(client, user, courseId);
  if (!el.eligible) throw forbidden(el.reason, 'NOT_ELIGIBLE');
  if (el.certificate) throw conflict('Your certificate has already been issued.', 'ALREADY_ISSUED');
  await client.query('SELECT 1 FROM enrollments WHERE id=$1 FOR UPDATE', [el.enrollment.id]);
  const { rows: open } = await client.query(
    `SELECT * FROM certificate_requests WHERE enrollment_id=$1 AND status IN ('requested','payment_pending','paid')`, [el.enrollment.id]);
  if (open[0]) return { request: open[0], created: false };
  const { priceCents, currency } = el.pricing;
  const { rows } = await client.query(
    `INSERT INTO certificate_requests (enrollment_id, user_id, status, price_cents, currency) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [el.enrollment.id, user.id, priceCents === 0 ? 'paid' : 'requested', priceCents, currency]);
  let issued = null;
  if (priceCents === 0) issued = await issueCertificate(client, { requestId: rows[0].id, issuedBy: null });
  return { request: rows[0], created: true, certificate: issued };
}

/** Issues exactly one certificate per enrolment, only for a request that is paid (price 0 counts as paid by definition). */
async function issueCertificate(client, { requestId, issuedBy }) {
  const { rows } = await client.query('SELECT * FROM certificate_requests WHERE id=$1 FOR UPDATE', [requestId]);
  const r = rows[0];
  if (!r) throw notFound('Certificate request not found');
  const { rows: ex } = await client.query('SELECT * FROM certificates WHERE enrollment_id=$1', [r.enrollment_id]);
  if (ex[0]) return ex[0];
  if (r.status !== 'paid') throw forbidden('Payment has not been verified for this certificate.', 'PAYMENT_NOT_VERIFIED');
  if (r.price_cents > 0) {
    const { rows: p } = await client.query(
      `SELECT 1 FROM payments WHERE certificate_request_id=$1 AND status='succeeded'`, [requestId]);
    if (!p[0]) throw forbidden('No verified payment on record.', 'PAYMENT_NOT_VERIFIED');
  }
  const { rows: info } = await client.query(
    `SELECT e.id, e.user_id, e.course_id, e.completed_at, e.status, c.title, pr.full_name, u.email
       FROM enrollments e JOIN courses c ON c.id=e.course_id JOIN users u ON u.id=e.user_id JOIN user_profiles pr ON pr.user_id=u.id WHERE e.id=$1`, [r.enrollment_id]);
  const e = info[0];
  if (e.status !== 'completed') throw forbidden('Course is not completed.', 'NOT_ELIGIBLE');
  const { rows: tpl } = await client.query('SELECT id FROM certificate_templates WHERE is_active LIMIT 1');
  let cert = null;
  for (let i = 0; i < 5 && !cert; i++) {
    await client.query('SAVEPOINT cert_ins');
    try {
      const res = await client.query(
        `INSERT INTO certificates (public_id, enrollment_id, user_id, course_id, request_id, template_id, student_name, course_title, completed_at, issued_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [certificateId(), e.id, e.user_id, e.course_id, r.id, tpl[0] ? tpl[0].id : null, e.full_name, e.title, e.completed_at, issuedBy]);
      cert = res.rows[0];
    } catch (err) {
      await client.query('ROLLBACK TO SAVEPOINT cert_ins');
      if (!(err.code === '23505' && /public_id/.test(err.constraint || ''))) throw err;
    }
  }
  if (!cert) throw new Error('Could not allocate a certificate id');
  await client.query("UPDATE certificate_requests SET status='issued' WHERE id=$1", [r.id]);
  await notify(client, e.user_id, 'certificate_issued', 'Your certificate is ready',
    `Your certificate for ${e.title} has been issued.`, '#/dashboard', { email: true });
  return cert;
}

async function listForUser(userId) {
  const { rows } = await db.query(
    `SELECT public_id, course_title, completed_at, issued_at, status FROM certificates WHERE user_id=$1 ORDER BY issued_at DESC`, [userId]);
  return rows.map((c) => ({ publicId: c.public_id, courseTitle: c.course_title, completedAt: c.completed_at, issuedAt: c.issued_at, status: c.status }));
}

async function verifyPublic(publicId) {
  const { rows } = await db.query(
    'SELECT public_id, student_name, course_title, completed_at, issued_at, status FROM certificates WHERE public_id=$1', [publicId]);
  const c = rows[0];
  if (!c) return null;
  return { valid: c.status === 'valid', status: c.status, certificateId: c.public_id, studentName: c.student_name, courseTitle: c.course_title, completedAt: c.completed_at, issuedAt: c.issued_at };
}

module.exports = { eligibility, requestCertificate, issueCertificate, listForUser, verifyPublic };
