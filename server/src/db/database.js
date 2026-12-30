import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

let dbInstance = null;

export function getDb() {
  if (dbInstance) return dbInstance;

  const dir = path.dirname(config.dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(config.uploadDir)) {
    fs.mkdirSync(config.uploadDir, { recursive: true });
  }

  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');

  migrate(db);
  dbInstance = db;
  return db;
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      password_hash TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      two_factor_enabled INTEGER NOT NULL DEFAULT 0,
      two_factor_password_hash TEXT,
      two_factor_hint TEXT NOT NULL DEFAULT '',
      online_status_pref TEXT NOT NULL DEFAULT 'everyone',
      profile_photo_privacy TEXT NOT NULL DEFAULT 'everyone',
      bio_privacy TEXT NOT NULL DEFAULT 'everyone',
      invite_privacy TEXT NOT NULL DEFAULT 'everyone',
      forward_privacy TEXT NOT NULL DEFAULT 'everyone',
      last_seen TEXT,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS verification_codes (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL COLLATE NOCASE,
      user_id TEXT,
      purpose TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_verification_email_purpose ON verification_codes(email, purpose);

    CREATE TABLE IF NOT EXISTS pending_registrations (
      email TEXT PRIMARY KEY COLLATE NOCASE,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      device_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      device_name TEXT NOT NULL DEFAULT 'Web Browser',
      device_type TEXT NOT NULL DEFAULT 'web',
      browser TEXT NOT NULL DEFAULT 'Browser',
      os TEXT NOT NULL DEFAULT 'Unknown OS',
      ip_address TEXT NOT NULL DEFAULT '',
      location_label TEXT NOT NULL DEFAULT 'Local Session',
      push_enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_active_at TEXT NOT NULL,
      revoked_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY,
      theme TEXT NOT NULL DEFAULT 'dark',
      accent_color TEXT NOT NULL DEFAULT '#22d3ee',
      font_size INTEGER NOT NULL DEFAULT 14,
      bubble_radius INTEGER NOT NULL DEFAULT 18,
      glass_intensity INTEGER NOT NULL DEFAULT 18,
      wallpaper TEXT NOT NULL DEFAULT 'aurora',
      language TEXT NOT NULL DEFAULT 'en',
      notifications_enabled INTEGER NOT NULL DEFAULT 1,
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      preview_enabled INTEGER NOT NULL DEFAULT 1,
      group_notifications INTEGER NOT NULL DEFAULT 1,
      channel_notifications INTEGER NOT NULL DEFAULT 1,
      login_notifications INTEGER NOT NULL DEFAULT 1,
      auto_download_photos INTEGER NOT NULL DEFAULT 1,
      auto_download_videos INTEGER NOT NULL DEFAULT 1,
      auto_download_files INTEGER NOT NULL DEFAULT 0,
      auto_download_voice INTEGER NOT NULL DEFAULT 1,
      data_saver INTEGER NOT NULL DEFAULT 0,
      media_cache_limit_mb INTEGER NOT NULL DEFAULT 512,
      enter_to_send INTEGER NOT NULL DEFAULT 1,
      spellcheck INTEGER NOT NULL DEFAULT 1,
      show_timestamps INTEGER NOT NULL DEFAULT 1,
      compact_mode INTEGER NOT NULL DEFAULT 0,
      backup_enabled INTEGER NOT NULL DEFAULT 0,
      last_backup_at TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS device_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      session_id TEXT NOT NULL UNIQUE,
      device_label TEXT NOT NULL DEFAULT 'Web Device',
      identity_key_pub TEXT NOT NULL,
      signing_key_pub TEXT NOT NULL,
      key_fingerprint TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_device_keys_user ON device_keys(user_id);

    CREATE TABLE IF NOT EXISTS contacts (
      user_id TEXT NOT NULL,
      contact_user_id TEXT NOT NULL,
      alias TEXT NOT NULL DEFAULT '',
      is_favorite INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, contact_user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (contact_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blocks (
      blocker_id TEXT NOT NULL,
      blocked_id TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id),
      FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'folder',
      color TEXT NOT NULL DEFAULT '#22d3ee',
      sort_order INTEGER NOT NULL DEFAULT 0,
      filters_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_folders_user ON folders(user_id);

    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      username TEXT UNIQUE COLLATE NOCASE,
      description TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      is_public INTEGER NOT NULL DEFAULT 0,
      is_encrypted INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      linked_chat_id TEXT,
      topics_enabled INTEGER NOT NULL DEFAULT 0,
      slow_mode_seconds INTEGER NOT NULL DEFAULT 0,
      auto_delete_seconds INTEGER NOT NULL DEFAULT 0,
      invite_link_code TEXT UNIQUE,
      require_join_approval INTEGER NOT NULL DEFAULT 0,
      subscribers_count INTEGER NOT NULL DEFAULT 0,
      last_message_id TEXT,
      last_message_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (linked_chat_id) REFERENCES chats(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chats_type ON chats(type);
    CREATE INDEX IF NOT EXISTS idx_chats_public ON chats(is_public);
    CREATE INDEX IF NOT EXISTS idx_chats_last_msg ON chats(last_message_at);

    CREATE TABLE IF NOT EXISTS folder_chats (
      folder_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      PRIMARY KEY (folder_id, chat_id),
      FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE CASCADE,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_members (
      chat_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      permissions_json TEXT NOT NULL DEFAULT '{}',
      custom_title TEXT NOT NULL DEFAULT '',
      joined_at TEXT NOT NULL,
      last_read_message_id TEXT,
      last_delivered_message_id TEXT,
      unread_count INTEGER NOT NULL DEFAULT 0,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      pinned_at TEXT,
      is_archived INTEGER NOT NULL DEFAULT 0,
      muted_until TEXT,
      draft_text TEXT NOT NULL DEFAULT '',
      draft_reply_to_id TEXT,
      draft_updated_at TEXT,
      notifications_level TEXT NOT NULL DEFAULT 'all',
      PRIMARY KEY (chat_id, user_id),
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members(user_id);

    CREATE TABLE IF NOT EXISTS topics (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      title TEXT NOT NULL,
      icon_color TEXT NOT NULL DEFAULT '#22d3ee',
      icon_emoji TEXT NOT NULL DEFAULT '💬',
      created_by TEXT,
      is_closed INTEGER NOT NULL DEFAULT 0,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_topics_chat ON topics(chat_id);

    CREATE TABLE IF NOT EXISTS join_requests (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      invite_code TEXT,
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      reviewed_by TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_join_requests_chat ON join_requests(chat_id, status);

    CREATE TABLE IF NOT EXISTS chat_keys (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      encrypted_group_key TEXT NOT NULL,
      key_version INTEGER NOT NULL DEFAULT 1,
      sender_user_id TEXT,
      sender_session_id TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(chat_id, session_id, key_version),
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      sender_id TEXT,
      topic_id TEXT,
      reply_to_id TEXT,
      forwarded_from_json TEXT,
      type TEXT NOT NULL DEFAULT 'text',
      text TEXT NOT NULL DEFAULT '',
      is_encrypted INTEGER NOT NULL DEFAULT 0,
      encrypted_payload_json TEXT,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      pinned_at TEXT,
      is_edited INTEGER NOT NULL DEFAULT 0,
      edited_at TEXT,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_for_everyone INTEGER NOT NULL DEFAULT 0,
      views_count INTEGER NOT NULL DEFAULT 1,
      scheduled_at TEXT,
      expires_at TEXT,
      status TEXT NOT NULL DEFAULT 'sent',
      created_at TEXT NOT NULL,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_status_sched ON messages(status, scheduled_at);
    CREATE INDEX IF NOT EXISTS idx_messages_expires ON messages(expires_at);
    CREATE INDEX IF NOT EXISTS idx_messages_topic ON messages(topic_id);

    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS message_hidden (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      hidden_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS message_reads (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      read_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      owner_id TEXT,
      chat_id TEXT,
      message_id TEXT,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_name TEXT NOT NULL UNIQUE,
      is_encrypted INTEGER NOT NULL DEFAULT 0,
      enc_metadata_json TEXT,
      width INTEGER,
      height INTEGER,
      duration_sec REAL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_attachments_chat ON attachments(chat_id);
    CREATE INDEX IF NOT EXISTS idx_attachments_owner ON attachments(owner_id);

    CREATE TABLE IF NOT EXISTS channel_views (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      viewed_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      data_json TEXT NOT NULL DEFAULT '{}',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
  `);

  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  if (userColumns.some((column) => column.name === 'profile_background_url')) {
    db.exec('ALTER TABLE users DROP COLUMN profile_background_url');
  }
  if (userColumns.some((column) => column.name === 'profile_font_family')) {
    db.exec('ALTER TABLE users DROP COLUMN profile_font_family');
  }

  const chatMemberColumns = db.prepare('PRAGMA table_info(chat_members)').all();
  if (!chatMemberColumns.some((column) => column.name === 'background_url')) {
    db.exec('ALTER TABLE chat_members ADD COLUMN background_url TEXT');
  }
}

export function withTransaction(fn) {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
