const express = require('express');
const { z } = require('zod');
const { withTransaction } = require('../db/pool');
const { mapUserRow, mapPreferencesRow } = require('../db/mappers');
const { validateBody } = require('../middleware/validate');

const sessionSchema = z.object({
  authorDisplayName: z.string().trim().min(1).max(120).optional(),
  lockModeEnabled: z.boolean().optional(),
  lockPinHash: z.string().max(512).nullable().optional(),
});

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

      return res.json(data);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createAuthRouter };
