'use strict';
/** Test harness: real PostgreSQL (ff_lms_test), the real Express app on an ephemeral port, a cookie-jar HTTP client. */
const os = require('os');
const fs = require('fs');
const path = require('path');
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://ff_app:ff_dev_password@127.0.0.1:5432/ff_lms_test';
process.env.STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-test-storage-'));
process.env.MAIL_LOG_TO_CONSOLE = 'false';

const config = require('../src/config');
const db = require('../src/db');
const { migrate } = require('../src/migrate');
const files = require('../src/lib/files');
const { hashPassword } = require('../src/lib/password');

let server; let base;
async function start() {
  await migrate();
  files.ensureStorage();
  await reset();
  server = require('../src/app').createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  return base;
}
async function stop() { if (server) await new Promise((r) => server.close(r)); await db.close(); }
async function reset() {
  await db.query('TRUNCATE users, courses, coupons, audit_log, email_outbox, certificate_requests, payment_events RESTRICT'.replace('RESTRICT', 'CASCADE'));
  // TRUNCATE ... CASCADE also empties settings (FK to users), so re-seed the defaults
  await db.query("INSERT INTO settings (key, value) VALUES ('certificate_price_cents','2000'::jsonb),('certificate_currency','\"USD\"'::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value");
}

class Client {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async call(method, url, body, { form, headers = {} } = {}) {
    const h = { ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (this.csrf && method !== 'GET') h['x-csrf-token'] = this.csrf;
    let payload;
    if (form) payload = form; else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + url, { method, headers: h, body: payload, redirect: 'manual' });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) { const [kv] = c.split(';'); const [k, v] = kv.split('='); this.cookie = v ? `${k}=${v}` : ''; if (!v) this.cookie = ''; }
    const type = res.headers.get('content-type') || '';
    let data = null;
    if (type.includes('json')) data = await res.json(); else if (type.startsWith('text/')) data = await res.text(); else data = Buffer.from(await res.arrayBuffer());
    if (data && data.csrfToken) this.csrf = data.csrfToken;
    return { status: res.status, data, headers: res.headers };
  }
  get(u, o) { return this.call('GET', u, undefined, o); }
  post(u, b, o) { return this.call('POST', u, b, o); }
  patch(u, b) { return this.call('PATCH', u, b); }
  put(u, b) { return this.call('PUT', u, b); }
  del(u) { return this.call('DELETE', u); }
}

/** The 6-digit code from the most recent verification email sent to this address (test mode keeps it in memory). */
function lastCode(email) {
  const m = require('../src/lib/mailer').captured.get(email);
  const code = m && /code is: (\d{6})/.exec(m.text);
  if (!code) throw new Error('no verification email captured for ' + email);
  return code[1];
}

let n = 0;
async function createAdmin() {
  const email = `admin${++n}@test.local`;
  const { rows } = await db.query('INSERT INTO users (email, password_hash, role_id, email_verified_at) VALUES ($1,$2,2, now()) RETURNING id', [email, await hashPassword('Admin-pass-12345')]);
  await db.query("INSERT INTO user_profiles (user_id, full_name) VALUES ($1,'Test Admin')", [rows[0].id]);
  const c = new Client();
  const r = await c.post('/api/auth/login', { email, password: 'Admin-pass-12345' });
  if (r.status !== 200) throw new Error('admin login failed ' + JSON.stringify(r.data));
  c.userId = rows[0].id; c.email = email;
  return c;
}
async function createStudent(name = 'Sara Student') {
  const email = `student${++n}@test.local`;
  const c = new Client();
  const r = await c.post('/api/auth/register', { fullName: name, email, password: 'Student-pass-12345' });
  if (r.status !== 202) throw new Error('register failed ' + JSON.stringify(r.data));
  const v = await c.post('/api/auth/verify-email', { email, code: lastCode(email) });
  if (v.status !== 200) throw new Error('verify failed ' + JSON.stringify(v.data));
  c.userId = v.data.user.id; c.email = email; c.password = 'Student-pass-12345';
  return c;
}

const FAKE_MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(4096, 1)]);
function fileForm(buf, name, type, fields = {}) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  f.append('file', new Blob([buf], { type }), name);
  return f;
}

/** A published course: module 1 (video lesson 60s w/ local video, reading lesson, assignment, quiz), final quiz. */
async function buildCourse(admin, { price = 0, gate = false, withFinal = true } = {}) {
  const course = (await admin.post('/api/admin/courses', { title: 'Test Illustration Course', priceCents: price, gateModules: gate, shortDescription: 'x', level: 'beginner' })).data.course;
  const mod = (await admin.post(`/api/admin/courses/${course.id}/modules`, { title: 'Module One' })).data.module;
  const l1 = (await admin.post(`/api/admin/modules/${mod.id}/lessons`, { title: 'Video lesson', type: 'video', durationSeconds: 60, completionPercent: 90 })).data.lesson;
  const up = await admin.post(`/api/admin/lessons/${l1.id}/video`, undefined, { form: fileForm(FAKE_MP4, 'intro.mp4', 'video/mp4') });
  if (up.status !== 200) throw new Error('video upload failed ' + JSON.stringify(up.data));
  const l2 = (await admin.post(`/api/admin/modules/${mod.id}/lessons`, { title: 'Reading lesson', type: 'reading', requiredSeconds: 5, content: 'Hello <b>world</b>' })).data.lesson;
  const asg = (await admin.post(`/api/admin/modules/${mod.id}/assignments`, { title: 'Sketch assignment', instructions: 'Upload a sketch', maxPoints: 100, passPoints: 50 })).data.assignment;
  const quiz = (await admin.post(`/api/admin/courses/${course.id}/quizzes`, { title: 'Module quiz', kind: 'module', moduleId: mod.id, passPercent: 70, maxAttempts: 3 })).data.quiz;
  const qset = await admin.put(`/api/admin/quizzes/${quiz.id}/questions`, { questions: [
    { prompt: 'Is a pencil a drawing tool?', kind: 'true_false', options: [{ text: 'True', isCorrect: true }, { text: 'False', isCorrect: false }] },
    { prompt: 'Which is a primary colour?', kind: 'mcq', points: 1, options: [{ text: 'Red', isCorrect: true }, { text: 'Green', isCorrect: false }, { text: 'Pink', isCorrect: false }] },
  ] });
  if (qset.status !== 200) throw new Error('questions failed ' + JSON.stringify(qset.data));
  let final = null;
  if (withFinal) {
    final = (await admin.post(`/api/admin/courses/${course.id}/quizzes`, { title: 'Final assessment', kind: 'final', passPercent: 60 })).data.quiz;
    await admin.put(`/api/admin/quizzes/${final.id}/questions`, { questions: [{ prompt: 'Final: is ink permanent?', kind: 'true_false', options: [{ text: 'True', isCorrect: true }, { text: 'False', isCorrect: false }] }] });
  }
  await admin.patch(`/api/admin/courses/${course.id}`, { isPublished: true });
  return { course, mod, l1, l2, asg, quiz, final };
}

/** Correct answers for a quiz, read via the admin endpoint. */
async function correctAnswers(admin, quizId, wrong = false) {
  const { data } = await admin.get(`/api/admin/quizzes/${quizId}`);
  const a = {};
  for (const q of data.questions) a[q.id] = q.options.find((o) => o.isCorrect === !wrong).id;
  return a;
}

/** Simulates real elapsed time: backdates the last heartbeat then sends the next position. */
async function beat(student, lessonId, position, elapsedSeconds = 10) {
  await db.query(
    `UPDATE lesson_progress SET last_heartbeat_at = clock_timestamp() - make_interval(secs => $2)
      WHERE lesson_id=$1 AND enrollment_id IN (SELECT id FROM enrollments WHERE user_id=$3)`, [lessonId, elapsedSeconds, student.userId]);
  return student.post(`/api/learn/lessons/${lessonId}/heartbeat`, { position });
}
async function watchAll(student, lessonId, seconds = 60) {
  await student.post(`/api/learn/lessons/${lessonId}/heartbeat`, { position: 0 });
  let r;
  for (let p = 10; p <= seconds; p += 10) r = await beat(student, lessonId, p, 10);
  return r;
}
async function readLesson(student, lessonId, seconds = 6) {
  await student.post(`/api/learn/lessons/${lessonId}/heartbeat`, {});
  await beat(student, lessonId, 0, seconds);
  return student.post(`/api/learn/lessons/${lessonId}/complete`, {});
}

module.exports = { lastCode, start, stop, reset, Client, createAdmin, createStudent, buildCourse, correctAnswers, fileForm, FAKE_MP4, beat, watchAll, readLesson, db, config };
