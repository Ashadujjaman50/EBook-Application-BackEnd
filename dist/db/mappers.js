function mapUserRow(row) {
  return {
    uid: row.uid,
    email: row.email,
    displayName: row.display_name,
    photoUrl: row.photo_url,
    authorDisplayName: row.author_display_name,
    lockModeEnabled: Boolean(row.lock_mode_enabled),
    hasLockPin: Boolean(row.lock_pin_hash),
    lockPinHash: row.lock_pin_hash || null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapPreferencesRow(row) {
  return {
    userId: row.user_id,
    appThemeMode: row.app_theme_mode,
    readingTheme: row.reading_theme,
    readingFont: row.reading_font,
    readingFontSize: Number(row.reading_font_size),
    readingLineHeight: row.reading_line_height,
    readingLineSpacingSp: Number(row.reading_line_spacing_sp),
    readingWidth: row.reading_width,
    librarySort: row.library_sort,
    libraryViewMode: row.library_view_mode,
    lastReadBookId: row.last_read_book_id,
    lastReadChapterId: row.last_read_chapter_id,
    lastEditedBookId: row.last_edited_book_id,
    lastEditedChapterId: row.last_edited_chapter_id,
    updatedAt: Number(row.updated_at),
    serverUpdatedAt: Number(row.server_updated_at),
  };
}

function mapBookRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    subtitle: row.subtitle,
    description: row.description,
    genre: row.genre,
    bookType: row.book_type,
    coverTemplate: row.cover_template,
    coverColorHex: row.cover_color_hex,
    coverImageUri: row.cover_image_uri,
    authorName: row.author_name,
    status: row.status,
    lastReadChapterId: row.last_read_chapter_id,
    lastReadProgress: Number(row.last_read_progress),
    lastEditedChapterId: row.last_edited_chapter_id,
    isLocked: Boolean(row.is_locked),
    isDeleted: Boolean(row.is_deleted),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
    version: Number(row.version),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    serverUpdatedAt: Number(row.server_updated_at),
  };
}

function mapChapterRow(row) {
  return {
    id: row.id,
    bookId: row.book_id,
    userId: row.user_id,
    title: row.title,
    chapterNumber: Number(row.chapter_number),
    contentJson: row.content_json,
    wordCount: Number(row.word_count),
    characterCount: Number(row.character_count),
    isRead: Boolean(row.is_read),
    isDeleted: Boolean(row.is_deleted),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
    version: Number(row.version),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    serverUpdatedAt: Number(row.server_updated_at),
  };
}

function mapEntryRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    contentJson: row.content_json,
    entryType: row.entry_type,
    sortOrder: Number(row.sort_order),
    wordCount: Number(row.word_count),
    isDeleted: Boolean(row.is_deleted),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
    version: Number(row.version),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    serverUpdatedAt: Number(row.server_updated_at),
  };
}

function mapImageAssetRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    bookId: row.book_id,
    chapterId: row.chapter_id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSizeBytes: Number(row.file_size_bytes),
    storageKey: row.storage_key,
    remoteUrl: row.remote_url,
    isDeleted: Boolean(row.is_deleted),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
    version: Number(row.version),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    serverUpdatedAt: Number(row.server_updated_at),
  };
}

function mapBookmarkRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    bookId: row.book_id,
    chapterId: row.chapter_id,
    bookTitle: row.book_title,
    chapterTitle: row.chapter_title,
    positionPercent: Number(row.position_percent),
    excerpt: row.excerpt,
    note: row.note,
    isDeleted: Boolean(row.is_deleted),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
    version: Number(row.version),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    serverUpdatedAt: Number(row.server_updated_at),
  };
}

module.exports = {
  mapUserRow,
  mapPreferencesRow,
  mapBookRow,
  mapChapterRow,
  mapEntryRow,
  mapImageAssetRow,
  mapBookmarkRow,
};
