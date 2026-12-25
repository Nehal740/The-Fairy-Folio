'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../../db');
const config = require('../../config');
const files = require('../../lib/files');
const { validate } = require('../../middleware/validate');
const rl = require('../../middleware/rateLimit');
const { singleUpload, discard, requireFile } = require('../../middleware/upload');
const { notFound, conflict, badRequest } = require('../../errors');
const { uniqueSlug } = require('../../lib/slug');
const { audit } = require('../../lib/audit');

const router = express.Router();
const id = z.object({ id: z.string().uuid() });
const upd = (table, allowed, body, idVal, extraSet = '') => {
  const cols = Object.keys(body).filter((k) => allowed[k]);
  if (!cols.length) throw badRequest('Nothing to update.');
  const sets = cols.map((k, i) => `${allowed[k]} = $${i + 2}`).join(', ');
  const vals = cols.map((k) => (body[k] !== null && typeof body[k] === 'object' ? JSON.stringify(body[k]) : body[k]));
  return db.query(`UPDATE ${table} SET ${sets}${extraSet} WHERE id=$1 RETURNING *`, [idVal, ...vals]);
};

/* ----------------------------- categories ----------------------------- */
router.get('/categories', async (req, res) => { res.json({ categories: (await db.query('SELECT * FROM course_categories ORDER BY position, name')).rows }); });
router.post('/categories', validate(z.object({ name: z.string().trim().min(2).max(80), position: z.number().int().optional() })), async (req, res) => {
  const slug = await uniqueSlug(db, 'course_categories', req.body.name);
  const { rows } = await db.query('INSERT INTO course_categories (name, slug, position) VALUES ($1,$2,$3) RETURNING *', [req.body.name, slug, req.body.position || 0]);
  await audit(req, 'category.create', 'category', rows[0].id);
  res.status(201).json({ category: rows[0] });
});
router.patch('/categories/:id', validate(id, 'params'), validate(z.object({ name: z.string().trim().min(2).max(80).optional(), position: z.number().int().optional() })), async (req, res) => {
  const { rows } = await upd('course_categories', { name: 'name', position: 'position' }, req.body, req.params.id);
  if (!rows[0]) throw notFound('Category not found');
  res.json({ category: rows[0] });
});
router.delete('/categories/:id', validate(id, 'params'), async (req, res) => {
  const { rows } = await db.query('SELECT count(*)::int AS n FROM courses WHERE category_id=$1', [req.params.id]);
  if (rows[0].n) throw conflict('This category still contains courses. Move or remove them first.', 'IN_USE');
  await db.query('DELETE FROM course_categories WHERE id=$1', [req.params.id]);
  await audit(req, 'category.delete', 'category', req.params.id);
  res.json({ ok: true });
});

/* ------------------------------- courses ------------------------------- */
const courseShape = {
  title: z.string().trim().min(3).max(160), shortDescription: z.string().trim().max(300), description: z.string().trim().max(20000),
  objectives: z.array(z.string().trim().min(1).max(300)).max(30), level: z.enum(['beginner', 'intermediate', 'advanced']),
  estimatedMinutes: z.number().int().min(0).max(100000).nullable(), categoryId: z.string().uuid().nullable(),
  priceCents: z.number().int().min(0).max(100000000), currency: z.string().length(3).transform((s) => s.toUpperCase()),
  certificateEnabled: z.boolean(), certificateInfo: z.string().trim().max(2000), gateModules: z.boolean(), isPublished: z.boolean(), position: z.number().int(),
};
const courseCols = { title: 'title', shortDescription: 'short_description', description: 'description', objectives: 'learning_objectives', level: 'level', estimatedMinutes: 'estimated_minutes',
  categoryId: 'category_id', priceCents: 'price_cents', currency: 'currency', certificateEnabled: 'certificate_enabled', certificateInfo: 'certificate_info', gateModules: 'gate_modules', isPublished: 'is_published', position: 'position' };

router.get('/courses', async (req, res) => {
  const { rows } = await db.query(
    `SELECT c.*, (SELECT count(*) FROM enrollments e WHERE e.course_id=c.id)::int AS enrollments,
            (SELECT count(*) FROM modules m WHERE m.course_id=c.id)::int AS modules FROM courses c ORDER BY c.archived_at NULLS FIRST, c.position, c.created_at DESC`);
  res.json({ courses: rows.map(fmtCourse) });
});
const fmtCourse = (c) => ({ id: c.id, slug: c.slug, title: c.title, shortDescription: c.short_description, description: c.description, objectives: c.learning_objectives, level: c.level,
  estimatedMinutes: c.estimated_minutes, categoryId: c.category_id, priceCents: c.price_cents, currency: c.currency, certificateEnabled: c.certificate_enabled,
  certificateInfo: c.certificate_info, gateModules: c.gate_modules, isPublished: c.is_published, archived: !!c.archived_at, position: c.position,
  thumbnail: c.thumbnail_file ? `/media/thumbnails/${c.thumbnail_file}` : null, enrollments: c.enrollments, modules: c.modules });

router.post('/courses', validate(z.object(courseShape).partial().required({ title: true })), async (req, res) => {
  const b = req.body;
  const slug = await uniqueSlug(db, 'courses', b.title);
  const { rows } = await db.query(
    `INSERT INTO courses (slug, title, short_description, description, learning_objectives, level, estimated_minutes, category_id, price_cents, currency, certificate_enabled, certificate_info, gate_modules, is_published, created_by)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,false,$14) RETURNING *`,
    [slug, b.title, b.shortDescription || '', b.description || '', JSON.stringify(b.objectives || []), b.level || 'beginner', b.estimatedMinutes ?? null, b.categoryId || null,
      b.priceCents ?? 0, b.currency || 'USD', b.certificateEnabled ?? true, b.certificateInfo || '', b.gateModules ?? false, req.user.id]);
  await audit(req, 'course.create', 'course', rows[0].id);
  res.status(201).json({ course: fmtCourse(rows[0]) });
});

/** Full editable tree for one course (admin sees everything, including answers' existence and video state). */
router.get('/courses/:id', validate(id, 'params'), async (req, res) => {
  const { rows } = await db.query('SELECT * FROM courses WHERE id=$1', [req.params.id]);
  if (!rows[0]) throw notFound('Course not found');
  const { rows: mods } = await db.query('SELECT * FROM modules WHERE course_id=$1 ORDER BY position, created_at', [req.params.id]);
  const mids = mods.map((m) => m.id);
  const [l, a, q, r] = await Promise.all([
    db.query('SELECT * FROM lessons WHERE module_id = ANY($1) ORDER BY position, created_at', [mids]),
    db.query('SELECT * FROM assignments WHERE module_id = ANY($1) ORDER BY position, created_at', [mids]),
    db.query('SELECT qz.*, (SELECT count(*) FROM quiz_questions qq WHERE qq.quiz_id=qz.id)::int AS question_count FROM quizzes qz WHERE course_id=$1 ORDER BY position, created_at', [req.params.id]),
    db.query('SELECT lr.* FROM lesson_resources lr JOIN lessons ls ON ls.id=lr.lesson_id WHERE ls.module_id = ANY($1) ORDER BY lr.created_at', [mids]),
  ]);
  res.json({
    course: fmtCourse(rows[0]),
    modules: mods.map((m) => ({
      id: m.id, title: m.title, description: m.description, position: m.position,
      lessons: l.rows.filter((x) => x.module_id === m.id).map((x) => ({
        id: x.id, title: x.title, description: x.description, content: x.content, type: x.lesson_type, position: x.position, required: x.is_required,
        durationSeconds: x.duration_seconds, requiredSeconds: x.required_seconds, completionPercent: x.completion_percent,
        videoProvider: x.video_provider, hasVideo: x.video_provider !== 'none', videoSizeBytes: x.video_size_bytes,
        resources: r.rows.filter((y) => y.lesson_id === x.id).map((y) => ({ id: y.id, title: y.title, kind: y.kind, fileName: y.original_name, url: y.url })),
      })),
      assignments: a.rows.filter((x) => x.module_id === m.id).map(fmtAssignment),
      quizzes: q.rows.filter((x) => x.module_id === m.id).map(fmtQuiz),
    })),
    finalQuiz: q.rows.filter((x) => x.kind === 'final').map(fmtQuiz)[0] || null,
  });
});
const fmtAssignment = (x) => ({ id: x.id, title: x.title, instructions: x.instructions, dueAt: x.due_at, allowLate: x.allow_late, maxPoints: x.max_points, passPoints: x.pass_points, mandatory: x.is_mandatory, position: x.position });
const fmtQuiz = (x) => ({ id: x.id, title: x.title, description: x.description, kind: x.kind, passPercent: x.pass_percent, maxAttempts: x.max_attempts, mandatory: x.is_mandatory, position: x.position, questionCount: x.question_count });

router.patch('/courses/:id', validate(id, 'params'), validate(z.object(courseShape).partial()), async (req, res) => {
  const { rows } = await upd('courses', courseCols, req.body, req.params.id);
  if (!rows[0]) throw notFound('Course not found');
  await audit(req, 'course.update', 'course', req.params.id, { fields: Object.keys(req.body) });
  res.json({ course: fmtCourse(rows[0]) });
});
router.post('/courses/:id/archive', validate(id, 'params'), validate(z.object({ archived: z.boolean() })), async (req, res) => {
  const { rows } = await db.query(`UPDATE courses SET archived_at = CASE WHEN $2 THEN now() ELSE NULL END, is_published = CASE WHEN $2 THEN false ELSE is_published END WHERE id=$1 RETURNING *`, [req.params.id, req.body.archived]);
  if (!rows[0]) throw notFound('Course not found');
  await audit(req, req.body.archived ? 'course.archive' : 'course.unarchive', 'course', req.params.id);
  res.json({ course: fmtCourse(rows[0]) });
});
router.delete('/courses/:id', validate(id, 'params'), async (req, res) => {
  const { rows } = await db.query('SELECT (SELECT count(*) FROM enrollments WHERE course_id=$1)::int AS e, (SELECT count(*) FROM certificates WHERE course_id=$1)::int AS c', [req.params.id]);
  if (rows[0].e || rows[0].c) throw conflict('Students are enrolled in this course (or certificates were issued). Archive it instead of deleting.', 'HAS_ENROLLMENTS');
  const { rowCount } = await db.query('DELETE FROM courses WHERE id=$1', [req.params.id]);
  if (!rowCount) throw notFound('Course not found');
  await audit(req, 'course.delete', 'course', req.params.id);
  res.json({ ok: true });
});
router.post('/courses/:id/thumbnail', rl.upload, validate(id, 'params'), singleUpload(config.limits.thumbnailMb), async (req, res) => {
  try {
    const f = requireFile(req);
    const { ext } = await files.validateUpload(f.path, f.originalname, 'thumbnail');
    const { rows: old } = await db.query('SELECT thumbnail_file FROM courses WHERE id=$1', [req.params.id]);
    if (!old[0]) throw notFound('Course not found');
    const name = await files.storeFile(f.path, files.dirs.thumbnails, ext);
    await db.query('UPDATE courses SET thumbnail_file=$2 WHERE id=$1', [req.params.id, name]);
    if (old[0].thumbnail_file) await files.removeQuiet(files.resolveStored(files.dirs.thumbnails, old[0].thumbnail_file));
    res.json({ thumbnail: `/media/thumbnails/${name}` });
  } catch (e) { await discard(req); throw e; }
});

/* ------------------------------- modules ------------------------------- */
const moduleBody = z.object({ title: z.string().trim().min(2).max(160), description: z.string().trim().max(2000), position: z.number().int() });
router.post('/courses/:id/modules', validate(id, 'params'), validate(moduleBody.partial().required({ title: true })), async (req, res) => {
  const { rows: c } = await db.query('SELECT 1 FROM courses WHERE id=$1', [req.params.id]);
  if (!c[0]) throw notFound('Course not found');
  const { rows } = await db.query(
    `INSERT INTO modules (course_id, title, description, position) VALUES ($1,$2,$3, COALESCE($4, (SELECT COALESCE(max(position),0)+1 FROM modules WHERE course_id=$1))) RETURNING *`,
    [req.params.id, req.body.title, req.body.description || '', req.body.position ?? null]);
  res.status(201).json({ module: rows[0] });
});
router.patch('/modules/:id', validate(id, 'params'), validate(moduleBody.partial()), async (req, res) => {
  const { rows } = await upd('modules', { title: 'title', description: 'description', position: 'position' }, req.body, req.params.id);
  if (!rows[0]) throw notFound('Module not found');
  res.json({ module: rows[0] });
});
router.delete('/modules/:id', validate(id, 'params'), async (req, res) => {
  const { rows } = await db.query(
    `SELECT (SELECT count(*) FROM lesson_progress lp JOIN lessons l ON l.id=lp.lesson_id WHERE l.module_id=$1)
          + (SELECT count(*) FROM assignment_submissions s JOIN assignments a ON a.id=s.assignment_id WHERE a.module_id=$1)
          + (SELECT count(*) FROM quiz_attempts qa JOIN quizzes q ON q.id=qa.quiz_id WHERE q.module_id=$1) AS n`, [req.params.id]);
  if (Number(rows[0].n)) throw conflict('Students have progress or submissions in this module, so it cannot be deleted.', 'HAS_STUDENT_DATA');
  const { rowCount } = await db.query('DELETE FROM modules WHERE id=$1', [req.params.id]);
  if (!rowCount) throw notFound('Module not found');
  await audit(req, 'module.delete', 'module', req.params.id);
  res.json({ ok: true });
});

/* ------------------------------- lessons ------------------------------- */
const lessonBody = z.object({
  title: z.string().trim().min(2).max(160), description: z.string().trim().max(2000), content: z.string().max(50000), type: z.enum(['video', 'reading']),
  position: z.number().int(), required: z.boolean(), durationSeconds: z.number().int().min(1).max(86400).nullable(), requiredSeconds: z.number().int().min(5).max(7200),
  completionPercent: z.number().int().min(50).max(100),
});
const lessonCols = { title: 'title', description: 'description', content: 'content', type: 'lesson_type', position: 'position', required: 'is_required', durationSeconds: 'duration_seconds', requiredSeconds: 'required_seconds', completionPercent: 'completion_percent' };
router.post('/modules/:id/lessons', validate(id, 'params'), validate(lessonBody.partial().required({ title: true })), async (req, res) => {
  const b = req.body;
  const { rows: m } = await db.query('SELECT 1 FROM modules WHERE id=$1', [req.params.id]);
  if (!m[0]) throw notFound('Module not found');
  const { rows } = await db.query(
    `INSERT INTO lessons (module_id, title, description, content, lesson_type, position, is_required, duration_seconds, required_seconds, completion_percent)
     VALUES ($1,$2,$3,$4,$5, COALESCE($6,(SELECT COALESCE(max(position),0)+1 FROM lessons WHERE module_id=$1)), $7,$8,$9,$10) RETURNING *`,
    [req.params.id, b.title, b.description || '', b.content || '', b.type || 'video', b.position ?? null, b.required ?? true, b.durationSeconds ?? null, b.requiredSeconds ?? 30, b.completionPercent ?? 90]);
  res.status(201).json({ lesson: rows[0] });
});
router.patch('/lessons/:id', validate(id, 'params'), validate(lessonBody.partial()), async (req, res) => {
  const { rows } = await upd('lessons', lessonCols, req.body, req.params.id);
  if (!rows[0]) throw notFound('Lesson not found');
  res.json({ lesson: rows[0] });
});
router.delete('/lessons/:id', validate(id, 'params'), async (req, res) => {
  const { rows: p } = await db.query('SELECT count(*)::int AS n FROM lesson_progress WHERE lesson_id=$1', [req.params.id]);
  if (p[0].n) throw conflict('Students have progress on this lesson, so it cannot be deleted. You can mark it optional instead.', 'HAS_STUDENT_DATA');
  const { rows } = await db.query('DELETE FROM lessons WHERE id=$1 RETURNING video_provider, video_ref', [req.params.id]);
  if (!rows[0]) throw notFound('Lesson not found');
  if (rows[0].video_provider === 'local') await files.removeQuiet(files.resolveStored(files.dirs.videos, rows[0].video_ref));
  await audit(req, 'lesson.delete', 'lesson', req.params.id);
  res.json({ ok: true });
});

// Video: your own file (stored on disk, never in PostgreSQL) ...
router.post('/lessons/:id/video', rl.upload, validate(id, 'params'), singleUpload(config.limits.videoMb), async (req, res) => {
  try {
    const f = requireFile(req);
    const { ext, mime } = await files.validateUpload(f.path, f.originalname, 'video');
    const { rows: old } = await db.query('SELECT video_provider, video_ref FROM lessons WHERE id=$1', [req.params.id]);
    if (!old[0]) throw notFound('Lesson not found');
    const name = await files.storeFile(f.path, files.dirs.videos, ext);
    await db.query(`UPDATE lessons SET video_provider='local', video_ref=$2, video_mime=$3, video_size_bytes=$4, lesson_type='video' WHERE id=$1`, [req.params.id, name, mime, f.size]);
    if (old[0].video_provider === 'local') await files.removeQuiet(files.resolveStored(files.dirs.videos, old[0].video_ref));
    await audit(req, 'lesson.video_upload', 'lesson', req.params.id, { size: f.size });
    res.json({ ok: true, provider: 'local', sizeBytes: f.size });
  } catch (e) { await discard(req); throw e; }
});
// ... or a Bunny Stream video GUID (the video itself lives at Bunny, not here).
router.put('/lessons/:id/video-ref', validate(id, 'params'), validate(z.object({ provider: z.literal('bunny'), ref: z.string().trim().regex(/^[A-Za-z0-9-]{8,64}$/, 'Enter the Bunny video GUID.') })), async (req, res) => {
  const { rows: old } = await db.query('SELECT video_provider, video_ref FROM lessons WHERE id=$1', [req.params.id]);
  if (!old[0]) throw notFound('Lesson not found');
  await db.query(`UPDATE lessons SET video_provider='bunny', video_ref=$2, video_mime=NULL, video_size_bytes=NULL, lesson_type='video' WHERE id=$1`, [req.params.id, req.body.ref]);
  if (old[0].video_provider === 'local') await files.removeQuiet(files.resolveStored(files.dirs.videos, old[0].video_ref));
  res.json({ ok: true, provider: 'bunny' });
});
router.delete('/lessons/:id/video', validate(id, 'params'), async (req, res) => {
  const { rows: old } = await db.query('SELECT video_provider, video_ref FROM lessons WHERE id=$1', [req.params.id]);
  if (!old[0]) throw notFound('Lesson not found');
  await db.query(`UPDATE lessons SET video_provider='none', video_ref=NULL, video_mime=NULL, video_size_bytes=NULL WHERE id=$1`, [req.params.id]);
  if (old[0].video_provider === 'local') await files.removeQuiet(files.resolveStored(files.dirs.videos, old[0].video_ref));
  res.json({ ok: true });
});

/* ------------------------------ resources ------------------------------ */
router.post('/lessons/:id/resources', rl.upload, validate(id, 'params'), singleUpload(config.limits.resourceMb), async (req, res) => {
  try {
    const title = String((req.body && req.body.title) || '').trim().slice(0, 160);
    if (title.length < 2) throw badRequest('Enter a title.', { title: 'Required' }, 'VALIDATION');
    const { rows: l } = await db.query('SELECT 1 FROM lessons WHERE id=$1', [req.params.id]);
    if (!l[0]) throw notFound('Lesson not found');
    if (req.file) {
      const { ext, mime } = await files.validateUpload(req.file.path, req.file.originalname, 'resource');
      const name = await files.storeFile(req.file.path, files.dirs.resources, ext);
      const { rows } = await db.query(`INSERT INTO lesson_resources (lesson_id, title, kind, file_name, original_name, mime, size_bytes) VALUES ($1,$2,'file',$3,$4,$5,$6) RETURNING id`,
        [req.params.id, title, name, files.safeOriginalName(req.file.originalname), mime, req.file.size]);
      return res.status(201).json({ id: rows[0].id });
    }
    const url = String((req.body && req.body.url) || '').trim();
    if (!/^https:\/\/[^\s]+$/i.test(url) || url.length > 500) throw badRequest('Provide a file or a valid https:// link.', { url: 'Must start with https://' }, 'VALIDATION');
    const { rows } = await db.query(`INSERT INTO lesson_resources (lesson_id, title, kind, url) VALUES ($1,$2,'link',$3) RETURNING id`, [req.params.id, title, url]);
    res.status(201).json({ id: rows[0].id });
  } catch (e) { await discard(req); throw e; }
});
router.delete('/resources/:id', validate(id, 'params'), async (req, res) => {
  const { rows } = await db.query('DELETE FROM lesson_resources WHERE id=$1 RETURNING kind, file_name', [req.params.id]);
  if (!rows[0]) throw notFound('Resource not found');
  if (rows[0].kind === 'file') await files.removeQuiet(files.resolveStored(files.dirs.resources, rows[0].file_name));
  res.json({ ok: true });
});

module.exports = router;
