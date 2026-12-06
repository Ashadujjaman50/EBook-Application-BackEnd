const express = require('express');
const { z } = require('zod');
const { withTransaction } = require('../db/pool');
const {
  mapBookRow,
  mapChapterRow,
  mapEntryRow,
  mapImageAssetRow,
  mapBookmarkRow,
  mapPreferencesRow,
} = require('../db/mappers');
const { validateBody, validateQuery } = require('../middleware/validate');

const contentJsonField = z.union([z.array(z.record(z.string(), z.any())), z.string()]);

const syncMetaFields = {
  id: z.string().trim().min(1).max(128),
  isDeleted: z.boolean().default(false),
  deletedAt: z.number().int().nonnegative().nullable().optional(),
  version: z.number().int().min(1).default(1),
  baseVersion: z.number().int().min(0).nullable().optional(),
  force: z.boolean().default(false),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
};

const bookPushSchema = z.object({
  ...syncMetaFields,
  title: z.string().max(300),
  subtitle: z.string().max(500).default(''),
  description: z.string().max(5000).default(''),
  genre: z.string().max(64).default('OTHER'),
  bookType: z.string().max(64).default('NOVEL'),
  coverTemplate: z.string().max(64).default('CLASSIC_SPINE'),
  coverColorHex: z.string().max(32).default('#596B58'),
  coverImageUri: z.string().max(1024).nullable().optional(),
  authorName: z.string().max(120).default('Me'),
  status: z.string().max(64).default('DRAFT'),
  lastReadChapterId: z.string().max(128).nullable().optional(),
  lastReadProgress: z.number().min(0).max(1).default(0),
  lastEditedChapterId: z.string().max(128).nullable().optional(),
  isLocked: z.boolean().default(false),
});

const chapterPushSchema = z.object({
  ...syncMetaFields,
  bookId: z.string().trim().min(1).max(128),
  title: z.string().max(300),
  chapterNumber: z.number().int().min(1),
  contentJson: contentJsonField,
  wordCount: z.number().int().min(0).default(0),
  characterCount: z.number().int().min(0).default(0),
  isRead: z.boolean().default(false),
});

const entryPushSchema = z.object({
  ...syncMetaFields,
  title: z.string().max(300),
  contentJson: contentJsonField,
  entryType: z.string().max(64).default('PARAGRAPH'),
  sortOrder: z.number().int().default(0),
  wordCount: z.number().int().min(0).default(0),
});

const imageAssetPushSchema = z.object({
  ...syncMetaFields,
  bookId: z.string().max(128).nullable().optional(),
  chapterId: z.string().max(128).nullable().optional(),
  fileName: z.string().max(255),
  mimeType: z.string().max(100),
  fileSizeBytes: z.number().int().min(0).default(0),
  storageKey: z.string().max(512).nullable().optional(),
  remoteUrl: z.string().max(1024).nullable().optional(),
});

const bookmarkPushSchema = z.object({
  ...syncMetaFields,
  updatedAt: z.number().int().nonnegative().optional(),
  bookId: z.string().trim().min(1).max(128),
  chapterId: z.string().trim().min(1).max(128),
  bookTitle: z.string().max(300),
  chapterTitle: z.string().max(300),
  positionPercent: z.number().min(0).max(1),
  excerpt: z.string().max(1000).default(''),
  note: z.string().max(2000).default(''),
});

const pushPayloadSchema = z.object({
  books: z.array(bookPushSchema).max(500).default([]),
  chapters: z.array(chapterPushSchema).max(1000).default([]),
  writingEntries: z.array(entryPushSchema).max(1000).default([]),
  imageAssets: z.array(imageAssetPushSchema).max(1000).default([]),
  bookmarks: z.array(bookmarkPushSchema).max(1000).default([]),
});

const pullQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});

function normalizeDefaultPlateUri(uri) {
  if (!uri || typeof uri !== 'string') return uri;
  const trimmed = uri.trim();
  const plateMatch = trimmed.match(/(?:\/assets\/plates\/|res:\/\/drawable\/)(img_[a-z0-9_]+)(?:\.[a-z]+)?$/i);
  if (plateMatch) {
    return `drawable://${plateMatch[1]}`;
  }
  return trimmed;
}

function normalizeRichBlocks(blocks) {
  return blocks.map((b) => {
    if (b && b.type === 'IMAGE' && typeof b.imageUri === 'string') {
      return { ...b, imageUri: normalizeDefaultPlateUri(b.imageUri) };
    }
    return b;
  });
}

function normalizeJsonbArray(raw) {
  if (Array.isArray(raw)) return JSON.stringify(normalizeRichBlocks(raw));
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return '[]';
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return JSON.stringify(normalizeRichBlocks(parsed));
      return JSON.stringify([{ type: 'PARAGRAPH', text: trimmed }]);
    } catch {
      return JSON.stringify([{ type: 'PARAGRAPH', text: raw }]);
    }
  }
  return '[]';
}

/**
 * Shared upsert + ownership + optimistic-version conflict handler for syncable tables.
 */
async function processSyncEntity({
  client,
  table,
  entityType,
  item,
  uid,
  serverNow,
  mapRow,
  checkParents,
  executeUpsert,
  results,
}) {
  if (checkParents) {
    const parentError = await checkParents(client, item, uid);
    if (parentError) {
      results.rejected.push({ entityType, id: item.id, reason: parentError });
      return;
    }
  }

  const existingRes = await client.query(`SELECT * FROM ${table} WHERE id = $1`, [item.id]);
  const existing = existingRes.rows[0] || null;

  if (existing && existing.user_id !== uid) {
    results.rejected.push({ entityType, id: item.id, reason: 'FORBIDDEN' });
    return;
  }

  if (
    existing &&
    item.baseVersion != null &&
    !item.force &&
    Number(existing.version) > item.baseVersion
  ) {
    results.conflicts.push({
      entityType,
      id: item.id,
      clientBaseVersion: item.baseVersion,
      serverVersion: Number(existing.version),
      serverRecord: mapRow(existing),
    });
    return;
  }

  const nextVersion = existing
    ? Math.max(Number(existing.version) + 1, item.version || 1)
    : Math.max(1, item.version || 1);
  const deletedAt = item.isDeleted ? (item.deletedAt ?? serverNow) : null;

  const savedRow = await executeUpsert(client, item, {
    uid,
    nextVersion,
    deletedAt,
    serverNow,
  });

  results.applied.push({
    entityType,
    id: savedRow.id,
    version: Number(savedRow.version),
    serverUpdatedAt: Number(savedRow.server_updated_at),
    isDeleted: Boolean(savedRow.is_deleted),
  });
}

function createSyncRouter(pool, requireAuth, syncEvents) {
  const router = express.Router();

  router.post('/api/sync/push', requireAuth, validateBody(pushPayloadSchema), async (req, res, next) => {
    try {
      const uid = req.user.uid;
      const payload = req.validatedBody;
      const serverNow = Date.now();

      const results = await withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO users (uid, email, display_name, photo_url, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $5)
           ON CONFLICT (uid) DO NOTHING`,
          [uid, req.user.email, req.user.displayName, req.user.photoUrl, serverNow]
        );

        const out = {
          applied: [],
          conflicts: [],
          rejected: [],
          serverTime: serverNow,
        };

        for (const item of payload.books) {
          await processSyncEntity({
            client,
            table: 'books',
            entityType: 'book',
            item,
            uid,
            serverNow,
            mapRow: mapBookRow,
            results: out,
            executeUpsert: async (c, b, meta) => {
              const r = await c.query(
                `INSERT INTO books (
                    id, user_id, title, subtitle, description, genre, book_type,
                    cover_template, cover_color_hex, cover_image_uri, author_name, status,
                    last_read_chapter_id, last_read_progress, last_edited_chapter_id, is_locked,
                    is_deleted, deleted_at, version, created_at, updated_at, server_updated_at
                 )
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
                 ON CONFLICT (id) DO UPDATE SET
                    title = EXCLUDED.title,
                    subtitle = EXCLUDED.subtitle,
                    description = EXCLUDED.description,
                    genre = EXCLUDED.genre,
                    book_type = EXCLUDED.book_type,
                    cover_template = EXCLUDED.cover_template,
                    cover_color_hex = EXCLUDED.cover_color_hex,
                    cover_image_uri = EXCLUDED.cover_image_uri,
                    author_name = EXCLUDED.author_name,
                    status = EXCLUDED.status,
                    last_read_chapter_id = EXCLUDED.last_read_chapter_id,
                    last_read_progress = EXCLUDED.last_read_progress,
                    last_edited_chapter_id = EXCLUDED.last_edited_chapter_id,
                    is_locked = EXCLUDED.is_locked,
                    is_deleted = EXCLUDED.is_deleted,
                    deleted_at = EXCLUDED.deleted_at,
                    version = EXCLUDED.version,
                    updated_at = EXCLUDED.updated_at,
                    server_updated_at = EXCLUDED.server_updated_at
                 RETURNING *`,
                [
                  b.id,
                  meta.uid,
                  b.title,
                  b.subtitle,
                  b.description,
                  b.genre,
                  b.bookType,
                  b.coverTemplate,
                  b.coverColorHex,
                  normalizeDefaultPlateUri(b.coverImageUri ?? null),
                  b.authorName,
                  b.status,
                  b.lastReadChapterId ?? null,
                  b.lastReadProgress,
                  b.lastEditedChapterId ?? null,
                  b.isLocked,
                  b.isDeleted,
                  meta.deletedAt,
                  meta.nextVersion,
                  b.createdAt,
                  b.updatedAt,
                  meta.serverNow,
                ]
              );
              return r.rows[0];
            },
          });
        }

        for (const item of payload.chapters) {
          await processSyncEntity({
            client,
            table: 'chapters',
            entityType: 'chapter',
            item,
            uid,
            serverNow,
            mapRow: mapChapterRow,
            results: out,
            checkParents: async (c, ch, ownerUid) => {
              const parent = await c.query('SELECT user_id FROM books WHERE id = $1', [ch.bookId]);
              if (parent.rows.length === 0) return 'PARENT_BOOK_NOT_FOUND';
              if (parent.rows[0].user_id !== ownerUid) return 'FORBIDDEN_PARENT_BOOK';
              return null;
            },
            executeUpsert: async (c, ch, meta) => {
              const jsonbText = normalizeJsonbArray(ch.contentJson);
              const r = await c.query(
                `INSERT INTO chapters (
                    id, book_id, user_id, title, chapter_number, content_json,
                    word_count, character_count, is_read,
                    is_deleted, deleted_at, version, created_at, updated_at, server_updated_at
                 )
                 VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15)
                 ON CONFLICT (id) DO UPDATE SET
                    book_id = EXCLUDED.book_id,
                    title = EXCLUDED.title,
                    chapter_number = EXCLUDED.chapter_number,
                    content_json = EXCLUDED.content_json,
                    word_count = EXCLUDED.word_count,
                    character_count = EXCLUDED.character_count,
                    is_read = EXCLUDED.is_read,
                    is_deleted = EXCLUDED.is_deleted,
                    deleted_at = EXCLUDED.deleted_at,
                    version = EXCLUDED.version,
                    updated_at = EXCLUDED.updated_at,
                    server_updated_at = EXCLUDED.server_updated_at
                 RETURNING *`,
                [
                  ch.id,
                  ch.bookId,
                  meta.uid,
                  ch.title,
                  ch.chapterNumber,
                  jsonbText,
                  ch.wordCount,
                  ch.characterCount,
                  ch.isRead,
                  ch.isDeleted,
                  meta.deletedAt,
                  meta.nextVersion,
                  ch.createdAt,
                  ch.updatedAt,
                  meta.serverNow,
                ]
              );
              return r.rows[0];
            },
          });
        }

        for (const item of payload.writingEntries) {
          await processSyncEntity({
            client,
            table: 'writing_entries',
            entityType: 'writingEntry',
            item,
            uid,
            serverNow,
            mapRow: mapEntryRow,
            results: out,
            executeUpsert: async (c, entry, meta) => {
              const jsonbText = normalizeJsonbArray(entry.contentJson);
              const r = await c.query(
                `INSERT INTO writing_entries (
                    id, user_id, title, content_json, entry_type, sort_order, word_count,
                    is_deleted, deleted_at, version, created_at, updated_at, server_updated_at
                 )
                 VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11,$12,$13)
                 ON CONFLICT (id) DO UPDATE SET
                    title = EXCLUDED.title,
                    content_json = EXCLUDED.content_json,
                    entry_type = EXCLUDED.entry_type,
                    sort_order = EXCLUDED.sort_order,
                    word_count = EXCLUDED.word_count,
                    is_deleted = EXCLUDED.is_deleted,
                    deleted_at = EXCLUDED.deleted_at,
                    version = EXCLUDED.version,
                    updated_at = EXCLUDED.updated_at,
                    server_updated_at = EXCLUDED.server_updated_at
                 RETURNING *`,
                [
                  entry.id,
                  meta.uid,
                  entry.title,
                  jsonbText,
                  entry.entryType,
                  entry.sortOrder,
                  entry.wordCount,
                  entry.isDeleted,
                  meta.deletedAt,
                  meta.nextVersion,
                  entry.createdAt,
                  entry.updatedAt,
                  meta.serverNow,
                ]
              );
              return r.rows[0];
            },
          });
        }

        for (const item of payload.imageAssets) {
          await processSyncEntity({
            client,
            table: 'image_assets',
            entityType: 'imageAsset',
            item,
            uid,
            serverNow,
            mapRow: mapImageAssetRow,
            results: out,
            executeUpsert: async (c, asset, meta) => {
              const r = await c.query(
                `INSERT INTO image_assets (
                    id, user_id, book_id, chapter_id, file_name, mime_type, file_size_bytes,
                    storage_key, remote_url, is_deleted, deleted_at, version, created_at, updated_at, server_updated_at
                 )
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
                 ON CONFLICT (id) DO UPDATE SET
                    book_id = EXCLUDED.book_id,
                    chapter_id = EXCLUDED.chapter_id,
                    file_name = EXCLUDED.file_name,
                    mime_type = EXCLUDED.mime_type,
                    file_size_bytes = EXCLUDED.file_size_bytes,
                    storage_key = COALESCE(EXCLUDED.storage_key, image_assets.storage_key),
                    remote_url = COALESCE(EXCLUDED.remote_url, image_assets.remote_url),
                    is_deleted = EXCLUDED.is_deleted,
                    deleted_at = EXCLUDED.deleted_at,
                    version = EXCLUDED.version,
                    updated_at = EXCLUDED.updated_at,
                    server_updated_at = EXCLUDED.server_updated_at
                 RETURNING *`,
                [
                  asset.id,
                  meta.uid,
                  asset.bookId ?? null,
                  asset.chapterId ?? null,
                  asset.fileName,
                  asset.mimeType,
                  asset.fileSizeBytes,
                  asset.storageKey ?? null,
                  asset.remoteUrl ?? null,
                  asset.isDeleted,
                  meta.deletedAt,
                  meta.nextVersion,
                  asset.createdAt,
                  asset.updatedAt,
                  meta.serverNow,
                ]
              );
              return r.rows[0];
            },
          });
        }

        for (const item of payload.bookmarks) {
          await processSyncEntity({
            client,
            table: 'bookmarks',
            entityType: 'bookmark',
            item,
            uid,
            serverNow,
            mapRow: mapBookmarkRow,
            results: out,
            checkParents: async (c, bm, ownerUid) => {
              const ch = await c.query('SELECT user_id, book_id FROM chapters WHERE id = $1', [bm.chapterId]);
              if (ch.rows.length === 0) return 'PARENT_CHAPTER_NOT_FOUND';
              if (ch.rows[0].user_id !== ownerUid || ch.rows[0].book_id !== bm.bookId) {
                return 'FORBIDDEN_PARENT_CHAPTER';
              }
              return null;
            },
            executeUpsert: async (c, bm, meta) => {
              const r = await c.query(
                `INSERT INTO bookmarks (
                    id, user_id, book_id, chapter_id, book_title, chapter_title,
                    position_percent, excerpt, note,
                    is_deleted, deleted_at, version, created_at, updated_at, server_updated_at
                 )
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
                 ON CONFLICT (id) DO UPDATE SET
                    book_title = EXCLUDED.book_title,
                    chapter_title = EXCLUDED.chapter_title,
                    position_percent = EXCLUDED.position_percent,
                    excerpt = EXCLUDED.excerpt,
                    note = EXCLUDED.note,
                    is_deleted = EXCLUDED.is_deleted,
                    deleted_at = EXCLUDED.deleted_at,
                    version = EXCLUDED.version,
                    updated_at = EXCLUDED.updated_at,
                    server_updated_at = EXCLUDED.server_updated_at
                 RETURNING *`,
                [
                  bm.id,
                  meta.uid,
                  bm.bookId,
                  bm.chapterId,
                  bm.bookTitle,
                  bm.chapterTitle,
                  bm.positionPercent,
                  bm.excerpt,
                  bm.note,
                  bm.isDeleted,
                  meta.deletedAt,
                  meta.nextVersion,
                  bm.createdAt,
                  bm.updatedAt ?? bm.createdAt,
                  meta.serverNow,
                ]
              );
              return r.rows[0];
            },
          });
        }

        return out;
      });

      if (results.applied.length > 0) {
        syncEvents.publish(uid, 'sync_update', {
          serverTime: serverNow,
          appliedCount: results.applied.length,
        });
      }

      return res.json(results);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/api/sync/pull', requireAuth, validateQuery(pullQuerySchema), async (req, res, next) => {
    try {
      const uid = req.user.uid;
      const since = req.validatedQuery.since;
      const serverTime = Date.now();

      const [booksRes, chaptersRes, entriesRes, imagesRes, bookmarksRes, prefRes] = await Promise.all([
        pool.query(
          'SELECT * FROM books WHERE user_id = $1 AND server_updated_at > $2 ORDER BY server_updated_at ASC',
          [uid, since]
        ),
        pool.query(
          'SELECT * FROM chapters WHERE user_id = $1 AND server_updated_at > $2 ORDER BY server_updated_at ASC',
          [uid, since]
        ),
        pool.query(
          'SELECT * FROM writing_entries WHERE user_id = $1 AND server_updated_at > $2 ORDER BY server_updated_at ASC',
          [uid, since]
        ),
        pool.query(
          'SELECT * FROM image_assets WHERE user_id = $1 AND server_updated_at > $2 ORDER BY server_updated_at ASC',
          [uid, since]
        ),
        pool.query(
          'SELECT * FROM bookmarks WHERE user_id = $1 AND server_updated_at > $2 ORDER BY server_updated_at ASC',
          [uid, since]
        ),
        pool.query(
          'SELECT * FROM user_preferences WHERE user_id = $1 AND server_updated_at > $2',
          [uid, since]
        ),
      ]);

      return res.json({
        serverTime,
        since,
        books: booksRes.rows.map(mapBookRow),
        chapters: chaptersRes.rows.map(mapChapterRow),
        writingEntries: entriesRes.rows.map(mapEntryRow),
        imageAssets: imagesRes.rows.map(mapImageAssetRow),
        bookmarks: bookmarksRes.rows.map(mapBookmarkRow),
        preferences: prefRes.rows[0] ? mapPreferencesRow(prefRes.rows[0]) : null,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/api/sync/events', requireAuth, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ serverTime: Date.now() })}\n\n`);
    syncEvents.subscribe(req.user.uid, res);

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keep-alive\n\n');
      }
    }, 25_000);

    res.on('close', () => clearInterval(heartbeat));
  });

  return router;
}

module.exports = { createSyncRouter, normalizeJsonbArray };
