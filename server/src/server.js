'use strict';
const config = require('./config');
const log = require('./logger');
const db = require('./db');
const { createApp } = require('./app');
const { migrate } = require('./migrate');

async function main() {
  config.validate();
  if (['1', 'true'].includes(String(process.env.AUTO_MIGRATE ?? (config.isProd ? 'false' : 'true')).toLowerCase())) {
    const applied = await migrate();
    if (applied.length) log.info(`Applied ${applied.length} migration(s)`);
  }
  const app = createApp();
  const server = app.listen(config.port, () => {
    log.info(`The Fairy Folio is running at ${config.publicBaseUrl}  (API: /api, environment: ${config.env})`);
    const payments = require('./payments');
    if (!payments.getOnlineProvider()) log.warn('Online payments are NOT configured: paid enrolment and certificate checkout are unavailable. Free coupons and admin-verified manual payments still work. See docs/PAYMENTS_BANK_ALFALAH.md');
    if (!config.mail.smtpHost) log.warn('SMTP is not configured: emails are queued in the email_outbox table and not sent.');
    if (!config.video.bunnyLibraryId) log.info('Bunny Stream is not configured: use local video upload, or set BUNNY_* variables.');
  });
  server.requestTimeout = 0; // large video uploads can take longer than the 5-minute default
  server.headersTimeout = 65_000;

  // housekeeping: remove expired sessions / used or expired reset tokens
  const cleanup = setInterval(() => {
    db.query('DELETE FROM sessions WHERE expires_at < now()').catch(() => {});
    db.query("DELETE FROM password_resets WHERE expires_at < now() - interval '1 day' OR used_at < now() - interval '7 days'").catch(() => {});
  }, 3600 * 1000);
  cleanup.unref();

  const shutdown = (signal) => {
    log.info(`${signal} received, shutting down`);
    server.close(async () => { await db.close(); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error(err.code === 'CONFIG_INVALID' ? err.message : err);
  process.exit(1);
});
