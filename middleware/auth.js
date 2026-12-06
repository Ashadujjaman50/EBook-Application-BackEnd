const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { initializeApp, getApps, cert, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');

function getWebSessionSecret() {
  return process.env.WEB_SESSION_SECRET || process.env.DATABASE_URL || 'akhor-web-session-secret-v1';
}

function signWebSessionToken(user, ttlMs = 30 * 24 * 60 * 60 * 1000) {
  const payload = {
    uid: user.uid,
    email: user.email || null,
    name: user.displayName || null,
    picture: user.photoUrl || null,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getWebSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `akhor_web.${encoded}.${sig}`;
}

function verifyWebSessionToken(token) {
  if (!token || !token.startsWith('akhor_web.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getWebSessionSecret())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  if (!payload || !payload.uid || Number(payload.exp || 0) < Date.now()) {
    return null;
  }
  return payload;
}

let defaultVerifierInitialized = false;
let defaultVerifierReady = false;

function initDefaultFirebaseAdmin() {
  if (defaultVerifierInitialized) return defaultVerifierReady;
  defaultVerifierInitialized = true;

  try {
    if (getApps().length > 0) {
      defaultVerifierReady = true;
      return true;
    }

    const saJsonRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const saPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
    const projectId = process.env.FIREBASE_PROJECT_ID || 'akhor-51c1d';

    if (saJsonRaw && saJsonRaw.trim()) {
      const trimmed = saJsonRaw.trim();
      const jsonText = trimmed.startsWith('{')
        ? trimmed
        : Buffer.from(trimmed, 'base64').toString('utf8');
      const serviceAccount = JSON.parse(jsonText);
      initializeApp({
        credential: cert(serviceAccount),
      });
      defaultVerifierReady = true;
      return true;
    }

    if (saPath && fs.existsSync(path.resolve(saPath))) {
      const serviceAccount = JSON.parse(fs.readFileSync(path.resolve(saPath), 'utf8'));
      initializeApp({
        credential: cert(serviceAccount),
      });
      defaultVerifierReady = true;
      return true;
    }

    if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      initializeApp({
        credential: applicationDefault(),
      });
      defaultVerifierReady = true;
      return true;
    }

    if (projectId) {
      initializeApp({ projectId });
      defaultVerifierReady = true;
      return true;
    }
  } catch (err) {
    console.warn('Firebase Admin initialization skipped:', err.message);
  }
  return false;
}

/**
 * Default Firebase ID token verifier using firebase-admin.
 * @param {string} idToken
 */
async function defaultVerifyIdToken(idToken) {
  const ready = initDefaultFirebaseAdmin();
  if (!ready) {
    const err = new Error(
      'Firebase Admin is not configured. Set FIREBASE_PROJECT_ID or FIREBASE_SERVICE_ACCOUNT_PATH.'
    );
    err.statusCode = 503;
    throw err;
  }
  const decoded = await getAuth().verifyIdToken(idToken);
  return {
    uid: decoded.uid,
    email: decoded.email || null,
    name: decoded.name || null,
    picture: decoded.picture || null,
  };
}

/**
 * Express middleware that authenticates Bearer Firebase ID tokens and attaches `req.user`.
 * Accepts a custom `verifyIdToken` callback for testing or alternative JWT issuers.
 * @param {{ verifyIdToken?: (token: string) => Promise<{ uid: string, email?: string|null, name?: string|null, picture?: string|null }> }} [options]
 */
function createAuthMiddleware(options = {}) {
  const verifyIdToken = options.verifyIdToken || defaultVerifyIdToken;
  const pool = options.pool || null;

  return async function requireAuth(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);
    // Allow query token only on SSE /api/sync/events where browsers cannot pass custom headers on EventSource
    const sseQueryToken =
      req.path === '/events' && typeof req.query.token === 'string' ? req.query.token.trim() : null;
    const token = bearerMatch ? bearerMatch[1].trim() : sseQueryToken;

    if (!token) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Missing Authorization Bearer token.',
      });
    }

    try {
      const webUser = verifyWebSessionToken(token);
      const user = webUser || (await verifyIdToken(token));
      if (!user || !user.uid) {
        return res.status(401).json({
          error: 'UNAUTHORIZED',
          message: 'Invalid authentication token.',
        });
      }
      req.user = {
        uid: String(user.uid),
        email: user.email || null,
        displayName: user.name || user.displayName || null,
        photoUrl: user.picture || user.photoUrl || null,
      };
      const deviceId = String(req.headers['x-device-id'] || '').trim();
      if (pool && deviceId) {
        try {
          const rev = await pool.query(
            'SELECT revoked_at FROM user_devices WHERE user_id = $1 AND device_id = $2',
            [req.user.uid, deviceId]
          );
          if (rev.rows.length > 0 && rev.rows[0].revoked_at !== null) {
            return res.status(401).json({
              error: 'DEVICE_REVOKED',
              message: 'This device has been signed out remotely.',
            });
          }
        } catch {
          // ignore if user_devices table not created yet
        }
      }
      return next();
    } catch (err) {
      const status = err.statusCode === 503 ? 503 : 401;
      return res.status(status).json({
        error: status === 503 ? 'AUTH_NOT_CONFIGURED' : 'UNAUTHORIZED',
        message: status === 503 ? err.message : 'Invalid or expired authentication token.',
      });
    }
  };
}

module.exports = {
  createAuthMiddleware,
  defaultVerifyIdToken,
  signWebSessionToken,
  verifyWebSessionToken,
};
