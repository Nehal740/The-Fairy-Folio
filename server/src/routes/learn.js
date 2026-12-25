'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const files = require('../lib/files');
const { requireAuth } = require('../middleware/session');
const { validate } = require('../middleware/validate');
const rl = require('../middleware/rateLimit');
const { singleUpload, discard, requireFile } = require('../middleware/upload');
const { notFound, forbidden, badRequest } = require('../errors');
const progress = require('../services/progress');
const assess = require('../services/assessments');
const { playbackFor } = require('../services/videos');

const router = express.Router();
router.use(requireAuth);
const idParam = z.object({ id: z.string().uuid() });

/** Course player structure for an enrolled student. */
router.get('/courses/:slug', async (req, res) => {
  const { rows } = await db.query('SELECT * FROM courses WHERE slug=$1 AND archived_at IS NULL', [req.params.slug]);
  const c = rows[0];
  if (!c) throw notFound('Course not found');
  const enrollment = await progress.getEnrollment(db, req.user.id, c.id);
  await db.query('UPDATE enrollments SET last_accessed_at=now() WHERE id=$1', [enrollment.id]);
  const { state } = await progress.courseState(db, enrollment);
  res.json({
    course: { id: c.id, slug: c.slug, title: c.title, certificateEnabled: c.certificate_enabled },
    enrollment: { id: enrollment.id, status: enrollment.status, completedAt: enrollment.completed_at },
    progress: { percent: state.percent, ...state.totals, complete: state.complete, nextLessonId: state.nextLessonId },
    modules: state.modules, finalAssessment: state.finalAssessment,
  });
});

router.get('/lessons/:id', validate(idParam, 'params'), async (req, res) => {
  const { lesson, enrollment, item } = await progress.assertLessonAccess(db, req.user, req.params.id);
  const { rows: res_ } = await db.query('SELECT id, title, kind, original_name, size_bytes, url FROM lesson_resources WHERE lesson_id=$1 ORDER BY created_at', [lesson.id]);
  const { rows: p } = await db.query('SELECT last_position, completed_at FROM lesson_progress WHERE enrollment_id=$1 AND lesson_id=$2', [enrollment.id, lesson.id]);
  const { rows: c } = await db.query('SELECT slug FROM courses WHERE id=$1', [lesson.course_id]);
  res.json({
    lesson: {
      id: lesson.id, title: lesson.title, description: lesson.description, content: lesson.content, type: lesson.lesson_type,
      durationSeconds: lesson.duration_seconds, requiredSeconds: lesson.lesson_type === 'reading' ? lesson.required_seconds : null,
      completionPercent: lesson.completion_percent, courseSlug: c[0].slug, moduleTitle: lesson.module_title,
    },
    playback: lesson.lesson_type === 'video' ? playbackFor(lesson) : { provider: 'none' },
    progress: { percent: item.percent, completed: item.completed, resumePosition: p[0] ? Number(p[0].last_position) : 0 },
    resources: res_.map((r) => ({ id: r.id, title: r.title, kind: r.kind, fileName: r.original_name, sizeBytes: r.size_bytes, url: r.kind === 'link' ? r.url : null })),
  });
});

router.post('/lessons/:id/heartbeat', rl.api, validate(idParam, 'params'), validate(z.object({ position: z.number().finite().min(0).max(1e6).optional() })), async (req, res) => {
  const out = await db.withTx(async (c) => {
    const ctx = await progress.assertLessonAccess(c, req.user, req.params.id, { lockEnrollment: true });
    const beat = await progress.recordHeartbeat(c, { enrollment: ctx.enrollment, lesson: ctx.lesson, position: req.body.position });
    const done = beat.justCompleted ? await progress.refreshCompletion(c, ctx.enrollment.id) : null;
    return { ...beat, courseCompleted: !!(done && done.newlyCompleted) };
  });
  res.json(out);
});

router.post('/lessons/:id/complete', validate(idParam, 'params'), async (req, res) => {
  const out = await db.withTx(async (c) => {
    const ctx = await progress.assertLessonAccess(c, req.user, req.params.id, { lockEnrollment: true });
    const r = await progress.completeLesson(c, { enrollment: ctx.enrollment, lesson: ctx.lesson });
    const done = await progress.refreshCompletion(c, ctx.enrollment.id);
    return { ...r, courseCompleted: done.newlyCompleted, percent: done.state.percent };
  });
  res.json(out);
});

// Local-provider video stream: enrolled + unlocked students only, Range supported.
router.get('/lessons/:id/video', validate(idParam, 'params'), async (req, res) => {
  const { lesson } = await progress.assertLessonAccess(db, req.user, req.params.id);
  if (lesson.video_provider !== 'local') throw notFound('No video for this lesson');
  await files.sendFile(req, res, files.resolveStored(files.dirs.videos, lesson.video_ref), { mime: lesson.video_mime || 'video/mp4' });
});

router.get('/resources/:id', validate(idParam, 'params'), async (req, res) => {
  const { rows } = await db.query('SELECT * FROM lesson_resources WHERE id=$1 AND kind=\'file\'', [req.params.id]);
  const r = rows[0];
  if (!r) throw notFound('Resource not found');
  await progress.assertLessonAccess(db, req.user, r.lesson_id);
  await files.sendFile(req, res, files.resolveStored(files.dirs.resources, r.file_name), { mime: r.mime, download: true, filename: r.original_name });
});

router.get('/quizzes/:id', validate(idParam, 'params'), async (req, res) => {
  res.json(await assess.getQuizForStudent(db, req.user, req.params.id));
});
router.post('/quizzes/:id/attempt', rl.quiz, validate(idParam, 'params'), validate(z.object({ answers: z.record(z.string().uuid(), z.string().uuid()) })), async (req, res) => {
  res.json(await db.withTx((c) => assess.submitQuizAttempt(c, req.user, req.params.id, req.body.answers)));
});

router.get('/assignments/:id', validate(idParam, 'params'), async (req, res) => {
  res.json(await assess.getAssignmentForStudent(db, req.user, req.params.id));
});
router.post('/assignments/:id/submit', rl.upload, validate(idParam, 'params'), singleUpload(config.limits.submissionMb), async (req, res) => {
  try {
    const file = requireFile(req);
    const { ext, mime } = await files.validateUpload(file.path, file.originalname, 'submission');
    const note = String((req.body && req.body.note) || '').slice(0, 2000);
    // access/state checks first; only then store the file permanently
    const stored = { originalName: files.safeOriginalName(file.originalname), mime, sizeBytes: file.size, fileName: null };
    const out = await db.withTx(async (c) => {
      stored.fileName = await files.storeFile(file.path, files.dirs.submissions, ext);
      try { return await assess.submitAssignment(c, req.user, req.params.id, stored, note); } catch (e) { await files.removeQuiet(files.resolveStored(files.dirs.submissions, stored.fileName)); throw e; }
    });
    res.status(201).json({ submission: out });
  } catch (e) { await discard(req); throw e; }
});
router.get('/submissions/:id/file', validate(idParam, 'params'), async (req, res) => {
  const { rows } = await db.query('SELECT * FROM assignment_submissions WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!rows[0]) throw notFound('Submission not found');
  await files.sendFile(req, res, files.resolveStored(files.dirs.submissions, rows[0].file_name), { mime: rows[0].mime, download: true, filename: rows[0].original_name });
});

module.exports = router;
