const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');

const { createAuthMiddleware } = require('./middleware/auth');
const { SyncEventHub } = require('./services/syncEvents');
const { createMediaStorage } = require('./services/mediaStorage');
const { createHealthRouter } = require('./routes/health');
const { createAuthRouter } = require('./routes/auth');
const { createPreferencesRouter } = require('./routes/preferences');
const { createSyncRouter } = require('./routes/sync');
const { createMediaRouter } = require('./routes/media');
const { createShareRouter } = require('./routes/share');

/**
 * Create the configured AKHOR Express application with injectable dependencies.
 * @param {{
 *   pool: import('pg').Pool,
 *   verifyIdToken?: Function,
 *   mediaStorage?: import('./services/mediaStorage').LocalDiskMediaStorage | import('./services/mediaStorage').S3MediaStorage,
 *   syncEvents?: SyncEventHub,
 * }} options
 */
function createApp({ pool, verifyIdToken, mediaStorage, syncEvents } = {}) {
  if (!pool) {
    throw new Error('createApp requires a PostgreSQL pool instance.');
  }

  const app = express();
  const requireAuth = createAuthMiddleware({ verifyIdToken, pool });
  const eventsHub = syncEvents || new SyncEventHub();
  const storage = mediaStorage || createMediaStorage();

  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  const corsOrigin = process.env.CORS_ORIGIN || '*';
  app.use(
    cors({
      origin: corsOrigin === '*' ? true : corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );

  app.use(express.json({ limit: '10mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'RATE_LIMITED', message: 'Too many requests, please try again shortly.' },
  });
  app.use('/api', apiLimiter);

  app.use(createHealthRouter(pool));
  app.use(createAuthRouter(pool, requireAuth));
  app.use(createPreferencesRouter(pool, requireAuth, eventsHub));
  app.use(createSyncRouter(pool, requireAuth, eventsHub));
  app.use(createMediaRouter(pool, requireAuth, storage, eventsHub));
  app.use(createShareRouter(pool, requireAuth));

  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: 'UPLOAD_ERROR', message: err.message });
    }
    const isDbTimeout =
      err.code === 'ETIMEDOUT' ||
      err.code === 'ECONNREFUSED' ||
      /timeout exceeded when trying to connect/i.test(String(err.message || ''));
    const status = err.statusCode || (isDbTimeout ? 503 : 500);
    if (status >= 500) {
      console.error('Unhandled backend error:', err);
    }
    return res.status(status).json({
      error: status === 503 ? 'DATABASE_UNAVAILABLE' : status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST',
      message: status === 503 ? 'Database connection unavailable, please retry.' : status >= 500 ? 'Internal server error.' : err.message,
    });
  });

  return app;
}

module.exports = { createApp };
