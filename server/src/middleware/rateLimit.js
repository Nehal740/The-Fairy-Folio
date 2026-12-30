'use strict';
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const config = require('../config');
const { tooMany } = require('../errors');

// Tests exercise many requests from one IP; production limits stay strict.
const scale = config.isTest ? 1000 : 1;

const make = (windowMs, limit, extra = {}) => rateLimit({
  windowMs,
  limit: limit * scale,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: (req, res, next) => next(tooMany()),
  ...extra,
});

const MIN = 60 * 1000;
module.exports = {
  api: make(15 * MIN, 3000),                 // generous: playback heartbeats are frequent
  login: make(15 * MIN, 30, { keyGenerator: (req) => ipKeyGenerator(req.ip) }),
  register: make(60 * MIN, 15, { keyGenerator: (req) => ipKeyGenerator(req.ip) }),
  verifyCode: make(15 * MIN, 20, { keyGenerator: (req) => ipKeyGenerator(req.ip) }),
  forgot: make(60 * MIN, 8, { keyGenerator: (req) => ipKeyGenerator(req.ip) }),
  verify: make(MIN, 60, { keyGenerator: (req) => ipKeyGenerator(req.ip) }),
  upload: make(60 * MIN, 200),
  quiz: make(15 * MIN, 120),
  enroll: make(15 * MIN, 60),
};
