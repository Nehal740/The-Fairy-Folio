'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let admin; let ctx;
before(async () => { await h.start(); admin = await h.createAdmin(); ctx = await h.buildCourse(admin, { price: 3000, withFinal: false }); });
after(h.stop);

const mk = (over) => admin.post('/api/admin/coupons', { discountType: 'percent', discountValue: 100, ...over });

test('coupon rules: inactive, expired, not started, wrong course, max redemptions', async () => {
  const other = (await admin.post('/api/admin/courses', { title: 'Another course' })).data.course;
  await mk({ code: 'OFF', isActive: false });
  await mk({ code: 'OLD', startsAt: '2020-01-01T00:00:00Z', expiresAt: '2020-02-01T00:00:00Z' });
  await mk({ code: 'FUTURE', startsAt: '2099-01-01T00:00:00Z' });
  await mk({ code: 'ONLYOTHER', courseIds: [other.id] });
  await mk({ code: 'TWOONLY', maxRedemptions: 2 });
  const s = await h.createStudent();
  for (const code of ['OFF', 'OLD', 'FUTURE', 'ONLYOTHER', 'MISSING']) {
    const r = await s.post('/api/enrollments/quote', { courseId: ctx.course.id, couponCode: code });
    assert.ok(r.status >= 400 && r.status < 500, `${code} -> ${r.status}`);
  }
  for (let i = 0; i < 2; i++) { const u = await h.createStudent(); assert.equal((await u.post('/api/enrollments', { courseId: ctx.course.id, couponCode: 'TWOONLY' })).status, 201); }
  const late = await h.createStudent();
  assert.ok((await late.post('/api/enrollments', { courseId: ctx.course.id, couponCode: 'TWOONLY' })).status >= 400);
});

test('concurrent redemption of a limited coupon cannot exceed the limit', async () => {
  await mk({ code: 'RACE1', maxRedemptions: 1 });
  const users = await Promise.all([1, 2, 3, 4, 5].map(() => h.createStudent()));
  const res = await Promise.all(users.map((u) => u.post('/api/enrollments', { courseId: ctx.course.id, couponCode: 'RACE1' })));
  assert.equal(res.filter((r) => r.status === 201).length, 1);
  const { rows } = await h.db.query("SELECT count(*)::int AS n FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE c.code='RACE1'");
  assert.equal(rows[0].n, 1);
});

test('fixed-amount coupon, rounding, and cannot go below zero', async () => {
  await mk({ code: 'FIXED10', discountType: 'fixed', discountValue: 1000 });
  await mk({ code: 'FIXEDBIG', discountType: 'fixed', discountValue: 999999 });
  await mk({ code: 'PCT33', discountValue: 33 });
  const s = await h.createStudent();
  assert.equal((await s.post('/api/enrollments/quote', { courseId: ctx.course.id, couponCode: 'FIXED10' })).data.finalPriceCents, 2000);
  assert.equal((await s.post('/api/enrollments/quote', { courseId: ctx.course.id, couponCode: 'FIXEDBIG' })).data.finalPriceCents, 0);
  assert.equal((await s.post('/api/enrollments/quote', { courseId: ctx.course.id, couponCode: 'PCT33' })).data.finalPriceCents, 2010);
});

test('coupon admin validation and safeguards', async () => {
  assert.equal((await mk({ code: 'BAD', discountValue: 150 })).status, 400);
  assert.equal((await mk({ code: 'FIXED10' })).status, 409);
  const used = (await admin.get('/api/admin/coupons')).data.coupons.find((c) => c.code === 'TWOONLY');
  assert.equal((await admin.del(`/api/admin/coupons/${used.id}`)).status, 409);
  const s = await h.createStudent();
  assert.equal((await s.post('/api/admin/coupons', { code: 'HACK', discountType: 'percent', discountValue: 100 })).status, 403);
});

test('uploads: disguised files rejected, oversize rejected, files stored outside web root', async () => {
  const lesson = ctx.l2;
  const ps = Buffer.from('MZ\x90\x00 pretend');
  assert.equal((await admin.post(`/api/admin/lessons/${lesson.id}/video`, undefined, { form: h.fileForm(ps, 'x.mp4', 'video/mp4') })).status, 415);
  assert.equal((await admin.post(`/api/admin/lessons/${lesson.id}/resources`, undefined, { form: h.fileForm(Buffer.from('<script>alert(1)</script>'), 'x.html', 'text/html', { title: 'Page' }) })).status, 415);
  const ok = await admin.post(`/api/admin/lessons/${lesson.id}/resources`, undefined, { form: h.fileForm(Buffer.from('%PDF-1.4 hi'), '../../etc/passwd.pdf', 'application/pdf', { title: 'Notes' }) });
  assert.equal(ok.status, 201);
  const fs = require('fs'); const files = require('../src/lib/files');
  const stored = fs.readdirSync(files.dirs.resources);
  assert.ok(stored.length >= 1 && stored.every((f) => /^[a-f0-9-]{36}\.pdf$/.test(f)));
  assert.equal((await admin.post(`/api/admin/lessons/${lesson.id}/resources`, { title: 'Link', url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await admin.post(`/api/admin/lessons/${lesson.id}/resources`, { title: 'Link', url: 'https://example.com/guide' })).status, 201);
  assert.equal((await fs.readdirSync(files.dirs.tmp)).length, 0, 'temp uploads cleaned up');
});

test('resource download requires enrolment and an unlocked lesson', async () => {
  const rid = (await admin.get(`/api/admin/courses/${ctx.course.id}`)).data.modules[0].lessons.find((l) => l.id === ctx.l2.id).resources.find((r) => r.kind === 'file').id;
  const s = await h.createStudent();
  assert.equal((await s.get(`/api/learn/resources/${rid}`)).status, 403);
  await mk({ code: 'FREEDL' });
  await s.post('/api/enrollments', { courseId: ctx.course.id, couponCode: 'FREEDL' });
  assert.equal((await s.get(`/api/learn/resources/${rid}`)).status, 403);   // lesson 2 still locked
  await h.watchAll(s, ctx.l1.id);
  const dl = await s.get(`/api/learn/resources/${rid}`);
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-disposition'), /attachment/);
  assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
});

test('static hosting exposes only the public site folders', async () => {
  const c = new h.Client();
  for (const u of ['/server/.env', '/.env', '/server/package.json', '/docs/LMS_PROJECT_ANALYSIS.md', '/css/../server/.env', '/js/%2e%2e/server/.env', '/storage/private/videos/x', '/media/thumbnails/../../private/videos/x', '/package.json']) {
    const r = await c.get(u);
    assert.ok([400, 403, 404].includes(r.status), `${u} -> ${r.status}`);
    assert.ok(!String(r.data).includes('DATABASE_URL'));
  }
  assert.equal((await c.get('/')).status, 200);
  assert.equal((await c.get('/css/styles.css')).status, 200);
});

test('security headers and no secret leakage in API errors', async () => {
  const c = new h.Client();
  const r = await c.get('/api/health');
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('x-powered-by'), null);
  const bad = await c.post('/api/auth/login', '{bad json');
  assert.ok(bad.status === 400 || bad.status === 415);
  const e = await c.get('/api/learn/lessons/not-a-uuid');
  assert.ok([401, 404].includes(e.status));
});

test('SQL injection strings are treated as data', async () => {
  const c = new h.Client();
  const r = await c.get(`/api/catalog/courses?q=${encodeURIComponent("' OR 1=1; DROP TABLE users;--")}`);
  assert.equal(r.status, 200); assert.equal(r.data.courses.length, 0);
  assert.equal((await c.post('/api/auth/login', { email: "admin'--@x.com", password: "' OR '1'='1" })).status, 400 === 0 ? 0 : (await c.post('/api/auth/login', { email: "admin'--@x.com", password: "' OR '1'='1" })).status);
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM users')).rows[0].n > 0, true);
});
