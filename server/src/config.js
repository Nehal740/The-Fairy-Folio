'use strict';
/**
 * Central configuration. Everything comes from environment variables
 * (see ../.env.example). Nothing secret is ever hard-coded or sent to the browser.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const env = process.env;
const NODE_ENV = env.NODE_ENV || 'development';
const isProd = NODE_ENV === 'production';
const isTest = NODE_ENV === 'test';

const int = (v, d) => (v === undefined || v === '' ? d : Number.parseInt(v, 10));
const bool = (v, d) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));
const list = (v) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);

const port = int(env.PORT, 3000);

const config = {
  env: NODE_ENV,
  isProd,
  isTest,
  port,
  publicBaseUrl: (env.PUBLIC_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  trustProxy: env.TRUST_PROXY === undefined ? false : (/^\d+$/.test(env.TRUST_PROXY) ? int(env.TRUST_PROXY, 1) : bool(env.TRUST_PROXY, false)),
  corsOrigins: list(env.CORS_ORIGINS),

  databaseUrl: env.DATABASE_URL || '',
  databaseSsl: bool(env.DATABASE_SSL, false),
  databaseSslRejectUnauthorized: bool(env.DATABASE_SSL_REJECT_UNAUTHORIZED, true),
  dbPoolMax: int(env.DB_POOL_MAX, 10),

  cookieName: env.COOKIE_NAME || 'ff_sid',
  secureCookies: bool(env.COOKIE_SECURE, isProd),
  sessionIdleMinutes: int(env.SESSION_IDLE_MINUTES, 720),
  sessionAbsoluteDays: int(env.SESSION_ABSOLUTE_DAYS, 14),

  storageDir: path.resolve(env.STORAGE_DIR || path.join(__dirname, '..', 'storage')),
  certificateFontPath: env.CERTIFICATE_FONT_PATH || '',
  staticRoot: path.resolve(env.STATIC_ROOT || path.join(__dirname, '..', '..')),

  limits: {
    videoMb: int(env.MAX_VIDEO_MB, 1024),
    resourceMb: int(env.MAX_RESOURCE_MB, 25),
    submissionMb: int(env.MAX_SUBMISSION_MB, 10),
    thumbnailMb: int(env.MAX_THUMBNAIL_MB, 2),
  },

  security: {
    loginMaxFailures: int(env.LOGIN_MAX_FAILURES, 5),
    loginLockMinutes: int(env.LOGIN_LOCK_MINUTES, 15),
    resetTokenMinutes: int(env.RESET_TOKEN_MINUTES, 60),
    passwordMinLength: int(env.PASSWORD_MIN_LENGTH, 10),
    verifyCodeMinutes: int(env.VERIFY_CODE_MINUTES, 15),
    verifyMaxAttempts: int(env.VERIFY_MAX_ATTEMPTS, 5),
    verifyResendSeconds: int(env.VERIFY_RESEND_SECONDS, 60),
  },

  announce: {
    // Email subscribers when NEW portfolio projects are imported (npm run import:portfolio). Needs SMTP.
    autoNewProjects: bool(env.ANNOUNCE_NEW_PROJECTS, true),
    sendDelayMs: int(env.ANNOUNCE_SEND_DELAY_MS, 1500),   // gentle pace: Gmail allows ~500 emails/day
    maxRecipients: int(env.ANNOUNCE_MAX_RECIPIENTS, 450),
  },

  mail: {
    from: env.MAIL_FROM || 'The Fairy Folio <no-reply@localhost>',
    smtpHost: env.SMTP_HOST || '',
    smtpPort: int(env.SMTP_PORT, 587),
    smtpSecure: bool(env.SMTP_SECURE, false),
    smtpUser: env.SMTP_USER || '',
    smtpPass: env.SMTP_PASS || '',
    // In development, also print outgoing mail (e.g. password-reset links) to the server console.
    logToConsole: bool(env.MAIL_LOG_TO_CONSOLE, !isProd && !isTest),
  },

  video: {
    bunnyLibraryId: env.BUNNY_LIBRARY_ID || '',
    bunnyTokenKey: env.BUNNY_TOKEN_SECURITY_KEY || '',
    bunnyEmbedHost: env.BUNNY_EMBED_HOST || 'iframe.mediadelivery.net',
    bunnyUrlTtlSeconds: int(env.BUNNY_URL_TTL_SECONDS, 6 * 3600),
  },

  payments: {
    // 'none' (default) | 'alfalah'. 'manual' (admin-verified offline payments) is always available.
    provider: (env.PAYMENT_PROVIDER || 'none').toLowerCase(),
    alfalah: {
      // All values come from the official Bank Alfalah merchant documentation / merchant portal.
      baseUrl: env.ALFALAH_BASE_URL || '',
      merchantId: env.ALFALAH_MERCHANT_ID || '',
      storeId: env.ALFALAH_STORE_ID || '',
      channelId: env.ALFALAH_CHANNEL_ID || '',
      merchantUsername: env.ALFALAH_MERCHANT_USERNAME || '',
      merchantPassword: env.ALFALAH_MERCHANT_PASSWORD || '',
      key1: env.ALFALAH_KEY1 || '',
      key2: env.ALFALAH_KEY2 || '',
    },
  },

  logLevel: env.LOG_LEVEL || (isTest ? 'error' : 'info'),
  logFile: env.LOG_FILE || '',
};

config.validate = function validate() {
  const problems = [];
  if (!config.databaseUrl) problems.push('DATABASE_URL is required (see server/.env.example).');
  if (isProd) {
    if (!env.PUBLIC_BASE_URL) problems.push('PUBLIC_BASE_URL is required in production (used in certificate verification links and emails).');
    if (!config.publicBaseUrl.startsWith('https://')) problems.push('PUBLIC_BASE_URL must start with https:// in production.');
    if (!config.secureCookies) problems.push('COOKIE_SECURE must not be disabled in production.');
  }
  if (problems.length) {
    const err = new Error('Invalid configuration:\n - ' + problems.join('\n - '));
    err.code = 'CONFIG_INVALID';
    throw err;
  }
};

module.exports = config;
