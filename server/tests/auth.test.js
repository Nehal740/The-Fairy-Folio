'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

before(h.start);
after(h.stop);

test('registration validates input and rejects duplicates', async () => {
  const c = new h.Client();
  let r = await c.post('/api/auth/register', { fullName: 'A', email: 'bad', password: 'x' });
  assert.equal(r.status, 400); assert.equal(r.data.error.code, 'VALIDATION');
  r = await c.post('/api/auth/register', { fullName: 'Ayesha Khan', email: 'ayesha@test.local', password: 'short' });
  assert.equal(r.status, 400);
  r = await c.post('/api/auth/register', { fullName: 'Ayesha Khan', email: 'Ayesha@Test.local', password: 'Strong-pass-12345' });
  assert.equal(r.status, 202);
  assert.equal(r.data.verificationRequired, true);
  assert.ok(!JSON.stringify(r.data).includes('password'));
  const v = await c.post('/api/auth/verify-email', { email: 'ayesha@test.local', code: h.lastCode('ayesha@test.local') });
  assert.equal(v.status, 200);
  assert.equal(v.data.user.role, 'student');
  const dup = await new h.Client().post('/api/auth/register', { fullName: 'Ayesha Again', email: 'ayesha@test.local', password: 'Strong-pass-12345' });
  assert.equal(dup.status, 409);
});

test('login, session, logout; passwords are hashed in the database', async () => {
  const s = await h.createStudent();
  const { rows } = await h.db.query('SELECT password_hash FROM users WHERE email=$1', [s.email]);
  assert.match(rows[0].password_hash, /^scrypt/);
  assert.ok(!rows[0].password_hash.includes('Student-pass'));
  const c = new h.Client();
  assert.equal((await c.get('/api/auth/me')).data.user, null);
  assert.equal((await c.post('/api/auth/login', { email: s.email, password: 'wrong-password-1' })).status, 401);
  const ok = await c.post('/api/auth/login', { email: s.email, password: s.password });
  assert.equal(ok.status, 200);
  assert.equal((await c.get('/api/auth/me')).data.user.email, s.email);
  assert.equal((await c.post('/api/auth/logout', {})).status, 200);
  assert.equal((await c.get('/api/auth/me')).data.user, null);
});

test('same error for unknown email and wrong password (no account enumeration)', async () => {
  const s = await h.createStudent();
  const a = await new h.Client().post('/api/auth/login', { email: s.email, password: 'nope-nope-nope1' });
  const b = await new h.Client().post('/api/auth/login', { email: 'nobody@test.local', password: 'nope-nope-nope1' });
  assert.equal(a.status, 401); assert.equal(b.status, 401);
  assert.equal(a.data.error.message, b.data.error.message);
});

test('account locks after repeated failures', async () => {
  const s = await h.createStudent();
  const c = new h.Client();
  for (let i = 0; i < 5; i++) await c.post('/api/auth/login', { email: s.email, password: 'wrong-password-1' });
  const locked = await c.post('/api/auth/login', { email: s.email, password: s.password });
  assert.equal(locked.status, 429);
});

test('CSRF: state-changing request without the token is refused', async () => {
  const s = await h.createStudent();
  const saved = s.csrf; s.csrf = '';
  const r = await s.patch('/api/me', { fullName: 'Hacker' });
  assert.equal(r.status, 403); assert.equal(r.data.error.code, 'CSRF_TOKEN');
  s.csrf = saved;
  assert.equal((await s.patch('/api/me', { fullName: 'Sara Updated' })).status, 200);
  assert.equal((await s.get('/api/me')).data.profile.fullName, 'Sara Updated');
});

test('cross-site Origin is refused', async () => {
  const s = await h.createStudent();
  const r = await s.call('PATCH', '/api/me', { fullName: 'Evil' }, { headers: { origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

test('password reset: generic response, single-use token, old sessions revoked', async () => {
  const s = await h.createStudent();
  const gen = await new h.Client().post('/api/auth/forgot-password', { email: 'nobody@test.local' });
  assert.equal(gen.status, 200);
  const known = await new h.Client().post('/api/auth/forgot-password', { email: s.email });
  assert.equal(known.data.message, gen.data.message);
  const { rows } = await h.db.query("SELECT body_text FROM email_outbox WHERE to_email=$1 ORDER BY id DESC LIMIT 1", [s.email]);
  const token = /token=([A-Za-z0-9_-]+)/.exec(rows[0].body_text)[1];
  const c = new h.Client();
  assert.equal((await c.post('/api/auth/reset-password', { token, password: 'weak' })).status, 400);
  assert.equal((await c.post('/api/auth/reset-password', { token, password: 'Brand-new-pass-99' })).status, 200);
  assert.equal((await c.post('/api/auth/reset-password', { token, password: 'Another-pass-12345' })).status, 400); // single use
  assert.equal((await s.get('/api/auth/me')).data.user, null);                                                  // old session gone
  assert.equal((await new h.Client().post('/api/auth/login', { email: s.email, password: 'Brand-new-pass-99' })).status, 200);
});

test('role separation: students cannot reach admin endpoints; anonymous cannot reach student endpoints', async () => {
  const s = await h.createStudent();
  for (const url of ['/api/admin/overview', '/api/admin/courses', '/api/admin/students', '/api/admin/payments', '/api/admin/coupons', '/api/admin/certificates']) {
    assert.equal((await s.get(url)).status, 403, url);
  }
  assert.equal((await s.post('/api/admin/courses', { title: 'Sneaky course' })).status, 403);
  const anon = new h.Client();
  for (const url of ['/api/me/dashboard', '/api/learn/courses/x', '/api/admin/overview']) assert.equal((await anon.get(url)).status, 401, url);
});
