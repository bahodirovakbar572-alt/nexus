import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { newId, nowIso } from '../services/crypto.js';
import {
  parseJson,
  serializePublicUser,
  serializeSelfUser,
  serializeSettings,
} from '../services/serializers.js';
import {
  disconnectSession,
  emitToUser,
  getOnlineUserIds,
} from '../services/realtime.js';

const router = Router();
router.use(requireAuth);

// --- Profile & Privacy ---
router.patch('/profile', (req, res) => {
  const schema = z.object({
    displayName: z.string().min(1).max(64).optional(),
    username: z
      .string()
      .min(3)
      .max(32)
      .regex(/^[a-zA-Z0-9_]+$/)
      .optional(),
    bio: z.string().max(300).optional(),
    avatarUrl: z.string().max(500).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile fields' });
  }

  const db = getDb();
  const updates = [];
  const params = [];

  if (parsed.data.displayName !== undefined) {
    updates.push('display_name = ?');
    params.push(parsed.data.displayName.trim());
  }
  if (parsed.data.username !== undefined) {
    const uname = parsed.data.username.trim().toLowerCase();
    const taken = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(uname, req.userId);
    if (taken) return res.status(409).json({ error: 'Username is already taken' });
    updates.push('username = ?');
    params.push(uname);
  }
  if (parsed.data.bio !== undefined) {
    updates.push('bio = ?');
    params.push(parsed.data.bio);
  }
  if (parsed.data.avatarUrl !== undefined) {
    updates.push('avatar_url = ?');
    params.push(parsed.data.avatarUrl);
  }

  if (updates.length > 0) {
    params.push(req.userId);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
  return res.json({ user: serializeSelfUser(user) });
});

router.get('/check-username', (req, res) => {
  const username = String(req.query.username || '').trim().toLowerCase();
  if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) {
    return res.json({ available: false, reason: 'Use 3-32 letters, numbers, or underscores' });
  }
  const db = getDb();
  const taken = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(username, req.userId);
  return res.json({ available: !taken, reason: taken ? 'Already taken' : null });
});

router.patch('/privacy', (req, res) => {
  const prefEnum = z.enum(['everyone', 'contacts', 'nobody']);
  const schema = z.object({
    onlineStatus: prefEnum.optional(),
    profilePhoto: prefEnum.optional(),
    bio: prefEnum.optional(),
    invites: prefEnum.optional(),
    forwardLinks: prefEnum.optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid privacy setting' });

  const map = {
    onlineStatus: 'online_status_pref',
    profilePhoto: 'profile_photo_privacy',
    bio: 'bio_privacy',
    invites: 'invite_privacy',
    forwardLinks: 'forward_privacy',
  };
  const updates = [];
  const params = [];
  for (const [key, col] of Object.entries(map)) {
    if (parsed.data[key] !== undefined) {
      updates.push(`${col} = ?`);
      params.push(parsed.data[key]);
    }
  }
  const db = getDb();
  if (updates.length > 0) {
    params.push(req.userId);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
  return res.json({ user: serializeSelfUser(user) });
});

// --- Persistent User Settings (All 12 Sections) ---
router.get('/settings', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(req.userId);
  return res.json({ settings: serializeSettings(row) });
});

router.patch('/settings', (req, res) => {
  const allowedMap = {
    theme: 'theme',
    accentColor: 'accent_color',
    fontSize: 'font_size',
    bubbleRadius: 'bubble_radius',
    glassIntensity: 'glass_intensity',
    wallpaper: 'wallpaper',
    language: 'language',
    notificationsEnabled: 'notifications_enabled',
    soundEnabled: 'sound_enabled',
    previewEnabled: 'preview_enabled',
    groupNotifications: 'group_notifications',
    channelNotifications: 'channel_notifications',
    loginNotifications: 'login_notifications',
    autoDownloadPhotos: 'auto_download_photos',
    autoDownloadVideos: 'auto_download_videos',
    autoDownloadFiles: 'auto_download_files',
    autoDownloadVoice: 'auto_download_voice',
    dataSaver: 'data_saver',
    mediaCacheLimitMb: 'media_cache_limit_mb',
    enterToSend: 'enter_to_send',
    spellcheck: 'spellcheck',
    showTimestamps: 'show_timestamps',
    compactMode: 'compact_mode',
    backupEnabled: 'backup_enabled',
    lastBackupAt: 'last_backup_at',
  };

  const boolCols = new Set([
    'notifications_enabled',
    'sound_enabled',
    'preview_enabled',
    'group_notifications',
    'channel_notifications',
    'login_notifications',
    'auto_download_photos',
    'auto_download_videos',
    'auto_download_files',
    'auto_download_voice',
    'data_saver',
    'enter_to_send',
    'spellcheck',
    'show_timestamps',
    'compact_mode',
    'backup_enabled',
  ]);

  const updates = [];
  const params = [];
  for (const [k, v] of Object.entries(req.body || {})) {
    const col = allowedMap[k];
    if (!col) continue;
    updates.push(`${col} = ?`);
    if (boolCols.has(col)) params.push(v ? 1 : 0);
    else params.push(v);
  }

  const db = getDb();
  if (updates.length > 0) {
    updates.push('updated_at = ?');
    params.push(nowIso(), req.userId);
    db.prepare(`UPDATE user_settings SET ${updates.join(', ')} WHERE user_id = ?`).run(...params);
  }
  const row = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(req.userId);
  const serialized = serializeSettings(row);
  emitToUser(req.userId, 'settings:updated', serialized);
  return res.json({ settings: serialized });
});

// --- Active Sessions ---
router.get('/sessions', (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT s.*, dk.key_fingerprint, dk.device_label
      FROM sessions s
      LEFT JOIN device_keys dk ON dk.session_id = s.id
      WHERE s.user_id = ? AND s.revoked_at IS NULL
      ORDER BY s.last_active_at DESC
    `)
    .all(req.userId);

  return res.json({
    sessions: rows.map((r) => ({
      id: r.id,
      deviceName: r.device_name,
      deviceType: r.device_type,
      browser: r.browser,
      os: r.os,
      ipAddress: r.ip_address,
      locationLabel: r.location_label,
      pushEnabled: Boolean(r.push_enabled),
      isCurrent: r.id === req.sessionId,
      keyFingerprint: r.key_fingerprint || null,
      createdAt: r.created_at,
      lastActiveAt: r.last_active_at,
    })),
  });
});

router.delete('/sessions/:sessionId', (req, res) => {
  const targetId = req.params.sessionId;
  const db = getDb();
  const row = db.prepare('SELECT id FROM sessions WHERE id = ? AND user_id = ? AND revoked_at IS NULL').get(targetId, req.userId);
  if (!row) return res.status(404).json({ error: 'Session not found' });

  db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(nowIso(), targetId);
  disconnectSession(targetId, 'Terminated from Active Sessions');
  return res.json({ terminated: true, sessionId: targetId });
});

router.post('/sessions/terminate-others', (req, res) => {
  const db = getDb();
  const others = db
    .prepare('SELECT id FROM sessions WHERE user_id = ? AND id != ? AND revoked_at IS NULL')
    .all(req.userId, req.sessionId);
  const now = nowIso();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL').run(
    now,
    req.userId,
    req.sessionId
  );
  for (const s of others) disconnectSession(s.id, 'Terminated all other sessions');
  return res.json({ terminatedCount: others.length });
});

// --- E2EE Device Keys ---
router.post('/device-keys', (req, res) => {
  const { identityKeyPub, signingKeyPub, fingerprint, deviceLabel } = req.body || {};
  if (!identityKeyPub || !signingKeyPub || !fingerprint) {
    return res.status(400).json({ error: 'identityKeyPub, signingKeyPub, and fingerprint are required' });
  }
  const db = getDb();
  const now = nowIso();
  const existing = db.prepare('SELECT id FROM device_keys WHERE session_id = ?').get(req.sessionId);
  if (existing) {
    db.prepare(`
      UPDATE device_keys
      SET identity_key_pub = ?, signing_key_pub = ?, key_fingerprint = ?, device_label = ?, updated_at = ?
      WHERE session_id = ?
    `).run(
      JSON.stringify(identityKeyPub),
      JSON.stringify(signingKeyPub),
      String(fingerprint),
      String(deviceLabel || 'Web Device').slice(0, 80),
      now,
      req.sessionId
    );
  } else {
    db.prepare(`
      INSERT INTO device_keys (id, user_id, session_id, device_label, identity_key_pub, signing_key_pub, key_fingerprint, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      newId('dvk'),
      req.userId,
      req.sessionId,
      String(deviceLabel || 'Web Device').slice(0, 80),
      JSON.stringify(identityKeyPub),
      JSON.stringify(signingKeyPub),
      String(fingerprint),
      now,
      now
    );
  }
  return res.json({ registered: true, fingerprint });
});

router.get('/device-keys', (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT dk.id, dk.session_id, dk.device_label, dk.key_fingerprint, dk.created_at, dk.updated_at,
             s.device_name, s.browser, s.os, s.last_active_at, s.revoked_at
      FROM device_keys dk
      JOIN sessions s ON s.id = dk.session_id
      WHERE dk.user_id = ? AND s.revoked_at IS NULL
      ORDER BY s.last_active_at DESC
    `)
    .all(req.userId);
  return res.json({
    devices: rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      isCurrent: r.session_id === req.sessionId,
      deviceLabel: r.device_label || r.device_name,
      browser: r.browser,
      os: r.os,
      fingerprint: r.key_fingerprint,
      lastActiveAt: r.last_active_at,
      createdAt: r.created_at,
    })),
  });
});

// --- Contacts ---
router.get('/contacts', (req, res) => {
  const db = getDb();
  const onlineSet = getOnlineUserIds();
  const rows = db
    .prepare(`
      SELECT u.*, c.alias, c.is_favorite, c.created_at as added_at
      FROM contacts c
      JOIN users u ON u.id = c.contact_user_id
      WHERE c.user_id = ? AND u.is_deleted = 0
      ORDER BY c.is_favorite DESC, u.display_name ASC
    `)
    .all(req.userId);
  return res.json({
    contacts: rows.map((r) => ({
      ...serializePublicUser(r, req.userId, onlineSet),
      alias: r.alias || '',
      isFavorite: Boolean(r.is_favorite),
      addedAt: r.added_at,
    })),
  });
});

router.post('/contacts', (req, res) => {
  const { userId, alias = '', isFavorite = false } = req.body || {};
  if (!userId || userId === req.userId) return res.status(400).json({ error: 'Valid contact userId required' });
  const db = getDb();
  const target = db.prepare('SELECT id FROM users WHERE id = ? AND is_deleted = 0').get(userId);
  if (!target) return res.status(404).json({ error: 'User not found' });

  db.prepare(`
    INSERT INTO contacts (user_id, contact_user_id, alias, is_favorite, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, contact_user_id) DO UPDATE SET alias = excluded.alias, is_favorite = excluded.is_favorite
  `).run(req.userId, userId, String(alias).slice(0, 64), isFavorite ? 1 : 0, nowIso());
  return res.json({ added: true });
});

router.delete('/contacts/:userId', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM contacts WHERE user_id = ? AND contact_user_id = ?').run(req.userId, req.params.userId);
  return res.json({ removed: true });
});

// --- Blocked Users ---
router.get('/blocks', (req, res) => {
  const db = getDb();
  const onlineSet = getOnlineUserIds();
  const rows = db
    .prepare(`
      SELECT u.*, b.reason, b.created_at as blocked_at
      FROM blocks b
      JOIN users u ON u.id = b.blocked_id
      WHERE b.blocker_id = ?
      ORDER BY b.created_at DESC
    `)
    .all(req.userId);
  return res.json({
    blocked: rows.map((r) => ({
      ...serializePublicUser(r, req.userId, onlineSet),
      reason: r.reason || '',
      blockedAt: r.blocked_at,
    })),
  });
});

router.post('/blocks', (req, res) => {
  const { userId, reason = '' } = req.body || {};
  if (!userId || userId === req.userId) return res.status(400).json({ error: 'Invalid userId' });
  const db = getDb();
  db.prepare(`
    INSERT INTO blocks (blocker_id, blocked_id, reason, created_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(blocker_id, blocked_id) DO UPDATE SET reason = excluded.reason
  `).run(req.userId, userId, String(reason).slice(0, 200), nowIso());
  return res.json({ blocked: true });
});

router.delete('/blocks/:userId', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.userId, req.params.userId);
  return res.json({ unblocked: true });
});

// --- Reports ---
router.post('/reports', (req, res) => {
  const schema = z.object({
    targetType: z.enum(['user', 'chat', 'message', 'support']),
    targetId: z.string().min(1).max(128),
    reason: z.string().min(2).max(100),
    details: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid report payload' });

  const db = getDb();
  const id = newId('rpt');
  db.prepare(`
    INSERT INTO reports (id, reporter_id, target_type, target_id, reason, details, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'open', ?)
  `).run(id, req.userId, parsed.data.targetType, parsed.data.targetId, parsed.data.reason, parsed.data.details || '', nowIso());
  return res.status(201).json({ reportId: id, submitted: true });
});

// --- Notifications ---
router.get('/notifications', (req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 80')
    .all(req.userId);
  return res.json({
    notifications: rows.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      body: r.body,
      data: parseJson(r.data_json, {}),
      isRead: Boolean(r.is_read),
      createdAt: r.created_at,
    })),
    unreadCount: rows.filter((r) => !r.is_read).length,
  });
});

router.post('/notifications/read-all', (req, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.userId);
  return res.json({ success: true });
});

router.delete('/notifications', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM notifications WHERE user_id = ?').run(req.userId);
  return res.json({ cleared: true });
});

// --- Folders ---
router.get('/folders', (req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM folders WHERE user_id = ? ORDER BY sort_order ASC, created_at ASC')
    .all(req.userId);
  return res.json({
    folders: rows.map((r) => {
      const chatIds = db
        .prepare('SELECT chat_id FROM folder_chats WHERE folder_id = ?')
        .all(r.id)
        .map((c) => c.chat_id);
      return {
        id: r.id,
        name: r.name,
        icon: r.icon,
        color: r.color,
        sortOrder: r.sort_order,
        filters: parseJson(r.filters_json, {}),
        chatIds,
      };
    }),
  });
});

router.post('/folders', (req, res) => {
  const { name, icon = 'folder', color = '#22d3ee', filters = {}, chatIds = [] } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Folder name required' });
  const db = getDb();
  const id = newId('fld');
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM folders WHERE user_id = ?').get(req.userId)?.m || 0;
  db.prepare(`
    INSERT INTO folders (id, user_id, name, icon, color, sort_order, filters_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.userId, String(name).trim().slice(0, 32), icon, color, maxOrder + 1, JSON.stringify(filters), nowIso());

  const stmt = db.prepare('INSERT OR IGNORE INTO folder_chats (folder_id, chat_id) VALUES (?, ?)');
  for (const cid of chatIds) stmt.run(id, cid);

  return res.status(201).json({ id, name: String(name).trim(), icon, color, filters, chatIds, sortOrder: maxOrder + 1 });
});

router.patch('/folders/:folderId', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM folders WHERE id = ? AND user_id = ?').get(req.params.folderId, req.userId);
  if (!existing) return res.status(404).json({ error: 'Folder not found' });

  const { name, icon, color, filters, chatIds } = req.body || {};
  db.prepare(`
    UPDATE folders SET name = ?, icon = ?, color = ?, filters_json = ? WHERE id = ?
  `).run(
    name !== undefined ? String(name).trim().slice(0, 32) : existing.name,
    icon !== undefined ? icon : existing.icon,
    color !== undefined ? color : existing.color,
    filters !== undefined ? JSON.stringify(filters) : existing.filters_json,
    existing.id
  );

  if (Array.isArray(chatIds)) {
    db.prepare('DELETE FROM folder_chats WHERE folder_id = ?').run(existing.id);
    const stmt = db.prepare('INSERT OR IGNORE INTO folder_chats (folder_id, chat_id) VALUES (?, ?)');
    for (const cid of chatIds) stmt.run(existing.id, cid);
  }
  return res.json({ updated: true });
});

router.delete('/folders/:folderId', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM folders WHERE id = ? AND user_id = ?').run(req.params.folderId, req.userId);
  return res.json({ deleted: true });
});

router.post('/folders/:folderId/chats/:chatId', (req, res) => {
  const db = getDb();
  const folder = db.prepare('SELECT id FROM folders WHERE id = ? AND user_id = ?').get(req.params.folderId, req.userId);
  if (!folder) return res.status(404).json({ error: 'Folder not found' });
  db.prepare('INSERT OR IGNORE INTO folder_chats (folder_id, chat_id) VALUES (?, ?)').run(folder.id, req.params.chatId);
  return res.json({ added: true });
});

router.delete('/folders/:folderId/chats/:chatId', (req, res) => {
  const db = getDb();
  const folder = db.prepare('SELECT id FROM folders WHERE id = ? AND user_id = ?').get(req.params.folderId, req.userId);
  if (!folder) return res.status(404).json({ error: 'Folder not found' });
  db.prepare('DELETE FROM folder_chats WHERE folder_id = ? AND chat_id = ?').run(folder.id, req.params.chatId);
  return res.json({ removed: true });
});

// --- Storage Usage Stats ---
router.get('/storage', (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        CASE
          WHEN is_encrypted = 1 THEN 'encrypted'
          WHEN mime_type LIKE 'image/%' THEN 'images'
          WHEN mime_type LIKE 'video/%' THEN 'videos'
          WHEN mime_type LIKE 'audio/%' THEN 'audio'
          ELSE 'documents'
        END as category,
        COUNT(*) as count,
        COALESCE(SUM(size_bytes), 0) as bytes
      FROM attachments
      WHERE owner_id = ?
      GROUP BY category
    `)
    .all(req.userId);
  const totalBytes = rows.reduce((acc, r) => acc + Number(r.bytes || 0), 0);
  return res.json({ totalBytes, breakdown: rows });
});

export default router;
