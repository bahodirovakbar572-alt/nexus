import React, { useState, useEffect, useRef } from 'react';
import {
  Menu,
  Search,
  X,
  Plus,
  Settings,
  Bookmark,
  Bell,
  Users,
  Radio,
  ShieldCheck,
  LogOut,
  Pin,
  Archive,
  VolumeX,
  Volume2,
  FolderPlus,
  Trash2,
  Check,
  CheckCheck,
  MessageSquarePlus,
  MailOpen,
  User as UserIcon,
} from 'lucide-react';
import { api } from '../api/client';
import { Avatar } from './Avatar';
import { formatChatListTime } from '../utils/media';
import type { Chat, Folder, Message, PublicUser, SelfUser } from '../types';
import { t, type LangCode } from '../i18n/translations';

interface SidebarProps {
  user: SelfUser;
  lang: LangCode;
  chats: Chat[];
  folders: Folder[];
  activeChatId: string | null;
  typingMap: Record<string, { displayName: string; mode?: string }>;
  unreadNotifications: number;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onSelectChat: (chatId: string, jumpToMessageId?: string) => void;
  onOpenNewChat: (mode: 'dm' | 'secret' | 'group' | 'channel') => void;
  onOpenSettings: () => void;
  onOpenNotifications: () => void;
  onOpenFolders: () => void;
  onChatPrefUpdate: (chatId: string, patch: any) => void;
  onDeleteChat: (chatId: string) => void;
  onStartDirect: (userId: string, secret?: boolean) => void;
  onJoinPublicChat: (chatId: string) => void;
  onAddChatToFolder: (folderId: string, chatId: string) => void;
  onLogout: () => void;
  decryptedPreviews: Record<string, string>;
}

export const Sidebar: React.FC<SidebarProps> = ({
  user,
  lang,
  chats,
  folders,
  activeChatId,
  typingMap,
  unreadNotifications,
  searchInputRef,
  onSelectChat,
  onOpenNewChat,
  onOpenSettings,
  onOpenNotifications,
  onOpenFolders,
  onChatPrefUpdate,
  onDeleteChat,
  onStartDirect,
  onJoinPublicChat,
  onAddChatToFolder,
  onLogout,
  decryptedPreviews,
}) => {
  const tr = t(lang);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<string>('all'); // 'all' | 'unread' | 'archived' | folderId
  const [globalUsers, setGlobalUsers] = useState<PublicUser[]>([]);
  const [globalChats, setGlobalChats] = useState<any[]>([]);
  const [globalMessages, setGlobalMessages] = useState<Message[]>([]);
  const [searching, setSearching] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; chat: Chat } | null>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = () => {
      setCtxMenu(null);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  // Global search (users, public channels/groups, messages)
  useEffect(() => {
    if (!search.trim()) {
      setGlobalUsers([]);
      setGlobalChats([]);
      setGlobalMessages([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const [uRes, mRes] = await Promise.all([
          api(`/api/users/search?q=${encodeURIComponent(search)}`),
          api(`/api/messages/search?q=${encodeURIComponent(search)}`),
        ]);
        setGlobalUsers(uRes.users || []);
        setGlobalChats(uRes.chats || []);
        setGlobalMessages(mRes.results || []);
      } catch {
        // ignore
      } finally {
        setSearching(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [search]);

  const savedChat = chats.find((c) => c.type === 'saved');

  const archivedCount = chats.filter((c) => c.membership?.isArchived).length;
  const filteredChats = chats
    .filter((c) => {
      const isArchived = Boolean(c.membership?.isArchived);
      if (activeTab === 'archived') return isArchived;
      if (isArchived) return false;
      if (activeTab === 'unread') return (c.membership?.unreadCount || 0) > 0;
      if (activeTab !== 'all') {
        const folder = folders.find((f) => f.id === activeTab);
        if (folder) {
          const matchesType = folder.filters?.types?.includes(c.type);
          const matchesExplicit = folder.chatIds.includes(c.id);
          return Boolean(matchesType || matchesExplicit);
        }
      }
      return true;
    })
    .filter((c) => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        c.title.toLowerCase().includes(q) ||
        (c.username || '').toLowerCase().includes(q) ||
        (c.lastMessage?.text || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const ap = a.membership?.isPinned ? 1 : 0;
      const bp = b.membership?.isPinned ? 1 : 0;
      if (ap !== bp) return bp - ap;
      return new Date(b.lastMessageAt || b.createdAt).getTime() - new Date(a.lastMessageAt || a.createdAt).getTime();
    });

  const isMuted = (c: Chat) => {
    const m = c.membership?.mutedUntil;
    return Boolean(m && new Date(m).getTime() > Date.now());
  };

  return (
    <aside
      className="w-full h-full flex flex-col border-r relative select-none"
      style={{ borderColor: 'var(--glass-border)' }}
    >
      {/* Top Bar */}
      <div className="px-3.5 pt-3.5 pb-2.5 flex items-center gap-2.5 shrink-0">
        <div className="relative" ref={drawerRef}>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setDrawerOpen((o) => !o);
            }}
            className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-white/10 transition cursor-pointer relative"
            title="Menu"
          >
            <Menu size={20} />
            {unreadNotifications > 0 && (
              <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-rose-500" />
            )}
          </button>

          {drawerOpen && (
            <div
              className="absolute left-0 top-12 w-64 glass-strong rounded-2xl p-2 z-40 shadow-2xl animate-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenSettings();
                }}
                className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-white/10 transition text-left mb-1 cursor-pointer"
              >
                <Avatar name={user.displayName} src={user.avatarUrl} seed={user.id} size={40} isOnline />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold truncate">{user.displayName}</div>
                  <div className="text-xs opacity-60 truncate">@{user.username}</div>
                </div>
              </button>
              <div className="h-px my-1" style={{ background: 'var(--glass-border)' }} />
              {[
                { label: tr.createGroup, icon: Users, fn: () => onOpenNewChat('group') },
                { label: tr.createChannel, icon: Radio, fn: () => onOpenNewChat('channel') },
                { label: tr.createSecret, icon: ShieldCheck, fn: () => onOpenNewChat('secret'), color: 'text-emerald-400' },
                {
                  label: tr.savedMessages,
                  icon: Bookmark,
                  fn: () => savedChat && onSelectChat(savedChat.id),
                },
                {
                  label: `${tr.notifications}${unreadNotifications ? ` (${unreadNotifications})` : ''}`,
                  icon: Bell,
                  fn: onOpenNotifications,
                },
                { label: 'Chat Folders', icon: FolderPlus, fn: onOpenFolders },
                { label: tr.settings, icon: Settings, fn: onOpenSettings },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    onClick={() => {
                      setDrawerOpen(false);
                      item.fn();
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm hover:bg-white/10 transition cursor-pointer ${item.color || ''}`}
                  >
                    <Icon size={17} className="opacity-80" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
              <div className="h-px my-1" style={{ background: 'var(--glass-border)' }} />
              <button
                onClick={() => {
                  setDrawerOpen(false);
                  onLogout();
                }}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm text-rose-400 hover:bg-rose-500/15 transition cursor-pointer"
              >
                <LogOut size={17} />
                <span>{tr.logout}</span>
              </button>
            </div>
          )}
        </div>

        {/* Search Input */}
        <div className="flex-1 relative">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr.searchPlaceholder}
            className="w-full glass-input rounded-full pl-9 pr-8 py-2 text-xs sm:text-sm"
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full hover:bg-white/10 opacity-70 cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <button
          onClick={() => onOpenNewChat('dm')}
          className="w-10 h-10 rounded-xl accent-btn flex items-center justify-center shrink-0 cursor-pointer"
          title={tr.newChat}
        >
          <MessageSquarePlus size={18} />
        </button>
      </div>

      {/* Folder Tabs */}
      {!search.trim() && (
        <div className="px-3 pb-2 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
          {[
            { id: 'all', label: tr.allChats },
            ...folders.map((f) => ({ id: f.id, label: f.name, color: f.color })),
            { id: 'unread', label: tr.unread },
            ...(archivedCount > 0 ? [{ id: 'archived', label: `${tr.archived} (${archivedCount})` }] : []),
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition cursor-pointer border ${
                  active
                    ? 'text-white border-white/20 shadow-sm'
                    : 'border-transparent hover:bg-white/8 opacity-75 hover:opacity-100'
                }`}
                style={
                  active
                    ? { background: 'rgba(var(--accent-rgb), 0.25)', borderColor: 'rgba(var(--accent-rgb), 0.45)' }
                    : undefined
                }
              >
                {tab.label}
              </button>
            );
          })}
          <button
            onClick={onOpenFolders}
            className="p-1.5 rounded-full opacity-50 hover:opacity-100 hover:bg-white/10 cursor-pointer shrink-0"
            title="Manage folders"
          >
            <Plus size={14} />
          </button>
        </div>
      )}

      {/* Chat List OR Global Search Results */}
      <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5">
        {search.trim() ? (
          <div className="space-y-4 py-1">
            {filteredChats.length > 0 && (
              <div>
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-50">
                  Your Chats
                </div>
                {filteredChats.map((chat) => (
                  <button
                    key={chat.id}
                    onClick={() => {
                      onSelectChat(chat.id);
                      setSearch('');
                    }}
                    className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-white/10 text-left cursor-pointer"
                  >
                    <Avatar name={chat.title} src={chat.avatarUrl} seed={chat.id} size={40} chatType={chat.type} isEncrypted={chat.isEncrypted} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{chat.title}</div>
                      {chat.username && <div className="text-xs opacity-60 truncate">@{chat.username}</div>}
                    </div>
                  </button>
                ))}
              </div>
            )}

            {globalUsers.length > 0 && (
              <div>
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-50">
                  People (@username)
                </div>
                {globalUsers.map((u) => (
                  <div
                    key={u.id}
                    className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-white/10"
                  >
                    <Avatar name={u.displayName} src={u.avatarUrl} seed={u.id} size={40} isOnline={u.isOnline} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{u.displayName}</div>
                      <div className="text-xs opacity-60 truncate">@{u.username}</div>
                    </div>
                    <button
                      onClick={() => {
                        onStartDirect(u.id, false);
                        setSearch('');
                      }}
                      className="text-[11px] px-2.5 py-1 rounded-full accent-btn cursor-pointer"
                    >
                      Chat
                    </button>
                    <button
                      onClick={() => {
                        onStartDirect(u.id, true);
                        setSearch('');
                      }}
                      className="p-1.5 rounded-full bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30 cursor-pointer"
                      title="Start E2EE Secret Chat"
                    >
                      <ShieldCheck size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {globalChats.length > 0 && (
              <div>
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-50">
                  Public Groups & Channels
                </div>
                {globalChats.map((c) => (
                  <div key={c.id} className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-white/10">
                    <Avatar name={c.title} src={c.avatarUrl} seed={c.id} size={40} chatType={c.type} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{c.title}</div>
                      <div className="text-xs opacity-60 truncate">
                        @{c.username} · {c.membersCount} {c.type === 'channel' ? tr.subscribers : tr.members}
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        if (c.isMember) onSelectChat(c.id);
                        else onJoinPublicChat(c.id);
                        setSearch('');
                      }}
                      className="text-[11px] px-2.5 py-1 rounded-full accent-btn cursor-pointer"
                    >
                      {c.isMember ? 'Open' : c.type === 'channel' ? 'Subscribe' : 'Join'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {globalMessages.length > 0 && (
              <div>
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-50">
                  Messages
                </div>
                {globalMessages.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => {
                      onSelectChat(m.chatId, m.id);
                      setSearch('');
                    }}
                    className="w-full text-left p-2.5 rounded-2xl hover:bg-white/10 cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-xs font-medium">
                      <span className="truncate">{m.chatTitle}</span>
                      <span className="opacity-50 text-[10px]">{formatChatListTime(m.createdAt)}</span>
                    </div>
                    <div className="text-xs opacity-70 truncate mt-0.5">{m.text}</div>
                  </button>
                ))}
              </div>
            )}

            {!searching &&
              filteredChats.length === 0 &&
              globalUsers.length === 0 &&
              globalChats.length === 0 &&
              globalMessages.length === 0 && (
                <div className="text-center py-12 opacity-60 text-xs">
                  No results for "{search}".
                </div>
              )}
          </div>
        ) : filteredChats.length === 0 ? (
          <div className="text-center py-14 px-4 opacity-65 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-white/8 mx-auto flex items-center justify-center">
              <UserIcon size={22} className="opacity-60" />
            </div>
            <p className="text-xs">
              {activeTab === 'all'
                ? 'No conversations yet. Click the compose button to find friends, start a Secret Chat, or create a group/channel.'
                : 'No chats in this filter.'}
            </p>
          </div>
        ) : (
          filteredChats.map((chat) => {
            const active = chat.id === activeChatId;
            const muted = isMuted(chat);
            const unread = chat.membership?.unreadCount || 0;
            const typing = typingMap[chat.id];
            const draft = chat.membership?.draftText?.trim();
            const lm = chat.lastMessage;
            const previewText = lm
              ? lm.isDeleted
                ? 'Message deleted'
                : lm.isEncrypted
                ? decryptedPreviews[lm.id] || '🔒 Encrypted message'
                : lm.text || (lm.type === 'voice' ? '🎤 Voice message' : lm.type === 'video_note' ? '🎥 Video message' : lm.type === 'sticker' ? 'Sticker' : lm.type === 'gif' ? 'GIF' : lm.type === 'image' ? '🖼 Photo' : lm.type === 'video' ? '🎬 Video' : '📎 Attachment')
              : chat.description || 'No messages yet';

            return (
              <button
                key={chat.id}
                onClick={() => onSelectChat(chat.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setCtxMenu({ x: e.clientX, y: e.clientY, chat });
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl transition text-left cursor-pointer border ${
                  active
                    ? 'border-[var(--accent-border)] shadow-sm'
                    : 'border-transparent hover:bg-white/[0.065]'
                }`}
                style={active ? { background: 'var(--glass-surface-active)' } : undefined}
              >
                <Avatar
                  name={chat.title}
                  src={chat.avatarUrl}
                  seed={chat.peerUser?.id || chat.id}
                  size={46}
                  isOnline={chat.peerUser?.isOnline}
                  chatType={chat.type}
                  isEncrypted={chat.isEncrypted}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-semibold truncate">{chat.title}</span>
                      {chat.isEncrypted && (
                        <ShieldCheck size={13} className="text-emerald-400 shrink-0" />
                      )}
                      {muted && <VolumeX size={12} className="opacity-45 shrink-0" />}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {lm && lm.senderId === user.id && !lm.isDeleted && (
                        <span className={lm.readByOthersCount > 0 ? 'text-cyan-400' : 'opacity-45'}>
                          {lm.readByOthersCount > 0 ? <CheckCheck size={13} /> : <Check size={13} />}
                        </span>
                      )}
                      <span className="text-[11px] opacity-55">
                        {formatChatListTime(chat.lastMessageAt)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <div className="text-xs truncate min-w-0">
                      {typing ? (
                        <span className="text-cyan-400 font-medium">
                          {typing.mode === 'recording_voice'
                            ? 'recording voice...'
                            : typing.mode === 'recording_video'
                            ? 'recording video...'
                            : chat.type === 'dm' || chat.type === 'secret'
                            ? tr.typing
                            : `${typing.displayName} is typing...`}
                        </span>
                      ) : draft && !active ? (
                        <span>
                          <span className="text-rose-400 font-medium">{tr.draft}: </span>
                          <span className="opacity-70">{draft}</span>
                        </span>
                      ) : (
                        <span className="opacity-65">{previewText}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {chat.membership?.isPinned && <Pin size={12} className="opacity-45 rotate-45" />}
                      {unread > 0 && (
                        <span
                          className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold flex items-center justify-center ${
                            muted ? 'bg-white/20 text-white/90' : 'text-white'
                          }`}
                          style={muted ? undefined : { background: 'var(--accent)' }}
                        >
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Context Menu */}
      {ctxMenu && (
        <div
          className="fixed z-50 w-52 glass-strong rounded-2xl p-1.5 shadow-2xl animate-fade"
          style={{
            top: Math.min(ctxMenu.y, window.innerHeight - 280),
            left: Math.min(ctxMenu.x, window.innerWidth - 220),
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              onChatPrefUpdate(ctxMenu.chat.id, { isPinned: !ctxMenu.chat.membership?.isPinned });
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
          >
            <Pin size={14} /> {ctxMenu.chat.membership?.isPinned ? tr.unpin : tr.pin}
          </button>
          <button
            onClick={() => {
              const muted = isMuted(ctxMenu.chat);
              onChatPrefUpdate(ctxMenu.chat.id, {
                mutedUntil: muted ? null : new Date(Date.now() + 365 * 86400000).toISOString(),
              });
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
          >
            {isMuted(ctxMenu.chat) ? <Volume2 size={14} /> : <VolumeX size={14} />}
            {isMuted(ctxMenu.chat) ? tr.unmute : tr.mute}
          </button>
          <button
            onClick={() => {
              onChatPrefUpdate(ctxMenu.chat.id, { isArchived: !ctxMenu.chat.membership?.isArchived });
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
          >
            <Archive size={14} /> {ctxMenu.chat.membership?.isArchived ? tr.unarchive : tr.archive}
          </button>
          <button
            onClick={() => {
              const unread = (ctxMenu.chat.membership?.unreadCount || 0) > 0;
              onChatPrefUpdate(ctxMenu.chat.id, unread ? { markRead: true } : { markUnread: true });
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
          >
            <MailOpen size={14} />
            {(ctxMenu.chat.membership?.unreadCount || 0) > 0 ? 'Mark as read' : 'Mark as unread'}
          </button>
          {folders.length > 0 && (
            <>
              <div className="h-px my-1" style={{ background: 'var(--glass-border)' }} />
              <div className="px-3 py-1 text-[10px] opacity-50">Add to folder</div>
              {folders.slice(0, 4).map((f) => (
                <button
                  key={f.id}
                  onClick={() => {
                    onAddChatToFolder(f.id, ctxMenu.chat.id);
                    setCtxMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: f.color }} />
                  <span className="truncate">{f.name}</span>
                </button>
              ))}
            </>
          )}
          {ctxMenu.chat.type !== 'saved' && (
            <>
              <div className="h-px my-1" style={{ background: 'var(--glass-border)' }} />
              <button
                onClick={() => {
                  onDeleteChat(ctxMenu.chat.id);
                  setCtxMenu(null);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-rose-400 hover:bg-rose-500/15 cursor-pointer"
              >
                <Trash2 size={14} />
                {ctxMenu.chat.type === 'dm' || ctxMenu.chat.type === 'secret' ? tr.delete : 'Leave / Delete'}
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  );
};
