'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const mailer = require('../src/lib/mailer');
const ann = require('../src/services/announcements');

before(h.start);
after(h.stop);

const PW = 'Strong-pass-12345';
const reg = (c, email, extra = {}) => c.post('/api/auth/register', { fullName: 'Mina Test', email, password: PW, ...extra });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('register creates an unverified account: no session, cannot sign in, code is emailed', async () => {
  const c = new h.Client();
  const r = await reg(c, 'v1@test.local');
  assert.equal(r.status, 202);
  assert.equal(r.data.verificationRequired, true);
  assert.equal((await c.get('/api/auth/me')).data.user, null);
  const mail = mailer.captured.get('v1@test.local');
  assert.equal(mail.kind, 'verification');
  assert.match(mail.text, /code is: \d{6}/);
  assert.match(mail.html, /Fairy Folio/);
  const login = await new h.Client().post('/api/auth/login', { email: 'v1@test.local', password: PW });
  assert.equal(login.status, 403); assert.equal(login.data.error.code, 'EMAIL_NOT_VERIFIED');
  // the code itself is never stored in the outbox
  const { rows } = await h.db.query("SELECT body_text FROM email_outbox WHERE to_email='v1@test.local' AND kind='verification'");
  assert.ok(rows.length >= 1 && rows.every((x) => !/\d{6}/.test(x.body_text)));
  const { rows: v } = await h.db.query("SELECT code_hash FROM email_verifications v JOIN users u ON u.id=v.user_id WHERE u.email='v1@test.local'");
  assert.ok(v.every((x) => !/^\d{6}$/.test(x.code_hash)));
});

test('correct code verifies, signs in, and sends exactly one welcome email', async () => {
  const c = new h.Client();
  await reg(c, 'v2@test.local');
  const code = h.lastCode('v2@test.local');
  const r = await c.post('/api/auth/verify-email', { email: 'v2@test.local', code });
  assert.equal(r.status, 200);
  assert.equal((await c.get('/api/auth/me')).data.user.email, 'v2@test.local');
  await sleep(300);
  const { rows } = await h.db.query("SELECT subject, kind, body_html FROM email_outbox WHERE to_email='v2@test.local' AND kind='welcome'");
  assert.equal(rows.length, 1);
  assert.match(rows[0].subject, /Welcome/);
  assert.match(rows[0].body_html, /unsubscribe/i);
  // the code cannot be reused, and a second verify never sends a second welcome
  const again = await new h.Client().post('/api/auth/verify-email', { email: 'v2@test.local', code });
  assert.equal(again.status, 400);
  assert.equal((await ann.sendWelcome((await h.db.query("SELECT id FROM users WHERE email='v2@test.local'")).rows[0].id)).sent, false);
  assert.equal((await new h.Client().post('/api/auth/login', { email: 'v2@test.local', password: PW })).status, 200);
});

test('wrong codes are counted and the code is burned after too many guesses', async () => {
  const c = new h.Client();
  await reg(c, 'v3@test.local');
  const good = h.lastCode('v3@test.local');
  const wrong = good === '000000' ? '111111' : '000000';
  let last;
  for (let i = 0; i < 5; i++) last = await c.post('/api/auth/verify-email', { email: 'v3@test.local', code: wrong });
  assert.equal(last.status, 400);
  const after5 = await c.post('/api/auth/verify-email', { email: 'v3@test.local', code: good });
  assert.equal(after5.status, 400);
  assert.equal(after5.data.error.code, 'CODE_EXPIRED');
  assert.equal((await c.post('/api/auth/verify-email', { email: 'v3@test.local', code: 'abc' })).status, 400);
});

test('expired codes are rejected', async () => {
  const c = new h.Client();
  await reg(c, 'v4@test.local');
  await h.db.query("UPDATE email_verifications SET expires_at = now() - interval '1 minute' WHERE user_id=(SELECT id FROM users WHERE email='v4@test.local')");
  const r = await c.post('/api/auth/verify-email', { email: 'v4@test.local', code: h.lastCode('v4@test.local') });
  assert.equal(r.status, 400); assert.equal(r.data.error.code, 'CODE_EXPIRED');
});

test('resend has a cooldown; re-registering an unverified address replaces the old password and code', async () => {
  const c = new h.Client();
  await reg(c, 'v5@test.local');
  const first = h.lastCode('v5@test.local');
  const r = await c.post('/api/auth/resend-verification', { email: 'v5@test.local' });
  assert.equal(r.status, 429);
  const unknown = await c.post('/api/auth/resend-verification', { email: 'nobody@test.local' });
  assert.equal(unknown.status, 200);                     // same answer: no account enumeration
  const r2 = await c.post('/api/auth/register', { fullName: 'Mina New', email: 'v5@test.local', password: 'Another-pass-12345' });
  assert.equal(r2.status, 202);
  const second = h.lastCode('v5@test.local');
  if (second !== first) assert.equal((await c.post('/api/auth/verify-email', { email: 'v5@test.local', code: first })).status, 400);
  assert.equal((await c.post('/api/auth/verify-email', { email: 'v5@test.local', code: second })).status, 200);
  assert.equal((await new h.Client().post('/api/auth/login', { email: 'v5@test.local', password: PW })).status, 401);
  assert.equal((await new h.Client().post('/api/auth/login', { email: 'v5@test.local', password: 'Another-pass-12345' })).status, 200);
});

test('unsubscribe page and one-click POST switch off announcements only', async () => {
  const c = new h.Client();
  await reg(c, 'u1@test.local');
  await c.post('/api/auth/verify-email', { email: 'u1@test.local', code: h.lastCode('u1@test.local') });
  const { rows } = await h.db.query("SELECT unsubscribe_token, marketing_opt_in FROM users WHERE email='u1@test.local'");
  assert.equal(rows[0].marketing_opt_in, true);
  const page = await new h.Client().get(`/api/auth/unsubscribe?token=${rows[0].unsubscribe_token}`);
  assert.equal(page.status, 200); assert.match(page.data, /unsubscribe me/i);
  assert.equal((await h.db.query("SELECT marketing_opt_in FROM users WHERE email='u1@test.local'")).rows[0].marketing_opt_in, true); // GET alone changes nothing
  const bad = await new h.Client().post('/api/auth/unsubscribe?token=nonsense', {});
  assert.equal(bad.status, 200);
  const done = await new h.Client().post(`/api/auth/unsubscribe?token=${rows[0].unsubscribe_token}`, {});
  assert.equal(done.status, 200);
  assert.equal((await h.db.query("SELECT marketing_opt_in FROM users WHERE email='u1@test.local'")).rows[0].marketing_opt_in, false);
  const out = await reg(new h.Client(), 'u2@test.local', { marketingOptIn: false });
  assert.equal(out.status, 202);
  assert.equal((await h.db.query("SELECT marketing_opt_in FROM users WHERE email='u2@test.local'")).rows[0].marketing_opt_in, false);
});

test('announcements go only to verified, opted-in users; admin endpoint is admin-only and honest without SMTP', async () => {
  const admin = await h.createAdmin();
  const s1 = await h.createStudent(); const s2 = await h.createStudent();
  await h.db.query("UPDATE users SET marketing_opt_in=false WHERE email=$1", [s2.email]);
  await reg(new h.Client(), 'unverified@test.local');
  const payload = { subject: 'New book is here', headline: 'A new book!', body: 'We just published a lovely new picture book for you.', linkPath: '/#/category/childrens-book' };
  assert.equal((await s1.post('/api/admin/announcements', payload)).status, 403);
  assert.equal((await new h.Client().post('/api/admin/announcements', payload)).status, 401);
  const dry = await admin.post('/api/admin/announcements', { ...payload, dryRun: true });
  assert.equal(dry.status, 200);
  const { rows: want } = await h.db.query("SELECT email FROM users WHERE is_active AND email_verified_at IS NOT NULL AND marketing_opt_in");
  assert.equal(dry.data.recipients, want.length);
  assert.ok(!want.some((r) => r.email === s2.email || r.email === 'unverified@test.local'));
  assert.equal((await admin.post('/api/admin/announcements', { ...payload, linkPath: 'javascript:alert(1)' })).status, 400);
  assert.equal((await admin.post('/api/admin/announcements', payload)).status, 409);   // SMTP not configured: nothing pretended
});

test('real SMTP delivery: HTML + text, unsubscribe headers, new-project digest, paced and de-duplicated', async () => {
  const { SMTPServer } = require('smtp-server');
  const received = [];
  const srv = new SMTPServer({ authOptional: true, disabledCommands: ['STARTTLS'], onData(stream, session, cb) {
    let raw = ''; stream.on('data', (d) => { raw += d; }); stream.on('end', () => { received.push({ to: session.envelope.rcptTo.map((r) => r.address), raw }); cb(); });
  } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const config = require('../src/config');
  Object.assign(config.mail, { smtpHost: '127.0.0.1', smtpPort: srv.server.address().port, smtpSecure: false, smtpUser: '', from: 'The Fairy Folio <thefairyfolio@gmail.com>' });
  config.announce.sendDelayMs = 0;
  try {
    const s = await h.createStudent();
    await h.db.query("DELETE FROM portfolio_projects WHERE slug IN ('brand-new-book','old-book')");
    // other test files import the portfolio into the same database: treat those as already announced
    await h.db.query('UPDATE portfolio_projects SET announced_at = now()');
    // a brand-new project (created now, never announced)
    await h.db.query("INSERT INTO portfolio_projects (slug, category_slug, title, project_type, description) VALUES ('brand-new-book','childrens-book','Brand New Book','Picture book','A new picture book.')");
    const res = await ann.announceNewProjects();
    assert.equal(res.announced, 1);
    const subs = (await h.db.query("SELECT count(*)::int n FROM users WHERE is_active AND email_verified_at IS NOT NULL AND marketing_opt_in")).rows[0].n;
    assert.equal(res.sent, subs);
    const mine = received.find((m) => m.to.includes(s.email) && /Subject: New from/.test(m.raw));
    assert.ok(mine, 'student received the announcement');
    assert.match(mine.raw, /From: The Fairy Folio <thefairyfolio@gmail.com>/);
    assert.match(mine.raw, /Subject: New from The Fairy Folio: Brand New Book/);
    assert.match(mine.raw, /List-Unsubscribe:\s+<http/);
    assert.match(mine.raw, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
    assert.match(mine.raw, /multipart\/alternative/);
    assert.match(mine.raw, /text\/html/);
    // the same project is never announced twice
    assert.deepEqual(await ann.announceNewProjects(), { skipped: 'nothing new' });
    // a verification email through the same SMTP path
    const before = received.length;
    await reg(new h.Client(), 'smtp1@test.local');
    assert.equal(received.length, before + 1);
    assert.match(received[received.length - 1].raw, /verification code/i);
    // old projects (>7 days) are marked announced silently
    await h.db.query("INSERT INTO portfolio_projects (slug, category_slug, title, project_type, description, created_at) VALUES ('old-book','childrens-book','Old Book','Picture book','Old.', now() - interval '30 days')");
    assert.deepEqual(await ann.announceNewProjects(), { skipped: 'nothing new' });
  } finally {
    config.mail.smtpHost = ''; srv.close();
    await h.db.query("DELETE FROM portfolio_projects WHERE slug IN ('brand-new-book','old-book')");
  }
});
