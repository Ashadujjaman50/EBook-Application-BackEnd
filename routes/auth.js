const crypto = require('node:crypto');
const express = require('express');
const { z } = require('zod');
const { withTransaction } = require('../db/pool');
const { mapUserRow, mapPreferencesRow } = require('../db/mappers');
const { validateBody } = require('../middleware/validate');
const { signWebSessionToken } = require('../middleware/auth');

const sessionSchema = z.object({
  authorDisplayName: z.string().trim().min(1).max(120).optional(),
  lockModeEnabled: z.boolean().optional(),
  lockPinHash: z.string().max(512).nullable().optional(),
});

const qrVerifySchema = z.object({
  sessionId: z.string().trim().min(4).max(128),
  qrToken: z.string().trim().min(4).max(256),
});

async function ensureQrTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS web_qr_sessions (
      session_id TEXT PRIMARY KEY,
      qr_token TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      approved_uid TEXT,
      web_token TEXT,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    )
  `);
}

async function ensureDevicesTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_devices (
      user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      device_name TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'WEB',
      last_active_at BIGINT NOT NULL,
      revoked_at BIGINT,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, device_id)
    )
  `);
}

function verifyPbkdf2Pin(pin, stored) {
  if (!pin || !stored) return false;
  const parts = String(stored).split(':');
  if (parts.length !== 4) return false;
  const [prefix, iterStr, saltHex, expectedHex] = parts;
  const iterations = Number.parseInt(iterStr, 10);
  if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 500000) return false;
  const digest = prefix === 'pbkdf2_sha256' ? 'sha256' : prefix === 'pbkdf2_sha1' ? 'sha1' : null;
  if (!digest) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = crypto.pbkdf2Sync(String(pin), salt, iterations, expected.length, digest);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function registerDeviceIfPresent(pool, req, uid, now) {
  const deviceId = String(req.headers['x-device-id'] || '').trim().slice(0, 128);
  if (!deviceId) return;
  const platformRaw = String(req.headers['x-device-platform'] || 'WEB').toUpperCase();
  const platform = platformRaw === 'ANDROID' ? 'ANDROID' : 'WEB';
  const deviceName = String(req.headers['x-device-name'] || (platform === 'ANDROID' ? 'Android App' : 'Web Browser'))
    .trim()
    .slice(0, 120);
  await ensureDevicesTable(pool);
  await pool.query(
    `INSERT INTO user_devices (user_id, device_id, device_name, platform, last_active_at, revoked_at, created_at)
     VALUES ($1, $2, $3, $4, $5, NULL, $5)
     ON CONFLICT (user_id, device_id) DO UPDATE SET
       device_name = EXCLUDED.device_name,
       platform = EXCLUDED.platform,
       last_active_at = $5,
       revoked_at = NULL`,
    [uid, deviceId, deviceName, platform, now]
  );
}

function createAuthRouter(pool, requireAuth) {
  const router = express.Router();

  router.post('/api/auth/session', requireAuth, validateBody(sessionSchema), async (req, res, next) => {
    try {
      const { uid, email, displayName, photoUrl } = req.user;
      const body = req.validatedBody;
      const now = Date.now();

      const data = await withTransaction(pool, async (client) => {
        const userResult = await client.query(
          `INSERT INTO users (
              uid, email, display_name, photo_url, author_display_name,
              lock_mode_enabled, lock_pin_hash, created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
           ON CONFLICT (uid) DO UPDATE SET
              email = COALESCE(EXCLUDED.email, users.email),
              display_name = COALESCE(EXCLUDED.display_name, users.display_name),
              photo_url = COALESCE(EXCLUDED.photo_url, users.photo_url),
              author_display_name = COALESCE($9, users.author_display_name),
              lock_mode_enabled = COALESCE($10, users.lock_mode_enabled),
              lock_pin_hash = CASE WHEN $11::boolean THEN $12 ELSE users.lock_pin_hash END,
              updated_at = $8
           RETURNING *`,
          [
            uid,
            email,
            displayName,
            photoUrl,
            body.authorDisplayName || displayName || 'Me',
            body.lockModeEnabled ?? false,
            body.lockPinHash ?? null,
            now,
            body.authorDisplayName ?? null,
            body.lockModeEnabled ?? null,
            body.lockPinHash !== undefined,
            body.lockPinHash ?? null,
          ]
        );

        const prefResult = await client.query(
          `INSERT INTO user_preferences (user_id, updated_at, server_updated_at)
           VALUES ($1, $2, $2)
           ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
           RETURNING *`,
          [uid, now]
        );

        return {
          user: mapUserRow(userResult.rows[0]),
          preferences: mapPreferencesRow(prefResult.rows[0]),
          serverTime: now,
        };
      });

      await registerDeviceIfPresent(pool, req, uid, now);
      return res.json(data);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/api/auth/qr/create', async (_req, res, next) => {
    try {
      await ensureQrTable(pool);
      const now = Date.now();
      const sessionId = `qr_${crypto.randomBytes(12).toString('hex')}`;
      const qrToken = crypto.randomBytes(18).toString('base64url');
      const expiresAt = now + 90 * 1000;

      await pool.query(
        `INSERT INTO web_qr_sessions (session_id, qr_token, status, expires_at, created_at)
         VALUES ($1, $2, 'PENDING', $3, $4)`,
        [sessionId, qrToken, expiresAt, now]
      );

      return res.json({ sessionId, qrToken, expiresAt });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/api/auth/qr/status/:sessionId', async (req, res, next) => {
    try {
      await ensureQrTable(pool);
      const { sessionId } = req.params;
      const result = await pool.query('SELECT * FROM web_qr_sessions WHERE session_id = $1', [
        sessionId,
      ]);
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'QR session not found.' });
      }

      const row = result.rows[0];
      const now = Date.now();
      if (row.status === 'PENDING' && Number(row.expires_at) < now) {
        await pool.query(`UPDATE web_qr_sessions SET status = 'EXPIRED' WHERE session_id = $1`, [
          sessionId,
        ]);
        return res.json({ status: 'EXPIRED' });
      }

      if (row.status !== 'APPROVED' || !row.approved_uid) {
        return res.json({ status: row.status });
      }

      const userRes = await pool.query('SELECT * FROM users WHERE uid = $1', [row.approved_uid]);
      const prefRes = await pool.query('SELECT * FROM user_preferences WHERE user_id = $1', [
        row.approved_uid,
      ]);

      return res.json({
        status: 'APPROVED',
        webToken: row.web_token,
        user: userRes.rows[0] ? mapUserRow(userRes.rows[0]) : null,
        preferences: prefRes.rows[0] ? mapPreferencesRow(prefRes.rows[0]) : null,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/api/auth/qr/verify', requireAuth, validateBody(qrVerifySchema), async (req, res, next) => {
    try {
      await ensureQrTable(pool);
      const { sessionId, qrToken } = req.validatedBody;
      const { uid, email, displayName, photoUrl } = req.user;
      const now = Date.now();

      const sessionRes = await pool.query('SELECT * FROM web_qr_sessions WHERE session_id = $1', [
        sessionId,
      ]);
      if (sessionRes.rows.length === 0) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'QR session not found.' });
      }
      const qrRow = sessionRes.rows[0];
      if (qrRow.qr_token !== qrToken) {
        return res.status(400).json({ error: 'INVALID_QR_TOKEN', message: 'Invalid QR code.' });
      }
      if (Number(qrRow.expires_at) < now || qrRow.status === 'EXPIRED') {
        return res.status(410).json({ error: 'QR_EXPIRED', message: 'QR code expired. Please refresh.' });
      }

      const webToken = signWebSessionToken({ uid, email, displayName, photoUrl });

      await withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO users (uid, email, display_name, photo_url, author_display_name, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $6)
           ON CONFLICT (uid) DO UPDATE SET
             email = COALESCE(EXCLUDED.email, users.email),
             display_name = COALESCE(EXCLUDED.display_name, users.display_name),
             photo_url = COALESCE(EXCLUDED.photo_url, users.photo_url),
             updated_at = $6`,
          [uid, email, displayName, photoUrl, displayName || 'Me', now]
        );
        await client.query(
          `INSERT INTO user_preferences (user_id, updated_at, server_updated_at)
           VALUES ($1, $2, $2)
           ON CONFLICT (user_id) DO NOTHING`,
          [uid, now]
        );
        await client.query(
          `UPDATE web_qr_sessions
           SET status = 'APPROVED', approved_uid = $2, web_token = $3
           WHERE session_id = $1`,
          [sessionId, uid, webToken]
        );
      });

      return res.json({ ok: true, status: 'APPROVED' });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/api/auth/devices', requireAuth, async (req, res, next) => {
    try {
      await ensureDevicesTable(pool);
      const now = Date.now();
      await registerDeviceIfPresent(pool, req, req.user.uid, now);
      const currentDeviceId = String(req.headers['x-device-id'] || '').trim();
      const result = await pool.query(
        `SELECT device_id, device_name, platform, last_active_at, created_at
         FROM user_devices
         WHERE user_id = $1 AND revoked_at IS NULL
         ORDER BY last_active_at DESC`,
        [req.user.uid]
      );
      return res.json({
        devices: result.rows.map((r) => ({
          deviceId: r.device_id,
          deviceName: r.device_name,
          platform: r.platform,
          lastActiveAt: Number(r.last_active_at),
          createdAt: Number(r.created_at),
          isCurrent: Boolean(currentDeviceId && r.device_id === currentDeviceId),
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/api/auth/devices/:deviceId', requireAuth, async (req, res, next) => {
    try {
      await ensureDevicesTable(pool);
      const targetId = String(req.params.deviceId || '').trim();
      const currentDeviceId = String(req.headers['x-device-id'] || '').trim();
      const callerPlatform = String(req.headers['x-device-platform'] || 'WEB').toUpperCase();
      const pin = typeof req.body?.pin === 'string' ? req.body.pin : typeof req.query.pin === 'string' ? req.query.pin : '';

      if (currentDeviceId && targetId === currentDeviceId) {
        return res.status(400).json({ error: 'CANNOT_REMOVE_CURRENT', message: 'Cannot remove the current active device.' });
      }

      const targetRes = await pool.query(
        'SELECT * FROM user_devices WHERE user_id = $1 AND device_id = $2 AND revoked_at IS NULL',
        [req.user.uid, targetId]
      );
      if (targetRes.rows.length === 0) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Device not found.' });
      }
      const target = targetRes.rows[0];

      if (callerPlatform === 'WEB' && target.platform === 'ANDROID') {
        return res.status(403).json({
          error: 'FORBIDDEN_MOBILE_REMOVE',
          message: 'Mobile devices can only be removed from the Mobile App.',
        });
      }

      if (target.platform === 'ANDROID') {
        const userRes = await pool.query('SELECT lock_mode_enabled, lock_pin_hash FROM users WHERE uid = $1', [
          req.user.uid,
        ]);
        const userRow = userRes.rows[0];
        if (userRow && userRow.lock_mode_enabled && userRow.lock_pin_hash) {
          if (!verifyPbkdf2Pin(pin.trim(), userRow.lock_pin_hash)) {
            return res.status(403).json({
              error: 'PIN_REQUIRED',
              message: 'Valid Lock PIN is required to remove another mobile device.',
            });
          }
        }
      }

      await pool.query(
        'UPDATE user_devices SET revoked_at = $3 WHERE user_id = $1 AND device_id = $2',
        [req.user.uid, targetId, Date.now()]
      );
      return res.json({ ok: true, removedDeviceId: targetId });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createAuthRouter };
