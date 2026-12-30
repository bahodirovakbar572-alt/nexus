import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/database.js';
import { requireAuth, requireMembership } from '../middleware/auth.js';
import { generateInviteCode, newId, nowIso } from '../services/crypto.js';
import {
  DEFAULT_ADMIN_PERMISSIONS,
  DEFAULT_MEMBER_PERMISSIONS,
  DEFAULT_OWNER_PERMISSIONS,
  DEFAULT_SUBSCRIBER_PERMISSIONS,
  getPermissionsForMember,
  hasPermission,
  isBlockedBetween,
  parseJson,
  serializeChatForUser,
  serializeMessage,
  serializePublicUser,
} from '../services/serializers.js';
import {
  createNotification,
  emitChatUpdatedToMembers,
  emitToChat,
  emitToUser,
  getOnlineUserIds,
  joinUserSocketsToChat,
  leaveUserSocketsFromChat,
} from '../services/realtime.js';

const router = Router();
router.use(requireAuth);

function addSystemMessage(chatId, text, topicId = null) {
  const db = getDb();
  const id = newId('msg');
  const now = nowIso();
  db.prepare(`
    INSERT INTO messages (id, chat_id, sender_id, topic_id, type, text, status, created_at)
    VALUES (?, ?, NULL, ?, 'system', ?, 'sent', ?)
  `).run(id, chatId, topicId, text, now);
  db.prepare('UPDATE chats SET last_message_id = ?, last_message_at = ?, updated_at = ? WHERE id = ?')
    .run(id, now, now, chatId);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  emitToChat(chatId, 'message:new', serializeMessage(row, null, { onlineUsers: getOnlineUserIds() }));
}

// List all chats for current user
router.get('/', (req, res) => {
  const db = getDb();
  const onlineSet = getOnlineUserIds();
  const rows = db
    .prepare(`
      SELECT c.*
      FROM chats c
      JOIN chat_members cm ON cm.chat_id = c.id
      WHERE cm.user_id = ?
      ORDER BY cm.is_pinned DESC, COALESCE(c.last_message_at, c.created_at) DESC
    `)
    .all(req.userId);

  return res.json({
    chats: rows.map((r) => serializeChatForUser(r, req.userId, onlineSet)),
  });
});

// Create DM, Secret E2EE chat, Group, Supergroup, or Channel
router.post('/', (req, res) => {
  const schema = z.object({
    type: z.enum(['dm', 'secret', 'group', 'supergroup', 'channel']),
    peerUserId: z.string().optional(),
    title: z.string().max(100).optional(),
    username: z
      .string()
      .regex(/^[a-zA-Z0-9_]{4,32}$/)
      .optional()
      .nullable()
      .or(z.literal('')),
    description: z.string().max(500).optional(),
    isPublic: z.boolean().optional(),
    isEncrypted: z.boolean().optional(),
    topicsEnabled: z.boolean().optional(),
    requireJoinApproval: z.boolean().optional(),
    memberIds: z.array(z.string()).optional(),
    avatarUrl: z.string().max(500).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chat payload' });
  }

  const db = getDb();
  const data = parsed.data;
  const now = nowIso();
  const onlineSet = getOnlineUserIds();

  // Direct message or Secret E2EE 1-to-1 chat
  if (data.type === 'dm' || data.type === 'secret') {
    if (!data.peerUserId || data.peerUserId === req.userId) {
      return res.status(400).json({ error: 'Valid peerUserId is required' });
    }
    const peer = db.prepare('SELECT * FROM users WHERE id = ? AND is_deleted = 0').get(data.peerUserId);
    if (!peer) return res.status(404).json({ error: 'User not found' });

    const block = isBlockedBetween(req.userId, peer.id);
    if (block.blockedMe) return res.status(403).json({ error: 'You cannot start a chat with this user' });

    // Reuse existing DM of same type if found
    const existing = db
      .prepare(`
        SELECT c.* FROM chats c
        JOIN chat_members cm1 ON cm1.chat_id = c.id AND cm1.user_id = ?
        JOIN chat_members cm2 ON cm2.chat_id = c.id AND cm2.user_id = ?
        WHERE c.type = ?
        LIMIT 1
      `)
      .get(req.userId, peer.id, data.type);

    if (existing) {
      return res.json({ chat: serializeChatForUser(existing, req.userId, onlineSet), existing: true });
    }

    const chatId = newId(data.type === 'secret' ? 'sec' : 'dm');
    const isEncrypted = data.type === 'secret' ? 1 : 0;

    withTransaction(() => {
      db.prepare(`
        INSERT INTO chats (id, type, title, is_public, is_encrypted, created_by, created_at, updated_at, last_message_at)
        VALUES (?, ?, '', 0, ?, ?, ?, ?, ?)
      `).run(chatId, data.type, isEncrypted, req.userId, now, now, now);

      const stmt = db.prepare(`
        INSERT INTO chat_members (chat_id, user_id, role, permissions_json, joined_at)
        VALUES (?, ?, 'member', ?, ?)
      `);
      stmt.run(chatId, req.userId, JSON.stringify(DEFAULT_MEMBER_PERMISSIONS), now);
      stmt.run(chatId, peer.id, JSON.stringify(DEFAULT_MEMBER_PERMISSIONS), now);
    });

    joinUserSocketsToChat(req.userId, chatId);
    joinUserSocketsToChat(peer.id, chatId);

    if (data.type === 'secret') {
      addSystemMessage(chatId, 'End-to-end encrypted secret chat created. Messages and attachments use ECDH P-256 + AES-256-GCM.');
    }

    const chatRow = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
    emitChatUpdatedToMembers(chatId);
    return res.status(201).json({ chat: serializeChatForUser(chatRow, req.userId, onlineSet) });
  }

  // Group / Supergroup / Channel
  const title = (data.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Title is required' });

  const cleanUsername = data.username ? data.username.trim().toLowerCase() : null;
  if (cleanUsername) {
    const taken = db.prepare('SELECT id FROM chats WHERE username = ?').get(cleanUsername);
    if (taken) return res.status(409).json({ error: `Public link @${cleanUsername} is already taken` });
  }

  const chatId = newId(data.type === 'channel' ? 'chn' : 'grp');
  const inviteCode = generateInviteCode();
  const isEncrypted = data.type !== 'channel' && !data.isPublic && data.isEncrypted ? 1 : 0;
  const memberIds = Array.from(new Set((data.memberIds || []).filter((id) => id && id !== req.userId)));

  withTransaction(() => {
    db.prepare(`
      INSERT INTO chats (
        id, type, title, username, description, avatar_url, is_public, is_encrypted,
        created_by, topics_enabled, invite_link_code, require_join_approval,
        subscribers_count, created_at, updated_at, last_message_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      chatId,
      data.type,
      title,
      data.isPublic ? cleanUsername : null,
      (data.description || '').trim(),
      data.avatarUrl || null,
      data.isPublic ? 1 : 0,
      isEncrypted,
      req.userId,
      data.type === 'supergroup' && data.topicsEnabled ? 1 : 0,
      inviteCode,
      data.requireJoinApproval ? 1 : 0,
      1 + memberIds.length,
      now,
      now,
      now
    );

    db.prepare(`
      INSERT INTO chat_members (chat_id, user_id, role, permissions_json, joined_at)
      VALUES (?, ?, 'owner', ?, ?)
    `).run(chatId, req.userId, JSON.stringify(DEFAULT_OWNER_PERMISSIONS), now);

    const role = data.type === 'channel' ? 'subscriber' : 'member';
    const perms = data.type === 'channel' ? DEFAULT_SUBSCRIBER_PERMISSIONS : DEFAULT_MEMBER_PERMISSIONS;
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, permissions_json, joined_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const uid of memberIds) {
      const target = db.prepare('SELECT id, invite_privacy FROM users WHERE id = ? AND is_deleted = 0').get(uid);
      if (!target) continue;
      stmt.run(chatId, uid, role, JSON.stringify(perms), now);
    }

    if (data.type === 'supergroup' && data.topicsEnabled) {
      db.prepare(`
        INSERT INTO topics (id, chat_id, title, icon_color, icon_emoji, created_by, is_pinned, created_at)
        VALUES (?, ?, 'General', '#22d3ee', '💬', ?, 1, ?)
      `).run(newId('top'), chatId, req.userId, now);
    }
  });

  joinUserSocketsToChat(req.userId, chatId);
  for (const uid of memberIds) {
    joinUserSocketsToChat(uid, chatId);
    createNotification({
      userId: uid,
      type: 'invite',
      title: `Added to ${title}`,
      body: `You were added to ${data.type === 'channel' ? 'channel' : 'group'} "${title}".`,
      data: { chatId },
    });
  }

  addSystemMessage(
    chatId,
    data.type === 'channel'
      ? `Channel "${title}" created`
      : isEncrypted
      ? `Encrypted ${data.type} "${title}" created`
      : `Group "${title}" created`
  );

  emitChatUpdatedToMembers(chatId);
  const chatRow = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  return res.status(201).json({ chat: serializeChatForUser(chatRow, req.userId, onlineSet) });
});

// Join by invite link code
router.post('/join-invite/:code', (req, res) => {
  const db = getDb();
  const chat = db.prepare('SELECT * FROM chats WHERE invite_link_code = ?').get(req.params.code);
  if (!chat) return res.status(404).json({ error: 'Invite link is invalid or revoked' });

  const existing = db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, req.userId);
  if (existing) {
    return res.json({ joined: true, chat: serializeChatForUser(chat, req.userId, getOnlineUserIds()) });
  }

  const now = nowIso();
  if (chat.require_join_approval) {
    const existingReq = db
      .prepare("SELECT id FROM join_requests WHERE chat_id = ? AND user_id = ? AND status = 'pending'")
      .get(chat.id, req.userId);
    if (!existingReq) {
      db.prepare(`
        INSERT INTO join_requests (id, chat_id, user_id, invite_code, message, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?)
      `).run(newId('jrq'), chat.id, req.userId, req.params.code, String(req.body?.message || '').slice(0, 200), now);

      const admins = db
        .prepare("SELECT user_id FROM chat_members WHERE chat_id = ? AND role IN ('owner', 'admin')")
        .all(chat.id);
      for (const a of admins) {
        createNotification({
          userId: a.user_id,
          type: 'join_request',
          title: `Join request in ${chat.title}`,
          body: `@${req.user.username} requested to join.`,
          data: { chatId: chat.id },
        });
      }
      emitChatUpdatedToMembers(chat.id);
    }
    return res.status(202).json({ pendingApproval: true, chatId: chat.id, title: chat.title });
  }

  const role = chat.type === 'channel' ? 'subscriber' : 'member';
  const perms = chat.type === 'channel' ? DEFAULT_SUBSCRIBER_PERMISSIONS : DEFAULT_MEMBER_PERMISSIONS;
  db.prepare(`
    INSERT INTO chat_members (chat_id, user_id, role, permissions_json, joined_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(chat.id, req.userId, role, JSON.stringify(perms), now);
  db.prepare('UPDATE chats SET subscribers_count = (SELECT COUNT(*) FROM chat_members WHERE chat_id = ?) WHERE id = ?').run(chat.id, chat.id);

  joinUserSocketsToChat(req.userId, chat.id);
  addSystemMessage(chat.id, `@${req.user.username} joined via invite link`);
  emitChatUpdatedToMembers(chat.id);
  const updated = db.prepare('SELECT * FROM chats WHERE id = ?').get(chat.id);
  return res.json({ joined: true, chat: serializeChatForUser(updated, req.userId, getOnlineUserIds()) });
});

// Preview invite link metadata without joining
router.get('/invite-preview/:code', (req, res) => {
  const db = getDb();
  const chat = db.prepare('SELECT * FROM chats WHERE invite_link_code = ?').get(req.params.code);
  if (!chat) return res.status(404).json({ error: 'Invite link not found' });
  const membersCount = db.prepare('SELECT COUNT(*) as c FROM chat_members WHERE chat_id = ?').get(chat.id)?.c || 0;
  const isMember = Boolean(db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, req.userId));
  return res.json({
    id: chat.id,
    type: chat.type,
    title: chat.title,
    username: chat.username,
    description: chat.description,
    avatarUrl: chat.avatar_url,
    membersCount,
    requireJoinApproval: Boolean(chat.require_join_approval),
    isMember,
  });
});

// Join public group or subscribe to public channel
router.post('/:chatId/join', (req, res) => {
  const db = getDb();
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.params.chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!chat.is_public) return res.status(403).json({ error: 'This chat is private. Use an invite link.' });

  const existing = db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chat.id, req.userId);
  if (existing) return res.json({ joined: true, chat: serializeChatForUser(chat, req.userId, getOnlineUserIds()) });

  const now = nowIso();
  const role = chat.type === 'channel' ? 'subscriber' : 'member';
  const perms = chat.type === 'channel' ? DEFAULT_SUBSCRIBER_PERMISSIONS : DEFAULT_MEMBER_PERMISSIONS;
  db.prepare(`
    INSERT INTO chat_members (chat_id, user_id, role, permissions_json, joined_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(chat.id, req.userId, role, JSON.stringify(perms), now);
  db.prepare('UPDATE chats SET subscribers_count = (SELECT COUNT(*) FROM chat_members WHERE chat_id = ?) WHERE id = ?').run(chat.id, chat.id);

  joinUserSocketsToChat(req.userId, chat.id);
  if (chat.type !== 'channel') {
    addSystemMessage(chat.id, `@${req.user.username} joined the group`);
  }
  emitChatUpdatedToMembers(chat.id);
  const updated = db.prepare('SELECT * FROM chats WHERE id = ?').get(chat.id);
  return res.json({ joined: true, chat: serializeChatForUser(updated, req.userId, getOnlineUserIds()) });
});

// Get single chat details
router.get('/:chatId', requireMembership, (req, res) => {
  return res.json({ chat: serializeChatForUser(req.chat, req.userId, getOnlineUserIds()) });
});

// Update chat info & settings (admin/owner)
router.patch('/:chatId', requireMembership, (req, res) => {
  if (!hasPermission(req.membership, 'can_change_info')) {
    return res.status(403).json({ error: 'Permission denied' });
  }
  const db = getDb();
  const b = req.body || {};
  const updates = [];
  const params = [];

  if (b.title !== undefined && String(b.title).trim()) {
    updates.push('title = ?');
    params.push(String(b.title).trim().slice(0, 100));
  }
  if (b.description !== undefined) {
    updates.push('description = ?');
    params.push(String(b.description).slice(0, 500));
  }
  if (b.avatarUrl !== undefined) {
    updates.push('avatar_url = ?');
    params.push(b.avatarUrl);
  }
  if (b.isPublic !== undefined && req.chat.type !== 'dm' && req.chat.type !== 'secret') {
    updates.push('is_public = ?');
    params.push(b.isPublic ? 1 : 0);
  }
  if (b.username !== undefined && req.chat.type !== 'dm' && req.chat.type !== 'secret') {
    const uname = b.username ? String(b.username).trim().toLowerCase() : null;
    if (uname) {
      if (!/^[a-zA-Z0-9_]{4,32}$/.test(uname)) {
        return res.status(400).json({ error: 'Username must be 4-32 letters, numbers, or underscores' });
      }
      const taken = db.prepare('SELECT id FROM chats WHERE username = ? AND id != ?').get(uname, req.chat.id);
      if (taken) return res.status(409).json({ error: 'Public link already taken' });
    }
    updates.push('username = ?');
    params.push(uname);
  }
  if (b.topicsEnabled !== undefined && (req.chat.type === 'group' || req.chat.type === 'supergroup')) {
    updates.push('topics_enabled = ?');
    params.push(b.topicsEnabled ? 1 : 0);
    if (b.topicsEnabled) {
      updates.push("type = 'supergroup'");
      const hasTopic = db.prepare('SELECT id FROM topics WHERE chat_id = ? LIMIT 1').get(req.chat.id);
      if (!hasTopic) {
        db.prepare(`
          INSERT INTO topics (id, chat_id, title, icon_color, icon_emoji, created_by, is_pinned, created_at)
          VALUES (?, ?, 'General', '#22d3ee', '💬', ?, 1, ?)
        `).run(newId('top'), req.chat.id, req.userId, nowIso());
      }
    }
  }
  if (b.slowModeSeconds !== undefined) {
    updates.push('slow_mode_seconds = ?');
    params.push(Math.max(0, Math.min(3600, Number(b.slowModeSeconds) || 0)));
  }
  if (b.autoDeleteSeconds !== undefined) {
    updates.push('auto_delete_seconds = ?');
    params.push(Math.max(0, Number(b.autoDeleteSeconds) || 0));
  }
  if (b.requireJoinApproval !== undefined) {
    updates.push('require_join_approval = ?');
    params.push(b.requireJoinApproval ? 1 : 0);
  }
  if (b.linkedChatId !== undefined && req.chat.type === 'channel') {
    updates.push('linked_chat_id = ?');
    params.push(b.linkedChatId || null);
  }

  if (updates.length > 0) {
    updates.push('updated_at = ?');
    params.push(nowIso(), req.chat.id);
    db.prepare(`UPDATE chats SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  }

  emitChatUpdatedToMembers(req.chat.id);
  const updated = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.chat.id);
  return res.json({ chat: serializeChatForUser(updated, req.userId, getOnlineUserIds()) });
});

// Regenerate invite link
router.post('/:chatId/invite-link/rotate', requireMembership, (req, res) => {
  if (!hasPermission(req.membership, 'can_invite_users')) {
    return res.status(403).json({ error: 'Permission denied' });
  }
  const db = getDb();
  const code = generateInviteCode();
  db.prepare('UPDATE chats SET invite_link_code = ?, updated_at = ? WHERE id = ?').run(code, nowIso(), req.chat.id);
  emitChatUpdatedToMembers(req.chat.id);
  return res.json({ inviteLinkCode: code });
});

// Per-user membership preferences (pin, archive, mute, draft, notifications, mark read)
router.patch('/:chatId/preferences', requireMembership, (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const updates = [];
  const params = [];

  if (b.isPinned !== undefined) {
    updates.push('is_pinned = ?', 'pinned_at = ?');
    params.push(b.isPinned ? 1 : 0, b.isPinned ? nowIso() : null);
  }
  if (b.isArchived !== undefined) {
    updates.push('is_archived = ?');
    params.push(b.isArchived ? 1 : 0);
  }
  if (b.mutedUntil !== undefined) {
    updates.push('muted_until = ?');
    params.push(b.mutedUntil || null);
  }
  if (b.draftText !== undefined) {
    updates.push('draft_text = ?', 'draft_updated_at = ?');
    params.push(String(b.draftText).slice(0, 4000), nowIso());
  }
  if (b.draftReplyToId !== undefined) {
    updates.push('draft_reply_to_id = ?');
    params.push(b.draftReplyToId || null);
  }
  if (b.notificationsLevel !== undefined && ['all', 'mentions', 'none'].includes(b.notificationsLevel)) {
    updates.push('notifications_level = ?');
    params.push(b.notificationsLevel);
  }
  if (b.backgroundUrl !== undefined) {
    updates.push('background_url = ?');
    params.push(b.backgroundUrl ? String(b.backgroundUrl).slice(0, 500) : null);
  }
  if (b.markRead) {
    updates.push('unread_count = 0');
    if (req.chat.last_message_id) {
      updates.push('last_read_message_id = ?');
      params.push(req.chat.last_message_id);
    }
  }
  if (b.markUnread) {
    updates.push('unread_count = MAX(unread_count, 1)');
  }

  if (updates.length > 0) {
    params.push(req.chat.id, req.userId);
    db.prepare(`UPDATE chat_members SET ${updates.join(', ')} WHERE chat_id = ? AND user_id = ?`).run(...params);
  }

  const updated = db.prepare('SELECT * FROM chats WHERE id = ?').get(req.chat.id);
  const serialized = serializeChatForUser(updated, req.userId, getOnlineUserIds());
  emitToUser(req.userId, 'chat:updated', serialized);
  return res.json({ chat: serialized });
});

// Members list
router.get('/:chatId/members', requireMembership, (req, res) => {
  const db = getDb();
  const onlineSet = getOnlineUserIds();
  const rows = db
    .prepare(`
      SELECT cm.*, u.id as u_id, u.username, u.display_name, u.bio, u.avatar_url,
             u.online_status_pref, u.profile_photo_privacy, u.bio_privacy, u.last_seen, u.is_deleted
      FROM chat_members cm
      JOIN users u ON u.id = cm.user_id
      WHERE cm.chat_id = ?
      ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, cm.joined_at ASC
    `)
    .all(req.chat.id);

  return res.json({
    members: rows.map((r) => ({
      user: serializePublicUser({ ...r, id: r.u_id }, req.userId, onlineSet),
      role: r.role,
      permissions: getPermissionsForMember(r),
      customTitle: r.custom_title || '',
      joinedAt: r.joined_at,
    })),
  });
});

// Add member to group/channel
router.post('/:chatId/members', requireMembership, (req, res) => {
  if (!hasPermission(req.membership, 'can_invite_users')) {
    return res.status(403).json({ error: 'Permission denied' });
  }
  const { userId } = req.body || {};
  if (!userId) return res.status(400).json({ error: 'userId is required' });
  const db = getDb();
  const user = db.prepare('SELECT id, username, display_name FROM users WHERE id = ? AND is_deleted = 0').get(userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const role = req.chat.type === 'channel' ? 'subscriber' : 'member';
  const perms = req.chat.type === 'channel' ? DEFAULT_SUBSCRIBER_PERMISSIONS : DEFAULT_MEMBER_PERMISSIONS;
  db.prepare(`
    INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, permissions_json, joined_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(req.chat.id, userId, role, JSON.stringify(perms), nowIso());
  db.prepare('UPDATE chats SET subscribers_count = (SELECT COUNT(*) FROM chat_members WHERE chat_id = ?) WHERE id = ?')
    .run(req.chat.id, req.chat.id);

  joinUserSocketsToChat(userId, req.chat.id);
  addSystemMessage(req.chat.id, `@${req.user.username} added @${user.username}`);
  emitChatUpdatedToMembers(req.chat.id);
  return res.status(201).json({ added: true });
});

// Update member role/permissions (owner or admin with can_manage_admins)
router.patch('/:chatId/members/:memberId', requireMembership, (req, res) => {
  if (!hasPermission(req.membership, 'can_manage_admins') && req.membership.role !== 'owner') {
    return res.status(403).json({ error: 'Only owners or managers can change roles and permissions' });
  }
  const db = getDb();
  const target = db
    .prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(req.chat.id, req.params.memberId);
  if (!target) return res.status(404).json({ error: 'Member not found' });
  if (target.role === 'owner' && req.membership.role !== 'owner') {
    return res.status(403).json({ error: 'Cannot modify the chat owner' });
  }

  const { role, permissions, customTitle } = req.body || {};
  const nextRole =
    role && ['admin', 'member', 'subscriber'].includes(role) && target.role !== 'owner'
      ? role
      : target.role;
  const basePerms =
    nextRole === 'owner'
      ? DEFAULT_OWNER_PERMISSIONS
      : nextRole === 'admin'
      ? DEFAULT_ADMIN_PERMISSIONS
      : nextRole === 'subscriber'
      ? DEFAULT_SUBSCRIBER_PERMISSIONS
      : DEFAULT_MEMBER_PERMISSIONS;
  const nextPerms = permissions ? { ...basePerms, ...permissions } : basePerms;

  db.prepare(`
    UPDATE chat_members SET role = ?, permissions_json = ?, custom_title = ?
    WHERE chat_id = ? AND user_id = ?
  `).run(
    nextRole,
    JSON.stringify(nextPerms),
    customTitle !== undefined ? String(customTitle).slice(0, 32) : target.custom_title,
    req.chat.id,
    target.user_id
  );

  emitChatUpdatedToMembers(req.chat.id);
  return res.json({ updated: true, role: nextRole, permissions: nextPerms });
});

// Remove/kick member
router.delete('/:chatId/members/:memberId', requireMembership, (req, res) => {
  const targetId = req.params.memberId;
  const isSelf = targetId === req.userId;
  if (!isSelf && !hasPermission(req.membership, 'can_ban_users')) {
    return res.status(403).json({ error: 'Permission denied' });
  }
  const db = getDb();
  const target = db.prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?').get(req.chat.id, targetId);
  if (!target) return res.status(404).json({ error: 'Member not found' });
  if (target.role === 'owner' && !isSelf) return res.status(403).json({ error: 'Cannot remove chat owner' });

  db.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(req.chat.id, targetId);
  db.prepare('UPDATE chats SET subscribers_count = (SELECT COUNT(*) FROM chat_members WHERE chat_id = ?) WHERE id = ?')
    .run(req.chat.id, req.chat.id);

  leaveUserSocketsFromChat(targetId, req.chat.id);
  emitToUser(targetId, 'chat:removed', { chatId: req.chat.id });
  const targetUser = db.prepare('SELECT username FROM users WHERE id = ?').get(targetId);
  if (req.chat.type !== 'channel') {
    addSystemMessage(req.chat.id, isSelf ? `@${req.user.username} left` : `@${req.user.username} removed @${targetUser?.username || 'member'}`);
  }
  emitChatUpdatedToMembers(req.chat.id);
  return res.json({ removed: true });
});

// Delete chat (for DMs removes/deletes; for groups/channels owner deletes entire chat)
router.delete('/:chatId', requireMembership, (req, res) => {
  const db = getDb();
  if (req.chat.type === 'saved') {
    return res.status(400).json({ error: 'Saved Messages cannot be deleted' });
  }
  if (req.chat.type !== 'dm' && req.chat.type !== 'secret' && req.membership.role !== 'owner') {
    // Non-owner leaves instead
    db.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(req.chat.id, req.userId);
    leaveUserSocketsFromChat(req.userId, req.chat.id);
    emitToUser(req.userId, 'chat:removed', { chatId: req.chat.id });
    emitChatUpdatedToMembers(req.chat.id);
    return res.json({ left: true });
  }

  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(req.chat.id);
  db.prepare('DELETE FROM chats WHERE id = ?').run(req.chat.id);
  for (const m of members) {
    leaveUserSocketsFromChat(m.user_id, req.chat.id);
    emitToUser(m.user_id, 'chat:removed', { chatId: req.chat.id });
  }
  return res.json({ deleted: true });
});

// --- Join Requests ---
router.get('/:chatId/join-requests', requireMembership, (req, res) => {
  if (!hasPermission(req.membership, 'can_invite_users')) {
    return res.status(403).json({ error: 'Permission denied' });
  }
  const db = getDb();
  const onlineSet = getOnlineUserIds();
  const rows = db
    .prepare(`
      SELECT jr.*, u.id as u_id, u.username, u.display_name, u.bio, u.avatar_url,
             u.online_status_pref, u.profile_photo_privacy, u.bio_privacy, u.last_seen, u.is_deleted
      FROM join_requests jr
      JOIN users u ON u.id = jr.user_id
      WHERE jr.chat_id = ? AND jr.status = 'pending'
      ORDER BY jr.created_at ASC
    `)
    .all(req.chat.id);
  return res.json({
    requests: rows.map((r) => ({
      id: r.id,
      user: serializePublicUser({ ...r, id: r.u_id }, req.userId, onlineSet),
      message: r.message,
      createdAt: r.created_at,
    })),
  });
});

router.post('/:chatId/join-requests/:requestId', requireMembership, (req, res) => {
  if (!hasPermission(req.membership, 'can_invite_users')) {
    return res.status(403).json({ error: 'Permission denied' });
  }
  const action = req.body?.action;
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ error: 'action must be approve or reject' });
  const db = getDb();
  const jr = db.prepare('SELECT * FROM join_requests WHERE id = ? AND chat_id = ?').get(req.params.requestId, req.chat.id);
  if (!jr) return res.status(404).json({ error: 'Join request not found' });

  const now = nowIso();
  db.prepare('UPDATE join_requests SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
    .run(action === 'approve' ? 'approved' : 'rejected', req.userId, now, jr.id);

  if (action === 'approve') {
    const role = req.chat.type === 'channel' ? 'subscriber' : 'member';
    const perms = req.chat.type === 'channel' ? DEFAULT_SUBSCRIBER_PERMISSIONS : DEFAULT_MEMBER_PERMISSIONS;
    db.prepare(`
      INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, permissions_json, joined_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(req.chat.id, jr.user_id, role, JSON.stringify(perms), now);
    db.prepare('UPDATE chats SET subscribers_count = (SELECT COUNT(*) FROM chat_members WHERE chat_id = ?) WHERE id = ?')
      .run(req.chat.id, req.chat.id);
    joinUserSocketsToChat(jr.user_id, req.chat.id);
    createNotification({
      userId: jr.user_id,
      type: 'invite',
      title: `Approved to join ${req.chat.title}`,
      body: `Your request to join "${req.chat.title}" was approved.`,
      data: { chatId: req.chat.id },
    });
  }

  emitChatUpdatedToMembers(req.chat.id);
  return res.json({ status: action === 'approve' ? 'approved' : 'rejected' });
});

// --- Topics (Supergroups) ---
router.get('/:chatId/topics', requireMembership, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM topics WHERE chat_id = ? ORDER BY is_pinned DESC, created_at ASC')
    .all(req.chat.id);
  return res.json({
    topics: rows.map((t) => ({
      id: t.id,
      chatId: t.chat_id,
      title: t.title,
      iconColor: t.icon_color,
      iconEmoji: t.icon_emoji,
      isClosed: Boolean(t.is_closed),
      isPinned: Boolean(t.is_pinned),
      messageCount: db
        .prepare("SELECT COUNT(*) as c FROM messages WHERE chat_id = ? AND topic_id = ? AND is_deleted = 0 AND status = 'sent'")
        .get(req.chat.id, t.id)?.c || 0,
      createdAt: t.created_at,
    })),
  });
});

router.post('/:chatId/topics', requireMembership, (req, res) => {
  if (!hasPermission(req.membership, 'can_manage_topics')) {
    return res.status(403).json({ error: 'Permission denied' });
  }
  const { title, iconColor = '#22d3ee', iconEmoji = '💬' } = req.body || {};
  if (!title || !String(title).trim()) return res.status(400).json({ error: 'Topic title is required' });
  const db = getDb();
  const id = newId('top');
  const now = nowIso();
  db.prepare(`
    INSERT INTO topics (id, chat_id, title, icon_color, icon_emoji, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.chat.id, String(title).trim().slice(0, 64), iconColor, iconEmoji, req.userId, now);
  db.prepare("UPDATE chats SET topics_enabled = 1, type = 'supergroup' WHERE id = ? AND type IN ('group', 'supergroup')").run(req.chat.id);
  const topic = { id, chatId: req.chat.id, title: String(title).trim(), iconColor, iconEmoji, isClosed: false, isPinned: false, messageCount: 0, createdAt: now };
  emitToChat(req.chat.id, 'topic:created', topic);
  emitChatUpdatedToMembers(req.chat.id);
  return res.status(201).json({ topic });
});

router.delete('/:chatId/topics/:topicId', requireMembership, (req, res) => {
  if (!hasPermission(req.membership, 'can_manage_topics')) {
    return res.status(403).json({ error: 'Permission denied' });
  }
  const db = getDb();
  db.prepare('DELETE FROM topics WHERE id = ? AND chat_id = ?').run(req.params.topicId, req.chat.id);
  emitToChat(req.chat.id, 'topic:deleted', { chatId: req.chat.id, topicId: req.params.topicId });
  return res.json({ deleted: true });
});

// --- Channel Statistics ---
router.get('/:chatId/stats', requireMembership, (req, res) => {
  const db = getDb();
  const totalPosts = db
    .prepare("SELECT COUNT(*) as c FROM messages WHERE chat_id = ? AND type != 'system' AND is_deleted = 0 AND status = 'sent'")
    .get(req.chat.id)?.c || 0;
  const totalViews = db
    .prepare("SELECT COALESCE(SUM(views_count), 0) as s FROM messages WHERE chat_id = ? AND type != 'system' AND is_deleted = 0 AND status = 'sent'")
    .get(req.chat.id)?.s || 0;
  const totalReactions = db
    .prepare(`
      SELECT COUNT(*) as c FROM message_reactions mr
      JOIN messages m ON m.id = mr.message_id
      WHERE m.chat_id = ? AND m.is_deleted = 0
    `)
    .get(req.chat.id)?.c || 0;
  const subscribers = db
    .prepare('SELECT COUNT(*) as c FROM chat_members WHERE chat_id = ?')
    .get(req.chat.id)?.c || 0;

  const recentPosts = db
    .prepare(`
      SELECT id, text, type, views_count, created_at
      FROM messages
      WHERE chat_id = ? AND type != 'system' AND is_deleted = 0 AND status = 'sent'
      ORDER BY created_at DESC LIMIT 12
    `)
    .all(req.chat.id)
    .reverse();

  const topPosts = db
    .prepare(`
      SELECT id, text, type, views_count, created_at
      FROM messages
      WHERE chat_id = ? AND type != 'system' AND is_deleted = 0 AND status = 'sent'
      ORDER BY views_count DESC LIMIT 5
    `)
    .all(req.chat.id);

  const avgViewsPerPost = totalPosts > 0 ? Math.round(totalViews / totalPosts) : 0;
  const engagementRate = totalViews > 0 ? Number(((totalReactions / totalViews) * 100).toFixed(1)) : 0;

  return res.json({
    subscribers,
    totalPosts,
    totalViews,
    totalReactions,
    avgViewsPerPost,
    engagementRate,
    viewsSeries: recentPosts.map((p) => ({
      id: p.id,
      label: new Date(p.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      views: p.views_count || 1,
      preview: (p.text || p.type).slice(0, 40),
    })),
    topPosts: topPosts.map((p) => ({
      id: p.id,
      preview: (p.text || p.type).slice(0, 80),
      views: p.views_count || 1,
      createdAt: p.created_at,
    })),
  });
});

// --- Shared Media Tabs ---
router.get('/:chatId/media', requireMembership, (req, res) => {
  const category = String(req.query.category || 'media');
  const db = getDb();
  let rows = [];
  if (category === 'pinned') {
    rows = db
      .prepare("SELECT * FROM messages WHERE chat_id = ? AND is_pinned = 1 AND is_deleted = 0 ORDER BY pinned_at DESC LIMIT 100")
      .all(req.chat.id);
  } else if (category === 'media') {
    rows = db
      .prepare("SELECT * FROM messages WHERE chat_id = ? AND type IN ('image', 'video', 'video_note', 'gif') AND is_deleted = 0 AND status = 'sent' ORDER BY created_at DESC LIMIT 120")
      .all(req.chat.id);
  } else if (category === 'files') {
    rows = db
      .prepare("SELECT * FROM messages WHERE chat_id = ? AND type = 'file' AND is_deleted = 0 AND status = 'sent' ORDER BY created_at DESC LIMIT 120")
      .all(req.chat.id);
  } else if (category === 'voice') {
    rows = db
      .prepare("SELECT * FROM messages WHERE chat_id = ? AND type IN ('voice', 'audio') AND is_deleted = 0 AND status = 'sent' ORDER BY created_at DESC LIMIT 120")
      .all(req.chat.id);
  } else if (category === 'links') {
    rows = db
      .prepare("SELECT * FROM messages WHERE chat_id = ? AND is_deleted = 0 AND is_encrypted = 0 AND status = 'sent' AND (text LIKE '%http://%' OR text LIKE '%https://%') ORDER BY created_at DESC LIMIT 120")
      .all(req.chat.id);
  }

  const onlineSet = getOnlineUserIds();
  return res.json({
    items: rows.map((m) => serializeMessage(m, req.userId, { onlineUsers: onlineSet })),
  });
});

// --- E2EE Group Key Envelopes ---
router.get('/:chatId/keys/mine', requireMembership, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT ck.*, dk.identity_key_pub as sender_identity_pub
      FROM chat_keys ck
      LEFT JOIN device_keys dk ON dk.session_id = ck.sender_session_id
      WHERE ck.chat_id = ? AND ck.session_id = ?
      ORDER BY ck.key_version DESC
    `)
    .all(req.chat.id, req.sessionId);
  return res.json({
    keys: rows.map((r) => ({
      keyVersion: r.key_version,
      encryptedGroupKey: parseJson(r.encrypted_group_key, null),
      senderUserId: r.sender_user_id,
      senderSessionId: r.sender_session_id,
      senderIdentityPub: parseJson(r.sender_identity_pub, null),
      createdAt: r.created_at,
    })),
  });
});

router.post('/:chatId/keys', requireMembership, (req, res) => {
  const { keyVersion = 1, envelopes = [] } = req.body || {};
  if (!Array.isArray(envelopes) || envelopes.length === 0) {
    return res.status(400).json({ error: 'Key envelopes are required' });
  }
  const db = getDb();
  const now = nowIso();
  const stmt = db.prepare(`
    INSERT INTO chat_keys (id, chat_id, user_id, session_id, encrypted_group_key, key_version, sender_user_id, sender_session_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(chat_id, session_id, key_version) DO UPDATE SET
      encrypted_group_key = excluded.encrypted_group_key,
      sender_user_id = excluded.sender_user_id,
      sender_session_id = excluded.sender_session_id
  `);
  for (const env of envelopes) {
    if (!env.userId || !env.sessionId || !env.encryptedGroupKey) continue;
    stmt.run(
      newId('ck'),
      req.chat.id,
      env.userId,
      env.sessionId,
      JSON.stringify(env.encryptedGroupKey),
      Number(keyVersion) || 1,
      req.userId,
      req.sessionId,
      now
    );
  }
  emitToChat(req.chat.id, 'chat:keys_updated', { chatId: req.chat.id, keyVersion: Number(keyVersion) || 1 });
  return res.json({ stored: envelopes.length, keyVersion: Number(keyVersion) || 1 });
});

// Active device keys for all members of this chat (for wrapping E2EE messages / group keys)
router.get('/:chatId/device-keys', requireMembership, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT dk.user_id, dk.session_id, dk.device_label, dk.identity_key_pub, dk.signing_key_pub, dk.key_fingerprint
      FROM chat_members cm
      JOIN device_keys dk ON dk.user_id = cm.user_id
      JOIN sessions s ON s.id = dk.session_id
      WHERE cm.chat_id = ? AND s.revoked_at IS NULL
    `)
    .all(req.chat.id);
  return res.json({
    keys: rows.map((r) => ({
      userId: r.user_id,
      sessionId: r.session_id,
      deviceLabel: r.device_label,
      identityKeyPub: parseJson(r.identity_key_pub, null),
      signingKeyPub: parseJson(r.signing_key_pub, null),
      fingerprint: r.key_fingerprint,
    })),
  });
});

export default router;
