'use strict';
const multer = require('multer');
const log = require('../logger');
const config = require('../config');
const { AppError } = require('../errors');

function notFoundApi(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'That API endpoint does not exist.' } });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // Always clean up temp uploads from failed requests.
  if (req.file && req.file.path) require('../lib/files').removeQuiet(req.file.path);

  let status = 500;
  let code = 'INTERNAL';
  let message = 'Something went wrong on our side. Please try again.';
  let details;

  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err instanceof multer.MulterError) {
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    code = err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR';
    message = err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large.' : 'The upload could not be processed.';
  } else if (err && err.type === 'entity.parse.failed') {
    status = 400; code = 'BAD_JSON'; message = 'The request body is not valid JSON.';
  } else if (err && err.type === 'entity.too.large') {
    status = 413; code = 'BODY_TOO_LARGE'; message = 'The request is too large.';
  } else if (err && err.code === '22P02') {            // invalid uuid / text representation
    status = 404; code = 'NOT_FOUND'; message = 'Not found';
  } else if (err && err.code === '23505') {            // unique violation
    status = 409; code = 'DUPLICATE'; message = 'That record already exists.';
  } else if (err && err.code === '23503') {            // foreign key violation
    status = 409; code = 'IN_USE'; message = 'That record is still referenced by other data.';
  } else if (err && err.code === '23514') {            // check constraint
    status = 400; code = 'INVALID_DATA'; message = 'The data you sent is not valid.';
  }

  if (status >= 500 && !(err instanceof AppError)) log.error('Unhandled error', { err, method: req.method, url: req.originalUrl, user: req.user && req.user.id });
  if (res.headersSent) return res.end();
  const body = { error: { code, message } };
  if (details) body.error.details = details;
  if (!config.isProd && status >= 500) body.error.debug = String(err && err.message);
  return res.status(status).json(body);
}

module.exports = { notFoundApi, errorHandler };
