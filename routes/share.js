const crypto = require('node:crypto');
const express = require('express');
const { mapBookRow, mapChapterRow } = require('../db/mappers');

async function ensureShareTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shared_books (
      share_token TEXT PRIMARY KEY,
      book_id TEXT NOT NULL UNIQUE REFERENCES books(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at BIGINT NOT NULL
    )
  `);
}

function createShareRouter(pool, requireAuth) {
  const router = express.Router();

  // Authenticated: create or return existing public share token for a book
  router.post('/api/share/:bookId', requireAuth, async (req, res, next) => {
    try {
      await ensureShareTable(pool);
      const uid = req.user.uid;
      const bookId = String(req.params.bookId || '').trim();

      const bookRes = await pool.query(
        'SELECT id, user_id, is_deleted FROM books WHERE id = $1',
        [bookId]
      );
      if (bookRes.rows.length === 0 || bookRes.rows[0].is_deleted) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Book not found.' });
      }
      if (bookRes.rows[0].user_id !== uid) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'You do not own this book.' });
      }

      const existing = await pool.query(
        'SELECT share_token FROM shared_books WHERE book_id = $1 AND user_id = $2',
        [bookId, uid]
      );
      if (existing.rows.length > 0) {
        await pool.query('UPDATE shared_books SET is_active = TRUE WHERE book_id = $1', [bookId]);
        return res.json({ shareToken: existing.rows[0].share_token });
      }

      const shareToken = crypto.randomBytes(8).toString('hex');
      await pool.query(
        `INSERT INTO shared_books (share_token, book_id, user_id, is_active, created_at)
         VALUES ($1, $2, $3, TRUE, $4)`,
        [shareToken, bookId, uid, Date.now()]
      );
      return res.json({ shareToken });
    } catch (err) {
      return next(err);
    }
  });

  // Public (no auth): read a shared book and its chapters
  router.get('/api/share/:token', async (req, res, next) => {
    try {
      await ensureShareTable(pool);
      const token = String(req.params.token || '').trim();
      const shareRes = await pool.query(
        'SELECT book_id FROM shared_books WHERE share_token = $1 AND is_active = TRUE',
        [token]
      );
      if (shareRes.rows.length === 0) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Shared link not found.' });
      }

      const bookId = shareRes.rows[0].book_id;
      const [bookRes, chaptersRes] = await Promise.all([
        pool.query('SELECT * FROM books WHERE id = $1 AND is_deleted = FALSE', [bookId]),
        pool.query(
          'SELECT * FROM chapters WHERE book_id = $1 AND is_deleted = FALSE ORDER BY chapter_number ASC',
          [bookId]
        ),
      ]);

      if (bookRes.rows.length === 0) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Book is no longer available.' });
      }

      return res.json({
        book: mapBookRow(bookRes.rows[0]),
        chapters: chaptersRes.rows.map(mapChapterRow),
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createShareRouter };
