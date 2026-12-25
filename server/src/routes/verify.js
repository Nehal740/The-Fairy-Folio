'use strict';
const express = require('express');
const rl = require('../middleware/rateLimit');
const { CERT_ID_RE } = require('../lib/tokens');
const certs = require('../services/certificates');

const router = express.Router();
router.get('/:publicId', rl.verify, async (req, res) => {
  const id = String(req.params.publicId || '').toUpperCase();
  const c = CERT_ID_RE.test(id) ? await certs.verifyPublic(id) : null;
  if (!c) return res.status(404).json({ valid: false, status: 'not_found' });
  res.json(c);
});
module.exports = router;
