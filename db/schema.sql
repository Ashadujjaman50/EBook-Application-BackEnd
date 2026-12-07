-- AKHOR (অক্ষর) PostgreSQL Schema (Phase 1)
-- Matches Room v3 entities 1:1 with multi-user ownership, JSONB rich blocks,
-- soft-delete tombstones, version conflict tracking, and server delta timestamps.

CREATE TABLE IF NOT EXISTS users (
    uid TEXT PRIMARY KEY,
    email TEXT,
    display_name TEXT,
    photo_url TEXT,
    author_display_name TEXT NOT NULL DEFAULT 'Me',
    lock_mode_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    lock_pin_hash TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_preferences (
    user_id TEXT PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
    app_theme_mode TEXT NOT NULL DEFAULT 'SYSTEM',
    reading_theme TEXT NOT NULL DEFAULT 'LIGHT',
    reading_font TEXT NOT NULL DEFAULT 'NOTO_SERIF_BENGALI',
    reading_font_size REAL NOT NULL DEFAULT 18.0,
    reading_line_height TEXT NOT NULL DEFAULT 'NORMAL',
    reading_line_spacing_sp REAL NOT NULL DEFAULT 24.0,
    reading_width TEXT NOT NULL DEFAULT 'COMFORTABLE',
    library_sort TEXT NOT NULL DEFAULT 'RECENTLY_UPDATED',
    library_view_mode TEXT NOT NULL DEFAULT 'GRID',
    last_read_book_id TEXT,
    last_read_chapter_id TEXT,
    last_edited_book_id TEXT,
    last_edited_chapter_id TEXT,
    updated_at BIGINT NOT NULL,
    server_updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    genre TEXT NOT NULL DEFAULT 'OTHER',
    book_type TEXT NOT NULL DEFAULT 'NOVEL',
    cover_template TEXT NOT NULL DEFAULT 'CLASSIC_SPINE',
    cover_color_hex TEXT NOT NULL DEFAULT '#596B58',
    cover_image_uri TEXT,
    author_name TEXT NOT NULL DEFAULT 'Me',
    status TEXT NOT NULL DEFAULT 'DRAFT',
    last_read_chapter_id TEXT,
    last_read_progress REAL NOT NULL DEFAULT 0.0,
    last_edited_chapter_id TEXT,
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at BIGINT,
    version BIGINT NOT NULL DEFAULT 1,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    server_updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_books_user_server_updated ON books(user_id, server_updated_at);
CREATE INDEX IF NOT EXISTS idx_books_user_active ON books(user_id, is_deleted);

CREATE TABLE IF NOT EXISTS chapters (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    title TEXT NOT NULL,
    chapter_number INT NOT NULL,
    content_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    word_count INT NOT NULL DEFAULT 0,
    character_count INT NOT NULL DEFAULT 0,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at BIGINT,
    version BIGINT NOT NULL DEFAULT 1,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    server_updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chapters_book ON chapters(book_id);
CREATE INDEX IF NOT EXISTS idx_chapters_user_server_updated ON chapters(user_id, server_updated_at);

CREATE TABLE IF NOT EXISTS writing_entries (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    title TEXT NOT NULL,
    content_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    entry_type TEXT NOT NULL DEFAULT 'PARAGRAPH',
    sort_order INT NOT NULL DEFAULT 0,
    word_count INT NOT NULL DEFAULT 0,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at BIGINT,
    version BIGINT NOT NULL DEFAULT 1,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    server_updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entries_user_server_updated ON writing_entries(user_id, server_updated_at);

CREATE TABLE IF NOT EXISTS image_assets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    book_id TEXT,
    chapter_id TEXT,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size_bytes BIGINT NOT NULL DEFAULT 0,
    storage_key TEXT,
    remote_url TEXT,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at BIGINT,
    version BIGINT NOT NULL DEFAULT 1,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    server_updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_images_user_server_updated ON image_assets(user_id, server_updated_at);
CREATE INDEX IF NOT EXISTS idx_images_book ON image_assets(book_id);

CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    book_title TEXT NOT NULL,
    chapter_title TEXT NOT NULL,
    position_percent REAL NOT NULL,
    excerpt TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at BIGINT,
    version BIGINT NOT NULL DEFAULT 1,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    server_updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bookmarks_user_server_updated ON bookmarks(user_id, server_updated_at);
CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks(book_id);
CREATE INDEX IF NOT EXISTS idx_bookmarks_chapter ON bookmarks(chapter_id);

CREATE TABLE IF NOT EXISTS web_qr_sessions (
    session_id TEXT PRIMARY KEY,
    qr_token TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING',
    approved_uid TEXT,
    web_token TEXT,
    expires_at BIGINT NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_devices (
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    device_id TEXT NOT NULL,
    device_name TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'WEB',
    last_active_at BIGINT NOT NULL,
    revoked_at BIGINT,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, device_id)
);

CREATE TABLE IF NOT EXISTS shared_books (
    share_token TEXT PRIMARY KEY,
    book_id TEXT NOT NULL UNIQUE REFERENCES books(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shared_books_user ON shared_books(user_id);
