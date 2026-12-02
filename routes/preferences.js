const express = require('express');
const { z } = require('zod');
const { mapPreferencesRow } = require('../db/mappers');
const { validateBody } = require('../middleware/validate');

const preferencesUpdateSchema = z.object({
  appThemeMode: z.enum(['SYSTEM', 'LIGHT', 'DARK']).optional(),
  readingTheme: z.enum(['LIGHT', 'SEPIA', 'DARK']).optional(),
  readingFont: z.string().trim().min(1).max(64).optional(),
  readingFontSize: z.number().min(12).max(32).optional(),
  readingLineHeight: z.enum(['COMPACT', 'NORMAL', 'RELAXED']).optional(),
  readingLineSpacingSp: z.number().min(16).max(42).optional(),
  readingWidth: z.enum(['NARROW', 'COMFORTABLE', 'WIDE']).optional(),
  librarySort: z.string().trim().min(1).max(64).optional(),
  libraryViewMode: z.enum(['GRID', 'LIST']).optional(),
  lastReadBookId: z.string().max(128).nullable().optional(),
  lastReadChapterId: z.string().max(128).nullable().optional(),
  lastEditedBookId: z.string().max(128).nullable().optional(),
  lastEditedChapterId: z.string().max(128).nullable().optional(),
  updatedAt: z.number().int().nonnegative().optional(),
});

function createPreferencesRouter(pool, requireAuth, syncEvents) {
  const router = express.Router();

  router.get('/api/preferences', requireAuth, async (req, res, next) => {
    try {
      const uid = req.user.uid;
      const now = Date.now();
      await pool.query(
        `INSERT INTO users (uid, created_at, updated_at) VALUES ($1, $2, $2) ON CONFLICT (uid) DO NOTHING`,
        [uid, now]
      );
      const result = await pool.query(
        `INSERT INTO user_preferences (user_id, updated_at, server_updated_at)
         VALUES ($1, $2, $2)
         ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
         RETURNING *`,
        [uid, now]
      );
      return res.json({ preferences: mapPreferencesRow(result.rows[0]) });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/api/preferences', requireAuth, validateBody(preferencesUpdateSchema), async (req, res, next) => {
    try {
      const uid = req.user.uid;
      const b = req.validatedBody;
      const now = Date.now();
      const clientUpdatedAt = b.updatedAt ?? now;

      await pool.query(
        `INSERT INTO users (uid, created_at, updated_at) VALUES ($1, $2, $2) ON CONFLICT (uid) DO NOTHING`,
        [uid, now]
      );

      const result = await pool.query(
        `INSERT INTO user_preferences (
            user_id, app_theme_mode, reading_theme, reading_font, reading_font_size,
            reading_line_height, reading_line_spacing_sp, reading_width,
            library_sort, library_view_mode, last_read_book_id, last_read_chapter_id,
            last_edited_book_id, last_edited_chapter_id, updated_at, server_updated_at
         )
         VALUES (
            $1, COALESCE($2, 'SYSTEM'), COALESCE($3, 'LIGHT'), COALESCE($4, 'NOTO_SERIF_BENGALI'), COALESCE($5, 18.0),
            COALESCE($6, 'NORMAL'), COALESCE($7, 24.0), COALESCE($8, 'COMFORTABLE'),
            COALESCE($9, 'RECENTLY_UPDATED'), COALESCE($10, 'GRID'), $11, $12, $13, $14, $15, $16
         )
         ON CONFLICT (user_id) DO UPDATE SET
            app_theme_mode = COALESCE($2, user_preferences.app_theme_mode),
            reading_theme = COALESCE($3, user_preferences.reading_theme),
            reading_font = COALESCE($4, user_preferences.reading_font),
            reading_font_size = COALESCE($5, user_preferences.reading_font_size),
            reading_line_height = COALESCE($6, user_preferences.reading_line_height),
            reading_line_spacing_sp = COALESCE($7, user_preferences.reading_line_spacing_sp),
            reading_width = COALESCE($8, user_preferences.reading_width),
            library_sort = COALESCE($9, user_preferences.library_sort),
            library_view_mode = COALESCE($10, user_preferences.library_view_mode),
            last_read_book_id = CASE WHEN $17::boolean THEN $11 ELSE user_preferences.last_read_book_id END,
            last_read_chapter_id = CASE WHEN $18::boolean THEN $12 ELSE user_preferences.last_read_chapter_id END,
            last_edited_book_id = CASE WHEN $19::boolean THEN $13 ELSE user_preferences.last_edited_book_id END,
            last_edited_chapter_id = CASE WHEN $20::boolean THEN $14 ELSE user_preferences.last_edited_chapter_id END,
            updated_at = $15,
            server_updated_at = $16
         RETURNING *`,
        [
          uid,
          b.appThemeMode ?? null,
          b.readingTheme ?? null,
          b.readingFont ?? null,
          b.readingFontSize ?? null,
          b.readingLineHeight ?? null,
          b.readingLineSpacingSp ?? null,
          b.readingWidth ?? null,
          b.librarySort ?? null,
          b.libraryViewMode ?? null,
          b.lastReadBookId ?? null,
          b.lastReadChapterId ?? null,
          b.lastEditedBookId ?? null,
          b.lastEditedChapterId ?? null,
          clientUpdatedAt,
          now,
          b.lastReadBookId !== undefined,
          b.lastReadChapterId !== undefined,
          b.lastEditedBookId !== undefined,
          b.lastEditedChapterId !== undefined,
        ]
      );

      const preferences = mapPreferencesRow(result.rows[0]);
      syncEvents.publish(uid, 'preferences_updated', { serverTime: now });
      return res.json({ preferences });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createPreferencesRouter };
