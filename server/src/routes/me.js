'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { requireAuth } = require('../middleware/session');
const { validate } = require('../middleware/validate');
const { loadStructure, loadFacts, computeState } = require('../services/progress');
const certs = require('../services/certificates');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const { rows } = await db.query(
    'SELECT u.email, p.full_name, p.phone, p.country, p.bio FROM users u JOIN user_profiles p ON p.user_id=u.id WHERE u.id=$1', [req.user.id]);
  const p = rows[0];
  res.json({ profile: { email: p.email, fullName: p.full_name, phone: p.phone || '', country: p.country || '', bio: p.bio || '' } });
});

router.patch('/', validate(z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  country: z.string().trim().max(80).optional(),
  bio: z.string().trim().max(1000).optional(),
})), async (req, res) => {
  const b = req.body;
  await db.query(
    `UPDATE user_profiles SET full_name=COALESCE($2,full_name), phone=COALESCE($3,phone), country=COALESCE($4,country), bio=COALESCE($5,bio) WHERE user_id=$1`,
    [req.user.id, b.fullName ?? null, b.phone ?? null, b.country ?? null, b.bio ?? null]);
  res.json({ ok: true });
});

/** Dashboard: only THIS user's enrolments, progress, assessments and certificates. */
router.get('/dashboard', async (req, res) => {
  const { rows: enr } = await db.query(
    `SELECT e.*, c.title, c.slug, c.thumbnail_file, c.certificate_enabled FROM enrollments e JOIN courses c ON c.id=e.course_id
      WHERE e.user_id=$1 ORDER BY e.enrolled_at DESC`, [req.user.id]);
  const courses = [];
  let pendingAssignments = 0;
  for (const e of enr) {
    const structure = await loadStructure(db, e.course_id);
    const facts = await loadFacts(db, e.id);
    const s = computeState(structure, facts);
    const completedModules = s.modules.filter((m) => m.complete).length;
    const pending = s.modules.flatMap((m) => m.assignments).filter((a) => a.mandatory && !a.done && !a.locked).map((a) => ({ id: a.id, title: a.title, status: a.status, dueAt: a.dueAt }));
    if (['active', 'completed'].includes(e.status)) pendingAssignments += pending.length;
    courses.push({
      enrollmentId: e.id, courseId: e.course_id, slug: e.slug, title: e.title, status: e.status, enrolledAt: e.enrolled_at, completedAt: e.completed_at,
      thumbnail: e.thumbnail_file ? `/media/thumbnails/${e.thumbnail_file}` : null,
      percent: s.percent, modulesTotal: s.modules.length, modulesCompleted: completedModules, nextLessonId: s.nextLessonId,
      pendingAssignments: pending, certificateEnabled: e.certificate_enabled,
    });
  }
  const { rows: quiz } = await db.query(
    `SELECT qa.percent, qa.passed, qa.submitted_at, qz.title, c.title AS course_title FROM quiz_attempts qa
       JOIN quizzes qz ON qz.id=qa.quiz_id JOIN courses c ON c.id=qz.course_id WHERE qa.user_id=$1 ORDER BY qa.submitted_at DESC LIMIT 10`, [req.user.id]);
  const { rows: subs } = await db.query(
    `SELECT s.status, s.grade, s.feedback, s.submitted_at, a.title, a.max_points FROM assignment_submissions s JOIN assignments a ON a.id=s.assignment_id
      WHERE s.user_id=$1 ORDER BY s.submitted_at DESC LIMIT 10`, [req.user.id]);
  res.json({
    courses, pendingAssignmentCount: pendingAssignments,
    assessmentResults: {
      quizzes: quiz.map((q) => ({ title: q.title, course: q.course_title, percent: Number(q.percent), passed: q.passed, at: q.submitted_at })),
      assignments: subs.map((s) => ({ title: s.title, status: s.status, grade: s.grade, maxPoints: s.max_points, feedback: s.feedback, at: s.submitted_at })),
    },
    certificates: await certs.listForUser(req.user.id),
  });
});

router.get('/notifications', async (req, res) => {
  const { rows } = await db.query('SELECT id, type, title, body, link, is_read, created_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  res.json({ notifications: rows, unread: rows.filter((n) => !n.is_read).length });
});
router.post('/notifications/read', async (req, res) => {
  await db.query('UPDATE notifications SET is_read=true WHERE user_id=$1 AND NOT is_read', [req.user.id]);
  res.json({ ok: true });
});

module.exports = router;
