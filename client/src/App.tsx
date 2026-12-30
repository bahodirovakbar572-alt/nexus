import React, { useState, useEffect, useRef, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import { ShieldCheck, MessageSquarePlus, Radio, Users } from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api/client';
import {
  decryptGroupMessagePayload,
  decryptSecretMessagePayload,
  encryptGroupMessagePayload,
  encryptSecretMessagePayload,
  ensureDeviceIdentity,
  generateAndWrapGroupKey,
  getCachedGroupKey,
  unwrapAndCacheGroupKey,
  type LocalDeviceIdentity,
} from './crypto/e2ee';
import { hexToRgbString, playNotificationChime } from './utils/media';
import { t } from './i18n/translations';
import { AuthScreen } from './components/AuthScreen';
import { Sidebar } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { RightPanel } from './components/RightPanel';
import { SettingsModal } from './components/SettingsModal';
import {
  FolderManagerModal,
  ForwardModal,
  MediaViewer,
  NewChatModal,
  NotificationsModal,
  ReportModal,
  SafetyVerificationModal,
  ScheduleModal,
} from './components/Modals';
import type {
  AppNotification,
  AttachmentMeta,
  Chat,
  Folder,
  Message,
  SelfUser,
  Topic,
  UserSettings,
} from './types';

const DEFAULT_SETTINGS: UserSettings = {
  theme: 'dark',
  accentColor: '#22d3ee',
  fontSize: 14,
  bubbleRadius: 18,
  glassIntensity: 18,
  wallpaper: 'aurora',
  language: 'en',
  notificationsEnabled: true,
  soundEnabled: true,
  previewEnabled: true,
  groupNotifications: true,
  channelNotifications: true,
  loginNotifications: true,
  autoDownloadPhotos: true,
  autoDownloadVideos: true,
  autoDownloadFiles: false,
  autoDownloadVoice: true,
  dataSaver: false,
  mediaCacheLimitMb: 512,
  enterToSend: true,
  spellcheck: true,
  showTimestamps: true,
  compactMode: false,
  backupEnabled: false,
  lastBackupAt: null,
};

interface Toast {
  id: number;
  message: string;
  type: 'info' | 'error' | 'success';
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<SelfUser | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [identity, setIdentity] = useState<LocalDeviceIdentity | null>(null);

  const [chats, setChats] = useState<Chat[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messagesByChat, setMessagesByChat] = useState<Record<string, Message[]>>({});
  const [decryptedPreviews, setDecryptedPreviews] = useState<Record<string, string>>({});
  const [topics, setTopics] = useState<Topic[]>([]);
  const [activeTopicId, setActiveTopicId] = useState<string | null>(null);
  const [typingMap, setTypingMap] = useState<Record<string, { displayName: string; mode?: string }>>({});
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  const [showRightPanel, setShowRightPanel] = useState(false);
  const [mobileView, setMobileView] = useState<'list' | 'chat' | 'info'>('list');
  const [jumpToMessageId, setJumpToMessageId] = useState<string | null>(null);
  const [searchTrigger, setSearchTrigger] = useState(0);

  // Modals
  const [newChatMode, setNewChatMode] = useState<'dm' | 'secret' | 'group' | 'channel' | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [forwardIds, setForwardIds] = useState<string[] | null>(null);
  const [scheduleCallback, setScheduleCallback] = useState<((iso: string) => void) | null>(null);
  const [mediaViewer, setMediaViewer] = useState<{ att: AttachmentMeta; url: string } | null>(null);
  const [reportTarget, setReportTarget] = useState<{ type: 'user' | 'chat' | 'message'; id: string; label: string } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const socketRef = useRef<Socket | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const draftTimers = useRef<Record<string, any>>({});
  const typingTimers = useRef<Record<string, any>>({});

  const addToast = useCallback((message: string, type: 'info' | 'error' | 'success' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3600);
  }, []);

  // Apply Liquid Glass Theme, Accent Color, Font Size, Blur Intensity
  useEffect(() => {
    const root = document.documentElement;
    const isLight =
      settings.theme === 'light' ||
      (settings.theme === 'system' && window.matchMedia?.('(prefers-color-scheme: light)').matches);
    root.classList.toggle('light', isLight);
    root.classList.toggle('dark', !isLight);
    root.style.setProperty('--accent', settings.accentColor || '#22d3ee');
    root.style.setProperty('--accent-rgb', hexToRgbString(settings.accentColor || '#22d3ee'));
    root.style.setProperty('--accent-soft', `rgba(${hexToRgbString(settings.accentColor || '#22d3ee')}, 0.14)`);
    root.style.setProperty('--accent-border', `rgba(${hexToRgbString(settings.accentColor || '#22d3ee')}, 0.38)`);
    root.style.setProperty('--glass-blur', `${settings.glassIntensity || 18}px`);
    root.style.setProperty('--chat-font-size', `${settings.fontSize || 14}px`);
    root.style.setProperty('--bubble-radius', `${settings.bubbleRadius || 18}px`);
  }, [settings]);

  // Register E2EE device identity on login/boot
  const initIdentity = useCallback(async (sid: string) => {
    try {
      const id = await ensureDeviceIdentity(sid);
      setIdentity(id);
      await api('/api/account/device-keys', {
        method: 'POST',
        body: JSON.stringify({
          identityKeyPub: id.identityPublicJwk,
          signingKeyPub: id.signingPublicJwk,
          fingerprint: id.fingerprint,
          deviceLabel: `${navigator.platform || 'Web'} Browser`,
        }),
      });
      return id;
    } catch (err) {
      console.error('[E2EE init]', err);
      return null;
    }
  }, []);

  // Decrypt helper
  const decryptMessageIfNeeded = useCallback(
    async (msg: Message, idOverride?: LocalDeviceIdentity | null): Promise<Message> => {
      const activeId = idOverride || identity;
      if (!msg.isEncrypted || !msg.encryptedPayload || msg.isDeleted || !activeId) return msg;
      try {
        let plain: { text: string; attachments?: AttachmentMeta[] } | null = null;
        if (msg.encryptedPayload.mode === 'secret') {
          plain = await decryptSecretMessagePayload(msg.encryptedPayload, activeId);
        } else {
          const kv = msg.encryptedPayload.keyVersion || 1;
          let gKey = await getCachedGroupKey(activeId.sessionId, msg.chatId, kv);
          if (!gKey) {
            const kRes = await api(`/api/chats/${msg.chatId}/keys/mine`);
            const found = (kRes.keys || []).find((k: any) => k.keyVersion === kv);
            if (found?.encryptedGroupKey) {
              gKey = await unwrapAndCacheGroupKey(activeId, msg.chatId, kv, found.encryptedGroupKey);
            }
          }
          if (gKey) plain = await decryptGroupMessagePayload(msg.encryptedPayload, gKey);
        }
        if (plain) {
          setDecryptedPreviews((p) => ({
            ...p,
            [msg.id]: plain!.text || (plain!.attachments?.length ? '🔒 Encrypted attachment' : '🔒 Encrypted'),
          }));
          return {
            ...msg,
            decryptedText: plain.text,
            decryptedAttachments: plain.attachments || [],
            decryptFailed: false,
          };
        }
        return { ...msg, decryptFailed: true };
      } catch {
        return { ...msg, decryptFailed: true };
      }
    },
    [identity]
  );

  const loadWorkspaceData = useCallback(
    async (idOverride?: LocalDeviceIdentity | null) => {
      const [cRes, fRes, nRes] = await Promise.all([
        api('/api/chats'),
        api('/api/account/folders'),
        api('/api/account/notifications'),
      ]);
      const loadedChats: Chat[] = cRes.chats || [];
      setChats(loadedChats);
      setFolders(fRes.folders || []);
      setNotifications(nRes.notifications || []);
      setUnreadNotifications(nRes.unreadCount || 0);

      // Decrypt previews for encrypted last messages
      for (const ch of loadedChats) {
        if (ch.lastMessage?.isEncrypted) {
          decryptMessageIfNeeded(ch.lastMessage, idOverride);
        }
      }
    },
    [decryptMessageIfNeeded]
  );

  // Boot session
  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    api('/api/auth/me')
      .then(async (res) => {
        setUser(res.user);
        setSessionId(res.sessionId);
        setSettings({ ...DEFAULT_SETTINGS, ...(res.settings || {}) });
        const id = await initIdentity(res.sessionId);
        await loadWorkspaceData(id);
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setBooting(false));
  }, []);

  // Invite link hash handling (#invite=CODE)
  useEffect(() => {
    if (!user) return;
    const match = window.location.hash.match(/invite=([A-Za-z0-9_-]+)/);
    if (!match) return;
    const code = match[1];
    window.history.replaceState(null, '', window.location.pathname);
    api(`/api/chats/join-invite/${encodeURIComponent(code)}`, { method: 'POST' })
      .then(async (res) => {
        if (res.pendingApproval) {
          addToast(`Join request sent to "${res.title}"`, 'info');
        } else if (res.chat) {
          await loadWorkspaceData();
          setActiveChatId(res.chat.id);
          setMobileView('chat');
          addToast(`Joined ${res.chat.title}!`, 'success');
        }
      })
      .catch((err) => addToast(err.message, 'error'));
  }, [user, loadWorkspaceData, addToast]);

  // Socket.IO Real-Time Connection
  useEffect(() => {
    const token = getStoredToken();
    if (!user || !token) return;

    const socket = io(import.meta.env.VITE_SOCKET_URL || window.location.origin, {
      auth: { token },
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    socket.on('message:new', async (rawMsg: Message) => {
      const msg = await decryptMessageIfNeeded(rawMsg);
      setMessagesByChat((prev) => {
        const list = prev[msg.chatId] || [];
        if (list.some((m) => m.id === msg.id)) return prev;
        return { ...prev, [msg.chatId]: [...list, msg] };
      });
      if (msg.senderId !== user.id) {
        if (msg.chatId === activeChatId) {
          api(`/api/messages/chat/${msg.chatId}/read`, { method: 'POST' }).catch(() => {});
        } else {
          if (settings.soundEnabled) playNotificationChime('incoming');
          if (settings.notificationsEnabled) {
            const snippet = settings.previewEnabled
              ? msg.isEncrypted
                ? msg.decryptedText || 'Encrypted message'
                : msg.text || 'Sent an attachment'
              : 'New message';
            addToast(`${msg.sender?.displayName || 'NEXUS'}: ${snippet.slice(0, 60)}`, 'info');
          }
        }
      }
    });

    socket.on('message:updated', async (rawMsg: Message) => {
      const msg = await decryptMessageIfNeeded(rawMsg);
      setMessagesByChat((prev) => ({
        ...prev,
        [msg.chatId]: (prev[msg.chatId] || []).map((m) => (m.id === msg.id ? msg : m)),
      }));
    });

    socket.on('message:deleted', ({ chatId, messageId, forEveryone }: any) => {
      setMessagesByChat((prev) => {
        const list = prev[chatId] || [];
        if (forEveryone) {
          return {
            ...prev,
            [chatId]: list.map((m) =>
              m.id === messageId
                ? { ...m, isDeleted: true, text: '', decryptedText: '', attachments: [], decryptedAttachments: [] }
                : m
            ),
          };
        }
        return { ...prev, [chatId]: list.filter((m) => m.id !== messageId) };
      });
    });

    socket.on('message:reactions', ({ chatId, messageId, reactions }: any) => {
      setMessagesByChat((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] || []).map((m) => (m.id === messageId ? { ...m, reactions } : m)),
      }));
    });

    socket.on('message:pinned', ({ chatId, messageId, isPinned }: any) => {
      setMessagesByChat((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] || []).map((m) => (m.id === messageId ? { ...m, isPinned } : m)),
      }));
    });

    socket.on('messages:read', ({ chatId, messageIds }: any) => {
      const idSet = new Set(messageIds || []);
      setMessagesByChat((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] || []).map((m) =>
          idSet.has(m.id) ? { ...m, readByOthersCount: Math.max(1, m.readByOthersCount || 1) } : m
        ),
      }));
    });

    socket.on('chat:updated', (updatedChat: Chat) => {
      setChats((prev) => {
        const exists = prev.some((c) => c.id === updatedChat.id);
        if (exists) return prev.map((c) => (c.id === updatedChat.id ? updatedChat : c));
        return [updatedChat, ...prev];
      });
      if (updatedChat.lastMessage?.isEncrypted) {
        decryptMessageIfNeeded(updatedChat.lastMessage);
      }
    });

    socket.on('chat:removed', ({ chatId }: any) => {
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      setActiveChatId((curr) => (curr === chatId ? null : curr));
    });

    socket.on('presence:update', ({ userId, isOnline, lastSeen }: any) => {
      setChats((prev) =>
        prev.map((c) =>
          c.peerUser && c.peerUser.id === userId
            ? { ...c, peerUser: { ...c.peerUser, isOnline, lastSeen } }
            : c
        )
      );
    });

    socket.on('typing:update', ({ chatId, userId, displayName, isTyping, mode }: any) => {
      if (userId === user.id) return;
      clearTimeout(typingTimers.current[chatId]);
      if (!isTyping) {
        setTypingMap((prev) => {
          const next = { ...prev };
          delete next[chatId];
          return next;
        });
      } else {
        setTypingMap((prev) => ({ ...prev, [chatId]: { displayName, mode } }));
        typingTimers.current[chatId] = setTimeout(() => {
          setTypingMap((prev) => {
            const next = { ...prev };
            delete next[chatId];
            return next;
          });
        }, 4500);
      }
    });

    socket.on('notification:new', (ntf: AppNotification) => {
      setNotifications((prev) => [ntf, ...prev]);
      setUnreadNotifications((c) => c + 1);
      addToast(`${ntf.title}: ${ntf.body}`, 'info');
    });

    socket.on('settings:updated', (newSet: UserSettings) => {
      setSettings((prev) => ({ ...prev, ...newSet }));
    });

    socket.on('session:revoked', ({ reason }: any) => {
      addToast(`Session ended: ${reason}`, 'error');
      setStoredToken(null);
      setUser(null);
      socket.disconnect();
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user, activeChatId, settings.soundEnabled, settings.notificationsEnabled, settings.previewEnabled, decryptMessageIfNeeded, addToast]);

  // Load messages & topics when selecting active chat
  const loadMessages = useCallback(
    async (chatId: string, topicId?: string | null) => {
      try {
        const qs = topicId ? `?topicId=${encodeURIComponent(topicId)}` : '';
        const res = await api(`/api/messages/chat/${chatId}${qs}`);
        const raw: Message[] = res.messages || [];
        const dec = await Promise.all(raw.map((m) => decryptMessageIfNeeded(m)));
        setMessagesByChat((prev) => ({ ...prev, [chatId]: dec }));
        await api(`/api/messages/chat/${chatId}/read`, { method: 'POST' }).catch(() => {});
        setChats((prev) =>
          prev.map((c) =>
            c.id === chatId && c.membership
              ? { ...c, membership: { ...c.membership, unreadCount: 0 } }
              : c
          )
        );
      } catch (err: any) {
        addToast(err.message, 'error');
      }
    },
    [decryptMessageIfNeeded, addToast]
  );

  useEffect(() => {
    if (!activeChatId) return;
    socketRef.current?.emit('chat:join', { chatId: activeChatId });
    loadMessages(activeChatId, activeTopicId);
    const ch = chats.find((c) => c.id === activeChatId);
    if (ch?.topicsEnabled) {
      api(`/api/chats/${activeChatId}/topics`)
        .then((r) => setTopics(r.topics || []))
        .catch(() => setTopics([]));
    } else {
      setTopics([]);
    }
  }, [activeChatId, activeTopicId]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && activeChatId) {
        e.preventDefault();
        setSearchTrigger((n) => n + 1);
      } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setSettingsOpen((o) => !o);
      } else if (e.key === 'Escape') {
        if (mediaViewer) setMediaViewer(null);
        else if (settingsOpen) setSettingsOpen(false);
        else if (newChatMode) setNewChatMode(null);
        else if (safetyOpen) setSafetyOpen(false);
        else if (foldersOpen) setFoldersOpen(false);
        else if (notificationsOpen) setNotificationsOpen(false);
        else if (forwardIds) setForwardIds(null);
        else if (reportTarget) setReportTarget(null);
      } else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        if (chats.length === 0) return;
        const idx = chats.findIndex((c) => c.id === activeChatId);
        const next = e.key === 'ArrowDown' ? (idx + 1) % chats.length : (idx - 1 + chats.length) % chats.length;
        setActiveChatId(chats[next].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, chats, activeChatId, mediaViewer, settingsOpen, newChatMode, safetyOpen, foldersOpen, notificationsOpen, forwardIds, reportTarget]);

  const activeChat = chats.find((c) => c.id === activeChatId) || null;
  const activeMessages = activeChatId ? messagesByChat[activeChatId] || [] : [];
  const tr = t(settings.language);

  // Handlers
  const handleSelectChat = (chatId: string, jumpMsgId?: string) => {
    setActiveChatId(chatId);
    setActiveTopicId(null);
    setMobileView('chat');
    setJumpToMessageId(jumpMsgId || null);
    if (jumpMsgId) setTimeout(() => setJumpToMessageId(null), 2200);
  };

  const handleSendMessage = async (payload: {
    type: string;
    text: string;
    topicId?: string | null;
    replyToId?: string | null;
    attachments?: AttachmentMeta[];
    scheduledAt?: string | null;
    expiresInSeconds?: number | null;
  }) => {
    if (!activeChat) return;
    try {
      let body: any = {
        ...payload,
        isEncrypted: activeChat.isEncrypted,
      };

      if (activeChat.isEncrypted && identity) {
        if (activeChat.type === 'secret') {
          const dkRes = await api(`/api/chats/${activeChat.id}/device-keys`);
          const encryptedPayload = await encryptSecretMessagePayload(
            { text: payload.text, attachments: payload.attachments },
            identity,
            dkRes.keys || []
          );
          body = {
            ...payload,
            text: '',
            attachments: [],
            isEncrypted: true,
            encryptedPayload,
          };
        } else {
          // Encrypted Group
          let groupKey = await getCachedGroupKey(identity.sessionId, activeChat.id, 1);
          if (!groupKey) {
            const kRes = await api(`/api/chats/${activeChat.id}/keys/mine`);
            const existing = (kRes.keys || [])[0];
            if (existing?.encryptedGroupKey) {
              groupKey = await unwrapAndCacheGroupKey(
                identity,
                activeChat.id,
                existing.keyVersion,
                existing.encryptedGroupKey
              );
            }
          }
          if (!groupKey) {
            const dkRes = await api(`/api/chats/${activeChat.id}/device-keys`);
            const wrapped = await generateAndWrapGroupKey(identity, activeChat.id, 1, dkRes.keys || []);
            await api(`/api/chats/${activeChat.id}/keys`, {
              method: 'POST',
              body: JSON.stringify({ keyVersion: 1, envelopes: wrapped.envelopes }),
            });
            groupKey = wrapped.rawKeyB64;
          }
          const encryptedPayload = await encryptGroupMessagePayload(
            { text: payload.text, attachments: payload.attachments },
            identity,
            groupKey,
            1
          );
          body = {
            ...payload,
            text: '',
            attachments: [],
            isEncrypted: true,
            encryptedPayload,
          };
        }
      }

      const res = await api(`/api/messages/chat/${activeChat.id}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (settings.soundEnabled) playNotificationChime('sent');
      if (payload.scheduledAt) {
        addToast(`Scheduled for ${new Date(payload.scheduledAt).toLocaleString()}`, 'success');
      } else if (res.message) {
        const dec = await decryptMessageIfNeeded(res.message);
        setMessagesByChat((prev) => {
          const list = prev[activeChat.id] || [];
          if (list.some((m) => m.id === dec.id)) return prev;
          return { ...prev, [activeChat.id]: [...list, dec] };
        });
      }
    } catch (err: any) {
      addToast(err.message, 'error');
    }
  };

  const handleEditMessage = async (messageId: string, newText: string) => {
    if (!activeChat) return;
    try {
      if (activeChat.isEncrypted && identity) {
        const dkRes = await api(`/api/chats/${activeChat.id}/device-keys`);
        const encryptedPayload = await encryptSecretMessagePayload({ text: newText }, identity, dkRes.keys || []);
        await api(`/api/messages/${messageId}`, { method: 'PATCH', body: JSON.stringify({ encryptedPayload }) });
      } else {
        await api(`/api/messages/${messageId}`, { method: 'PATCH', body: JSON.stringify({ text: newText }) });
      }
    } catch (err: any) {
      addToast(err.message, 'error');
    }
  };

  const handleDeleteMessage = async (messageId: string, forEveryone: boolean) => {
    try {
      await api(`/api/messages/${messageId}?forEveryone=${forEveryone}`, { method: 'DELETE' });
    } catch (err: any) {
      addToast(err.message, 'error');
    }
  };

  const handleBulkDelete = async (messageIds: string[], forEveryone: boolean) => {
    try {
      await api('/api/messages/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ messageIds, forEveryone }),
      });
      addToast(`Deleted ${messageIds.length} message(s)`, 'info');
    } catch (err: any) {
      addToast(err.message, 'error');
    }
  };

  const handleForward = async (targetChatIds: string[]) => {
    if (!forwardIds) return;
    try {
      const r = await api('/api/messages/forward', {
        method: 'POST',
        body: JSON.stringify({ messageIds: forwardIds, targetChatIds }),
      });
      addToast(`Forwarded ${r.forwardedCount} message(s)`, 'success');
      setForwardIds(null);
    } catch (err: any) {
      addToast(err.message, 'error');
    }
  };

  const handleChatPrefUpdate = async (chatId: string, patch: any) => {
    try {
      const res = await api(`/api/chats/${chatId}/preferences`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setChats((prev) => prev.map((c) => (c.id === chatId ? res.chat : c)));
    } catch (err: any) {
      addToast(err.message, 'error');
    }
  };

  const handleDraftChange = (chatId: string, draftText: string) => {
    clearTimeout(draftTimers.current[chatId]);
    draftTimers.current[chatId] = setTimeout(() => {
      api(`/api/chats/${chatId}/preferences`, {
        method: 'PATCH',
        body: JSON.stringify({ draftText }),
      }).catch(() => {});
    }, 500);
  };

  const handleDeleteChat = async (chatId: string) => {
    if (!confirm('Leave or delete this conversation?')) return;
    try {
      await api(`/api/chats/${chatId}`, { method: 'DELETE' });
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      if (activeChatId === chatId) {
        setActiveChatId(null);
        setMobileView('list');
      }
    } catch (err: any) {
      addToast(err.message, 'error');
    }
  };

  const handleSettingsChange = async (patch: Partial<UserSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    try {
      const res = await api('/api/account/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSettings((prev) => ({ ...prev, ...res.settings }));
    } catch (err: any) {
      addToast(err.message, 'error');
    }
  };

  const handleLogout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    socketRef.current?.disconnect();
    setStoredToken(null);
    setUser(null);
    setChats([]);
    setActiveChatId(null);
    setMessagesByChat({});
  };

  if (booting) {
    return (
      <div className="w-full h-full wallpaper-aurora flex items-center justify-center">
        <div className="glass-strong rounded-3xl px-8 py-6 flex flex-col items-center gap-3 animate-fade">
          <div
            className="w-12 h-12 rounded-2xl flex items-center justify-center animate-pulse"
            style={{ background: 'linear-gradient(135deg, var(--accent), #6366f1)' }}
          >
            <svg width="26" height="26" viewBox="0 0 64 64" fill="none">
              <path d="M16 46V18l32 28V18" stroke="white" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <span className="text-xs opacity-70">Loading NEXUS...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={async (res) => {
          setUser(res.user);
          setSessionId(res.sessionId);
          setSettings({ ...DEFAULT_SETTINGS, ...(res.settings || {}) });
          const id = await initIdentity(res.sessionId);
          await loadWorkspaceData(id);
        }}
      />
    );
  }

  return (
    <div className={`w-full h-full wallpaper-${settings.wallpaper} flex overflow-hidden relative`}>
      {/* Main Floating Liquid Glass Frame */}
      <div className="w-full h-full flex overflow-hidden glass-panel border-0">
        {/* LEFT PANEL: Chat List */}
        <div
          className={`h-full shrink-0 w-full md:w-[330px] lg:w-[360px] ${
            mobileView === 'list' ? 'flex' : 'hidden md:flex'
          }`}
        >
          <Sidebar
            user={user}
            lang={settings.language}
            chats={chats}
            folders={folders}
            activeChatId={activeChatId}
            typingMap={typingMap}
            unreadNotifications={unreadNotifications}
            searchInputRef={searchInputRef}
            decryptedPreviews={decryptedPreviews}
            onSelectChat={handleSelectChat}
            onOpenNewChat={(m) => setNewChatMode(m)}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenNotifications={() => setNotificationsOpen(true)}
            onOpenFolders={() => setFoldersOpen(true)}
            onChatPrefUpdate={handleChatPrefUpdate}
            onDeleteChat={handleDeleteChat}
            onStartDirect={async (peerUserId, secret) => {
              const res = await api('/api/chats', {
                method: 'POST',
                body: JSON.stringify({ type: secret ? 'secret' : 'dm', peerUserId }),
              });
              setChats((prev) => (prev.some((c) => c.id === res.chat.id) ? prev : [res.chat, ...prev]));
              handleSelectChat(res.chat.id);
            }}
            onJoinPublicChat={async (chatId) => {
              const res = await api(`/api/chats/${chatId}/join`, { method: 'POST' });
              setChats((prev) => (prev.some((c) => c.id === res.chat.id) ? prev : [res.chat, ...prev]));
              handleSelectChat(res.chat.id);
              addToast('Joined!', 'success');
            }}
            onAddChatToFolder={async (folderId, chatId) => {
              await api(`/api/account/folders/${folderId}/chats/${chatId}`, { method: 'POST' });
              const fRes = await api('/api/account/folders');
              setFolders(fRes.folders || []);
              addToast('Added to folder', 'success');
            }}
            onLogout={handleLogout}
          />
        </div>

        {/* CENTER PANEL: Conversation */}
        <div
          className={`flex-1 h-full min-w-0 ${
            mobileView === 'chat' ? 'flex' : 'hidden md:flex'
          }`}
        >
          {activeChat ? (
            <ChatView
              chat={activeChat}
              me={user}
              settings={settings}
              messages={activeMessages}
              topics={topics}
              activeTopicId={activeTopicId}
              typingInfo={typingMap[activeChat.id]}
              showRightPanel={showRightPanel}
              jumpToMessageId={jumpToMessageId}
              searchTrigger={searchTrigger}
              onBackMobile={() => setMobileView('list')}
              onToggleRightPanel={() => {
                if (window.innerWidth < 1024) {
                  setMobileView('info');
                  setShowRightPanel(true);
                } else {
                  setShowRightPanel((v) => !v);
                }
              }}
              onSelectTopic={(tid) => setActiveTopicId(tid)}
              onCreateTopic={async (title) => {
                const r = await api(`/api/chats/${activeChat.id}/topics`, {
                  method: 'POST',
                  body: JSON.stringify({ title }),
                });
                setTopics((prev) => [...prev, r.topic]);
                addToast('Topic created!', 'success');
              }}
              onSendMessage={handleSendMessage}
              onEditMessage={handleEditMessage}
              onDeleteMessage={handleDeleteMessage}
              onBulkDelete={handleBulkDelete}
              onForwardOpen={(ids) => setForwardIds(ids)}
              onSaveMessage={async (messageId) => {
                await api(`/api/messages/${messageId}/save`, { method: 'POST' });
                addToast('Saved to Saved Messages', 'success');
              }}
              onPinMessage={async (messageId) => {
                await api(`/api/messages/${messageId}/pin`, { method: 'POST' });
              }}
              onReact={async (messageId, emoji) => {
                await api(`/api/messages/${messageId}/reactions`, {
                  method: 'POST',
                  body: JSON.stringify({ emoji }),
                });
              }}
              onDraftChange={(txt) => handleDraftChange(activeChat.id, txt)}
              onTyping={(mode) => socketRef.current?.emit('typing:start', { chatId: activeChat.id, mode })}
              onTypingStop={() => socketRef.current?.emit('typing:stop', { chatId: activeChat.id })}
              onOpenSafety={() => setSafetyOpen(true)}
              onOpenMedia={(att, url) => setMediaViewer({ att, url })}
              onOpenReport={(type, id, label) => setReportTarget({ type, id, label })}
              onOpenSchedule={(cb) => setScheduleCallback(() => cb)}
              onToast={addToast}
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
              <div className="glass-strong rounded-3xl p-8 max-w-md space-y-4">
                <div
                  className="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center shadow-2xl border border-white/25"
                  style={{ background: 'linear-gradient(135deg, var(--accent), #6366f1)' }}
                >
                  <svg width="34" height="34" viewBox="0 0 64 64" fill="none">
                    <path d="M16 46V18l32 28V18" stroke="white" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <h2 className="text-xl font-bold">{tr.selectChatTitle}</h2>
                <p className="text-xs opacity-70 leading-relaxed">{tr.selectChatSubtitle}</p>
                <div className="grid grid-cols-2 gap-2 pt-2">
                  <button
                    onClick={() => setNewChatMode('dm')}
                    className="glass-card rounded-2xl py-2.5 px-3 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <MessageSquarePlus size={15} className="text-cyan-400" /> Direct Chat
                  </button>
                  <button
                    onClick={() => setNewChatMode('secret')}
                    className="glass-card rounded-2xl py-2.5 px-3 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ShieldCheck size={15} className="text-emerald-400" /> Secret E2EE
                  </button>
                  <button
                    onClick={() => setNewChatMode('group')}
                    className="glass-card rounded-2xl py-2.5 px-3 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Users size={15} className="text-indigo-400" /> New Group
                  </button>
                  <button
                    onClick={() => setNewChatMode('channel')}
                    className="glass-card rounded-2xl py-2.5 px-3 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Radio size={15} className="text-amber-400" /> New Channel
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT PANEL: Info, Shared Media, Group/Channel Management */}
        {activeChat && showRightPanel && (
          <div
            className={`h-full shrink-0 w-full lg:w-[340px] ${
              mobileView === 'info' ? 'flex' : 'hidden lg:flex'
            }`}
          >
            <RightPanel
              chat={activeChat}
              me={user}
              allChats={chats}
              myFingerprint={identity?.fingerprint || ''}
              onClose={() => {
                setShowRightPanel(false);
                if (mobileView === 'info') setMobileView('chat');
              }}
              onChatPrefUpdate={(patch) => handleChatPrefUpdate(activeChat.id, patch)}
              onRefreshChat={async () => {
                const res = await api(`/api/chats/${activeChat.id}`);
                setChats((prev) => prev.map((c) => (c.id === activeChat.id ? res.chat : c)));
              }}
              onDeleteChat={() => handleDeleteChat(activeChat.id)}
              onOpenSafety={() => setSafetyOpen(true)}
              onOpenReport={(type, id, label) => setReportTarget({ type, id, label })}
              onOpenMedia={(att, url) => setMediaViewer({ att, url })}
              onJumpToMessage={(mid) => {
                setJumpToMessageId(mid);
                if (mobileView === 'info') setMobileView('chat');
                setTimeout(() => setJumpToMessageId(null), 2200);
              }}
              onSelectChat={handleSelectChat}
              onToast={addToast}
            />
          </div>
        )}
      </div>

      {/* Modals */}
      {newChatMode && (
        <NewChatModal
          initialMode={newChatMode}
          onClose={() => setNewChatMode(null)}
          onChatCreated={(chat) => {
            setChats((prev) => (prev.some((c) => c.id === chat.id) ? prev : [chat, ...prev]));
            handleSelectChat(chat.id);
          }}
          onToast={addToast}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          user={user}
          settings={settings}
          myFingerprint={identity?.fingerprint || ''}
          onClose={() => setSettingsOpen(false)}
          onUserChange={(u) => setUser(u)}
          onSettingsChange={handleSettingsChange}
          onOpenFolders={() => setFoldersOpen(true)}
          onAccountDeleted={() => {
            setStoredToken(null);
            setUser(null);
            setSettingsOpen(false);
            addToast('Account deleted', 'info');
          }}
          onToast={addToast}
        />
      )}

      {foldersOpen && (
        <FolderManagerModal
          folders={folders}
          chats={chats}
          onClose={() => setFoldersOpen(false)}
          onChanged={async () => {
            const fRes = await api('/api/account/folders');
            setFolders(fRes.folders || []);
          }}
          onToast={addToast}
        />
      )}

      {notificationsOpen && (
        <NotificationsModal
          notifications={notifications}
          onClose={() => setNotificationsOpen(false)}
          onReadAll={async () => {
            await api('/api/account/notifications/read-all', { method: 'POST' });
            setNotifications((p) => p.map((n) => ({ ...n, isRead: true })));
            setUnreadNotifications(0);
          }}
          onClearAll={async () => {
            await api('/api/account/notifications', { method: 'DELETE' });
            setNotifications([]);
            setUnreadNotifications(0);
          }}
        />
      )}

      {forwardIds && (
        <ForwardModal
          chats={chats}
          count={forwardIds.length}
          onClose={() => setForwardIds(null)}
          onForward={handleForward}
        />
      )}

      {scheduleCallback && (
        <ScheduleModal
          onClose={() => setScheduleCallback(null)}
          onSchedule={(iso) => {
            scheduleCallback(iso);
            setScheduleCallback(null);
          }}
        />
      )}

      {safetyOpen && activeChat && (
        <SafetyVerificationModal
          chat={activeChat}
          myFingerprint={identity?.fingerprint || ''}
          onClose={() => setSafetyOpen(false)}
          onToast={addToast}
        />
      )}

      {mediaViewer && (
        <MediaViewer
          attachment={mediaViewer.att}
          resolvedUrl={mediaViewer.url}
          onClose={() => setMediaViewer(null)}
        />
      )}

      {reportTarget && (
        <ReportModal
          targetType={reportTarget.type}
          targetId={reportTarget.id}
          label={reportTarget.label}
          onClose={() => setReportTarget(null)}
          onToast={addToast}
        />
      )}

      {/* Toasts */}
      <div className="fixed top-4 right-4 z-[80] flex flex-col gap-2 pointer-events-none">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`glass-strong rounded-2xl px-4 py-2.5 text-xs font-medium shadow-2xl animate-msg border max-w-xs ${
              toast.type === 'error'
                ? 'border-rose-500/45 text-rose-200'
                : toast.type === 'success'
                ? 'border-emerald-500/45 text-emerald-200'
                : 'border-cyan-400/35'
            }`}
          >
            {toast.message}
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
