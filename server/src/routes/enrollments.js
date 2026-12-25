'use strict';
const express = require('express');
const { z } = require('zod');
const { requireAuth } = require('../middleware/session');
const { validate } = require('../middleware/validate');
const rl = require('../middleware/rateLimit');
const svc = require('../services/enrollment');

const router = express.Router();
router.use(requireAuth);
const body = z.object({ courseId: z.string().uuid(), couponCode: z.string().trim().max(40).optional() });

// Price preview. The browser only DISPLAYS this; enrolment recomputes it again.
router.post('/quote', rl.enroll, validate(body), async (req, res) => {
  res.json(await svc.quoteForUser(req.user, req.body.courseId, req.body.couponCode));
});
router.post('/', rl.enroll, validate(body), async (req, res) => {
  const out = await svc.enroll(req.user, req.body.courseId, req.body.couponCode);
  res.status(out.status === 'enrolled' ? 201 : 200).json(out);
});

module.exports = router;
