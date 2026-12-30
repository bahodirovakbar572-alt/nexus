export type PrivacyPref = 'everyone' | 'contacts' | 'nobody';
export type ChatType = 'dm' | 'secret' | 'group' | 'supergroup' | 'channel' | 'saved';
export type MessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'voice'
  | 'video_note'
  | 'file'
  | 'sticker'
  | 'gif'
  | 'system';

export interface SelfUser {
  id: string;
  email: string;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  twoFactorHint: string;
  privacy: {
    onlineStatus: PrivacyPref;
    profilePhoto: PrivacyPref;
    bio: PrivacyPref;
    invites: PrivacyPref;
    forwardLinks: PrivacyPref;
  };
  lastSeen: string | null;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  isOnline: boolean;
  lastSeen: string | null;
  statusHidden?: boolean;
  isDeleted?: boolean;
  blockedByMe?: boolean;
  blockedMe?: boolean;
  alias?: string;
  isFavorite?: boolean;
}

export interface UserSettings {
  theme: 'dark' | 'light' | 'system';
  accentColor: string;
  fontSize: number;
  bubbleRadius: number;
  glassIntensity: number;
  wallpaper: 'aurora' | 'midnight' | 'emerald' | 'sunset' | 'minimal';
  language: 'en' | 'ru' | 'uz' | 'es' | 'fr' | 'de';
  notificationsEnabled: boolean;
  soundEnabled: boolean;
  previewEnabled: boolean;
  groupNotifications: boolean;
  channelNotifications: boolean;
  loginNotifications: boolean;
  autoDownloadPhotos: boolean;
  autoDownloadVideos: boolean;
  autoDownloadFiles: boolean;
  autoDownloadVoice: boolean;
  dataSaver: boolean;
  mediaCacheLimitMb: number;
  enterToSend: boolean;
  spellcheck: boolean;
  showTimestamps: boolean;
  compactMode: boolean;
  backupEnabled: boolean;
  lastBackupAt: string | null;
  updatedAt?: string;
}

export interface SessionItem {
  id: string;
  deviceName: string;
  deviceType: string;
  browser: string;
  os: string;
  ipAddress: string;
  locationLabel: string;
  pushEnabled: boolean;
  isCurrent: boolean;
  keyFingerprint: string | null;
  createdAt: string;
  lastActiveAt: string;
}

export interface DeviceKeyInfo {
  id?: string;
  userId?: string;
  sessionId: string;
  isCurrent?: boolean;
  deviceLabel: string;
  browser?: string;
  os?: string;
  identityKeyPub?: JsonWebKey;
  signingKeyPub?: JsonWebKey;
  fingerprint: string;
  lastActiveAt?: string;
  createdAt?: string;
}

export interface MemberPermissions {
  can_post: boolean;
  can_edit_messages: boolean;
  can_delete_messages: boolean;
  can_ban_users: boolean;
  can_invite_users: boolean;
  can_pin_messages: boolean;
  can_manage_topics: boolean;
  can_change_info: boolean;
  can_manage_admins: boolean;
}

export interface ChatMembership {
  role: 'owner' | 'admin' | 'member' | 'subscriber';
  permissions: MemberPermissions;
  customTitle: string;
  joinedAt: string;
  lastReadMessageId: string | null;
  unreadCount: number;
  isPinned: boolean;
  pinnedAt: string | null;
  isArchived: boolean;
  mutedUntil: string | null;
  draftText: string;
  draftReplyToId: string | null;
  draftUpdatedAt: string | null;
  notificationsLevel: 'all' | 'mentions' | 'none';
  backgroundUrl: string | null;
}

export interface AttachmentMeta {
  id: string;
  url: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  isEncrypted?: boolean;
  encMetadata?: {
    iv: string;
    originalMimeType: string;
    originalName: string;
    key?: string; // stored only inside E2EE encrypted payload, never plaintext!
  } | null;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  stickerId?: string;
}

export interface ReactionEntry {
  emoji: string;
  count: number;
  reactedByMe: boolean;
  userIds: string[];
}

export interface EncryptedPayload {
  v: 1;
  alg: 'ECDH-P256-HKDF-AES256GCM';
  mode: 'secret' | 'group';
  iv: string;
  ciphertext: string;
  senderSessionId: string;
  senderPub?: JsonWebKey;
  keyVersion?: number;
  recipientEnvelopes?: Record<string, { iv: string; wrappedKey: string; senderPub: JsonWebKey }>;
}

export interface Message {
  id: string;
  chatId: string;
  senderId: string | null;
  sender: PublicUser | null;
  topicId: string | null;
  replyToId: string | null;
  replyTo: {
    id: string;
    senderId: string | null;
    senderName: string;
    type: MessageType;
    text: string;
    isEncrypted: boolean;
    isDeleted: boolean;
  } | null;
  forwardedFrom: {
    senderName: string;
    senderUsername: string | null;
    chatTitle: string | null;
    originalDate: string;
  } | null;
  type: MessageType;
  text: string;
  isEncrypted: boolean;
  encryptedPayload: EncryptedPayload | null;
  decryptedText?: string;
  decryptedAttachments?: AttachmentMeta[];
  decryptFailed?: boolean;
  attachments: AttachmentMeta[];
  reactions: ReactionEntry[];
  isPinned: boolean;
  pinnedAt: string | null;
  isEdited: boolean;
  editedAt: string | null;
  isDeleted: boolean;
  deletedForEveryone: boolean;
  viewsCount: number;
  readByOthersCount: number;
  scheduledAt: string | null;
  expiresAt: string | null;
  status: 'sent' | 'scheduled';
  createdAt: string;
  chatTitle?: string;
  chatType?: ChatType;
}

export interface Chat {
  id: string;
  type: ChatType;
  title: string;
  username: string | null;
  description: string;
  avatarUrl: string | null;
  isPublic: boolean;
  isEncrypted: boolean;
  createdBy: string | null;
  linkedChatId: string | null;
  linkedChat: {
    id: string;
    title: string;
    username: string | null;
    type: ChatType;
    membersCount: number;
  } | null;
  topicsEnabled: boolean;
  slowModeSeconds: number;
  autoDeleteSeconds: number;
  inviteLinkCode: string | null;
  requireJoinApproval: boolean;
  membersCount: number;
  pendingJoinRequestsCount: number;
  peerUser: PublicUser | null;
  lastMessage: Message | null;
  lastMessageAt: string;
  pinnedMessage: {
    id: string;
    type: MessageType;
    text: string;
    isEncrypted: boolean;
    createdAt: string;
  } | null;
  membership: ChatMembership | null;
  folderIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatMemberItem {
  user: PublicUser;
  role: 'owner' | 'admin' | 'member' | 'subscriber';
  permissions: MemberPermissions;
  customTitle: string;
  joinedAt: string;
}

export interface Topic {
  id: string;
  chatId: string;
  title: string;
  iconColor: string;
  iconEmoji: string;
  isClosed: boolean;
  isPinned: boolean;
  messageCount: number;
  createdAt: string;
}

export interface JoinRequest {
  id: string;
  user: PublicUser;
  message: string;
  createdAt: string;
}

export interface Folder {
  id: string;
  name: string;
  icon: string;
  color: string;
  sortOrder: number;
  filters: { types?: ChatType[]; unreadOnly?: boolean };
  chatIds: string[];
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, any>;
  isRead: boolean;
  createdAt: string;
}

export interface ChannelStats {
  subscribers: number;
  totalPosts: number;
  totalViews: number;
  totalReactions: number;
  avgViewsPerPost: number;
  engagementRate: number;
  viewsSeries: Array<{ id: string; label: string; views: number; preview: string }>;
  topPosts: Array<{ id: string; preview: string; views: number; createdAt: string }>;
}

export type SettingsSection =
  | 'profile'
  | 'account'
  | 'privacy'
  | 'sessions'
  | 'notifications'
  | 'storage'
  | 'chat'
  | 'appearance'
  | 'language'
  | 'devices'
  | 'help'
  | 'about';
