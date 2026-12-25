'use strict';
const express = require('express');
const rl = require('../middleware/rateLimit');
const svc = require('../services/portfolio');

const router = express.Router();
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

router.get('/projects', rl.api, async (req, res) => {
  const category = typeof req.query.category === 'string' && SLUG.test(req.query.category) ? req.query.category : undefined;
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ projects: await svc.list({ category }) });
});
router.get('/projects/:slug', rl.api, async (req, res) => {
  const p = SLUG.test(req.params.slug) ? await svc.get(req.params.slug) : null;
  if (!p) return res.status(404).json({ error: 'not_found' });
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ project: p });
});
module.exports = router;
