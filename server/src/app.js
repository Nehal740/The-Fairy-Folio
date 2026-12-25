'use strict';
require('express-async-errors'); // Express 4: route a rejected async handler to the error middleware
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const config = require('./config');
const files = require('./lib/files');
const rl = require('./middleware/rateLimit');
const { loadSession } = require('./middleware/session');
const { originGuard, csrfGuard } = require('./middleware/csrf');
const { notFoundApi, errorHandler } = require('./middleware/error');

function createApp() {
  files.ensureStorage();
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  // ---- security headers (CSP allows only this site, Google Fonts and the Bunny player host) ----
  const frame = config.video.bunnyEmbedHost ? [`https://${config.video.bunnyEmbedHost}`] : [];
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'blob:'],
        'media-src': ["'self'", 'blob:'],
        'frame-src': frame.length ? frame : ["'none'"],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
        ...(config.isProd ? { 'upgrade-insecure-requests': [] } : {}),
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.isProd ? { maxAge: 15552000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));

  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  // ---- API ----
  const api = express.Router();
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(rl.api);
  api.use(originGuard);
  api.use(loadSession);
  api.use(csrfGuard);

  api.get('/health', async (req, res) => {
    try { await require('./db').query('SELECT 1'); res.json({ status: 'ok' }); } catch (_) { res.status(503).json({ status: 'database_unavailable' }); }
  });
  api.use('/auth', require('./routes/auth'));
  api.use('/me', require('./routes/me'));
  api.use('/catalog', require('./routes/catalog'));
  api.use('/enrollments', require('./routes/enrollments'));
  api.use('/learn', require('./routes/learn'));
  api.use('/certificates', require('./routes/certificates'));
  api.use('/verify', require('./routes/verify'));
  api.use('/portfolio', require('./routes/portfolio'));
  api.use('/payments', require('./routes/payments'));
  api.use('/admin', require('./routes/admin'));
  api.use(notFoundApi);
  app.use('/api', api);

  // ---- public course thumbnails (not private content) ----
  app.use('/media/thumbnails', express.static(files.dirs.thumbnails, { index: false, dotfiles: 'deny', maxAge: config.isProd ? '1h' : 0, fallthrough: false }));

  // ---- the existing Fairy Folio website: ONLY these folders are public (never server/, docs/, .env, .git) ----
  const maxAge = config.isProd ? '1h' : 0;
  for (const dir of ['css', 'js', 'assets']) {
    app.use(`/${dir}`, express.static(path.join(config.staticRoot, dir), { index: false, dotfiles: 'deny', maxAge }));
  }
  app.get('/', (req, res) => res.sendFile(path.join(config.staticRoot, 'index.html')));

  app.use((req, res) => res.status(404).type('text').send('Not found'));
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
