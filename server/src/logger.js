'use strict';
/** Minimal structured logger: JSON lines in production, readable lines in development. */
const fs = require('fs');
const config = require('./config');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[config.logLevel] || LEVELS.info;
let fileStream = null;
if (config.logFile) {
  try { fileStream = fs.createWriteStream(config.logFile, { flags: 'a' }); } catch (_) { /* fall back to stdout only */ }
}

const REDACT = /pass(word)?|token|secret|authorization|cookie|csrf|key/i;
function redact(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return obj;
  if (Array.isArray(obj)) return obj.map((v) => redact(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k] = REDACT.test(k) ? '[redacted]' : redact(v, depth + 1);
  return out;
}

function write(level, msg, meta) {
  if (LEVELS[level] < threshold) return;
  const record = { time: new Date().toISOString(), level, msg, ...(meta ? redact(meta) : {}) };
  if (meta && meta.err instanceof Error) {
    record.err = { name: meta.err.name, message: meta.err.message, stack: config.isProd ? undefined : meta.err.stack };
  }
  const line = config.isProd ? JSON.stringify(record) : `${record.time} ${level.toUpperCase().padEnd(5)} ${msg}${meta ? ' ' + JSON.stringify(record, (k, v) => (['time', 'level', 'msg'].includes(k) ? undefined : v)) : ''}`;
  (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(line + '\n');
  if (fileStream) fileStream.write(JSON.stringify(record) + '\n');
}

module.exports = {
  debug: (m, x) => write('debug', m, x),
  info: (m, x) => write('info', m, x),
  warn: (m, x) => write('warn', m, x),
  error: (m, x) => write('error', m, x),
};
