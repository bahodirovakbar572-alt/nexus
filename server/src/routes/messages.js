import { Router } from 'express';
import { getDb, withTransaction } from '../db/database.js';
import { requireAuth, requireMembership } from '../middleware/auth.js';
import { addSecondsIso, newId, nowIso } from '../services/crypto.js';
import { hasPermission, isBlockedBetween, serializeMessage } from '../services/serializers.js';
import {
  emitChatUpdatedToMembers,
  emitToChat,
  emitToUser,
  getOnlineUserIds,
} from '../services/realtime.js';

const router = Router();
router.use(requireAuth);

// Global message search across all accessible non-encrypted chats
router.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ results: [] });
  const db = getDb();
  const onlineSet = getOnlineUserIds();
  const rows = db
    .prepare(`
      SELECT m.*, c.title as chat_title, c.type as chat_type
      FROM messages m
      JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = ?
      JOIN chats c ON c.id = m.chat_id
      LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
      WHERE mh.message_id IS NULL
        AND m.is_deleted = 0
        AND m.is_encrypted = 0
        AND m.status = 'sent'
        AND LOWER(m.text) LIKE ?
      ORDER BY m.created_at DESC
      LIMIT 40
    `)
    .all(req.userId, req.userId, `%${q.toLowerCase()}%`);

  return res.json({
    results: rows.map((r) => ({
      ...serializeMessage(r, req.userId, { onlineUsers: onlineSet }),
      chatTitle: r.chat_type === 'saved' ? 'Saved Messages' : r.chat_title || 'Direct Message',
      chatType: r.chat_type,
    })),
  });
});

// List messages in a chat (supports pagination, topic filter, search, scheduled queue)
router.get('/chat/:chatId', requireMembership, (req, res) => {
  const db = getDb();
  const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 60));
  const before = req.query.before ? String(req.query.before) : null;
  const topicId = req.query.topicId ? String(req.query.topicId) : null;
  const search = req.query.q ? String(req.query.q).trim().toLowerCase() : null;
  const scheduled = req.query.scheduled === '1';
  const onlineSet = getOnlineUserIds();

  if (scheduled) {
    const rows = db
      .prepare(`
        SELECT * FROM messages
        WHERE chat_id = ? AND status = 'scheduled' AND is_deleted = 0
        ORDER BY scheduled_at ASC
      `)
      .all(req.chat.id);
    return res.json({
      messages: rows.map((m) => serializeMessage(m, req.userId, { onlineUsers: onlineSet })),
      hasMore: false,
    });
  }

  let sql = `
    SELECT m.* FROM messages m
    LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
    WHERE m.chat_id = ? AND mh.message_id IS NULL AND m.status = 'sent'
  `;
  const params = [req.userId, req.chat.id];

  if (topicId) {
    sql += ' AND m.topic_id = ?';
    params.push(topicId);
  }
  if (before) {
    sql += ' AND m.created_at < ?';
    params.push(before);
  }
  if (search) {
    sql += ' AND m.is_deleted = 0 AND m.is_encrypted = 0 AND LOWER(m.text) LIKE ?';
    params.push(`%${search}%`);
  }

  sql += ' ORDER BY m.created_at DESC LIMIT ?';
  params.push(limit + 1);

  const rows = db.prepare(sql).all(...params);
  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;
  slice.reverse();

  return res.json({
    messages: slice.map((m) => serializeMessage(m, req.userId, { onlineUsers: onlineSet })),
    hasMore,
  });
});

// Send message
router.post('/chat/:chatId', requireMembership, (req, res) => {
  const db = getDb();
  if (req.chat.type === 'channel' && !hasPermission(req.membership, 'can_post')) {
    return res.status(403).json({ error: 'Only channel admins can post messages' });
  }

  if (req.chat.type === 'dm' || req.chat.type === 'secret') {
    const other = db
      .prepare('SELECT user_id FROM chat_members WHERE chat_id = ? AND user_id != ? LIMIT 1')
      .get(req.chat.id, req.userId);
    if (other) {
      const blk = isBlockedBetween(req.userId, other.user_id);
      if (blk.blockedByMe) return res.status(403).json({ error: 'Unblock this user to send messages' });
      if (blk.blockedMe) return res.status(403).json({ error: 'You cannot message this user' });
    }
  }

  // Slow mode enforcement (skip owner/admin)
  if (
    req.chat.slow_mode_seconds > 0 &&
    req.membership.role !== 'owner' &&
    req.membership.role !== 'admin'
  ) {
    const last = db
      .prepare("SELECT created_at FROM messages WHERE chat_id = ? AND sender_id = ? AND status = 'sent' ORDER BY created_at DESC LIMIT 1")
      .get(req.chat.id, req.userId);
    if (last) {
      const elapsed = (Date.now() - new Date(last.created_at).getTime()) / 1000;
      if (elapsed < req.chat.slow_mode_seconds) {
        const wait = Math.ceil(req.chat.slow_mode_seconds - elapsed);
        return res.status(429).json({ error: `Slow mode active. Wait ${wait}s before sending.` });
      }
    }
  }

  const {
    type = 'text',
    text = '',
    topicId = null,
    replyToId = null,
    attachments = [],
    isEncrypted = false,
    encryptedPayload = null,
    scheduledAt = null,
    expiresInSeconds = null,
  } = req.body || {};

  const allowedTypes = new Set([
    'text',
    'image',
    'video',
    'audio',
    'voice',
    'video_note',
    'file',
    'sticker',
    'gif',
  ]);
  const msgType = allowedTypes.has(type) ? type : 'text';

  const forceEncrypted = Boolean(req.chat.is_encrypted) || Boolean(isEncrypted);
  if (!forceEncrypted && !String(text || '').trim() && (!Array.isArray(attachments) || attachments.length === 0)) {
    return res.status(400).json({ error: 'Message content or attachment is required' });
  }
  if (forceEncrypted && !encryptedPayload) {
    return res.status(400).json({ error: 'Encrypted payload required for E2EE chat' });
  }

  const now = nowIso();
  const isScheduled = Boolean(scheduledAt && new Date(scheduledAt).getTime() > Date.now() + 2000);
  const ttlSeconds =
    Number(expiresInSeconds) > 0
      ? Number(expiresInSeconds)
      : Number(req.chat.auto_delete_seconds) > 0
      ? Number(req.chat.auto_delete_seconds)
      : null;
  const expiresAt = ttlSeconds && !isScheduled ? addSecondsIso(ttlSeconds) : null;

  const id = newId('msg');
  const cleanText = forceEncrypted ? '' : String(text || '').slice(0, 8000);

  withTransaction(() => {
    db.prepare(`
      INSERT INTO messages (
        id, chat_id, sender_id, topic_id, reply_to_id, type, text, is_encrypted,
        encrypted_payload_json, attachments_json, views_count, scheduled_at, expires_at, status, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `).run(
      id,
      req.chat.id,
      req.userId,
      topicId || null,
      replyToId || null,
      msgType,
      cleanText,
      forceEncrypted ? 1 : 0,
      encryptedPayload ? JSON.stringify(encryptedPayload) : null,
      JSON.stringify(Array.isArray(attachments) ? attachments : []),
      isScheduled ? new Date(scheduledAt).toISOString() : null,
      expiresAt,
      isScheduled ? 'scheduled' : 'sent',
      now
    );

    // Link attachments to message & chat
    if (Array.isArray(attachments)) {
      const attStmt = db.prepare('UPDATE attachments SET message_id = ?, chat_id = ? WHERE id = ? AND owner_id = ?');
      for (const a of attachments) {
        if (a?.id) attStmt.run(id, req.chat.id, a.id, req.userId);
      }
    }

    // Clear sender draft
    db.prepare('UPDATE chat_members SET draft_text = ?, draft_reply_to_id = NULL, draft_updated_at = NULL WHERE chat_id = ? AND user_id = ?')
      .run('', req.chat.id, req.userId);

    if (!isScheduled) {
      db.prepare('UPDATE chats SET last_message_id = ?, last_message_at = ?, updated_at = ? WHERE id = ?')
        .run(id, now, now, req.chat.id);
      db.prepare('UPDATE chat_members SET unread_count = unread_count + 1 WHERE chat_id = ? AND user_id != ?')
        .run(req.chat.id, req.userId);
    }
  });

  const createdRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  const onlineSet = getOnlineUserIds();

  if (isScheduled) {
    const serialized = serializeMessage(createdRow, req.userId, { onlineUsers: onlineSet });
    emitToChat(req.chat.id, 'message:scheduled_created', serialized);
    return res.status(201).json({ message: serialized });
  }

  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(req.chat.id);
  for (const m of members) {
    emitToUser(m.user_id, 'message:new', serializeMessage(createdRow, m.user_id, { onlineUsers: onlineSet }));
  }
  emitChatUpdatedToMembers(req.chat.id);

  return res.status(201).json({ message: serializeMessage(createdRow, req.userId, { onlineUsers: onlineSet }) });
});

// Edit message
router.patch('/:messageId', (req, res) => {
  const db = getDb();
  const msg = db.prepare('SELECT * FROM messages WHERE id = ? AND is_deleted = 0').get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });

  const member = db
    .prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(msg.chat_id, req.userId);
  if (!member) return res.status(403).json({ error: 'Forbidden' });

  const isAuthor = msg.sender_id === req.userId;
  if (!isAuthor && !hasPermission(member, 'can_edit_messages')) {
    return res.status(403).json({ error: 'Cannot edit this message' });
  }

  const now = nowIso();
  if (msg.is_encrypted) {
    if (!req.body?.encryptedPayload) return res.status(400).json({ error: 'Encrypted payload required' });
    db.prepare('UPDATE messages SET encrypted_payload_json = ?, is_edited = 1, edited_at = ? WHERE id = ?')
      .run(JSON.stringify(req.body.encryptedPayload), now, msg.id);
  } else {
    const newText = String(req.body?.text || '').slice(0, 8000);
    if (!newText.trim()) return res.status(400).json({ error: 'Message text cannot be empty' });
    db.prepare('UPDATE messages SET text = ?, is_edited = 1, edited_at = ? WHERE id = ?')
      .run(newText, now, msg.id);
  }

  const updated = db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id);
  const onlineSet = getOnlineUserIds();
  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(msg.chat_id);
  for (const m of members) {
    emitToUser(m.user_id, 'message:updated', serializeMessage(updated, m.user_id, { onlineUsers: onlineSet }));
  }
  emitChatUpdatedToMembers(msg.chat_id);
  return res.json({ message: serializeMessage(updated, req.userId, { onlineUsers: onlineSet }) });
});

// Delete message (for me or for everyone)
router.delete('/:messageId', (req, res) => {
  const forEveryone = req.query.forEveryone !== 'false' && req.body?.forEveryone !== false;
  const db = getDb();
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });

  const member = db
    .prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(msg.chat_id, req.userId);
  if (!member) return res.status(403).json({ error: 'Forbidden' });

  if (!forEveryone) {
    db.prepare('INSERT OR IGNORE INTO message_hidden (message_id, user_id, hidden_at) VALUES (?, ?, ?)')
      .run(msg.id, req.userId, nowIso());
    emitToUser(req.userId, 'message:deleted', { chatId: msg.chat_id, messageId: msg.id, forEveryone: false });
    return res.json({ deleted: true, forEveryone: false });
  }

  const isAuthor = msg.sender_id === req.userId;
  if (!isAuthor && !hasPermission(member, 'can_delete_messages')) {
    return res.status(403).json({ error: 'Cannot delete this message for everyone' });
  }

  db.prepare(`
    UPDATE messages
    SET is_deleted = 1, deleted_for_everyone = 1, text = '', encrypted_payload_json = NULL, attachments_json = '[]', is_pinned = 0
    WHERE id = ?
  `).run(msg.id);

  emitToChat(msg.chat_id, 'message:deleted', { chatId: msg.chat_id, messageId: msg.id, forEveryone: true });
  emitChatUpdatedToMembers(msg.chat_id);
  return res.json({ deleted: true, forEveryone: true });
});

// Bulk delete
router.post('/bulk-delete', (req, res) => {
  const { messageIds = [], forEveryone = true } = req.body || {};
  if (!Array.isArray(messageIds) || messageIds.length === 0) {
    return res.status(400).json({ error: 'messageIds required' });
  }
  const db = getDb();
  const affectedChats = new Set();

  for (const id of messageIds) {
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
    if (!msg) continue;
    const member = db.prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?').get(msg.chat_id, req.userId);
    if (!member) continue;

    if (!forEveryone || (msg.sender_id !== req.userId && !hasPermission(member, 'can_delete_messages'))) {
      db.prepare('INSERT OR IGNORE INTO message_hidden (message_id, user_id, hidden_at) VALUES (?, ?, ?)')
        .run(msg.id, req.userId, nowIso());
      emitToUser(req.userId, 'message:deleted', { chatId: msg.chat_id, messageId: msg.id, forEveryone: false });
    } else {
      db.prepare(`
        UPDATE messages
        SET is_deleted = 1, deleted_for_everyone = 1, text = '', encrypted_payload_json = NULL, attachments_json = '[]', is_pinned = 0
        WHERE id = ?
      `).run(msg.id);
      emitToChat(msg.chat_id, 'message:deleted', { chatId: msg.chat_id, messageId: msg.id, forEveryone: true });
    }
    affectedChats.add(msg.chat_id);
  }
  for (const cid of affectedChats) emitChatUpdatedToMembers(cid);
  return res.json({ deletedCount: messageIds.length });
});

// Forward message(s) to target chat(s)
router.post('/forward', (req, res) => {
  const { messageIds = [], targetChatIds = [] } = req.body || {};
  if (!Array.isArray(messageIds) || !Array.isArray(targetChatIds) || messageIds.length === 0 || targetChatIds.length === 0) {
    return res.status(400).json({ error: 'messageIds and targetChatIds are required' });
  }
  const db = getDb();
  const now = nowIso();
  const onlineSet = getOnlineUserIds();
  let forwardedCount = 0;

  for (const targetChatId of targetChatIds) {
    const targetChat = db.prepare('SELECT * FROM chats WHERE id = ?').get(targetChatId);
    const targetMem = db.prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?').get(targetChatId, req.userId);
    if (!targetChat || !targetMem) continue;
    if (targetChat.type === 'channel' && !hasPermission(targetMem, 'can_post')) continue;

    for (const msgId of messageIds) {
      const src = db.prepare('SELECT * FROM messages WHERE id = ? AND is_deleted = 0').get(msgId);
      if (!src) continue;
      const srcMem = db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(src.chat_id, req.userId);
      if (!srcMem) continue;
      if (src.is_encrypted) continue; // E2EE messages cannot be server-forwarded plaintext

      const srcSender = src.sender_id
        ? db.prepare('SELECT id, display_name, username, forward_privacy FROM users WHERE id = ?').get(src.sender_id)
        : null;
      const srcChat = db.prepare('SELECT id, title, type FROM chats WHERE id = ?').get(src.chat_id);
      const forwardedFrom = {
        senderName: srcSender?.display_name || 'Member',
        senderUsername: srcSender?.forward_privacy === 'nobody' ? null : srcSender?.username || null,
        chatTitle: srcChat?.type === 'channel' ? srcChat.title : null,
        originalDate: src.created_at,
      };

      const newMsgId = newId('msg');
      db.prepare(`
        INSERT INTO messages (id, chat_id, sender_id, forwarded_from_json, type, text, attachments_json, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?)
      `).run(newMsgId, targetChatId, req.userId, JSON.stringify(forwardedFrom), src.type, src.text, src.attachments_json, now);

      db.prepare('UPDATE chats SET last_message_id = ?, last_message_at = ?, updated_at = ? WHERE id = ?')
        .run(newMsgId, now, now, targetChatId);
      db.prepare('UPDATE chat_members SET unread_count = unread_count + 1 WHERE chat_id = ? AND user_id != ?')
        .run(targetChatId, req.userId);

      const newRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(newMsgId);
      const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(targetChatId);
      for (const m of members) {
        emitToUser(m.user_id, 'message:new', serializeMessage(newRow, m.user_id, { onlineUsers: onlineSet }));
      }
      forwardedCount += 1;
    }
    emitChatUpdatedToMembers(targetChatId);
  }

  return res.json({ forwardedCount });
});

// Save message to Saved Messages
router.post('/:messageId/save', (req, res) => {
  const db = getDb();
  const src = db.prepare('SELECT * FROM messages WHERE id = ? AND is_deleted = 0').get(req.params.messageId);
  if (!src) return res.status(404).json({ error: 'Message not found' });
  const srcMem = db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(src.chat_id, req.userId);
  if (!srcMem) return res.status(403).json({ error: 'Forbidden' });

  const savedChat = db
    .prepare("SELECT c.id FROM chats c JOIN chat_members cm ON cm.chat_id = c.id WHERE c.type = 'saved' AND cm.user_id = ? LIMIT 1")
    .get(req.userId);
  if (!savedChat) return res.status(404).json({ error: 'Saved Messages chat not found' });

  const now = nowIso();
  const srcSender = src.sender_id
    ? db.prepare('SELECT display_name, username FROM users WHERE id = ?').get(src.sender_id)
    : null;
  const newMsgId = newId('msg');
  const forwardedFrom = {
    senderName: srcSender?.display_name || 'Saved note',
    senderUsername: srcSender?.username || null,
    originalDate: src.created_at,
  };

  db.prepare(`
    INSERT INTO messages (id, chat_id, sender_id, forwarded_from_json, type, text, attachments_json, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?)
  `).run(
    newMsgId,
    savedChat.id,
    req.userId,
    JSON.stringify(forwardedFrom),
    src.type,
    src.is_encrypted ? '🔒 Saved encrypted message reference' : src.text,
    src.is_encrypted ? '[]' : src.attachments_json,
    now
  );
  db.prepare('UPDATE chats SET last_message_id = ?, last_message_at = ?, updated_at = ? WHERE id = ?')
    .run(newMsgId, now, now, savedChat.id);

  const newRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(newMsgId);
  emitToUser(req.userId, 'message:new', serializeMessage(newRow, req.userId, { onlineUsers: getOnlineUserIds() }));
  emitChatUpdatedToMembers(savedChat.id);
  return res.json({ saved: true, savedChatId: savedChat.id });
});

// Pin / unpin message
router.post('/:messageId/pin', (req, res) => {
  const db = getDb();
  const msg = db.prepare('SELECT * FROM messages WHERE id = ? AND is_deleted = 0').get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  const chat = db.prepare('SELECT type FROM chats WHERE id = ?').get(msg.chat_id);
  const member = db.prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?').get(msg.chat_id, req.userId);
  if (!member) return res.status(403).json({ error: 'Forbidden' });
  if (chat.type !== 'dm' && chat.type !== 'secret' && chat.type !== 'saved' && !hasPermission(member, 'can_pin_messages')) {
    return res.status(403).json({ error: 'Permission denied to pin messages' });
  }

  const nextPin = msg.is_pinned ? 0 : 1;
  db.prepare('UPDATE messages SET is_pinned = ?, pinned_at = ? WHERE id = ?')
    .run(nextPin, nextPin ? nowIso() : null, msg.id);

  const updated = db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id);
  emitToChat(msg.chat_id, 'message:pinned', {
    chatId: msg.chat_id,
    messageId: msg.id,
    isPinned: Boolean(nextPin),
  });
  emitChatUpdatedToMembers(msg.chat_id);
  return res.json({ isPinned: Boolean(nextPin), message: serializeMessage(updated, req.userId) });
});

// Toggle reaction
router.post('/:messageId/reactions', (req, res) => {
  const emoji = String(req.body?.emoji || '').trim();
  if (!emoji || emoji.length > 16) return res.status(400).json({ error: 'Valid emoji required' });
  const db = getDb();
  const msg = db.prepare('SELECT * FROM messages WHERE id = ? AND is_deleted = 0').get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  const member = db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(msg.chat_id, req.userId);
  if (!member) return res.status(403).json({ error: 'Forbidden' });

  const existing = db
    .prepare('SELECT 1 FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
    .get(msg.id, req.userId, emoji);

  if (existing) {
    db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
      .run(msg.id, req.userId, emoji);
  } else {
    db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)')
      .run(msg.id, req.userId, emoji, nowIso());
  }

  const updated = db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id);
  const onlineSet = getOnlineUserIds();
  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(msg.chat_id);
  for (const m of members) {
    emitToUser(m.user_id, 'message:reactions', {
      chatId: msg.chat_id,
      messageId: msg.id,
      reactions: serializeMessage(updated, m.user_id, { onlineUsers: onlineSet }).reactions,
    });
  }
  return res.json({ reactions: serializeMessage(updated, req.userId, { onlineUsers: onlineSet }).reactions });
});

// Mark chat messages read & send read receipts
router.post('/chat/:chatId/read', requireMembership, (req, res) => {
  const db = getDb();
  const lastId = req.body?.lastMessageId || req.chat.last_message_id;
  db.prepare('UPDATE chat_members SET unread_count = 0, last_read_message_id = ? WHERE chat_id = ? AND user_id = ?')
    .run(lastId || null, req.chat.id, req.userId);

  const unreadMsgs = db
    .prepare("SELECT id, sender_id FROM messages WHERE chat_id = ? AND sender_id != ? AND status = 'sent' AND is_deleted = 0 ORDER BY created_at DESC LIMIT 80")
    .all(req.chat.id, req.userId);

  const now = nowIso();
  const readStmt = db.prepare('INSERT OR IGNORE INTO message_reads (message_id, user_id, read_at) VALUES (?, ?, ?)');
  const viewStmt = db.prepare('INSERT OR IGNORE INTO channel_views (message_id, user_id, viewed_at) VALUES (?, ?, ?)');

  const newlyReadIds = [];
  for (const m of unreadMsgs) {
    const r = readStmt.run(m.id, req.userId, now);
    if (r.changes > 0) newlyReadIds.push(m.id);
    if (req.chat.type === 'channel') {
      const v = viewStmt.run(m.id, req.userId, now);
      if (v.changes > 0) {
        db.prepare('UPDATE messages SET views_count = (SELECT COUNT(*) FROM channel_views WHERE message_id = ?) WHERE id = ?')
          .run(m.id, m.id);
      }
    }
  }

  if (newlyReadIds.length > 0) {
    emitToChat(req.chat.id, 'messages:read', {
      chatId: req.chat.id,
      readerId: req.userId,
      messageIds: newlyReadIds,
    });
  }
  emitToUser(req.userId, 'chat:read_ack', { chatId: req.chat.id });
  return res.json({ markedCount: newlyReadIds.length });
});

export default router;
