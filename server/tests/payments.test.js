'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const payments = require('../src/payments');

let admin; let ctx; let gatewayState; let calls;
before(async () => {
  await h.start(); admin = await h.createAdmin();
  ctx = await h.buildCourse(admin, { price: 5000, withFinal: false });
  // A SIMULATED gateway that exists only in tests. It is not Bank Alfalah and says nothing about its real API.
  gatewayState = new Map(); calls = { initiate: 0, verify: 0 };
  payments.registerAdapterForTests('alfalah', {
    name: 'alfalah', ready: () => true,
    async initiate({ payment }) { calls.initiate++; return { checkout: { method: 'redirect', url: `https://gateway.test/pay/${payment.merchant_order_id}` } }; },
    parseCallback(req) { const b = { ...req.query, ...(req.body || {}) }; return { merchantOrderId: b.order, eventId: b.event || null }; },
    async verify({ payment }) { calls.verify++; const g = gatewayState.get(payment.merchant_order_id) || { status: 'pending' };
      return { status: g.status, amountCents: g.amountCents ?? payment.amount_cents, currency: g.currency || payment.currency, providerRef: g.ref || `TX-${payment.merchant_order_id}`, raw: { simulated: true } }; },
  });
  h.config.payments.provider = 'alfalah';
});
after(async () => { h.config.payments.provider = 'none'; await h.stop(); });

const pending = async (userId) => (await h.db.query("SELECT * FROM payments WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1", [userId])).rows[0];

test('paid course: enrolment only after gateway-verified payment; return URL alone grants nothing', async () => {
  const s = await h.createStudent();
  const r = await s.post('/api/enrollments', { courseId: ctx.course.id });
  assert.equal(r.status, 200); assert.equal(r.data.status, 'payment_required');
  assert.match(r.data.checkout.url, /^https:\/\/gateway\.test\/pay\//);
  assert.equal(r.data.pricing.finalPriceCents, 5000);
  const p = await pending(s.userId);
  assert.equal(p.status, 'pending'); assert.equal(p.amount_cents, 5000);
  const none = async () => (await h.db.query('SELECT count(*)::int AS n FROM enrollments WHERE user_id=$1', [s.userId])).rows[0].n;
  // gateway has NOT confirmed: "success" in the URL must not matter
  await s.get(`/api/payments/return?order=${p.merchant_order_id}&status=success`);
  assert.equal(await none(), 0);
  // forged callback for an unknown order
  assert.equal((await new h.Client().post('/api/payments/callback/alfalah', { order: 'FFC-FAKE' })).status, 200);
  assert.equal(await none(), 0);
  // gateway confirms
  gatewayState.set(p.merchant_order_id, { status: 'succeeded' });
  await s.get(`/api/payments/return?order=${p.merchant_order_id}`);
  assert.equal(await none(), 1);
  // duplicate callbacks are harmless
  await new h.Client().post('/api/payments/callback/alfalah', { order: p.merchant_order_id, event: 'E1' });
  await new h.Client().post('/api/payments/callback/alfalah', { order: p.merchant_order_id, event: 'E1' });
  await s.get(`/api/payments/return?order=${p.merchant_order_id}`);
  assert.equal(await none(), 1);
  const rows = (await h.db.query("SELECT count(*)::int AS n FROM payments WHERE user_id=$1 AND status='succeeded'", [s.userId])).rows[0].n;
  assert.equal(rows, 1);
  assert.equal((await s.get(`/api/learn/courses/${ctx.course.slug}`)).status, 200);
});

test('amount mismatch is rejected and never grants access', async () => {
  const s = await h.createStudent();
  await s.post('/api/enrollments', { courseId: ctx.course.id });
  const p = await pending(s.userId);
  gatewayState.set(p.merchant_order_id, { status: 'succeeded', amountCents: 100 });
  await s.get(`/api/payments/return?order=${p.merchant_order_id}`);
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM enrollments WHERE user_id=$1', [s.userId])).rows[0].n, 0);
  assert.equal((await pending(s.userId)).status, 'failed');
});

test('failed payment: no enrolment, student notified, can retry', async () => {
  const s = await h.createStudent();
  await s.post('/api/enrollments', { courseId: ctx.course.id });
  const p = await pending(s.userId);
  gatewayState.set(p.merchant_order_id, { status: 'failed' });
  const ret = await s.get(`/api/payments/return?order=${p.merchant_order_id}`);
  assert.match(ret.headers.get('location'), /payment=failed/);
  assert.equal((await pending(s.userId)).status, 'failed');
  const n = (await s.get('/api/me/notifications')).data.notifications;
  assert.ok(n.find((x) => x.type === 'payment_failed'));
  assert.equal((await s.post('/api/enrollments', { courseId: ctx.course.id })).data.status, 'payment_required');
});

test('partial coupon reduces the gateway amount on the server', async () => {
  await admin.post('/api/admin/coupons', { code: 'HALF50', discountType: 'percent', discountValue: 50, perUserLimit: 1 });
  const s = await h.createStudent();
  const r = await s.post('/api/enrollments', { courseId: ctx.course.id, couponCode: 'half50' });
  assert.equal(r.data.pricing.finalPriceCents, 2500);
  assert.equal((await pending(s.userId)).amount_cents, 2500);
});

test('certificate payment via gateway issues exactly one certificate, only after verification', async () => {
  // complete a free course quickly: make a lesson-less course with a single reading lesson
  const c = (await admin.post('/api/admin/courses', { title: 'Quick certificate course' })).data.course;
  const m = (await admin.post(`/api/admin/courses/${c.id}/modules`, { title: 'Only module' })).data.module;
  const l = (await admin.post(`/api/admin/modules/${m.id}/lessons`, { title: 'Read me', type: 'reading', requiredSeconds: 5 })).data.lesson;
  await admin.patch(`/api/admin/courses/${c.id}`, { isPublished: true });
  const s = await h.createStudent('Zara Ahmed');
  assert.equal((await s.post('/api/enrollments', { courseId: c.id })).status, 201);
  assert.equal((await h.readLesson(s, l.id)).data.courseCompleted, true);
  const req = (await s.post('/api/certificates/request', { courseId: c.id })).data.request;
  const start = await s.post(`/api/certificates/request/${req.id}/pay`, {});
  assert.equal(start.status, 200);
  const p = await pending(s.userId);
  assert.equal(p.purpose, 'certificate'); assert.equal(p.amount_cents, 2000); assert.equal(p.currency.trim(), 'USD');
  const count = async () => (await h.db.query('SELECT count(*)::int AS n FROM certificates WHERE user_id=$1', [s.userId])).rows[0].n;
  await s.get(`/api/payments/return?order=${p.merchant_order_id}`);          // gateway still pending
  assert.equal(await count(), 0);
  gatewayState.set(p.merchant_order_id, { status: 'succeeded' });
  await Promise.all([1, 2, 3].map(() => new h.Client().post('/api/payments/callback/alfalah', { order: p.merchant_order_id })));   // concurrent duplicate callbacks
  await s.get(`/api/payments/return?order=${p.merchant_order_id}`);
  assert.equal(await count(), 1);
  const cert = (await s.get('/api/me/dashboard')).data.certificates[0];
  assert.equal((await new h.Client().get(`/api/verify/${cert.publicId}`)).data.studentName, 'Zara Ahmed');
  // refund status support
  const pay = (await admin.get('/api/admin/payments')).data.payments.find((x) => x.id === p.id);
  assert.equal(pay.status, 'succeeded');
  assert.equal((await admin.post(`/api/admin/payments/${p.id}/refund-status`, { status: 'refund_pending' })).status, 200);
  assert.equal((await s.post(`/api/admin/payments/${p.id}/refund-status`, { status: 'refunded' })).status, 403);
});

test('the shipped Bank Alfalah adapter is inert: not ready, refuses to initiate', async () => {
  delete require.cache[require.resolve('../src/payments/alfalah')];
  const real = require('../src/payments/alfalah');
  assert.equal(real.ready(), false);
  await assert.rejects(() => real.initiate({}), (e) => e.status === 501);
});
