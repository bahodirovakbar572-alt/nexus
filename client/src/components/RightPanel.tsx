import React, { useState, useEffect } from 'react';
import {
  X,
  Bell,
  BellOff,
  Pin,
  ShieldCheck,
  UserPlus,
  UserMinus,
  Ban,
  Flag,
  Trash2,
  Copy,
  RefreshCw,
  Check,
  BarChart3,
  FileText,
  Mic,
  Link as LinkIcon,
  Image as ImageIcon,
  Users,
  Crown,
  Settings,
  Plus,
  MessageSquare,
} from 'lucide-react';
import { api, buildMediaUrl, uploadFile } from '../api/client';
import { Avatar } from './Avatar';
import { formatFileSize, formatLastSeen } from '../utils/media';
import type {
  AttachmentMeta,
  ChannelStats,
  Chat,
  ChatMemberItem,
  JoinRequest,
  Message,
  PublicUser,
  SelfUser,
  Topic,
} from '../types';

interface RightPanelProps {
  chat: Chat;
  me: SelfUser;
  allChats: Chat[];
  myFingerprint: string;
  onClose: () => void;
  onChatPrefUpdate: (patch: any) => void;
  onRefreshChat: () => void;
  onDeleteChat: () => void;
  onOpenSafety: () => void;
  onOpenReport: (targetType: 'user' | 'chat', targetId: string, label: string) => void;
  onOpenMedia: (att: AttachmentMeta, url: string) => void;
  onJumpToMessage: (messageId: string) => void;
  onSelectChat: (chatId: string) => void;
  onToast: (msg: string, type?: 'info' | 'error' | 'success') => void;
}

type TabKey = 'media' | 'files' | 'voice' | 'links' | 'pinned' | 'members' | 'requests' | 'stats' | 'manage';

export const RightPanel: React.FC<RightPanelProps> = ({
  chat,
  me,
  allChats,
  myFingerprint,
  onClose,
  onChatPrefUpdate,
  onRefreshChat,
  onDeleteChat,
  onOpenSafety,
  onOpenReport,
  onOpenMedia,
  onJumpToMessage,
  onSelectChat,
  onToast,
}) => {
  const isGroup = chat.type === 'group' || chat.type === 'supergroup';
  const isChannel = chat.type === 'channel';
  const isAdmin = chat.membership?.role === 'owner' || chat.membership?.role === 'admin';
  const canManage = isAdmin && Boolean(chat.membership?.permissions?.can_change_info);
  const canInvite = Boolean(chat.membership?.permissions?.can_invite_users);
  const canManageAdmins = chat.membership?.role === 'owner' || Boolean(chat.membership?.permissions?.can_manage_admins);

  const [tab, setTab] = useState<TabKey>(isGroup || isChannel ? 'members' : 'media');
  const [mediaItems, setMediaItems] = useState<Message[]>([]);
  const [members, setMembers] = useState<ChatMemberItem[]>([]);
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [stats, setStats] = useState<ChannelStats | null>(null);
  const [addQuery, setAddQuery] = useState('');
  const [addResults, setAddResults] = useState<PublicUser[]>([]);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const avatarInputRef = React.useRef<HTMLInputElement>(null);
  const backgroundInputRef = React.useRef<HTMLInputElement>(null);

  // Manage form
  const [editTitle, setEditTitle] = useState(chat.title);
  const [editDesc, setEditDesc] = useState(chat.description);
  const [editUsername, setEditUsername] = useState(chat.username || '');
  const [editPublic, setEditPublic] = useState(chat.isPublic);
  const [editTopics, setEditTopics] = useState(chat.topicsEnabled);
  const [editSlowMode, setEditSlowMode] = useState(chat.slowModeSeconds);
  const [editAutoDelete, setEditAutoDelete] = useState(chat.autoDeleteSeconds);
  const [editApproval, setEditApproval] = useState(chat.requireJoinApproval);
  const [editLinked, setEditLinked] = useState(chat.linkedChatId || '');

  useEffect(() => {
    setEditTitle(chat.title);
    setEditDesc(chat.description);
    setEditUsername(chat.username || '');
    setEditPublic(chat.isPublic);
    setEditTopics(chat.topicsEnabled);
    setEditSlowMode(chat.slowModeSeconds);
    setEditAutoDelete(chat.autoDeleteSeconds);
    setEditApproval(chat.requireJoinApproval);
    setEditLinked(chat.linkedChatId || '');
  }, [chat.id, chat.title, chat.description, chat.username, chat.isPublic, chat.topicsEnabled, chat.slowModeSeconds, chat.autoDeleteSeconds, chat.requireJoinApproval, chat.linkedChatId]);

  useEffect(() => {
    if (['media', 'files', 'voice', 'links', 'pinned'].includes(tab)) {
      api(`/api/chats/${chat.id}/media?category=${tab}`)
        .then((res) => setMediaItems(res.items || []))
        .catch(() => setMediaItems([]));
    } else if (tab === 'members') {
      api(`/api/chats/${chat.id}/members`)
        .then((res) => setMembers(res.members || []))
        .catch(() => setMembers([]));
    } else if (tab === 'requests') {
      api(`/api/chats/${chat.id}/join-requests`)
        .then((res) => setRequests(res.requests || []))
        .catch(() => setRequests([]));
    } else if (tab === 'stats') {
      api(`/api/chats/${chat.id}/stats`)
        .then((res) => setStats(res))
        .catch(() => setStats(null));
    }
  }, [chat.id, tab]);

  useEffect(() => {
    if (!addQuery.trim()) {
      setAddResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api(`/api/users/search?q=${encodeURIComponent(addQuery)}`);
        setAddResults(res.users || []);
      } catch {
        setAddResults([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [addQuery]);

  const isMuted = Boolean(chat.membership?.mutedUntil && new Date(chat.membership.mutedUntil).getTime() > Date.now());

  const saveChatSettings = async () => {
    try {
      await api(`/api/chats/${chat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTitle,
          description: editDesc,
          isPublic: editPublic,
          username: editPublic && editUsername.trim() ? editUsername.trim().toLowerCase() : null,
          topicsEnabled: editTopics,
          slowModeSeconds: Number(editSlowMode) || 0,
          autoDeleteSeconds: Number(editAutoDelete) || 0,
          requireJoinApproval: editApproval,
          linkedChatId: editLinked || null,
        }),
      });
      onRefreshChat();
      onToast('Chat settings updated', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const handleAvatarUpload = async (file: File) => {
    try {
      const up = await uploadFile(file, {
        originalName: file.name,
        mimeType: file.type || 'image/jpeg',
      });
      await api(`/api/chats/${chat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ avatarUrl: up.url }),
      });
      onRefreshChat();
      onToast('Group or channel photo updated', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const handleBackgroundUpload = async (file: File) => {
    try {
      const up = await uploadFile(file, {
        originalName: file.name,
        mimeType: file.type || 'image/jpeg',
        chatId: chat.id,
      });
      onChatPrefUpdate({ backgroundUrl: up.url });
      onToast('Chat background updated', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const rotateInvite = async () => {
    try {
      await api(`/api/chats/${chat.id}/invite-link/rotate`, { method: 'POST' });
      onRefreshChat();
      onToast('Invite link regenerated', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const handleMemberRole = async (memberId: string, role: string, permissions?: any) => {
    try {
      await api(`/api/chats/${chat.id}/members/${memberId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role, permissions }),
      });
      const res = await api(`/api/chats/${chat.id}/members`);
      setMembers(res.members || []);
      onToast('Member permissions updated', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    try {
      await api(`/api/chats/${chat.id}/members/${memberId}`, { method: 'DELETE' });
      const res = await api(`/api/chats/${chat.id}/members`);
      setMembers(res.members || []);
      onRefreshChat();
      onToast('Member removed', 'info');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const handleAddMember = async (userId: string) => {
    try {
      await api(`/api/chats/${chat.id}/members`, {
        method: 'POST',
        body: JSON.stringify({ userId }),
      });
      setAddQuery('');
      setAddResults([]);
      const res = await api(`/api/chats/${chat.id}/members`);
      setMembers(res.members || []);
      onRefreshChat();
      onToast('Member added', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const handleJoinReq = async (reqId: string, action: 'approve' | 'reject') => {
    try {
      await api(`/api/chats/${chat.id}/join-requests/${reqId}`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setRequests((prev) => prev.filter((r) => r.id !== reqId));
      onRefreshChat();
      onToast(`Request ${action}d`, 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const toggleBlock = async () => {
    if (!chat.peerUser) return;
    try {
      if (chat.peerUser.blockedByMe) {
        await api(`/api/account/blocks/${chat.peerUser.id}`, { method: 'DELETE' });
        onToast('User unblocked', 'info');
      } else {
        await api('/api/account/blocks', {
          method: 'POST',
          body: JSON.stringify({ userId: chat.peerUser.id }),
        });
        onToast('User blocked', 'info');
      }
      onRefreshChat();
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const toggleContact = async () => {
    if (!chat.peerUser) return;
    try {
      await api('/api/account/contacts', {
        method: 'POST',
        body: JSON.stringify({ userId: chat.peerUser.id }),
      });
      onToast('Added to contacts', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const inviteUrl = chat.inviteLinkCode
    ? `${window.location.origin}/#invite=${chat.inviteLinkCode}`
    : '';

  const maxSeriesViews = Math.max(1, ...(stats?.viewsSeries.map((s) => s.views) || [1]));

  return (
    <aside
      className="w-full h-full flex flex-col border-l overflow-hidden"
      style={{ borderColor: 'var(--glass-border)' }}
    >
      {/* Header */}
      <div
        className="px-4 py-3.5 flex items-center justify-between border-b shrink-0"
        style={{ borderColor: 'var(--glass-border)' }}
      >
        <h3 className="text-sm font-semibold">
          {isChannel ? 'Channel Info' : isGroup ? 'Group Info' : chat.type === 'saved' ? 'Saved Notes' : 'Profile Info'}
        </h3>
        <button onClick={onClose} className="p-1.5 rounded-full hover:bg-white/10 cursor-pointer">
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* Hero Profile Card */}
        <div className="p-5 flex flex-col items-center text-center">
          <Avatar
            name={chat.title}
            src={chat.avatarUrl}
            seed={chat.peerUser?.id || chat.id}
            size={84}
            isOnline={chat.peerUser?.isOnline}
            chatType={chat.type}
            isEncrypted={chat.isEncrypted}
          />
          <h2 className="text-lg font-bold mt-3">{chat.title}</h2>
          <p className="text-xs opacity-65 mt-0.5">
            {chat.peerUser
              ? chat.peerUser.isOnline
                ? 'online'
                : chat.peerUser.statusHidden
                ? 'last seen recently'
                : formatLastSeen(chat.peerUser.lastSeen)
              : chat.type === 'saved'
              ? 'Personal cloud storage'
              : `${chat.membersCount} ${isChannel ? 'subscribers' : 'members'}`}
          </p>

          {(chat.username || chat.peerUser?.username) && (
            <button
              onClick={() => {
                navigator.clipboard?.writeText(`@${chat.username || chat.peerUser?.username}`);
                onToast('Username copied', 'success');
              }}
              className="mt-2 text-xs text-cyan-400 hover:underline cursor-pointer"
            >
              @{chat.username || chat.peerUser?.username}
            </button>
          )}

          <input
            ref={backgroundInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleBackgroundUpload(file);
              e.target.value = '';
            }}
          />
          <div className="mt-3 flex items-center gap-2">
            <button
              onClick={() => backgroundInputRef.current?.click()}
              className="px-3 py-1.5 rounded-xl glass-card text-[11px] flex items-center gap-1.5 cursor-pointer"
            >
              <ImageIcon size={13} /> Set chat background
            </button>
            {chat.membership?.backgroundUrl && (
              <button
                onClick={() => {
                  onChatPrefUpdate({ backgroundUrl: null });
                  onToast('Chat background removed', 'success');
                }}
                className="px-3 py-1.5 rounded-xl glass-card text-[11px] cursor-pointer"
              >
                Remove
              </button>
            )}
          </div>

          {(chat.description || chat.peerUser?.bio) && (
            <p className="text-xs opacity-80 mt-2.5 max-w-[260px] leading-relaxed">
              {chat.description || chat.peerUser?.bio}
            </p>
          )}

          {/* E2EE Card */}
          {chat.isEncrypted && (
            <button
              onClick={onOpenSafety}
              className="mt-3 w-full p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-2.5 text-left hover:bg-emerald-500/15 transition cursor-pointer"
            >
              <ShieldCheck size={18} className="text-emerald-400 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-emerald-300">End-to-End Encrypted</div>
                <div className="text-[10px] opacity-70 truncate font-mono">
                  {myFingerprint || 'Tap to verify keys'}
                </div>
              </div>
            </button>
          )}

          {/* Quick Actions */}
          <div className="grid grid-cols-4 gap-2 w-full mt-4">
            <button
              onClick={() =>
                onChatPrefUpdate({
                  mutedUntil: isMuted ? null : new Date(Date.now() + 365 * 86400000).toISOString(),
                })
              }
              className="glass-card rounded-2xl py-2.5 flex flex-col items-center gap-1 text-[10px] cursor-pointer"
            >
              {isMuted ? <BellOff size={16} /> : <Bell size={16} />}
              <span>{isMuted ? 'Unmute' : 'Mute'}</span>
            </button>
            <button
              onClick={() => onChatPrefUpdate({ isPinned: !chat.membership?.isPinned })}
              className="glass-card rounded-2xl py-2.5 flex flex-col items-center gap-1 text-[10px] cursor-pointer"
            >
              <Pin size={16} />
              <span>{chat.membership?.isPinned ? 'Unpin' : 'Pin'}</span>
            </button>
            {chat.peerUser ? (
              <button
                onClick={toggleContact}
                className="glass-card rounded-2xl py-2.5 flex flex-col items-center gap-1 text-[10px] cursor-pointer"
              >
                <UserPlus size={16} />
                <span>Add</span>
              </button>
            ) : (
              <button
                onClick={() => {
                  if (inviteUrl) {
                    navigator.clipboard?.writeText(inviteUrl);
                    onToast('Invite link copied!', 'success');
                  } else {
                    onToast('No invite link available', 'info');
                  }
                }}
                className="glass-card rounded-2xl py-2.5 flex flex-col items-center gap-1 text-[10px] cursor-pointer"
              >
                <Copy size={16} />
                <span>Invite</span>
              </button>
            )}
            {chat.type !== 'saved' && (
              <button
                onClick={onDeleteChat}
                className="glass-card rounded-2xl py-2.5 flex flex-col items-center gap-1 text-[10px] text-rose-400 cursor-pointer"
              >
                <Trash2 size={16} />
                <span>{isGroup || isChannel ? 'Leave' : 'Delete'}</span>
              </button>
            )}
          </div>

          {/* Linked discussion group shortcut for channels */}
          {isChannel && chat.linkedChat && (
            <button
              onClick={() => onSelectChat(chat.linkedChat!.id)}
              className="mt-3 w-full glass-card rounded-2xl px-3 py-2.5 flex items-center gap-2.5 text-xs cursor-pointer"
            >
              <MessageSquare size={15} className="text-cyan-400" />
              <span className="flex-1 text-left truncate">Discussion: {chat.linkedChat.title}</span>
              <span className="text-[10px] opacity-60">Open →</span>
            </button>
          )}

          {chat.peerUser && (
            <div className="flex gap-2 w-full mt-2.5">
              <button
                onClick={toggleBlock}
                className="flex-1 py-1.5 rounded-xl bg-white/5 hover:bg-rose-500/15 text-xs text-rose-300 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Ban size={13} /> {chat.peerUser.blockedByMe ? 'Unblock' : 'Block'}
              </button>
              <button
                onClick={() => onOpenReport('user', chat.peerUser!.id, chat.peerUser!.displayName)}
                className="flex-1 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Flag size={13} /> Report
              </button>
            </div>
          )}
        </div>

        {/* Invite Link Card */}
        {(isGroup || isChannel) && inviteUrl && (
          <div className="px-4 pb-3">
            <div className="glass-card rounded-2xl p-3">
              <div className="flex items-center justify-between text-[11px] opacity-65 mb-1">
                <span>Invite Link</span>
                {canInvite && (
                  <button onClick={rotateInvite} className="flex items-center gap-1 hover:text-cyan-400 cursor-pointer">
                    <RefreshCw size={11} /> Rotate
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={inviteUrl}
                  className="flex-1 bg-transparent text-[11px] font-mono outline-none truncate"
                />
                <button
                  onClick={() => {
                    navigator.clipboard?.writeText(inviteUrl);
                    onToast('Invite link copied!', 'success');
                  }}
                  className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
                >
                  <Copy size={13} />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        <div
          className="flex gap-1 px-3 py-2 overflow-x-auto border-y"
          style={{ borderColor: 'var(--glass-border)' }}
        >
          {[
            ...(isGroup || isChannel ? [{ id: 'members', label: 'Members', icon: Users }] : []),
            ...(isAdmin && (isGroup || isChannel)
              ? [{ id: 'requests', label: `Req${chat.pendingJoinRequestsCount ? ` (${chat.pendingJoinRequestsCount})` : ''}`, icon: UserPlus }]
              : []),
            ...(isChannel ? [{ id: 'stats', label: 'Stats', icon: BarChart3 }] : []),
            ...(canManage && (isGroup || isChannel) ? [{ id: 'manage', label: 'Manage', icon: Settings }] : []),
            { id: 'media', label: 'Media', icon: ImageIcon },
            { id: 'files', label: 'Files', icon: FileText },
            { id: 'voice', label: 'Voice', icon: Mic },
            { id: 'links', label: 'Links', icon: LinkIcon },
            { id: 'pinned', label: 'Pinned', icon: Pin },
          ].map((tb) => {
            const Icon = tb.icon;
            const active = tab === tb.id;
            return (
              <button
                key={tb.id}
                onClick={() => setTab(tb.id as TabKey)}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer transition ${
                  active ? 'text-white' : 'opacity-65 hover:opacity-100 hover:bg-white/5'
                }`}
                style={active ? { background: 'rgba(var(--accent-rgb), 0.25)' } : undefined}
              >
                <Icon size={12} /> {tb.label}
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        <div className="p-3.5 space-y-2">
          {/* MEMBERS */}
          {tab === 'members' && (
            <div className="space-y-2.5">
              {canInvite && (
                <div className="space-y-1.5">
                  <input
                    type="text"
                    value={addQuery}
                    onChange={(e) => setAddQuery(e.target.value)}
                    placeholder="Add member by @username..."
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                  {addResults.map((u) => (
                    <div key={u.id} className="glass-card rounded-xl p-2 flex items-center gap-2">
                      <Avatar name={u.displayName} src={u.avatarUrl} seed={u.id} size={28} />
                      <div className="flex-1 min-w-0 text-xs truncate">
                        {u.displayName} <span className="opacity-50">@{u.username}</span>
                      </div>
                      <button
                        onClick={() => handleAddMember(u.id)}
                        className="px-2 py-1 rounded-lg accent-btn text-[10px] cursor-pointer"
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {members.map((m) => (
                <div key={m.user.id} className="glass-card rounded-2xl p-2.5 space-y-2">
                  <div className="flex items-center gap-2.5">
                    <Avatar name={m.user.displayName} src={m.user.avatarUrl} seed={m.user.id} size={34} isOnline={m.user.isOnline} />
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-medium flex items-center gap-1 truncate">
                        {m.user.displayName}
                        {m.role === 'owner' && <Crown size={12} className="text-amber-400" />}
                      </div>
                      <div className="text-[10px] opacity-60 truncate">
                        @{m.user.username} · {m.role}
                      </div>
                    </div>
                    {canManageAdmins && m.user.id !== me.id && m.role !== 'owner' && (
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => setEditingMemberId(editingMemberId === m.user.id ? null : m.user.id)}
                          className="p-1 rounded-lg hover:bg-white/10 text-[10px] cursor-pointer"
                          title="Edit permissions"
                        >
                          <Settings size={13} />
                        </button>
                        <button
                          onClick={() => handleRemoveMember(m.user.id)}
                          className="p-1 rounded-lg hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                          title="Remove"
                        >
                          <UserMinus size={13} />
                        </button>
                      </div>
                    )}
                  </div>

                  {editingMemberId === m.user.id && (
                    <div className="pt-2 border-t space-y-2 text-[11px]" style={{ borderColor: 'var(--glass-border)' }}>
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => handleMemberRole(m.user.id, 'admin')}
                          className={`flex-1 py-1 rounded-lg border cursor-pointer ${m.role === 'admin' ? 'bg-cyan-500/20 border-cyan-400/50' : 'border-white/10'}`}
                        >
                          Admin
                        </button>
                        <button
                          onClick={() => handleMemberRole(m.user.id, isChannel ? 'subscriber' : 'member')}
                          className={`flex-1 py-1 rounded-lg border cursor-pointer ${m.role !== 'admin' ? 'bg-white/15 border-white/25' : 'border-white/10'}`}
                        >
                          {isChannel ? 'Subscriber' : 'Member'}
                        </button>
                      </div>
                      {m.role === 'admin' && (
                        <div className="grid grid-cols-2 gap-1 text-[10px]">
                          {[
                            ['can_post', 'Post messages'],
                            ['can_delete_messages', 'Delete msgs'],
                            ['can_pin_messages', 'Pin msgs'],
                            ['can_ban_users', 'Remove users'],
                            ['can_invite_users', 'Invite users'],
                            ['can_manage_topics', 'Manage topics'],
                            ['can_change_info', 'Edit info'],
                          ].map(([k, lbl]) => (
                            <label key={k} className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean((m.permissions as any)[k])}
                                onChange={(e) =>
                                  handleMemberRole(m.user.id, 'admin', {
                                    ...m.permissions,
                                    [k]: e.target.checked,
                                  })
                                }
                              />
                              <span>{lbl}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* JOIN REQUESTS */}
          {tab === 'requests' && (
            <div className="space-y-2">
              {requests.length === 0 ? (
                <p className="text-xs text-center py-6 opacity-60">No pending join requests.</p>
              ) : (
                requests.map((r) => (
                  <div key={r.id} className="glass-card rounded-2xl p-3 space-y-2">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={r.user.displayName} src={r.user.avatarUrl} seed={r.user.id} size={34} />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium truncate">{r.user.displayName}</div>
                        <div className="text-[10px] opacity-60">@{r.user.username}</div>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleJoinReq(r.id, 'approve')}
                        className="flex-1 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-xs flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Check size={13} /> Approve
                      </button>
                      <button
                        onClick={() => handleJoinReq(r.id, 'reject')}
                        className="flex-1 py-1.5 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* CHANNEL STATS */}
          {tab === 'stats' && stats && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: 'Subscribers', val: stats.subscribers },
                  { label: 'Total Views', val: stats.totalViews },
                  { label: 'Avg Views/Post', val: stats.avgViewsPerPost },
                  { label: 'Engagement', val: `${stats.engagementRate}%` },
                ].map((kpi) => (
                  <div key={kpi.label} className="glass-card rounded-2xl p-3">
                    <div className="text-[10px] opacity-60">{kpi.label}</div>
                    <div className="text-lg font-bold mt-0.5">{kpi.val}</div>
                  </div>
                ))}
              </div>

              <div className="glass-card rounded-2xl p-3">
                <div className="text-xs font-semibold mb-2">Recent Post Views</div>
                {stats.viewsSeries.length === 0 ? (
                  <p className="text-[11px] opacity-60">No posts yet.</p>
                ) : (
                  <div className="flex items-end gap-1.5 h-24 pt-2">
                    {stats.viewsSeries.map((pt) => (
                      <div key={pt.id} className="flex-1 flex flex-col items-center gap-1 h-full justify-end" title={`${pt.preview}: ${pt.views} views`}>
                        <div
                          className="w-full rounded-t-md transition-all"
                          style={{
                            height: `${Math.max(10, Math.round((pt.views / maxSeriesViews) * 100))}%`,
                            background: 'linear-gradient(180deg, var(--accent), #6366f1)',
                          }}
                        />
                        <span className="text-[9px] opacity-50 truncate w-full text-center">{pt.views}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="glass-card rounded-2xl p-3 space-y-2">
                <div className="text-xs font-semibold">Top Posts</div>
                {stats.topPosts.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => onJumpToMessage(p.id)}
                    className="w-full text-left p-2 rounded-xl hover:bg-white/10 text-[11px] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate opacity-85">{p.preview}</span>
                    <span className="text-cyan-400 font-semibold shrink-0">{p.views}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* MANAGE GROUP / CHANNEL */}
          {tab === 'manage' && (
            <div className="space-y-3 text-xs">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleAvatarUpload(file);
                  e.target.value = '';
                }}
              />
              <div className="glass-card rounded-2xl p-3 flex items-center gap-3">
                <Avatar name={chat.title} src={chat.avatarUrl} seed={chat.id} size={52} chatType={chat.type} />
                <div className="flex-1">
                  <div className="font-medium">{isChannel ? 'Channel' : 'Group'} photo</div>
                  <div className="text-[10px] opacity-60 mt-0.5">Visible to everyone</div>
                </div>
                <button
                  onClick={() => avatarInputRef.current?.click()}
                  className="px-2.5 py-1.5 rounded-xl accent-btn text-[10px] cursor-pointer"
                >
                  Upload
                </button>
                {chat.avatarUrl && (
                  <button
                    onClick={async () => {
                      try {
                        await api(`/api/chats/${chat.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ avatarUrl: null }),
                        });
                        onRefreshChat();
                        onToast('Photo removed', 'success');
                      } catch (err: any) {
                        onToast(err.message, 'error');
                      }
                    }}
                    className="px-2 py-1.5 rounded-xl glass-card text-[10px] cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>
              <div>
                <label className="opacity-70 block mb-1">Title</label>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="opacity-70 block mb-1">Description</label>
                <textarea
                  rows={2}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full glass-input rounded-xl px-3 py-2 text-xs resize-none"
                />
              </div>
              <label className="flex items-center justify-between glass-card rounded-xl p-2.5 cursor-pointer">
                <span>Public {isChannel ? 'Channel' : 'Group'}</span>
                <input type="checkbox" checked={editPublic} onChange={(e) => setEditPublic(e.target.checked)} />
              </label>
              {editPublic && (
                <div>
                  <label className="opacity-70 block mb-1">Public @username</label>
                  <input
                    value={editUsername}
                    onChange={(e) => setEditUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                </div>
              )}
              <label className="flex items-center justify-between glass-card rounded-xl p-2.5 cursor-pointer">
                <span>Require Join Approval</span>
                <input type="checkbox" checked={editApproval} onChange={(e) => setEditApproval(e.target.checked)} />
              </label>
              {isGroup && (
                <label className="flex items-center justify-between glass-card rounded-xl p-2.5 cursor-pointer">
                  <span>Enable Topics (Supergroup)</span>
                  <input type="checkbox" checked={editTopics} onChange={(e) => setEditTopics(e.target.checked)} />
                </label>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="opacity-70 block mb-1">Slow Mode</label>
                  <select
                    value={editSlowMode}
                    onChange={(e) => setEditSlowMode(Number(e.target.value))}
                    className="w-full glass-input rounded-xl px-2 py-2 text-xs"
                  >
                    <option value={0}>Off</option>
                    <option value={10}>10 sec</option>
                    <option value={30}>30 sec</option>
                    <option value={60}>1 min</option>
                    <option value={300}>5 min</option>
                  </select>
                </div>
                <div>
                  <label className="opacity-70 block mb-1">Auto-Delete</label>
                  <select
                    value={editAutoDelete}
                    onChange={(e) => setEditAutoDelete(Number(e.target.value))}
                    className="w-full glass-input rounded-xl px-2 py-2 text-xs"
                  >
                    <option value={0}>Off</option>
                    <option value={30}>30 sec</option>
                    <option value={3600}>1 hour</option>
                    <option value={86400}>24 hours</option>
                    <option value={604800}>7 days</option>
                  </select>
                </div>
              </div>
              {isChannel && (
                <div>
                  <label className="opacity-70 block mb-1">Linked Discussion Group</label>
                  <select
                    value={editLinked}
                    onChange={(e) => setEditLinked(e.target.value)}
                    className="w-full glass-input rounded-xl px-2 py-2 text-xs"
                  >
                    <option value="">None</option>
                    {allChats
                      .filter((c) => c.type === 'group' || c.type === 'supergroup')
                      .map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.title}
                        </option>
                      ))}
                  </select>
                </div>
              )}
              <button
                onClick={saveChatSettings}
                className="w-full accent-btn rounded-xl py-2 font-semibold cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          )}

          {/* SHARED MEDIA GRID */}
          {tab === 'media' && (
            mediaItems.length === 0 ? (
              <p className="text-xs text-center py-8 opacity-60">No shared photos or videos yet.</p>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {mediaItems.map((m) =>
                  (m.attachments || []).map((att) => (
                    <button
                      key={att.id}
                      onClick={() => onOpenMedia(att, buildMediaUrl(att.url))}
                      className="aspect-square rounded-xl overflow-hidden bg-white/5 relative cursor-pointer group"
                    >
                      {att.mimeType?.startsWith('video/') ? (
                        <video src={buildMediaUrl(att.url)} className="w-full h-full object-cover" />
                      ) : att.isEncrypted ? (
                        <div className="w-full h-full flex items-center justify-center bg-emerald-500/15 text-emerald-300 text-[10px]">
                          🔒
                        </div>
                      ) : (
                        <img src={buildMediaUrl(att.url)} alt="" className="w-full h-full object-cover group-hover:scale-105 transition" />
                      )}
                    </button>
                  ))
                )}
              </div>
            )
          )}

          {/* FILES / VOICE / LINKS / PINNED */}
          {['files', 'voice', 'links', 'pinned'].includes(tab) && (
            mediaItems.length === 0 ? (
              <p className="text-xs text-center py-8 opacity-60">Nothing here yet.</p>
            ) : (
              <div className="space-y-2">
                {mediaItems.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => onJumpToMessage(m.id)}
                    className="w-full glass-card rounded-xl p-2.5 text-left cursor-pointer"
                  >
                    <div className="text-xs font-medium truncate">
                      {m.attachments?.[0]?.originalName || m.text || m.type}
                    </div>
                    <div className="text-[10px] opacity-55 mt-0.5 flex items-center justify-between">
                      <span>{m.attachments?.[0] ? formatFileSize(m.attachments[0].sizeBytes) : m.sender?.displayName || ''}</span>
                      <span>{new Date(m.createdAt).toLocaleDateString()}</span>
                    </div>
                  </button>
                ))}
              </div>
            )
          )}
        </div>
      </div>
    </aside>
  );
};
