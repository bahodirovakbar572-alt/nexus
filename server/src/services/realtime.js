import { getDb } from '../db/database.js';
import { newId, nowIso } from './crypto.js';
import { serializeChatForUser, serializeMessage } from './serializers.js';

let ioInstance = null;
// Map<userId, Set<socketId>>
const onlineUsers = new Map();
// Map<sessionId, Set<socketId>>
const sessionSockets = new Map();
let schedulerInterval = null;

export function setIO(io) {
  ioInstance = io;
}

export function getIO() {
  return ioInstance;
}

export function getOnlineUserIds() {
  return new Set(onlineUsers.keys());
}

export function isUserOnline(userId) {
  const s = onlineUsers.get(userId);
  return Boolean(s && s.size > 0);
}

export function trackSocketConnect(userId, sessionId, socket) {
  if (!onlineUsers.has(userId)) onlineUsers.set(userId, new Set());
  onlineUsers.get(userId).add(socket.id);

  if (!sessionSockets.has(sessionId)) sessionSockets.set(sessionId, new Set());
  sessionSockets.get(sessionId).add(socket.id);

  socket.join(`user:${userId}`);
  socket.join(`session:${sessionId}`);

  // Join all chat rooms this user belongs to
  const db = getDb();
  const memberships = db
    .prepare('SELECT chat_id FROM chat_members WHERE user_id = ?')
    .all(userId);
  for (const m of memberships) {
    socket.join(`chat:${m.chat_id}`);
  }

  // Broadcast presence update if newly online
  if (onlineUsers.get(userId).size === 1) {
    broadcastPresence(userId, true);
  }
}

export function trackSocketDisconnect(userId, sessionId, socket) {
  const uSet = onlineUsers.get(userId);
  if (uSet) {
    uSet.delete(socket.id);
    if (uSet.size === 0) {
      onlineUsers.delete(userId);
      const db = getDb();
      const now = nowIso();
      db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(now, userId);
      broadcastPresence(userId, false, now);
    }
  }

  const sSet = sessionSockets.get(sessionId);
  if (sSet) {
    sSet.delete(socket.id);
    if (sSet.size === 0) sessionSockets.delete(sessionId);
  }
}

export function disconnectSession(sessionId, reason = 'Session terminated') {
  if (!ioInstance) return;
  ioInstance.to(`session:${sessionId}`).emit('session:revoked', { sessionId, reason });
  const ids = sessionSockets.get(sessionId);
  if (ids) {
    for (const sid of Array.from(ids)) {
      const sock = ioInstance.sockets.sockets.get(sid);
      if (sock) sock.disconnect(true);
    }
    sessionSockets.delete(sessionId);
  }
}

export function joinUserSocketsToChat(userId, chatId) {
  if (!ioInstance) return;
  const ids = onlineUsers.get(userId);
  if (!ids) return;
  for (const sid of ids) {
    const sock = ioInstance.sockets.sockets.get(sid);
    if (sock) sock.join(`chat:${chatId}`);
  }
}

export function leaveUserSocketsFromChat(userId, chatId) {
  if (!ioInstance) return;
  const ids = onlineUsers.get(userId);
  if (!ids) return;
  for (const sid of ids) {
    const sock = ioInstance.sockets.sockets.get(sid);
    if (sock) sock.leave(`chat:${chatId}`);
  }
}

export function emitToChat(chatId, event, payload) {
  if (!ioInstance) return;
  ioInstance.to(`chat:${chatId}`).emit(event, payload);
}

export function emitToUser(userId, event, payload) {
  if (!ioInstance) return;
  ioInstance.to(`user:${userId}`).emit(event, payload);
}

export function emitChatUpdatedToMembers(chatId) {
  if (!ioInstance) return;
  const db = getDb();
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chat) return;
  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId);
  const onlineSet = getOnlineUserIds();
  for (const m of members) {
    const serialized = serializeChatForUser(chat, m.user_id, onlineSet);
    emitToUser(m.user_id, 'chat:updated', serialized);
  }
}

export function broadcastPresence(userId, isOnline, lastSeen = nowIso()) {
  if (!ioInstance) return;
  const db = getDb();
  const user = db
    .prepare('SELECT online_status_pref FROM users WHERE id = ?')
    .get(userId);
  if (!user || user.online_status_pref === 'nobody') return;

  // Notify users who share a chat with this user
  const peers = db
    .prepare(`
      SELECT DISTINCT cm2.user_id
      FROM chat_members cm1
      JOIN chat_members cm2 ON cm1.chat_id = cm2.chat_id
      WHERE cm1.user_id = ? AND cm2.user_id != ?
    `)
    .all(userId, userId);

  for (const p of peers) {
    if (user.online_status_pref === 'contacts') {
      const isContact = db
        .prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_user_id = ?')
        .get(userId, p.user_id);
      if (!isContact) continue;
    }
    emitToUser(p.user_id, 'presence:update', { userId, isOnline, lastSeen });
  }
}

export function createNotification({ userId, type, title, body = '', data = {} }) {
  const db = getDb();
  const id = newId('ntf');
  const createdAt = nowIso();
  db.prepare(`
    INSERT INTO notifications (id, user_id, type, title, body, data_json, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)
  `).run(id, userId, type, title, body, JSON.stringify(data), createdAt);

  const notification = {
    id,
    type,
    title,
    body,
    data,
    isRead: false,
    createdAt,
  };
  emitToUser(userId, 'notification:new', notification);
  return notification;
}

export function startBackgroundScheduler() {
  if (schedulerInterval) return;
  schedulerInterval = setInterval(() => {
    try {
      processScheduledMessages();
      processExpiredMessages();
    } catch (err) {
      console.error('[Scheduler]', err.message);
    }
  }, 4000);
}

export function stopBackgroundScheduler() {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}

function processScheduledMessages() {
  const db = getDb();
  const now = nowIso();
  const due = db
    .prepare("SELECT * FROM messages WHERE status = 'scheduled' AND scheduled_at <= ? AND is_deleted = 0")
    .all(now);

  if (due.length === 0) return;

  const onlineSet = getOnlineUserIds();
  for (const msg of due) {
    db.prepare("UPDATE messages SET status = 'sent', created_at = ? WHERE id = ?").run(now, msg.id);
    db.prepare('UPDATE chats SET last_message_id = ?, last_message_at = ?, updated_at = ? WHERE id = ?')
      .run(msg.id, now, now, msg.chat_id);

    // Increment unread count for all other members
    db.prepare(`
      UPDATE chat_members
      SET unread_count = unread_count + 1
      WHERE chat_id = ? AND user_id != ?
    `).run(msg.chat_id, msg.sender_id || '');

    const updated = db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id);
    const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(msg.chat_id);
    for (const m of members) {
      const serialized = serializeMessage(updated, m.user_id, { onlineUsers: onlineSet });
      emitToUser(m.user_id, 'message:new', serialized);
      emitToUser(m.user_id, 'message:scheduled_sent', { chatId: msg.chat_id, messageId: msg.id });
    }
    emitChatUpdatedToMembers(msg.chat_id);
  }
}

function processExpiredMessages() {
  const db = getDb();
  const now = nowIso();
  const expired = db
    .prepare('SELECT id, chat_id FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ? AND is_deleted = 0')
    .all(now);

  if (expired.length === 0) return;

  for (const msg of expired) {
    db.prepare(`
      UPDATE messages
      SET is_deleted = 1, deleted_for_everyone = 1, text = '', encrypted_payload_json = NULL, attachments_json = '[]', is_pinned = 0
      WHERE id = ?
    `).run(msg.id);
    emitToChat(msg.chat_id, 'message:deleted', {
      chatId: msg.chat_id,
      messageId: msg.id,
      forEveryone: true,
      expired: true,
    });
    emitChatUpdatedToMembers(msg.chat_id);
  }
}
