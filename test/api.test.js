const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { createPool } = require('../db/pool');
const { runMigrations } = require('../db/migrate');
const { createApp } = require('../app');
const { LocalDiskMediaStorage } = require('../services/mediaStorage');

describe('AKHOR Backend PostgreSQL Sync API', () => {
  let pool;
  let server;
  let baseUrl;
  let tempUploadDir;

  const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const uidA = `test_user_a_${runId}`;
  const uidB = `test_user_b_${runId}`;
  const bookId = `book_${runId}`;
  const chapterId = `chap_${runId}`;
  const entryId = `entry_${runId}`;
  const bookmarkId = `bm_${runId}`;
  const assetId = `asset_${runId}`;

  const tokenMap = {
    'token-user-a': { uid: uidA, email: 'writerA@akhor.app', name: 'Writer A', picture: null },
    'token-user-b': { uid: uidB, email: 'writerB@akhor.app', name: 'Writer B', picture: null },
  };

  before(async () => {
    pool = createPool();
    await runMigrations(pool);
    tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'akhor-media-test-'));
    const mediaStorage = new LocalDiskMediaStorage(tempUploadDir);

    const app = createApp({
      pool,
      mediaStorage,
      verifyIdToken: async (token) => {
        const user = tokenMap[token];
        if (!user) throw new Error('Bad test token');
        return user;
      },
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (pool) {
      await pool.query('DELETE FROM users WHERE uid IN ($1, $2)', [uidA, uidB]).catch(() => {});
      await pool.end().catch(() => {});
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (tempUploadDir) {
      fs.rmSync(tempUploadDir, { recursive: true, force: true });
    }
  });

  async function api(pathname, { method = 'GET', token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  it('GET /health verifies PostgreSQL connectivity', async () => {
    const { status, json } = await api('/health');
    assert.equal(status, 200);
    assert.equal(json.status, 'ok');
    assert.equal(json.database, 'postgresql');
    assert.equal(typeof json.serverTime, 'number');
  });

  it('rejects unauthenticated and invalid Bearer tokens with 401', async () => {
    const noAuth = await api('/api/sync/pull?since=0');
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.json.error, 'UNAUTHORIZED');

    const badAuth = await api('/api/sync/pull?since=0', { token: 'invalid-token' });
    assert.equal(badAuth.status, 401);
  });

  it('POST /api/auth/session initializes user and preferences', async () => {
    const { status, json } = await api('/api/auth/session', {
      method: 'POST',
      token: 'token-user-a',
      body: { authorDisplayName: 'আশাদুজ্জামান' },
    });
    assert.equal(status, 200);
    assert.equal(json.user.uid, uidA);
    assert.equal(json.user.authorDisplayName, 'আশাদুজ্জামান');
    assert.equal(json.preferences.readingLineSpacingSp, 24);
  });

  it('pushes and pulls books, chapters (JSONB), entries, and bookmarks, handles conflicts and soft deletes', async () => {
    const now = Date.now();
    const blocks = [
      { id: 'b1', type: 'HEADING_1', text: 'প্রথম অধ্যায়', spans: [] },
      { id: 'b2', type: 'PARAGRAPH', text: 'বর্ষার বিকেলে জানালার পাশে।', spans: [{ start: 0, end: 6, bold: true }] },
    ];

    const push1 = await api('/api/sync/push', {
      method: 'POST',
      token: 'token-user-a',
      body: {
        books: [
          {
            id: bookId,
            title: 'নীল আকাশের নিচে',
            subtitle: 'একটি উপন্যাস',
            description: 'গল্পের বর্ণনা',
            genre: 'ROMANCE',
            bookType: 'NOVEL',
            authorName: 'আশাদুজ্জামান',
            status: 'IN_PROGRESS',
            isLocked: true,
            createdAt: now,
            updatedAt: now,
          },
        ],
        chapters: [
          {
            id: chapterId,
            bookId,
            title: 'প্রথম সন্ধ্যা',
            chapterNumber: 1,
            contentJson: blocks,
            wordCount: 6,
            characterCount: 39,
            createdAt: now,
            updatedAt: now,
          },
        ],
        writingEntries: [
          {
            id: entryId,
            title: 'দ্রুত নোট',
            contentJson: JSON.stringify([{ id: 'e1', type: 'PARAGRAPH', text: 'ছোট্ট পংক্তি', spans: [] }]),
            entryType: 'PARAGRAPH',
            sortOrder: 0,
            wordCount: 2,
            createdAt: now,
            updatedAt: now,
          },
        ],
        bookmarks: [
          {
            id: bookmarkId,
            bookId,
            chapterId,
            bookTitle: 'নীল আকাশের নিচে',
            chapterTitle: 'প্রথম সন্ধ্যা',
            positionPercent: 0.45,
            excerpt: 'বর্ষার বিকেলে',
            note: 'প্রিয় অংশ',
            createdAt: now,
          },
        ],
      },
    });

    assert.equal(push1.status, 200);
    assert.equal(push1.json.applied.length, 4);
    assert.equal(push1.json.conflicts.length, 0);
    assert.equal(push1.json.rejected.length, 0);

    // Pull delta since 0
    const pull1 = await api('/api/sync/pull?since=0', { token: 'token-user-a' });
    assert.equal(pull1.status, 200);
    assert.equal(pull1.json.books.length, 1);
    assert.equal(pull1.json.books[0].isLocked, true);
    assert.equal(pull1.json.chapters.length, 1);
    assert.equal(Array.isArray(pull1.json.chapters[0].contentJson), true);
    assert.equal(pull1.json.chapters[0].contentJson[1].text, 'বর্ষার বিকেলে জানালার পাশে।');
    assert.equal(pull1.json.writingEntries.length, 1);
    assert.equal(pull1.json.bookmarks.length, 1);

    // Advance chapter to version 2
    const push2 = await api('/api/sync/push', {
      method: 'POST',
      token: 'token-user-a',
      body: {
        chapters: [
          {
            id: chapterId,
            bookId,
            title: 'প্রথম সন্ধ্যা (সংশোধিত)',
            chapterNumber: 1,
            contentJson: blocks,
            baseVersion: 1,
            createdAt: now,
            updatedAt: now + 1000,
          },
        ],
      },
    });
    assert.equal(push2.status, 200);
    assert.equal(push2.json.applied[0].version, 2);

    // Stale client pushes with baseVersion = 1 -> server returns conflict without overwriting
    const pushConflict = await api('/api/sync/push', {
      method: 'POST',
      token: 'token-user-a',
      body: {
        chapters: [
          {
            id: chapterId,
            bookId,
            title: 'পুরোনো ভার্সন',
            chapterNumber: 1,
            contentJson: blocks,
            baseVersion: 1,
            createdAt: now,
            updatedAt: now + 2000,
          },
        ],
      },
    });
    assert.equal(pushConflict.status, 200);
    assert.equal(pushConflict.json.applied.length, 0);
    assert.equal(pushConflict.json.conflicts.length, 1);
    assert.equal(pushConflict.json.conflicts[0].serverVersion, 2);
    assert.equal(pushConflict.json.conflicts[0].serverRecord.title, 'প্রথম সন্ধ্যা (সংশোধিত)');

    // Soft-delete bookmark tombstone propagation
    const beforeDeleteTime = push2.json.serverTime;
    const pushDelete = await api('/api/sync/push', {
      method: 'POST',
      token: 'token-user-a',
      body: {
        bookmarks: [
          {
            id: bookmarkId,
            bookId,
            chapterId,
            bookTitle: 'নীল আকাশের নিচে',
            chapterTitle: 'প্রথম সন্ধ্যা (সংশোধিত)',
            positionPercent: 0.45,
            isDeleted: true,
            baseVersion: 1,
            createdAt: now,
            updatedAt: now + 3000,
          },
        ],
      },
    });
    assert.equal(pushDelete.status, 200);
    assert.equal(pushDelete.json.applied[0].isDeleted, true);

    const pullDelta = await api(`/api/sync/pull?since=${beforeDeleteTime}`, { token: 'token-user-a' });
    assert.equal(pullDelta.status, 200);
    assert.equal(pullDelta.json.bookmarks.length, 1);
    assert.equal(pullDelta.json.bookmarks[0].isDeleted, true);
  });

  it('enforces row-level user isolation across accounts', async () => {
    const now = Date.now();
    // User B tries to overwrite User A's book ID and attach a chapter to User A's book
    const crossPush = await api('/api/sync/push', {
      method: 'POST',
      token: 'token-user-b',
      body: {
        books: [
          {
            id: bookId,
            title: 'Hacked Title',
            createdAt: now,
            updatedAt: now,
          },
        ],
        chapters: [
          {
            id: `evil_ch_${runId}`,
            bookId,
            title: 'Injected Chapter',
            chapterNumber: 99,
            contentJson: [],
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
    });
    assert.equal(crossPush.status, 200);
    assert.equal(crossPush.json.applied.length, 0);
    assert.equal(crossPush.json.rejected.length, 2);
    assert.equal(crossPush.json.rejected[0].reason, 'FORBIDDEN');
    assert.equal(crossPush.json.rejected[1].reason, 'FORBIDDEN_PARENT_BOOK');

    const pullB = await api('/api/sync/pull?since=0', { token: 'token-user-b' });
    assert.equal(pullB.status, 200);
    assert.equal(pullB.json.books.length, 0);
    assert.equal(pullB.json.chapters.length, 0);
  });

  it('updates and reads user preferences cleanly', async () => {
    const putRes = await api('/api/preferences', {
      method: 'PUT',
      token: 'token-user-a',
      body: {
        readingLineSpacingSp: 28,
        readingTheme: 'SEPIA',
        lastReadBookId: bookId,
        lastReadChapterId: chapterId,
      },
    });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.json.preferences.readingLineSpacingSp, 28);
    assert.equal(putRes.json.preferences.readingTheme, 'SEPIA');
    assert.equal(putRes.json.preferences.lastReadBookId, bookId);

    const getRes = await api('/api/preferences', { token: 'token-user-a' });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.preferences.readingLineSpacingSp, 28);
  });

  it('uploads, serves, isolates, and soft-deletes image media assets', async () => {
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const form = new FormData();
    form.append('id', assetId);
    form.append('bookId', bookId);
    form.append('chapterId', chapterId);
    form.append('fileName', 'cover.png');
    form.append('file', new Blob([pngBytes], { type: 'image/png' }), 'cover.png');

    const uploadRes = await fetch(`${baseUrl}/api/media/upload`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-user-a' },
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploadJson = await uploadRes.json();
    assert.equal(uploadJson.asset.id, assetId);
    assert.ok(uploadJson.asset.remoteUrl.includes('/media/'));

    // Fetch static image bytes back
    const mediaPath = new URL(uploadJson.asset.remoteUrl).pathname;
    const downloadRes = await fetch(`${baseUrl}${mediaPath}`);
    assert.equal(downloadRes.status, 200);
    const downloadedBuf = Buffer.from(await downloadRes.arrayBuffer());
    assert.deepEqual(downloadedBuf, pngBytes);

    // User B cannot delete User A's asset
    const forbiddenDel = await api(`/api/media/${assetId}`, {
      method: 'DELETE',
      token: 'token-user-b',
    });
    assert.equal(forbiddenDel.status, 403);

    // User A deletes cleanly
    const okDel = await api(`/api/media/${assetId}`, {
      method: 'DELETE',
      token: 'token-user-a',
    });
    assert.equal(okDel.status, 200);
    assert.equal(okDel.json.asset.isDeleted, true);
  });

  it('initializes Firebase Admin SDK cleanly via FIREBASE_PROJECT_ID and returns 401 (never 503) for invalid tokens', async () => {
    if (!process.env.FIREBASE_PROJECT_ID && !process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
      return;
    }
    const { defaultVerifyIdToken } = require('../middleware/auth');
    for (let i = 0; i < 2; i += 1) {
      let caught = null;
      try {
        await defaultVerifyIdToken('invalid.jwt.token');
      } catch (err) {
        caught = err;
      }
      assert.ok(caught, 'Expected invalid JWT to reject');
      assert.notEqual(caught.statusCode, 503, 'Firebase Admin should be initialized');
      assert.ok(
        String(caught.code || '').startsWith('auth/'),
        `Expected Firebase Auth error code, got ${caught.code || caught.message}`
      );
    }
  });

  it('GET / returns service ok JSON for live server root check', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.service, 'akhor-backend');
    assert.equal(body.status, 'ok');
    assert.equal(body.health, '/health');
  });

  it('POST /api/share/:bookId and public GET /api/share/:token work end-to-end', async () => {
    const shareBookId = `share_book_${runId}`;
    const shareChapterId = `share_ch_${runId}`;
    const now = Date.now();

    const pushRes = await api('/api/sync/push', {
      method: 'POST',
      token: 'token-user-a',
      body: {
        books: [
          {
            id: shareBookId,
            title: 'শেয়ার টেস্ট বই',
            subtitle: 'পাবলিক রিড টেস্ট',
            description: 'শেয়ার লিংক ভেরিফিকেশন',
            genre: 'LITERARY_FICTION',
            bookType: 'SHORT_STORY',
            authorName: 'আশাদুজ্জামান',
            status: 'IN_PROGRESS',
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
        ],
        chapters: [
          {
            id: shareChapterId,
            bookId: shareBookId,
            title: 'প্রথম অধ্যায়',
            chapterNumber: 1,
            contentJson: [{ id: 'sb1', type: 'PARAGRAPH', text: 'হ্যালো পাবলিক রিডার' }],
            wordCount: 3,
            characterCount: 18,
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
    });
    assert.equal(pushRes.status, 200);

    // Unauthenticated POST rejected
    const noAuth = await api(`/api/share/${shareBookId}`, { method: 'POST' });
    assert.equal(noAuth.status, 401);

    // User B cannot share User A's book
    const forbidden = await api(`/api/share/${shareBookId}`, {
      method: 'POST',
      token: 'token-user-b',
    });
    assert.equal(forbidden.status, 403);

    // User A creates share link
    const created = await api(`/api/share/${shareBookId}`, {
      method: 'POST',
      token: 'token-user-a',
    });
    assert.equal(created.status, 200);
    assert.ok(created.json.shareToken);

    // Repeat call returns same token
    const repeated = await api(`/api/share/${shareBookId}`, {
      method: 'POST',
      token: 'token-user-a',
    });
    assert.equal(repeated.status, 200);
    assert.equal(repeated.json.shareToken, created.json.shareToken);

    // Public GET works without Authorization header
    const publicRead = await api(`/api/share/${created.json.shareToken}`);
    assert.equal(publicRead.status, 200);
    assert.equal(publicRead.json.book.id, shareBookId);
    assert.equal(publicRead.json.book.title, 'শেয়ার টেস্ট বই');
    assert.equal(publicRead.json.chapters.length, 1);
    assert.equal(publicRead.json.chapters[0].id, shareChapterId);

    // Unknown token returns 404 JSON
    const missing = await api('/api/share/nonexistent_token_xyz');
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error, 'NOT_FOUND');
  });
});
