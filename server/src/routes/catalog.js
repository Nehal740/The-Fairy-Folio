'use strict';
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { validate } = require('../middleware/validate');
const { notFound } = require('../errors');
const { certificatePricing } = require('../services/settings');

const router = express.Router();
const thumb = (f) => (f ? `/media/thumbnails/${f}` : null);
const card = (c) => ({
  id: c.id, slug: c.slug, title: c.title, shortDescription: c.short_description, level: c.level, estimatedMinutes: c.estimated_minutes,
  priceCents: c.price_cents, currency: c.currency, thumbnail: thumb(c.thumbnail_file), certificateEnabled: c.certificate_enabled,
  category: c.category_slug ? { slug: c.category_slug, name: c.category_name } : null, lessonCount: c.lesson_count, moduleCount: c.module_count,
});

router.get('/categories', async (req, res) => {
  const { rows } = await db.query('SELECT id, name, slug FROM course_categories ORDER BY position, name');
  res.json({ categories: rows });
});

router.get('/courses', validate(z.object({ category: z.string().max(80).optional(), level: z.enum(['beginner', 'intermediate', 'advanced']).optional(), q: z.string().max(80).optional() }), 'query'), async (req, res) => {
  const { category, level, q } = req.query;
  const { rows } = await db.query(
    `SELECT c.*, cc.slug AS category_slug, cc.name AS category_name,
            (SELECT count(*) FROM modules m WHERE m.course_id=c.id)::int AS module_count,
            (SELECT count(*) FROM lessons l JOIN modules m ON m.id=l.module_id WHERE m.course_id=c.id)::int AS lesson_count
       FROM courses c LEFT JOIN course_categories cc ON cc.id=c.category_id
      WHERE c.is_published AND c.archived_at IS NULL
        AND ($1::text IS NULL OR cc.slug=$1) AND ($2::text IS NULL OR c.level=$2)
        AND ($3::text IS NULL OR c.title ILIKE '%'||$3||'%' OR c.short_description ILIKE '%'||$3||'%')
      ORDER BY c.position, c.created_at`, [category || null, level || null, q ? q.replace(/[%_\\]/g, '\\$&') : null]);
  res.json({ courses: rows.map(card) });
});

router.get('/courses/:slug', async (req, res) => {
  const { rows } = await db.query(
    `SELECT c.*, cc.slug AS category_slug, cc.name AS category_name FROM courses c LEFT JOIN course_categories cc ON cc.id=c.category_id
      WHERE c.slug=$1 AND c.is_published AND c.archived_at IS NULL`, [req.params.slug]);
  const c = rows[0];
  if (!c) throw notFound('Course not found');
  const { rows: mods } = await db.query('SELECT id, title, description FROM modules WHERE course_id=$1 ORDER BY position, created_at', [c.id]);
  const { rows: lessons } = await db.query(
    'SELECT l.id, l.module_id, l.title, l.lesson_type, l.duration_seconds FROM lessons l JOIN modules m ON m.id=l.module_id WHERE m.course_id=$1 ORDER BY l.position, l.created_at', [c.id]);
  const { rows: asg } = await db.query('SELECT a.module_id, a.title FROM assignments a JOIN modules m ON m.id=a.module_id WHERE m.course_id=$1', [c.id]);
  const { rows: qz } = await db.query('SELECT module_id, kind, title FROM quizzes WHERE course_id=$1 AND EXISTS (SELECT 1 FROM quiz_questions qq WHERE qq.quiz_id=quizzes.id)', [c.id]);
  const pricing = await certificatePricing();
  let enrollment = null;
  if (req.user) {
    const { rows: e } = await db.query('SELECT id, status FROM enrollments WHERE user_id=$1 AND course_id=$2', [req.user.id, c.id]);
    enrollment = e[0] || null;
  }
  res.json({
    course: {
      ...card({ ...c, lesson_count: lessons.length, module_count: mods.length }),
      description: c.description, objectives: c.learning_objectives, certificateInfo: c.certificate_info,
      certificatePrice: c.certificate_enabled ? { priceCents: pricing.priceCents, currency: pricing.currency } : null,
      curriculum: mods.map((m) => ({
        id: m.id, title: m.title, description: m.description,
        lessons: lessons.filter((l) => l.module_id === m.id).map((l) => ({ title: l.title, type: l.lesson_type, durationSeconds: l.duration_seconds })),
        assignments: asg.filter((a) => a.module_id === m.id).map((a) => a.title),
        quizzes: qz.filter((z) => z.module_id === m.id).map((z) => z.title),
      })),
      finalAssessment: qz.find((z) => z.kind === 'final') ? true : false,
    },
    enrollment: enrollment ? { id: enrollment.id, status: enrollment.status } : null,
  });
});

module.exports = router;
