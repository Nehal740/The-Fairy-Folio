'use strict';
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');
const config = require('../config');
const files = require('../lib/files');
const { badRequest } = require('../errors');

/**
 * Accept ONE file in the form field "file" (plus ordinary text fields), written to a temp
 * folder with a random name. Routes then call files.validateUpload() to check the real
 * content, and move it into place — or delete it on failure.
 */
function singleUpload(maxMb) {
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, files.dirs.tmp),
      filename: (req, file, cb) => cb(null, `${crypto.randomUUID()}.upload`),
    }),
    limits: { fileSize: maxMb * 1024 * 1024, files: 1, fields: 30, fieldSize: 20000, parts: 40 },
  }).single('file');

  return (req, res, next) => upload(req, res, (err) => {
    if (err) return next(err); // MulterError is translated by the central error handler
    return next();
  });
}

/** Remove the temp upload if the request is not going to use it. */
async function discard(req) {
  if (req.file && req.file.path) await files.removeQuiet(req.file.path);
}

function requireFile(req) {
  if (!req.file) throw badRequest('Please choose a file to upload.', { file: 'A file is required.' }, 'VALIDATION');
  return req.file;
}

module.exports = { singleUpload, discard, requireFile, tmpName: (p) => path.basename(p), limits: config.limits };
