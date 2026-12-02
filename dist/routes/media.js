const express = require('express');
const multer = require('multer');
const { Readable } = require('node:stream');
const { z } = require('zod');
const { mapImageAssetRow } = require('../db/mappers');
const { MIME_TO_EXT } = require('../services/mediaStorage');

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    if (MIME_TO_EXT[String(file.mimetype || '').toLowerCase()]) {
      cb(null, true);
    } else {
      const err = new Error('Only JPEG, PNG, and WebP images are allowed.');
      err.statusCode = 400;
      cb(err);
    }
  },
});

const uploadMetaSchema = z.object({
  id: z.string().trim().min(1).max(128).optional(),
  bookId: z.string().trim().max(128).optional().nullable(),
  chapterId: z.string().trim().max(128).optional().nullable(),
  fileName: z.string().trim().max(255).optional(),
  createdAt: z.coerce.number().int().nonnegative().optional(),
});

function createMediaRouter(pool, requireAuth, mediaStorage, syncEvents) {
  const router = express.Router();

  router.post('/api/media/upload', requireAuth, upload.single('file'), async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Missing file upload.' });
      }
      const parsed = uploadMetaSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', issues: parsed.error.issues });
      }

      const uid = req.user.uid;
      const meta = parsed.data;
      const now = Date.now();
      const assetId = meta.id || `img_${now}_${Math.random().toString(36).slice(2, 8)}`;

      const existing = await pool.query('SELECT user_id FROM image_assets WHERE id = $1', [assetId]);
      if (existing.rows.length > 0 && existing.rows[0].user_id !== uid) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Asset ID belongs to another account.' });
      }

      const { storageKey, fileSizeBytes, publicUrl } = await mediaStorage.saveObject({
        uid,
        assetId,
        mimeType: req.file.mimetype,
        buffer: req.file.buffer,
      });

      const baseUrl = (
        process.env.PUBLIC_BASE_URL ||
        process.env.RENDER_EXTERNAL_URL ||
        `${req.protocol}://${req.get('host')}`
      ).replace(/\/+$/, '');
      const remoteUrl = publicUrl || `${baseUrl}/media/${storageKey}`;
      const displayName = meta.fileName || req.file.originalname || `${assetId}.jpg`;

      await pool.query(
        `INSERT INTO users (uid, created_at, updated_at) VALUES ($1, $2, $2) ON CONFLICT (uid) DO NOTHING`,
        [uid, now]
      );

      const saved = await pool.query(
        `INSERT INTO image_assets (
            id, user_id, book_id, chapter_id, file_name, mime_type, file_size_bytes,
            storage_key, remote_url, is_deleted, deleted_at, version, created_at, updated_at, server_updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, NULL, 1, $10, $11, $11)
         ON CONFLICT (id) DO UPDATE SET
            book_id = EXCLUDED.book_id,
            chapter_id = EXCLUDED.chapter_id,
            file_name = EXCLUDED.file_name,
            mime_type = EXCLUDED.mime_type,
            file_size_bytes = EXCLUDED.file_size_bytes,
            storage_key = EXCLUDED.storage_key,
            remote_url = EXCLUDED.remote_url,
            is_deleted = FALSE,
            deleted_at = NULL,
            version = image_assets.version + 1,
            updated_at = $11,
            server_updated_at = $11
         RETURNING *`,
        [
          assetId,
          uid,
          meta.bookId || null,
          meta.chapterId || null,
          displayName,
          req.file.mimetype,
          fileSizeBytes,
          storageKey,
          remoteUrl,
          meta.createdAt || now,
          now,
        ]
      );

      const asset = mapImageAssetRow(saved.rows[0]);
      syncEvents.publish(uid, 'media_uploaded', { id: asset.id, serverTime: now });
      return res.status(201).json({ asset });
    } catch (err) {
      return next(err);
    }
  });

  // Stream uploaded media from S3 bucket or local disk cleanly (with caching headers)
  router.get('/media/:uid/:file', async (req, res, next) => {
    try {
      const safeUid = req.params.uid;
      const safeFile = req.params.file;
      if (!/^[a-zA-Z0-9_-]+$/.test(safeUid) || !/^[a-zA-Z0-9_.-]+$/.test(safeFile) || safeFile.includes('..')) {
        return res.status(400).json({ error: 'INVALID_PATH', message: 'Invalid media key.' });
      }
      const storageKey = `${safeUid}/${safeFile}`;
      const obj = await mediaStorage.getObjectStream(storageKey);
      if (!obj) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Media object not found.' });
      }
      res.setHeader('Content-Type', obj.contentType || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=604800');
      if (typeof obj.stream.pipe === 'function') {
        return obj.stream.pipe(res);
      }
      return Readable.fromWeb(obj.stream).pipe(res);
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/api/media/:id', requireAuth, async (req, res, next) => {
    try {
      const uid = req.user.uid;
      const assetId = req.params.id;
      const now = Date.now();
      const existing = await pool.query('SELECT * FROM image_assets WHERE id = $1', [assetId]);
      if (existing.rows.length === 0) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Image asset not found.' });
      }
      if (existing.rows[0].user_id !== uid) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Cannot delete another user asset.' });
      }

      await mediaStorage.deleteObject(existing.rows[0].storage_key);
      const updated = await pool.query(
        `UPDATE image_assets
         SET is_deleted = TRUE, deleted_at = $2, version = version + 1, updated_at = $2, server_updated_at = $2
         WHERE id = $1 AND user_id = $3
         RETURNING *`,
        [assetId, now, uid]
      );
      syncEvents.publish(uid, 'sync_update', { serverTime: now });
      return res.json({ asset: mapImageAssetRow(updated.rows[0]) });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createMediaRouter };
