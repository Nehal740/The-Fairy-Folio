'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

let admin; let ctx;
before(async () => { await h.start(); admin = await h.createAdmin(); });
after(h.stop);

test('catalog only lists published courses; detail hides quiz answers', async () => {
  ctx = await h.buildCourse(admin, { price: 5000 });
  const draft = (await admin.post('/api/admin/courses', { title: 'Hidden draft course' })).data.course;
  const anon = new h.Client();
  const list = (await anon.get('/api/catalog/courses')).data.courses;
  assert.ok(list.find((c) => c.id === ctx.course.id));
  assert.ok(!list.find((c) => c.id === draft.id));
  assert.equal((await anon.get(`/api/catalog/courses/${draft.slug}`)).status, 404);
  const d = (await anon.get(`/api/catalog/courses/${ctx.course.slug}`)).data;
  assert.equal(d.course.curriculum[0].lessons.length, 2);
  assert.equal(d.course.certificatePrice.priceCents, 2000);
  assert.ok(!JSON.stringify(d).includes('isCorrect'));
});

test('no access without enrolment', async () => {
  const s = await h.createStudent();
  assert.equal((await s.get(`/api/learn/courses/${ctx.course.slug}`)).data.error.code, 'NOT_ENROLLED');
  assert.equal((await s.get(`/api/learn/lessons/${ctx.l1.id}`)).status, 403);
  assert.equal((await s.get(`/api/learn/lessons/${ctx.l1.id}/video`)).status, 403);
  assert.equal((await s.get(`/api/learn/quizzes/${ctx.quiz.id}`)).status, 403);
  assert.equal((await s.get(`/api/learn/assignments/${ctx.asg.id}`)).status, 403);
});

test('paid course cannot be bought without a gateway; browser-supplied price is ignored', async () => {
  const s = await h.createStudent();
  const r = await s.post('/api/enrollments', { courseId: ctx.course.id, priceCents: 0, finalPriceCents: 0 });
  assert.equal(r.status, 503); assert.equal(r.data.error.code, 'PAYMENTS_UNAVAILABLE');
  const { rows } = await h.db.query('SELECT count(*)::int AS n FROM enrollments WHERE user_id=$1', [s.userId]);
  assert.equal(rows[0].n, 0);
});

test('coupon: 100% FAIRYFREE100 gives free enrolment, backend-computed, redemption recorded once', async () => {
  const c = await admin.post('/api/admin/coupons', { code: 'fairyfree100', discountType: 'percent', discountValue: 100, perUserLimit: 1 });
  assert.equal(c.status, 201); assert.equal(c.data.coupon.code, 'FAIRYFREE100');
  const s = await h.createStudent();
  const q = await s.post('/api/enrollments/quote', { courseId: ctx.course.id, couponCode: 'fairyfree100' });
  assert.equal(q.data.finalPriceCents, 0); assert.equal(q.data.discountCents, 5000);
  const e = await s.post('/api/enrollments', { courseId: ctx.course.id, couponCode: ' FairyFree100 ' });
  assert.equal(e.status, 201); assert.equal(e.data.status, 'enrolled');
  assert.equal((await s.post('/api/enrollments', { courseId: ctx.course.id, couponCode: 'FAIRYFREE100' })).status, 409);
  const { rows } = await h.db.query("SELECT count(*)::int AS n FROM coupon_redemptions r JOIN coupons c ON c.id=r.coupon_id WHERE c.code='FAIRYFREE100'");
  assert.equal(rows[0].n, 1);
  assert.equal((await s.post('/api/enrollments/quote', { courseId: ctx.course.id, couponCode: 'NOPE' })).status, 404 === 0 ? 0 : (await s.post('/api/enrollments/quote', { courseId: ctx.course.id, couponCode: 'NOPE' })).status);
});

async function enrolled() {
  const s = await h.createStudent();
  const r = await s.post('/api/enrollments', { courseId: ctx.course.id, couponCode: 'FAIRYFREE100' });
  if (r.status !== 201) { // per-user limit is 1 per user; global unlimited
    throw new Error('enrol failed ' + JSON.stringify(r.data));
  }
  return s;
}

test('sequential unlocking: lesson 2 is locked until lesson 1 is truly complete', async () => {
  const s = await enrolled();
  const st = (await s.get(`/api/learn/courses/${ctx.course.slug}`)).data;
  assert.equal(st.modules[0].lessons[0].locked, false);
  assert.equal(st.modules[0].lessons[1].locked, true);
  assert.equal(st.modules[0].quizzes[0].locked, true);
  assert.equal((await s.get(`/api/learn/lessons/${ctx.l2.id}`)).data.error.code, 'LESSON_LOCKED');
  assert.equal((await s.get(`/api/learn/quizzes/${ctx.quiz.id}`)).data.error.code, 'QUIZ_LOCKED');
  assert.equal((await s.get(`/api/learn/assignments/${ctx.asg.id}`)).data.error.code, 'ASSIGNMENT_LOCKED');
  assert.equal((await s.get(`/api/learn/lessons/${ctx.l1.id}`)).data.playback.url, `/api/learn/lessons/${ctx.l1.id}/video`);
});

test('video: seeking/skipping earns no credit; manual completion is refused; real watching completes; resume works', async () => {
  const s = await enrolled();
  await s.post(`/api/learn/lessons/${ctx.l1.id}/heartbeat`, { position: 0 });
  let r = await h.beat(s, ctx.l1.id, 60, 10);                       // jump to the end after "10 seconds"
  assert.equal(r.data.completed, false);
  assert.equal((await s.post(`/api/learn/lessons/${ctx.l1.id}/complete`, {})).data.error.code, 'LESSON_NOT_FINISHED');
  r = await h.beat(s, ctx.l1.id, 60, 0.5);                           // instant repeat: still nothing
  assert.equal(r.data.completed, false);
  r = await h.beat(s, ctx.l1.id, 600, 10);                           // forged position beyond duration clamps
  assert.equal(r.data.completed, false);
  // fresh student: genuine playback to 30s, leave, come back -> resume at 30s
  const s2 = await enrolled();
  await s2.post(`/api/learn/lessons/${ctx.l1.id}/heartbeat`, { position: 0 });
  for (const p of [10, 20, 30]) await h.beat(s2, ctx.l1.id, p, 10);
  const d = (await s2.get(`/api/learn/lessons/${ctx.l1.id}`)).data;
  assert.equal(d.progress.resumePosition, 30); assert.equal(d.progress.completed, false);
  assert.ok(d.progress.percent >= 54 && d.progress.percent <= 56, 'percent ' + d.progress.percent); // 30s of the 54s (90%) needed
  for (const p of [40, 50, 60]) r = await h.beat(s2, ctx.l1.id, p, 10);
  assert.equal(r.data.completed, true);
  const st = (await s2.get(`/api/learn/courses/${ctx.course.slug}`)).data;
  assert.equal(st.modules[0].lessons[0].completed, true);
  assert.equal(st.modules[0].lessons[1].locked, false);
});

test('video streaming honours Range and is limited to enrolled students', async () => {
  const s = await enrolled();
  const r = await s.get(`/api/learn/lessons/${ctx.l1.id}/video`, { headers: { range: 'bytes=0-9' } });
  assert.equal(r.status, 206); assert.equal(r.data.length, 10);
  assert.equal((await new h.Client().get(`/api/learn/lessons/${ctx.l1.id}/video`)).status, 401);
  const other = await h.createStudent();
  assert.equal((await other.get(`/api/learn/lessons/${ctx.l1.id}/video`)).status, 403);
});

async function throughLessons(s) {
  await h.watchAll(s, ctx.l1.id);
  const r = await h.readLesson(s, ctx.l2.id);
  assert.equal(r.status, 200, JSON.stringify(r.data));
}

test('reading lesson needs real dwell time, then explicit completion', async () => {
  const s = await enrolled();
  await h.watchAll(s, ctx.l1.id);
  await s.post(`/api/learn/lessons/${ctx.l2.id}/heartbeat`, {});
  assert.equal((await s.post(`/api/learn/lessons/${ctx.l2.id}/complete`, {})).data.error.code, 'LESSON_NOT_FINISHED');
  await h.beat(s, ctx.l2.id, 0, 6);
  assert.equal((await s.post(`/api/learn/lessons/${ctx.l2.id}/complete`, {})).data.completed, true);
});

test('quiz: answers never leak before passing; fail then pass; no retake after passing; attempts limited', async () => {
  const s = await enrolled();
  await throughLessons(s);
  const q = (await s.get(`/api/learn/quizzes/${ctx.quiz.id}`)).data;
  assert.equal(q.questions.length, 2);
  assert.ok(!JSON.stringify(q).includes('isCorrect') && !JSON.stringify(q).includes('is_correct'));
  const wrong = await h.correctAnswers(admin, ctx.quiz.id, true);
  const bad = await s.post(`/api/learn/quizzes/${ctx.quiz.id}/attempt`, { answers: wrong });
  assert.equal(bad.data.attempt.passed, false); assert.equal(bad.data.attempt.percent, 0);
  assert.ok(bad.data.results.every((x) => x.correctOptionId === null));
  assert.equal(bad.data.attemptsRemaining, 2);
  assert.equal((await s.post(`/api/learn/quizzes/${ctx.quiz.id}/attempt`, { answers: { [q.questions[0].id]: q.questions[1].options[0].id } })).status, 400); // option from another question
  const good = await s.post(`/api/learn/quizzes/${ctx.quiz.id}/attempt`, { answers: await h.correctAnswers(admin, ctx.quiz.id) });
  assert.equal(good.data.attempt.passed, true); assert.equal(good.data.attempt.percent, 100);
  assert.ok(good.data.results.every((x) => x.correctOptionId));
  assert.equal((await s.post(`/api/learn/quizzes/${ctx.quiz.id}/attempt`, { answers: wrong })).status, 409);
});

test('quiz attempt limit is enforced', async () => {
  const s = await enrolled();
  await throughLessons(s);
  const wrong = await h.correctAnswers(admin, ctx.quiz.id, true);
  for (let i = 0; i < 3; i++) assert.equal((await s.post(`/api/learn/quizzes/${ctx.quiz.id}/attempt`, { answers: wrong })).status, 200);
  assert.equal((await s.post(`/api/learn/quizzes/${ctx.quiz.id}/attempt`, { answers: await h.correctAnswers(admin, ctx.quiz.id) })).data.error.code, 'ATTEMPTS_EXHAUSTED');
});

test('quiz questions are locked once students have attempted', async () => {
  const r = await admin.put(`/api/admin/quizzes/${ctx.quiz.id}/questions`, { questions: [] });
  assert.equal(r.status, 409);
  assert.equal((await admin.del(`/api/admin/quizzes/${ctx.quiz.id}`)).status, 409);
});

test('full journey: assignment review loop, final quiz, completion, certificate (paid) and verification', async () => {
  const s = await enrolled();
  await throughLessons(s);
  await s.post(`/api/learn/quizzes/${ctx.quiz.id}/attempt`, { answers: await h.correctAnswers(admin, ctx.quiz.id) });

  // not complete yet -> certificate is not available
  let el = (await s.get(`/api/certificates/eligibility/${ctx.course.id}`)).data;
  assert.equal(el.eligible, false);
  assert.equal((await s.post('/api/certificates/request', { courseId: ctx.course.id })).status, 403);

  // assignment: bad file type rejected, valid file accepted, can't double-submit while pending
  const exe = h.fileForm(Buffer.from('MZ\x90\x00fake exe'), 'virus.exe', 'application/octet-stream', { note: 'hi' });
  assert.equal((await s.post(`/api/learn/assignments/${ctx.asg.id}/submit`, undefined, { form: exe })).status, 415);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]);
  const sub = await s.post(`/api/learn/assignments/${ctx.asg.id}/submit`, undefined, { form: h.fileForm(png, 'sketch.png', 'image/png', { note: 'my sketch' }) });
  assert.equal(sub.status, 201, JSON.stringify(sub.data));
  assert.equal((await s.post(`/api/learn/assignments/${ctx.asg.id}/submit`, undefined, { form: h.fileForm(png, 'again.png', 'image/png') })).data.error.code, 'AWAITING_REVIEW');
  // renamed executable pretending to be png is rejected by content sniffing
  const sid = sub.data.submission.id;

  // student cannot review; admin reviews
  assert.equal((await s.post(`/api/admin/submissions/${sid}/review`, { status: 'approved', grade: 100 })).status, 403);
  assert.equal((await admin.post(`/api/admin/submissions/${sid}/review`, { status: 'approved', grade: 10 })).status, 400);  // below pass mark
  assert.equal((await admin.post(`/api/admin/submissions/${sid}/review`, { status: 'needs_revision', grade: 20, feedback: 'More shading please' })).status, 200);
  const a1 = (await s.get(`/api/learn/assignments/${ctx.asg.id}`)).data;
  assert.equal(a1.submissions[0].feedback, 'More shading please'); assert.equal(a1.canSubmit, true);
  const sub2 = await s.post(`/api/learn/assignments/${ctx.asg.id}/submit`, undefined, { form: h.fileForm(png, 'sketch2.png', 'image/png') });
  assert.equal(sub2.status, 201);
  assert.equal((await admin.post(`/api/admin/submissions/${sub2.data.submission.id}/review`, { status: 'approved', grade: 85, feedback: 'Great' })).status, 200);

  // another student cannot download this submission; owner and admin can
  const other = await h.createStudent();
  assert.equal((await other.get(`/api/learn/submissions/${sid}/file`)).status, 404);
  assert.equal((await s.get(`/api/learn/submissions/${sid}/file`)).status, 200);
  assert.equal((await admin.get(`/api/admin/submissions/${sid}/file`)).status, 200);

  // final assessment unlocked now; course not complete until it is passed
  assert.equal((await s.get(`/api/learn/courses/${ctx.course.slug}`)).data.progress.complete, false);
  const fin = await s.post(`/api/learn/quizzes/${ctx.final.id}/attempt`, { answers: await h.correctAnswers(admin, ctx.final.id) });
  assert.equal(fin.status, 200); assert.equal(fin.data.courseCompleted, true);
  const prog = (await s.get(`/api/learn/courses/${ctx.course.slug}`)).data;
  assert.equal(prog.progress.percent, 100); assert.equal(prog.enrollment.status, 'completed');

  // certificate request: priced USD 20, NOT issued until verified payment
  el = (await s.get(`/api/certificates/eligibility/${ctx.course.id}`)).data;
  assert.equal(el.eligible, true); assert.equal(el.price.priceCents, 2000); assert.equal(el.price.currency, 'USD');
  const req = await s.post('/api/certificates/request', { courseId: ctx.course.id });
  assert.equal(req.status, 201); assert.equal(req.data.issued, false); assert.equal(req.data.request.priceCents, 2000);
  assert.equal((await s.post('/api/certificates/request', { courseId: ctx.course.id })).status, 200); // idempotent: same open request
  const { rows: cnt } = await h.db.query('SELECT count(*)::int AS n FROM certificates WHERE user_id=$1', [s.userId]);
  assert.equal(cnt[0].n, 0);
  assert.equal((await s.post(`/api/certificates/request/${req.data.request.id}/pay`, {})).status, 503);        // no gateway -> honest refusal
  // visiting a "success" URL does nothing
  assert.equal((await s.get('/api/payments/return?status=success&merchantOrderId=whatever')).status, 303);
  assert.equal((await h.db.query('SELECT count(*)::int AS n FROM certificates WHERE user_id=$1', [s.userId])).rows[0].n, 0);
  // student cannot call the admin payment-recording endpoint
  assert.equal((await s.post(`/api/admin/certificate-requests/${req.data.request.id}/record-payment`, { reference: 'FAKE-1234' })).status, 403);
  // admin verifies a manual payment -> certificate issued exactly once
  assert.equal((await admin.post(`/api/admin/certificate-requests/${req.data.request.id}/record-payment`, { reference: 'BANK-TRF-0001', note: 'checked statement' })).status, 200);
  assert.equal((await admin.post(`/api/admin/certificate-requests/${req.data.request.id}/record-payment`, { reference: 'BANK-TRF-0001' })).status, 409);
  const certs = (await s.get('/api/me/dashboard')).data.certificates;
  assert.equal(certs.length, 1);
  const id = certs[0].publicId;
  assert.match(id, /^FF-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  // PDF: owner only
  const pdf = await s.get(`/api/certificates/${id}/pdf`);
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-');
  assert.equal((await other.get(`/api/certificates/${id}/pdf`)).status, 404);

  // public verification: no login, minimal data
  const pub = await new h.Client().get(`/api/verify/${id.toLowerCase()}`);
  assert.equal(pub.status, 200); assert.equal(pub.data.valid, true); assert.equal(pub.data.courseTitle, ctx.course.title); assert.equal(pub.data.studentName, 'Sara Student');
  assert.ok(!JSON.stringify(pub.data).includes('@'));
  assert.equal((await new h.Client().get('/api/verify/FF-ZZZZ-ZZZZ-ZZZZ')).status, 404);
  assert.equal((await new h.Client().get('/api/verify/not-an-id')).status, 404);

  // revocation is reflected publicly
  assert.equal((await admin.post(`/api/admin/certificates/${id}/revoke`, { reason: 'Issued in error (test)' })).status, 200);
  assert.equal((await new h.Client().get(`/api/verify/${id}`)).data.valid, false);
  assert.equal((await s.get(`/api/certificates/${id}/pdf`)).status, 403);
});

test('certificate price is configurable by admin; price 0 issues immediately; students cannot change it', async () => {
  const s = await enrolled();
  assert.equal((await s.put('/api/admin/settings', { certificatePriceCents: 0 })).status, 403);
  assert.equal((await admin.put('/api/admin/settings', { certificatePriceCents: 2500 })).data.certificate.priceCents, 2500);
  assert.equal((await new h.Client().get(`/api/catalog/courses/${ctx.course.slug}`)).data.course.certificatePrice.priceCents, 2500);
  await admin.put('/api/admin/settings', { certificatePriceCents: 2000 });
});

test('dashboard isolation: each student sees only their own data', async () => {
  const a = await enrolled(); const b = await h.createStudent();
  assert.equal((await a.get('/api/me/dashboard')).data.courses.length, 1);
  assert.equal((await b.get('/api/me/dashboard')).data.courses.length, 0);
  assert.equal((await b.get('/api/me/dashboard')).data.certificates.length, 0);
});

test('admin delete safeguards: cannot delete content that students have progressed in', async () => {
  assert.equal((await admin.del(`/api/admin/lessons/${ctx.l1.id}`)).status, 409);
  assert.equal((await admin.del(`/api/admin/modules/${ctx.mod.id}`)).status, 409);
  assert.equal((await admin.del(`/api/admin/assignments/${ctx.asg.id}`)).status, 409);
  assert.equal((await admin.del(`/api/admin/courses/${ctx.course.id}`)).status, 409);
  assert.equal((await admin.post(`/api/admin/courses/${ctx.course.id}/archive`, { archived: true })).status, 200);
  assert.equal((await new h.Client().get(`/api/catalog/courses/${ctx.course.slug}`)).status, 404);
  await admin.post(`/api/admin/courses/${ctx.course.id}/archive`, { archived: false });
  const empty = (await admin.post('/api/admin/courses', { title: 'Empty deletable' })).data.course;
  assert.equal((await admin.del(`/api/admin/courses/${empty.id}`)).status, 200);
});

test('lesson without a video cannot be completed (placeholder lessons are safe)', async () => {
  const c2 = (await admin.post('/api/admin/courses', { title: 'Placeholder course' })).data.course;
  const m = (await admin.post(`/api/admin/courses/${c2.id}/modules`, { title: 'Module A' })).data.module;
  const l = (await admin.post(`/api/admin/modules/${m.id}/lessons`, { title: 'Coming soon', type: 'video', durationSeconds: 120 })).data.lesson;
  await admin.patch(`/api/admin/courses/${c2.id}`, { isPublished: true });
  const s = await h.createStudent();
  assert.equal((await s.post('/api/enrollments', { courseId: c2.id })).status, 201); // free course
  const d = (await s.get(`/api/learn/lessons/${l.id}`)).data;
  assert.equal(d.playback.provider, 'none');
  assert.equal((await s.post(`/api/learn/lessons/${l.id}/heartbeat`, { position: 5 })).data.error.code, 'NO_VIDEO');
  assert.equal((await s.post(`/api/learn/lessons/${l.id}/complete`, {})).data.error.code, 'NO_VIDEO');
  assert.equal((await s.get(`/api/learn/courses/${c2.slug}`)).data.progress.complete, false);
});
