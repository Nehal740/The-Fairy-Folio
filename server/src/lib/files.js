'use strict';
/**
 * Private file storage helpers.
 *  - Uploads are validated by their real content ("magic bytes"), never by the
 *    browser-supplied MIME type or filename alone.
 *  - Files are stored under random names outside the web root and are only ever
 *    delivered by authorised routes.
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const { AppError } = require('../errors');

const dirs = {
  thumbnails: path.join(config.storageDir, 'public', 'thumbnails'),
  videos: path.join(config.storageDir, 'private', 'videos'),
  resources: path.join(config.storageDir, 'private', 'resources'),
  submissions: path.join(config.storageDir, 'private', 'submissions'),
  tmp: path.join(config.storageDir, 'tmp'),
};

function ensureStorage() {
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
}

/** Detect a file's true type from its first bytes. */
async function sniff(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(4096);
    const { bytesRead } = await fh.read(buf, 0, 4096, 0);
    const b = buf.subarray(0, bytesRead);
    if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
    if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
    if (b.length >= 5 && b.toString('ascii', 0, 5) === '%PDF-') return 'pdf';
    if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return 'zip';
    if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
    if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
    if (b.length > 0 && !b.includes(0)) {
      try { new TextDecoder('utf-8', { fatal: true }).decode(b); return 'text'; } catch (_) { /* not utf-8 text */ }
    }
    return null;
  } finally {
    await fh.close();
  }
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8' };

const POLICIES = {
  thumbnail: { types: ['png', 'jpg', 'webp'] },
  video: { types: ['mp4', 'webm'] },
  resource: { types: ['png', 'jpg', 'webp', 'pdf', 'zip', 'text'], zipExts: ['docx', 'pptx', 'xlsx', 'zip'], textExts: ['txt', 'md', 'csv'] },
  submission: { types: ['png', 'jpg', 'webp', 'pdf', 'zip', 'text'], zipExts: ['docx', 'pptx', 'xlsx', 'zip'], textExts: ['txt', 'md', 'csv'] },
};

const unsupported = (what) => new AppError(415, 'UNSUPPORTED_FILE_TYPE', `This file type is not allowed. Allowed: ${what}.`);

/** Returns { ext, mime } for an acceptable upload or throws AppError(415). */
async function validateUpload(tmpPath, originalName, policyName) {
  const policy = POLICIES[policyName];
  const kind = await sniff(tmpPath);
  const nameExt = path.extname(String(originalName || '')).slice(1).toLowerCase();
  const allowedText = { thumbnail: 'PNG, JPG, WebP', video: 'MP4, WebM', resource: 'PDF, images, Office files, ZIP, text', submission: 'PDF, images, Office files, ZIP, text' }[policyName];
  if (!kind || !policy.types.includes(kind)) throw unsupported(allowedText);
  if (kind === 'zip') {
    if (!policy.zipExts.includes(nameExt)) throw unsupported(allowedText);
    return { ext: nameExt, mime: MIME[nameExt] };
  }
  if (kind === 'text') {
    if (!policy.textExts.includes(nameExt)) throw unsupported(allowedText);
    return { ext: nameExt, mime: MIME[nameExt] };
  }
  return { ext: kind, mime: MIME[kind] };
}

function safeOriginalName(name) {
  const base = path.basename(String(name || 'file')).replace(/[\u0000-\u001f\u007f"\\/<>:*?|]+/g, '_').trim();
  return (base || 'file').slice(0, 120);
}

/** Move a validated temp file into its final directory under a random name. */
async function storeFile(tmpPath, destDir, ext) {
  const name = `${crypto.randomUUID()}.${ext}`;
  await fsp.rename(tmpPath, path.join(destDir, name));
  return name;
}

const removeQuiet = async (file) => { if (file) { try { await fsp.unlink(file); } catch (_) { /* already gone */ } } };

const STORED_NAME = /^[a-f0-9-]{36}\.[a-z0-9]{2,5}$/;
function resolveStored(dir, name) {
  if (!STORED_NAME.test(String(name || ''))) throw new AppError(404, 'NOT_FOUND', 'File not found');
  return path.join(dir, name);
}

/** Send a stored file, honouring HTTP Range requests (needed for video seeking). */
async function sendFile(req, res, absPath, { mime, download = false, filename } = {}) {
  let stat;
  try { stat = await fsp.stat(absPath); } catch (_) { throw new AppError(404, 'FILE_MISSING', 'The file is not available.'); }
  const total = stat.size;
  res.setHeader('Content-Type', mime || 'application/octet-stream');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (download) {
    const ascii = safeOriginalName(filename || 'download').replace(/[^\x20-\x7e]/g, '_');
    res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename || 'download')}`);
  }
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (m[1] === '' && m[2] === '')) { res.status(416).setHeader('Content-Range', `bytes */${total}`); return res.end(); }
    let start; let end;
    if (m[1] === '') { start = Math.max(0, total - Number(m[2])); end = total - 1; } else { start = Number(m[1]); end = m[2] === '' ? total - 1 : Math.min(Number(m[2]), total - 1); }
    if (start > end || start >= total) { res.status(416).setHeader('Content-Range', `bytes */${total}`); return res.end(); }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', end - start + 1);
    return pipe(fs.createReadStream(absPath, { start, end }), res);
  }
  res.setHeader('Content-Length', total);
  return pipe(fs.createReadStream(absPath), res);
}

function pipe(stream, res) {
  return new Promise((resolve) => {
    stream.on('error', () => { if (!res.headersSent) res.status(500); res.end(); resolve(); });
    res.on('close', () => { stream.destroy(); resolve(); });
    stream.pipe(res);
    stream.on('end', resolve);
  });
}

module.exports = { dirs, ensureStorage, sniff, validateUpload, safeOriginalName, storeFile, removeQuiet, resolveStored, sendFile, MIME };
