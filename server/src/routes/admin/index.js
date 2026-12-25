'use strict';
const express = require('express');
const { requireAdmin } = require('../../middleware/session');
const router = express.Router();
router.use(requireAdmin);
router.use(require('./content'));
router.use(require('./assessments'));
router.use(require('./business'));
module.exports = router;
