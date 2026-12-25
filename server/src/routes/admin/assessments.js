'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../../db');
const files = require('../../lib/files');
const { validate } = require('../../middleware/validate');
const { notFound, conflict, badRequest } = require('../../errors');
const { audit } = require('../../lib/audit');
const assess = require('../../services/assessments');

const router = express.Router();
const id = z.object({ id: z.string().uuid() });

/* ----------------------------- assignments ----------------------------- */
const aBody = z.object({
  title: z.string().trim().min(2).max(160), instructions: z.string().trim().max(10000), dueAt: z.string().datetime({ offset: true }).nullable(), allowLate: z.boolean(),
  maxPoints: z.number().int().min(1).max(1000), passPoints: z.number().int().min(0).max(1000), mandatory: z.boolean(), position: z.number().int(),
});
const aCols = { title: 'title', instructions: 'instructions', dueAt: 'due_at', allowLate: 'allow_late', maxPoints: 'max_points', passPoints: 'pass_points', mandatory: 'is_mandatory', position: 'position' };
const sets = (cols, body) => { const k = Object.keys(body).filter((x) => cols[x]); if (!k.length) throw badRequest('Nothing to update.'); return { sql: k.map((x, i) => `${cols[x]}=$${i + 2}`).join(', '), vals: k.map((x) => body[x]) }; };

router.post('/modules/:id/assignments', validate(id, 'params'), validate(aBody.partial().required({ title: true })), async (req, res) => {
  const b = req.body;
  const max = b.maxPoints ?? 100; const pass = b.passPoints ?? Math.min(50, max);
  if (pass > max) throw badRequest('Pass points cannot exceed maximum points.', { passPoints: 'Too high' }, 'VALIDATION');
  const { rows: m } = await db.query('SELECT 1 FROM modules WHERE id=$1', [req.params.id]);
  if (!m[0]) throw notFound('Module not found');
  const { rows } = await db.query(
    `INSERT INTO assignments (module_id, title, instructions, due_at, allow_late, max_points, pass_points, is_mandatory, position)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, COALESCE($9,(SELECT COALESCE(max(position),0)+1 FROM assignments WHERE module_id=$1))) RETURNING *`,
    [req.params.id, b.title, b.instructions || '', b.dueAt || null, b.allowLate ?? false, max, pass, b.mandatory ?? true, b.position ?? null]);
  res.status(201).json({ assignment: rows[0] });
});
router.patch('/assignments/:id', validate(id, 'params'), validate(aBody.partial()), async (req, res) => {
  const { sql, vals } = sets(aCols, req.body);
  try {
    const { rows } = await db.query(`UPDATE assignments SET ${sql} WHERE id=$1 RETURNING *`, [req.params.id, ...vals]);
    if (!rows[0]) throw notFound('Assignment not found');
    res.json({ assignment: rows[0] });
  } catch (e) { if (e.code === '23514') throw badRequest('Pass points cannot exceed maximum points.', undefined, 'VALIDATION'); throw e; }
});
router.delete('/assignments/:id', validate(id, 'params'), async (req, res) => {
  const { rows: n } = await db.query('SELECT count(*)::int AS n FROM assignment_submissions WHERE assignment_id=$1', [req.params.id]);
  if (n[0].n) throw conflict('Students have submitted work for this assignment, so it cannot be deleted. Mark it optional instead.', 'HAS_STUDENT_DATA');
  const { rowCount } = await db.query('DELETE FROM assignments WHERE id=$1', [req.params.id]);
  if (!rowCount) throw notFound('Assignment not found');
  res.json({ ok: true });
});

router.get('/submissions', validate(z.object({ status: z.enum(['submitted', 'approved', 'needs_revision']).optional() }), 'query'), async (req, res) => {
  const { rows } = await db.query(
    `SELECT s.id, s.status, s.grade, s.feedback, s.attempt_no, s.is_late, s.original_name, s.size_bytes, s.note, s.submitted_at, s.reviewed_at,
            a.title AS assignment, a.max_points, a.pass_points, c.title AS course, p.full_name AS student, u.email
       FROM assignment_submissions s JOIN assignments a ON a.id=s.assignment_id JOIN modules m ON m.id=a.module_id JOIN courses c ON c.id=m.course_id
       JOIN users u ON u.id=s.user_id JOIN user_profiles p ON p.user_id=u.id
      WHERE ($1::text IS NULL OR s.status=$1) ORDER BY (s.status='submitted') DESC, s.submitted_at DESC LIMIT 200`, [req.query.status || null]);
  res.json({ submissions: rows.map((s) => ({ id: s.id, status: s.status, grade: s.grade, feedback: s.feedback, attemptNo: s.attempt_no, isLate: s.is_late, fileName: s.original_name, sizeBytes: s.size_bytes, note: s.note,
    submittedAt: s.submitted_at, reviewedAt: s.reviewed_at, assignment: s.assignment, maxPoints: s.max_points, passPoints: s.pass_points, course: s.course, student: s.student, email: s.email })) });
});
router.get('/submissions/:id/file', validate(id, 'params'), async (req, res) => {
  const { rows } = await db.query('SELECT * FROM assignment_submissions WHERE id=$1', [req.params.id]);
  if (!rows[0]) throw notFound('Submission not found');
  await files.sendFile(req, res, files.resolveStored(files.dirs.submissions, rows[0].file_name), { mime: rows[0].mime, download: true, filename: rows[0].original_name });
});
router.post('/submissions/:id/review', validate(id, 'params'),
  validate(z.object({ status: z.enum(['approved', 'needs_revision']), grade: z.number().int().min(0).nullable().optional(), feedback: z.string().trim().max(5000).optional() })), async (req, res) => {
    const out = await db.withTx((c) => assess.reviewSubmission(c, req.user.id, req.params.id, req.body));
    await audit(req, 'submission.review', 'submission', req.params.id, { status: req.body.status, grade: req.body.grade });
    res.json({ ok: true, ...out });
  });

/* ------------------------------- quizzes ------------------------------- */
const qBody = z.object({
  title: z.string().trim().min(2).max(160), description: z.string().trim().max(2000), passPercent: z.number().int().min(1).max(100),
  maxAttempts: z.number().int().min(1).max(100).nullable(), mandatory: z.boolean(), position: z.number().int(),
});
const qCols = { title: 'title', description: 'description', passPercent: 'pass_percent', maxAttempts: 'max_attempts', mandatory: 'is_mandatory', position: 'position' };

router.post('/courses/:id/quizzes', validate(id, 'params'), validate(qBody.partial().required({ title: true }).extend({ kind: z.enum(['module', 'final']), moduleId: z.string().uuid().optional() })), async (req, res) => {
  const b = req.body; const kind = b.kind || 'module';
  if (kind === 'module') {
    const { rows } = await db.query('SELECT 1 FROM modules WHERE id=$1 AND course_id=$2', [b.moduleId, req.params.id]);
    if (!rows[0]) throw badRequest('Choose a module of this course.', { moduleId: 'Required' }, 'VALIDATION');
  }
  try {
    const { rows } = await db.query(
      `INSERT INTO quizzes (course_id, module_id, kind, title, description, pass_percent, max_attempts, is_mandatory, position)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, COALESCE($9,(SELECT COALESCE(max(position),0)+1 FROM quizzes WHERE course_id=$1))) RETURNING *`,
      [req.params.id, kind === 'module' ? b.moduleId : null, kind, b.title, b.description || '', b.passPercent ?? 70, b.maxAttempts ?? null, b.mandatory ?? true, b.position ?? null]);
    res.status(201).json({ quiz: rows[0] });
  } catch (e) { if (e.code === '23505') throw conflict('This course already has a final assessment.', 'FINAL_EXISTS'); throw e; }
});
router.get('/quizzes/:id', validate(id, 'params'), async (req, res) => {
  const { rows } = await db.query('SELECT * FROM quizzes WHERE id=$1', [req.params.id]);
  if (!rows[0]) throw notFound('Quiz not found');
  const { rows: qs } = await db.query('SELECT * FROM quiz_questions WHERE quiz_id=$1 ORDER BY position, id', [req.params.id]);
  const { rows: os } = qs.length ? await db.query('SELECT * FROM quiz_options WHERE question_id = ANY($1) ORDER BY position, id', [qs.map((q) => q.id)]) : { rows: [] };
  const { rows: at } = await db.query('SELECT count(*)::int AS n FROM quiz_attempts WHERE quiz_id=$1', [req.params.id]);
  res.json({ quiz: rows[0], attemptCount: at[0].n, questions: qs.map((q) => ({ id: q.id, prompt: q.prompt, kind: q.kind, explanation: q.explanation, points: q.points,
    options: os.filter((o) => o.question_id === q.id).map((o) => ({ id: o.id, text: o.text, isCorrect: o.is_correct })) })) });
});
router.patch('/quizzes/:id', validate(id, 'params'), validate(qBody.partial()), async (req, res) => {
  const { sql, vals } = sets(qCols, req.body);
  const { rows } = await db.query(`UPDATE quizzes SET ${sql} WHERE id=$1 RETURNING *`, [req.params.id, ...vals]);
  if (!rows[0]) throw notFound('Quiz not found');
  res.json({ quiz: rows[0] });
});
router.delete('/quizzes/:id', validate(id, 'params'), async (req, res) => {
  const { rows: n } = await db.query('SELECT count(*)::int AS n FROM quiz_attempts WHERE quiz_id=$1', [req.params.id]);
  if (n[0].n) throw conflict('Students have attempted this quiz, so it cannot be deleted. Mark it optional instead.', 'HAS_STUDENT_DATA');
  const { rowCount } = await db.query('DELETE FROM quizzes WHERE id=$1', [req.params.id]);
  if (!rowCount) throw notFound('Quiz not found');
  res.json({ ok: true });
});
// Replace the whole question set. Blocked once students have attempted the quiz (their scores would silently change meaning).
const questionSet = z.object({ questions: z.array(z.object({
  prompt: z.string().trim().min(3).max(1000), kind: z.enum(['mcq', 'true_false']), explanation: z.string().trim().max(2000).optional(), points: z.number().int().min(1).max(100).optional(),
  options: z.array(z.object({ text: z.string().trim().min(1).max(500), isCorrect: z.boolean() })).min(2).max(8),
}).superRefine((q, ctx) => {
  if (q.options.filter((o) => o.isCorrect).length !== 1) ctx.addIssue({ code: 'custom', message: 'Mark exactly one correct answer.', path: ['options'] });
  if (q.kind === 'true_false' && q.options.length !== 2) ctx.addIssue({ code: 'custom', message: 'True/false questions need exactly two options.', path: ['options'] });
})).max(200) });
router.put('/quizzes/:id/questions', validate(id, 'params'), validate(questionSet), async (req, res) => {
  await db.withTx(async (c) => {
    const { rows } = await c.query('SELECT 1 FROM quizzes WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!rows[0]) throw notFound('Quiz not found');
    const { rows: n } = await c.query('SELECT count(*)::int AS n FROM quiz_attempts WHERE quiz_id=$1', [req.params.id]);
    if (n[0].n) throw conflict('Students have already attempted this quiz, so its questions are locked.', 'HAS_STUDENT_DATA');
    await c.query('DELETE FROM quiz_questions WHERE quiz_id=$1', [req.params.id]);
    let pos = 0;
    for (const q of req.body.questions) {
      const { rows: qr } = await c.query('INSERT INTO quiz_questions (quiz_id, prompt, kind, explanation, points, position) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [req.params.id, q.prompt, q.kind, q.explanation || '', q.points || 1, pos++]);
      let op = 0;
      for (const o of q.options) await c.query('INSERT INTO quiz_options (question_id, text, is_correct, position) VALUES ($1,$2,$3,$4)', [qr[0].id, o.text, o.isCorrect, op++]);
    }
  });
  await audit(req, 'quiz.questions_replaced', 'quiz', req.params.id, { count: req.body.questions.length });
  res.json({ ok: true, count: req.body.questions.length });
});

module.exports = router;
