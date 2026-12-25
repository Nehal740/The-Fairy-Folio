'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../../db');
const { validate } = require('../../middleware/validate');
const { notFound, conflict, badRequest } = require('../../errors');
const { audit } = require('../../lib/audit');
const { normaliseCode } = require('../../services/coupons');
const { getSetting, setSetting, certificatePricing } = require('../../services/settings');
const { createEnrollment, loadCourse } = require('../../services/enrollment');
const pay = require('../../services/payments');
const { revokeUserSessions } = require('../../middleware/session');

const router = express.Router();
const id = z.object({ id: z.string().uuid() });

router.get('/overview', async (req, res) => {
  const { rows } = await db.query(`SELECT
    (SELECT count(*) FROM users WHERE role_id=1)::int AS students,
    (SELECT count(*) FROM courses WHERE archived_at IS NULL)::int AS courses,
    (SELECT count(*) FROM enrollments)::int AS enrollments,
    (SELECT count(*) FROM enrollments WHERE status='completed')::int AS completions,
    (SELECT count(*) FROM assignment_submissions WHERE status='submitted')::int AS pending_reviews,
    (SELECT count(*) FROM certificate_requests WHERE status IN ('requested','payment_pending'))::int AS open_certificate_requests,
    (SELECT count(*) FROM certificates WHERE status='valid')::int AS certificates_issued,
    (SELECT COALESCE(sum(amount_cents),0) FROM payments WHERE status='succeeded')::int AS revenue_cents`);
  const r = rows[0];
  res.json({ students: r.students, courses: r.courses, enrollments: r.enrollments, completions: r.completions, pendingReviews: r.pending_reviews,
    openCertificateRequests: r.open_certificate_requests, certificatesIssued: r.certificates_issued, revenueCents: r.revenue_cents });
});

/* ------------------------------- coupons ------------------------------- */
const cBody = z.object({
  code: z.string().trim().min(3).max(40), description: z.string().trim().max(300), discountType: z.enum(['percent', 'fixed']), discountValue: z.number().int().min(1),
  startsAt: z.string().datetime({ offset: true }).nullable(), expiresAt: z.string().datetime({ offset: true }).nullable(), maxRedemptions: z.number().int().min(1).nullable(),
  perUserLimit: z.number().int().min(1).max(100), isActive: z.boolean(), courseIds: z.array(z.string().uuid()).max(100),
});
const fmtC = (c, courseIds, used) => ({ id: c.id, code: c.code, description: c.description, discountType: c.discount_type, discountValue: c.discount_value, startsAt: c.starts_at, expiresAt: c.expires_at,
  maxRedemptions: c.max_redemptions, perUserLimit: c.per_user_limit, isActive: c.is_active, courseIds, redemptions: used });
const couponProblem = (b) => {
  if (b.discountType === 'percent' && b.discountValue > 100) return { discountValue: 'Percent must be between 1 and 100' };
  if (b.startsAt && b.expiresAt && new Date(b.expiresAt) <= new Date(b.startsAt)) return { expiresAt: 'Must be after the start date' };
  return null;
};
async function couponWithMeta(client, c) {
  const { rows: cc } = await client.query('SELECT course_id FROM coupon_courses WHERE coupon_id=$1', [c.id]);
  const { rows: n } = await client.query('SELECT count(*)::int AS n FROM coupon_redemptions WHERE coupon_id=$1', [c.id]);
  return fmtC(c, cc.map((x) => x.course_id), n[0].n);
}
router.get('/coupons', async (req, res) => {
  const { rows } = await db.query('SELECT * FROM coupons ORDER BY created_at DESC');
  res.json({ coupons: await Promise.all(rows.map((c) => couponWithMeta(db, c))) });
});
router.post('/coupons', validate(cBody.partial().required({ code: true, discountType: true, discountValue: true })), async (req, res) => {
  const b = req.body;
  const bad = couponProblem(b); if (bad) throw badRequest('Please check the coupon.', bad, 'VALIDATION');
  const out = await db.withTx(async (c) => {
    try {
      const { rows } = await c.query(
        `INSERT INTO coupons (code, description, discount_type, discount_value, starts_at, expires_at, max_redemptions, per_user_limit, is_active, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [normaliseCode(b.code), b.description || '', b.discountType, b.discountValue, b.startsAt || null, b.expiresAt || null, b.maxRedemptions ?? null, b.perUserLimit ?? 1, b.isActive ?? true, req.user.id]);
      for (const cid of b.courseIds || []) await c.query('INSERT INTO coupon_courses (coupon_id, course_id) VALUES ($1,$2)', [rows[0].id, cid]);
      return rows[0];
    } catch (e) {
      if (e.code === '23505') throw conflict('A coupon with this code already exists.', 'CODE_TAKEN', { code: 'Already exists' });
      throw e;
    }
  });
  await audit(req, 'coupon.create', 'coupon', out.id, { code: out.code });
  res.status(201).json({ coupon: await couponWithMeta(db, out) });
});
router.patch('/coupons/:id', validate(id, 'params'), validate(cBody.partial()), async (req, res) => {
  const b = req.body;
  const cols = { description: 'description', discountType: 'discount_type', discountValue: 'discount_value', startsAt: 'starts_at', expiresAt: 'expires_at', maxRedemptions: 'max_redemptions', perUserLimit: 'per_user_limit', isActive: 'is_active' };
  const out = await db.withTx(async (c) => {
    const { rows: cur } = await c.query('SELECT * FROM coupons WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!cur[0]) throw notFound('Coupon not found');
    const merged = { discountType: b.discountType ?? cur[0].discount_type, discountValue: b.discountValue ?? cur[0].discount_value,
      startsAt: b.startsAt !== undefined ? b.startsAt : cur[0].starts_at, expiresAt: b.expiresAt !== undefined ? b.expiresAt : cur[0].expires_at };
    const bad = couponProblem(merged); if (bad) throw badRequest('Please check the coupon.', bad, 'VALIDATION');
    const keys = Object.keys(b).filter((k) => cols[k]);
    if (keys.length) await c.query(`UPDATE coupons SET ${keys.map((k, i) => `${cols[k]}=$${i + 2}`).join(', ')} WHERE id=$1`, [req.params.id, ...keys.map((k) => b[k])]);
    if (b.courseIds) {
      await c.query('DELETE FROM coupon_courses WHERE coupon_id=$1', [req.params.id]);
      for (const cid of b.courseIds) await c.query('INSERT INTO coupon_courses (coupon_id, course_id) VALUES ($1,$2)', [req.params.id, cid]);
    }
    return (await c.query('SELECT * FROM coupons WHERE id=$1', [req.params.id])).rows[0];
  });
  await audit(req, 'coupon.update', 'coupon', req.params.id, { fields: Object.keys(b) });
  res.json({ coupon: await couponWithMeta(db, out) });
});
router.delete('/coupons/:id', validate(id, 'params'), async (req, res) => {
  const { rows } = await db.query('SELECT count(*)::int AS n FROM coupon_redemptions WHERE coupon_id=$1', [req.params.id]);
  if (rows[0].n) throw conflict('This coupon has been used, so it cannot be deleted. Deactivate it instead.', 'HAS_REDEMPTIONS');
  const { rowCount } = await db.query('DELETE FROM coupons WHERE id=$1', [req.params.id]);
  if (!rowCount) throw notFound('Coupon not found');
  res.json({ ok: true });
});

/* ------------------------------- students ------------------------------- */
router.get('/students', validate(z.object({ q: z.string().max(80).optional() }), 'query'), async (req, res) => {
  const q = req.query.q ? `%${req.query.q.replace(/[%_\\]/g, '\\$&')}%` : null;
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.is_active, u.created_at, u.last_login_at, p.full_name,
            (SELECT count(*) FROM enrollments e WHERE e.user_id=u.id)::int AS enrollments,
            (SELECT count(*) FROM enrollments e WHERE e.user_id=u.id AND e.status='completed')::int AS completed
       FROM users u JOIN user_profiles p ON p.user_id=u.id WHERE u.role_id=1 AND ($1::text IS NULL OR u.email ILIKE $1 OR p.full_name ILIKE $1)
      ORDER BY u.created_at DESC LIMIT 300`, [q]);
  res.json({ students: rows.map((s) => ({ id: s.id, email: s.email, fullName: s.full_name, isActive: s.is_active, createdAt: s.created_at, lastLoginAt: s.last_login_at, enrollments: s.enrollments, completed: s.completed })) });
});
router.get('/students/:id', validate(id, 'params'), async (req, res) => {
  const { rows } = await db.query('SELECT u.id, u.email, u.is_active, u.created_at, p.full_name, p.phone, p.country FROM users u JOIN user_profiles p ON p.user_id=u.id WHERE u.id=$1 AND u.role_id=1', [req.params.id]);
  if (!rows[0]) throw notFound('Student not found');
  const { rows: en } = await db.query(
    `SELECT e.id, e.status, e.source, e.enrolled_at, e.completed_at, c.title, c.id AS course_id,
            (SELECT count(*) FROM lesson_progress lp WHERE lp.enrollment_id=e.id AND lp.completed_at IS NOT NULL)::int AS lessons_done
       FROM enrollments e JOIN courses c ON c.id=e.course_id WHERE e.user_id=$1 ORDER BY e.enrolled_at DESC`, [req.params.id]);
  const { rows: pays } = await db.query('SELECT id, purpose, provider, amount_cents, currency, status, created_at FROM payments WHERE user_id=$1 ORDER BY created_at DESC', [req.params.id]);
  res.json({ student: { id: rows[0].id, email: rows[0].email, fullName: rows[0].full_name, phone: rows[0].phone, country: rows[0].country, isActive: rows[0].is_active, createdAt: rows[0].created_at },
    enrollments: en.map((e) => ({ id: e.id, courseId: e.course_id, course: e.title, status: e.status, source: e.source, enrolledAt: e.enrolled_at, completedAt: e.completed_at, lessonsDone: e.lessons_done })),
    payments: pays.map((p) => ({ id: p.id, purpose: p.purpose, provider: p.provider, amountCents: p.amount_cents, currency: p.currency, status: p.status, createdAt: p.created_at })) });
});
router.patch('/students/:id', validate(id, 'params'), validate(z.object({ isActive: z.boolean() })), async (req, res) => {
  const { rowCount } = await db.query('UPDATE users SET is_active=$2 WHERE id=$1 AND role_id=1', [req.params.id, req.body.isActive]);
  if (!rowCount) throw notFound('Student not found');
  if (!req.body.isActive) await revokeUserSessions(req.params.id);
  await audit(req, req.body.isActive ? 'student.activate' : 'student.deactivate', 'user', req.params.id);
  res.json({ ok: true });
});
router.post('/enrollments', validate(z.object({ userId: z.string().uuid(), courseId: z.string().uuid() })), async (req, res) => {
  const out = await db.withTx(async (c) => {
    const course = await loadCourse(c, req.body.courseId);
    const { rows: u } = await c.query('SELECT id FROM users WHERE id=$1 AND role_id=1 AND is_active', [req.body.userId]);
    if (!u[0]) throw notFound('Student not found');
    try { return await createEnrollment(c, { user: u[0], course, source: 'admin' }); } catch (e) { if (e.code === '23505') throw conflict('Already enrolled.', 'ALREADY_ENROLLED'); throw e; }
  });
  await audit(req, 'enrollment.admin_create', 'enrollment', out.id);
  res.status(201).json({ enrollmentId: out.id });
});
router.patch('/enrollments/:id', validate(id, 'params'), validate(z.object({ status: z.enum(['active', 'suspended', 'cancelled']) })), async (req, res) => {
  const { rows } = await db.query("UPDATE enrollments SET status=$2 WHERE id=$1 AND status <> 'completed' RETURNING id", [req.params.id, req.body.status]);
  if (!rows[0]) throw conflict('Enrolment not found, or already completed (completion is permanent).', 'BAD_STATE');
  await audit(req, 'enrollment.status', 'enrollment', req.params.id, { status: req.body.status });
  res.json({ ok: true });
});

/* ------------------------------- payments ------------------------------- */
router.get('/payments', async (req, res) => {
  const { rows } = await db.query(
    `SELECT pm.*, p.full_name, u.email, c.title AS course FROM payments pm JOIN users u ON u.id=pm.user_id JOIN user_profiles p ON p.user_id=u.id
       LEFT JOIN courses c ON c.id=pm.course_id ORDER BY pm.created_at DESC LIMIT 300`);
  res.json({ payments: rows.map((p) => ({ id: p.id, student: p.full_name, email: p.email, purpose: p.purpose, course: p.course, provider: p.provider, merchantOrderId: p.merchant_order_id, providerRef: p.provider_ref,
    amountCents: p.amount_cents, currency: p.currency, status: p.status, failureReason: p.failure_reason, verifiedAt: p.verified_at, createdAt: p.created_at })) });
});
router.post('/payments/:id/refund-status', validate(id, 'params'), validate(z.object({ status: z.enum(['refund_pending', 'refunded']), note: z.string().trim().max(500).optional() })), async (req, res) => {
  await pay.markRefund(req, req.params.id, req.body.status, req.body.note);
  res.json({ ok: true });
});

/* -------------------------- certificate requests -------------------------- */
router.get('/certificate-requests', async (req, res) => {
  const { rows } = await db.query(
    `SELECT r.*, p.full_name, u.email, c.title AS course FROM certificate_requests r JOIN users u ON u.id=r.user_id JOIN user_profiles p ON p.user_id=u.id
       JOIN enrollments e ON e.id=r.enrollment_id JOIN courses c ON c.id=e.course_id ORDER BY r.created_at DESC LIMIT 300`);
  res.json({ requests: rows.map((r) => ({ id: r.id, student: r.full_name, email: r.email, course: r.course, status: r.status, priceCents: r.price_cents, currency: r.currency, adminNote: r.admin_note, createdAt: r.created_at })) });
});
router.post('/certificate-requests/:id/record-payment', validate(id, 'params'), validate(z.object({ reference: z.string().trim().min(3).max(120), note: z.string().trim().max(500).optional() })), async (req, res) => {
  await pay.recordManualCertificatePayment(req, req.params.id, req.body);
  res.json({ ok: true });
});
router.post('/certificate-requests/:id/reject', validate(id, 'params'), validate(z.object({ note: z.string().trim().max(500).optional() })), async (req, res) => {
  const { rows } = await db.query("UPDATE certificate_requests SET status='rejected', admin_note=$2 WHERE id=$1 AND status IN ('requested','payment_pending') RETURNING id", [req.params.id, req.body.note || '']);
  if (!rows[0]) throw conflict('Request is not open.', 'BAD_STATE');
  await audit(req, 'certificate_request.reject', 'certificate_request', req.params.id);
  res.json({ ok: true });
});
router.get('/certificates', async (req, res) => {
  const { rows } = await db.query(`SELECT c.public_id, c.student_name, c.course_title, c.issued_at, c.status, u.email FROM certificates c JOIN users u ON u.id=c.user_id ORDER BY c.issued_at DESC LIMIT 300`);
  res.json({ certificates: rows.map((c) => ({ publicId: c.public_id, student: c.student_name, email: c.email, course: c.course_title, issuedAt: c.issued_at, status: c.status })) });
});
router.post('/certificates/:publicId/revoke', validate(z.object({ reason: z.string().trim().min(3).max(300) })), async (req, res) => {
  const { rows } = await db.query("UPDATE certificates SET status='revoked', revoked_at=now(), revoked_reason=$2 WHERE public_id=$1 AND status='valid' RETURNING id", [String(req.params.publicId).toUpperCase(), req.body.reason]);
  if (!rows[0]) throw notFound('Certificate not found or already revoked');
  await audit(req, 'certificate.revoke', 'certificate', req.params.publicId, { reason: req.body.reason });
  res.json({ ok: true });
});

/* ------------------------ template, settings, audit ------------------------ */
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const tplSchema = z.object({ heading: z.string().trim().max(80), preText: z.string().trim().max(120), postText: z.string().trim().max(120), footerText: z.string().trim().max(160),
  signatoryName: z.string().trim().max(80), signatoryTitle: z.string().trim().max(80), primaryColor: hex, accentColor: hex, backgroundColor: hex, showLogo: z.boolean() }).partial();
router.get('/certificate-template', async (req, res) => {
  const { rows } = await db.query('SELECT id, name, config FROM certificate_templates WHERE is_active LIMIT 1');
  res.json({ template: rows[0] });
});
router.put('/certificate-template', validate(tplSchema), async (req, res) => {
  const { rows } = await db.query('UPDATE certificate_templates SET config = config || $1::jsonb WHERE is_active RETURNING id, name, config', [JSON.stringify(req.body)]);
  await audit(req, 'certificate_template.update', 'certificate_template', rows[0] && rows[0].id);
  res.json({ template: rows[0] });
});
router.get('/settings', async (req, res) => { res.json({ certificate: await certificatePricing() }); });
router.put('/settings', validate(z.object({ certificatePriceCents: z.number().int().min(0).max(10000000), certificateCurrency: z.string().length(3).transform((s) => s.toUpperCase()).optional() })), async (req, res) => {
  const before = await certificatePricing();
  await setSetting('certificate_price_cents', req.body.certificatePriceCents, req.user.id);
  if (req.body.certificateCurrency) await setSetting('certificate_currency', req.body.certificateCurrency, req.user.id);
  await audit(req, 'settings.certificate_price', 'settings', null, { from: before.priceCents, to: req.body.certificatePriceCents });
  res.json({ certificate: await certificatePricing() });
});
router.get('/audit', async (req, res) => {
  const { rows } = await db.query(`SELECT a.id, a.action, a.entity, a.entity_id, a.details, a.ip, a.created_at, u.email FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 200`);
  res.json({ entries: rows });
});

module.exports = router;
