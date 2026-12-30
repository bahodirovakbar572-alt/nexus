import { getDb } from '../db/database.js';

export const DEFAULT_OWNER_PERMISSIONS = {
  can_post: true,
  can_edit_messages: true,
  can_delete_messages: true,
  can_ban_users: true,
  can_invite_users: true,
  can_pin_messages: true,
  can_manage_topics: true,
  can_change_info: true,
  can_manage_admins: true,
};

export const DEFAULT_ADMIN_PERMISSIONS = {
  can_post: true,
  can_edit_messages: true,
  can_delete_messages: true,
  can_ban_users: true,
  can_invite_users: true,
  can_pin_messages: true,
  can_manage_topics: true,
  can_change_info: true,
  can_manage_admins: false,
};

export const DEFAULT_MEMBER_PERMISSIONS = {
  can_post: true,
  can_edit_messages: false,
  can_delete_messages: false,
  can_ban_users: false,
  can_invite_users: true,
  can_pin_messages: false,
  can_manage_topics: false,
  can_change_info: false,
  can_manage_admins: false,
};

export const DEFAULT_SUBSCRIBER_PERMISSIONS = {
  can_post: false,
  can_edit_messages: false,
  can_delete_messages: false,
  can_ban_users: false,
  can_invite_users: false,
  can_pin_messages: false,
  can_manage_topics: false,
  can_change_info: false,
  can_manage_admins: false,
};

export function parseJson(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

export function getPermissionsForMember(memberRow) {
  if (!memberRow) return {};
  if (memberRow.role === 'owner') return { ...DEFAULT_OWNER_PERMISSIONS };
  const stored = parseJson(memberRow.permissions_json, {});
  if (memberRow.role === 'admin') return { ...DEFAULT_ADMIN_PERMISSIONS, ...stored };
  if (memberRow.role === 'subscriber') return { ...DEFAULT_SUBSCRIBER_PERMISSIONS, ...stored };
  return { ...DEFAULT_MEMBER_PERMISSIONS, ...stored };
}

export function hasPermission(memberRow, perm) {
  if (!memberRow) return false;
  if (memberRow.role === 'owner') return true;
  const perms = getPermissionsForMember(memberRow);
  return Boolean(perms[perm]);
}

export function areContacts(userA, userB) {
  if (!userA || !userB) return false;
  const db = getDb();
  const row = db
    .prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_user_id = ?')
    .get(userB, userA);
  return Boolean(row);
}

export function isBlockedBetween(userA, userB) {
  if (!userA || !userB) return { blockedByMe: false, blockedMe: false };
  const db = getDb();
  const row1 = db
    .prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?')
    .get(userA, userB);
  const row2 = db
    .prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?')
    .get(userB, userA);
  return {
    blockedByMe: Boolean(row1),
    blockedMe: Boolean(row2),
  };
}

export function canSeeField(pref, viewerId, targetUserId) {
  if (viewerId === targetUserId) return true;
  if (pref === 'everyone') return true;
  if (pref === 'contacts') return areContacts(viewerId, targetUserId);
  return false;
}

export function serializeSelfUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio || '',
    avatarUrl: row.avatar_url || null,
    emailVerified: Boolean(row.email_verified),
    twoFactorEnabled: Boolean(row.two_factor_enabled),
    twoFactorHint: row.two_factor_hint || '',
    privacy: {
      onlineStatus: row.online_status_pref,
      profilePhoto: row.profile_photo_privacy,
      bio: row.bio_privacy,
      invites: row.invite_privacy,
      forwardLinks: row.forward_privacy,
    },
    lastSeen: row.last_seen,
    createdAt: row.created_at,
  };
}

export function serializePublicUser(row, viewerId, onlineUsersSet) {
  if (!row) return null;
  const isSelf = viewerId === row.id;
  const blockInfo = isSelf ? { blockedByMe: false, blockedMe: false } : isBlockedBetween(viewerId, row.id);
  const canSeePhoto = !blockInfo.blockedMe && canSeeField(row.profile_photo_privacy, viewerId, row.id);
  const canSeeBio = !blockInfo.blockedMe && canSeeField(row.bio_privacy, viewerId, row.id);
  const canSeeStatus = !blockInfo.blockedMe && canSeeField(row.online_status_pref, viewerId, row.id);

  const isOnline = canSeeStatus && onlineUsersSet ? onlineUsersSet.has(row.id) : false;

  return {
    id: row.id,
    username: row.username,
    displayName: row.is_deleted ? 'Deleted Account' : row.display_name,
    bio: row.is_deleted ? '' : canSeeBio ? row.bio || '' : '',
    avatarUrl: row.is_deleted ? null : canSeePhoto ? row.avatar_url || null : null,
    isOnline,
    lastSeen: row.is_deleted ? null : canSeeStatus ? row.last_seen : null,
    statusHidden: !canSeeStatus && !isSelf,
    isDeleted: Boolean(row.is_deleted),
    blockedByMe: blockInfo.blockedByMe,
    blockedMe: blockInfo.blockedMe,
  };
}

export function serializeSettings(row) {
  if (!row) return null;
  return {
    theme: row.theme,
    accentColor: row.accent_color,
    fontSize: row.font_size,
    bubbleRadius: row.bubble_radius,
    glassIntensity: row.glass_intensity,
    wallpaper: row.wallpaper,
    language: row.language,
    notificationsEnabled: Boolean(row.notifications_enabled),
    soundEnabled: Boolean(row.sound_enabled),
    previewEnabled: Boolean(row.preview_enabled),
    groupNotifications: Boolean(row.group_notifications),
    channelNotifications: Boolean(row.channel_notifications),
    loginNotifications: Boolean(row.login_notifications),
    autoDownloadPhotos: Boolean(row.auto_download_photos),
    autoDownloadVideos: Boolean(row.auto_download_videos),
    autoDownloadFiles: Boolean(row.auto_download_files),
    autoDownloadVoice: Boolean(row.auto_download_voice),
    dataSaver: Boolean(row.data_saver),
    mediaCacheLimitMb: row.media_cache_limit_mb,
    enterToSend: Boolean(row.enter_to_send),
    spellcheck: Boolean(row.spellcheck),
    showTimestamps: Boolean(row.show_timestamps),
    compactMode: Boolean(row.compact_mode),
    backupEnabled: Boolean(row.backup_enabled),
    lastBackupAt: row.last_backup_at,
    updatedAt: row.updated_at,
  };
}

export function serializeMessage(row, viewerId, options = {}) {
  if (!row) return null;
  const db = getDb();
  const sender = row.sender_id
    ? db.prepare('SELECT id, username, display_name, avatar_url, profile_photo_privacy, bio_privacy, online_status_pref, bio, last_seen, is_deleted FROM users WHERE id = ?').get(row.sender_id)
    : null;

  const reactionsRows = db
    .prepare('SELECT emoji, user_id FROM message_reactions WHERE message_id = ?')
    .all(row.id);

  const reactionMap = new Map();
  for (const r of reactionsRows) {
    if (!reactionMap.has(r.emoji)) {
      reactionMap.set(r.emoji, { emoji: r.emoji, count: 0, reactedByMe: false, userIds: [] });
    }
    const entry = reactionMap.get(r.emoji);
    entry.count += 1;
    entry.userIds.push(r.user_id);
    if (r.user_id === viewerId) entry.reactedByMe = true;
  }

  let replyTo = null;
  if (row.reply_to_id) {
    const ref = db
      .prepare('SELECT id, sender_id, type, text, is_encrypted, is_deleted, attachments_json FROM messages WHERE id = ?')
      .get(row.reply_to_id);
    if (ref) {
      const refSender = ref.sender_id
        ? db.prepare('SELECT display_name, username FROM users WHERE id = ?').get(ref.sender_id)
        : null;
      replyTo = {
        id: ref.id,
        senderId: ref.sender_id,
        senderName: refSender?.display_name || 'Member',
        type: ref.type,
        text: ref.is_deleted ? 'Deleted message' : ref.is_encrypted ? '🔒 Encrypted message' : ref.text.slice(0, 120),
        isEncrypted: Boolean(ref.is_encrypted),
        isDeleted: Boolean(ref.is_deleted),
      };
    }
  }

  let readCount = 0;
  if (row.sender_id === viewerId) {
    const rc = db
      .prepare('SELECT COUNT(*) as c FROM message_reads WHERE message_id = ? AND user_id != ?')
      .get(row.id, viewerId);
    readCount = rc?.c || 0;
  }

  return {
    id: row.id,
    chatId: row.chat_id,
    senderId: row.sender_id,
    sender: sender ? serializePublicUser(sender, viewerId, options.onlineUsers) : null,
    topicId: row.topic_id || null,
    replyToId: row.reply_to_id || null,
    replyTo,
    forwardedFrom: parseJson(row.forwarded_from_json, null),
    type: row.type,
    text: row.is_deleted ? '' : row.text,
    isEncrypted: Boolean(row.is_encrypted),
    encryptedPayload: row.is_deleted ? null : parseJson(row.encrypted_payload_json, null),
    attachments: row.is_deleted ? [] : parseJson(row.attachments_json, []),
    reactions: Array.from(reactionMap.values()),
    isPinned: Boolean(row.is_pinned),
    pinnedAt: row.pinned_at,
    isEdited: Boolean(row.is_edited),
    editedAt: row.edited_at,
    isDeleted: Boolean(row.is_deleted),
    deletedForEveryone: Boolean(row.deleted_for_everyone),
    viewsCount: row.views_count || 1,
    readByOthersCount: readCount,
    scheduledAt: row.scheduled_at,
    expiresAt: row.expires_at,
    status: row.status,
    createdAt: row.created_at,
  };
}

export function serializeChatForUser(chatRow, userId, onlineUsers) {
  if (!chatRow) return null;
  const db = getDb();
  const membership = db
    .prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(chatRow.id, userId);

  let peerUser = null;
  let title = chatRow.title;
  let avatarUrl = chatRow.avatar_url;
  let username = chatRow.username;

  if (chatRow.type === 'saved') {
    title = 'Saved Messages';
    username = null;
  } else if (chatRow.type === 'dm' || chatRow.type === 'secret') {
    const otherMember = db
      .prepare('SELECT u.* FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = ? AND cm.user_id != ? LIMIT 1')
      .get(chatRow.id, userId);
    if (otherMember) {
      peerUser = serializePublicUser(otherMember, userId, onlineUsers);
      const contact = db
        .prepare('SELECT alias FROM contacts WHERE user_id = ? AND contact_user_id = ?')
        .get(userId, otherMember.id);
      title = contact?.alias || peerUser.displayName;
      avatarUrl = peerUser.avatarUrl;
      username = peerUser.username;
    }
  }

  let lastMessage = null;
  if (chatRow.last_message_id) {
    const hidden = db
      .prepare('SELECT 1 FROM message_hidden WHERE message_id = ? AND user_id = ?')
      .get(chatRow.last_message_id, userId);
    if (!hidden) {
      const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(chatRow.last_message_id);
      if (m && m.status === 'sent') {
        lastMessage = serializeMessage(m, userId, { onlineUsers });
      }
    }
  }

  const membersCountRow = db
    .prepare('SELECT COUNT(*) as c FROM chat_members WHERE chat_id = ?')
    .get(chatRow.id);

  const pendingReqRow =
    membership && (membership.role === 'owner' || hasPermission(membership, 'can_invite_users'))
      ? db.prepare("SELECT COUNT(*) as c FROM join_requests WHERE chat_id = ? AND status = 'pending'").get(chatRow.id)
      : null;

  const pinnedMsgRow = db
    .prepare('SELECT id, text, type, is_encrypted, sender_id, created_at FROM messages WHERE chat_id = ? AND is_pinned = 1 AND is_deleted = 0 ORDER BY pinned_at DESC LIMIT 1')
    .get(chatRow.id);

  const foldersRows = db
    .prepare('SELECT folder_id FROM folder_chats WHERE chat_id = ?')
    .all(chatRow.id);

  const userFolderIds = db
    .prepare('SELECT id FROM folders WHERE user_id = ?')
    .all(userId)
    .map((r) => r.id);
  const folderIds = foldersRows
    .map((r) => r.folder_id)
    .filter((id) => userFolderIds.includes(id));

  let linkedChat = null;
  if (chatRow.linked_chat_id) {
    const lc = db
      .prepare('SELECT id, title, username, type, subscribers_count FROM chats WHERE id = ?')
      .get(chatRow.linked_chat_id);
    if (lc) {
      linkedChat = {
        id: lc.id,
        title: lc.title,
        username: lc.username,
        type: lc.type,
        membersCount: lc.subscribers_count,
      };
    }
  }

  return {
    id: chatRow.id,
    type: chatRow.type,
    title,
    username,
    description: chatRow.description || '',
    avatarUrl: avatarUrl || null,
    isPublic: Boolean(chatRow.is_public),
    isEncrypted: Boolean(chatRow.is_encrypted),
    createdBy: chatRow.created_by,
    linkedChatId: chatRow.linked_chat_id || null,
    linkedChat,
    topicsEnabled: Boolean(chatRow.topics_enabled),
    slowModeSeconds: chatRow.slow_mode_seconds || 0,
    autoDeleteSeconds: chatRow.auto_delete_seconds || 0,
    inviteLinkCode:
      membership && (chatRow.is_public || membership.role === 'owner' || hasPermission(membership, 'can_invite_users'))
        ? chatRow.invite_link_code
        : null,
    requireJoinApproval: Boolean(chatRow.require_join_approval),
    membersCount: membersCountRow?.c || chatRow.subscribers_count || 0,
    pendingJoinRequestsCount: pendingReqRow?.c || 0,
    peerUser,
    lastMessage,
    lastMessageAt: chatRow.last_message_at || chatRow.created_at,
    pinnedMessage: pinnedMsgRow
      ? {
          id: pinnedMsgRow.id,
          type: pinnedMsgRow.type,
          text: pinnedMsgRow.is_encrypted ? '🔒 Encrypted message' : pinnedMsgRow.text,
          isEncrypted: Boolean(pinnedMsgRow.is_encrypted),
          createdAt: pinnedMsgRow.created_at,
        }
      : null,
    membership: membership
      ? {
          role: membership.role,
          permissions: getPermissionsForMember(membership),
          customTitle: membership.custom_title || '',
          joinedAt: membership.joined_at,
          lastReadMessageId: membership.last_read_message_id,
          unreadCount: membership.unread_count || 0,
          isPinned: Boolean(membership.is_pinned),
          pinnedAt: membership.pinned_at,
          isArchived: Boolean(membership.is_archived),
          mutedUntil: membership.muted_until,
          draftText: membership.draft_text || '',
          draftReplyToId: membership.draft_reply_to_id || null,
          draftUpdatedAt: membership.draft_updated_at,
          notificationsLevel: membership.notifications_level || 'all',
          backgroundUrl: membership.background_url || null,
        }
      : null,
    folderIds,
    createdAt: chatRow.created_at,
    updatedAt: chatRow.updated_at,
  };
}
