import React, { useState, useEffect } from 'react';
import {
  X,
  Search,
  Users,
  Radio,
  ShieldCheck,
  Lock,
  Plus,
  Check,
  Forward,
  Download,
  ZoomIn,
  ZoomOut,
  Clock,
  FolderPlus,
  Trash2,
  Bell,
  CheckCheck,
  Flag,
  UserPlus,
  Sparkles,
  Copy,
} from 'lucide-react';
import { api, buildMediaUrl } from '../api/client';
import { Avatar } from './Avatar';
import type {
  AppNotification,
  AttachmentMeta,
  Chat,
  DeviceKeyInfo,
  Folder,
  PublicUser,
} from '../types';
import { computePairSafetyCode } from '../crypto/e2ee';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  title,
  onClose,
  children,
  maxWidth = 'max-w-md',
}) => (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm animate-fade"
    onClick={onClose}
  >
    <div
      className={`w-full ${maxWidth} glass-strong rounded-3xl overflow-hidden animate-modal max-h-[90vh] flex flex-col`}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="flex items-center justify-between px-5 py-4 border-b shrink-0"
        style={{ borderColor: 'var(--glass-border)' }}
      >
        <h3 className="text-base font-semibold">{title}</h3>
        <button
          onClick={onClose}
          className="p-1.5 rounded-full hover:bg-white/10 transition cursor-pointer"
        >
          <X size={18} />
        </button>
      </div>
      <div className="p-5 overflow-y-auto flex-1">{children}</div>
    </div>
  </div>
);

/* --- Create Chat / Secret E2EE / Group / Supergroup / Channel Modal --- */
interface NewChatModalProps {
  initialMode: 'dm' | 'secret' | 'group' | 'channel';
  onClose: () => void;
  onChatCreated: (chat: Chat) => void;
  onToast: (msg: string, type?: 'info' | 'error' | 'success') => void;
}

export const NewChatModal: React.FC<NewChatModalProps> = ({
  initialMode,
  onClose,
  onChatCreated,
  onToast,
}) => {
  const [mode, setMode] = useState<'dm' | 'secret' | 'group' | 'channel'>(initialMode);
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [username, setUsername] = useState('');
  const [isEncrypted, setIsEncrypted] = useState(false);
  const [topicsEnabled, setTopicsEnabled] = useState(false);
  const [requireJoinApproval, setRequireJoinApproval] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!query.trim()) {
        try {
          const res = await api('/api/account/contacts');
          setUsers(res.contacts || []);
        } catch {
          setUsers([]);
        }
        return;
      }
      try {
        const res = await api(`/api/users/search?q=${encodeURIComponent(query)}`);
        setUsers(res.users || []);
      } catch {
        setUsers([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [query]);

  const startDirect = async (peerId: string, secret: boolean) => {
    setLoading(true);
    try {
      const res = await api('/api/chats', {
        method: 'POST',
        body: JSON.stringify({ type: secret ? 'secret' : 'dm', peerUserId: peerId }),
      });
      onChatCreated(res.chat);
      onClose();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const createGroupOrChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setLoading(true);
    try {
      const type = mode === 'channel' ? 'channel' : topicsEnabled ? 'supergroup' : 'group';
      const res = await api('/api/chats', {
        method: 'POST',
        body: JSON.stringify({
          type,
          title,
          description,
          isPublic,
          username: isPublic && username.trim() ? username.trim().toLowerCase() : null,
          isEncrypted: mode === 'group' && !isPublic ? isEncrypted : false,
          topicsEnabled: mode === 'group' ? topicsEnabled : false,
          requireJoinApproval,
          memberIds: selectedIds,
        }),
      });
      onChatCreated(res.chat);
      onToast(`${mode === 'channel' ? 'Channel' : 'Group'} created!`, 'success');
      onClose();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const joinByInvite = async () => {
    const clean = inviteCode.trim().replace(/^.*invite=/, '');
    if (!clean) return;
    setLoading(true);
    try {
      const res = await api(`/api/chats/join-invite/${encodeURIComponent(clean)}`, { method: 'POST' });
      if (res.pendingApproval) {
        onToast(`Join request sent to "${res.title}"`, 'info');
        onClose();
      } else if (res.chat) {
        onChatCreated(res.chat);
        onToast('Joined via invite link!', 'success');
        onClose();
      }
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell title="Start New Conversation" onClose={onClose} maxWidth="max-w-lg">
      <div className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl mb-4 border" style={{ borderColor: 'var(--glass-border)', background: 'var(--input-bg)' }}>
        {[
          { key: 'dm', label: 'Direct', icon: UserPlus },
          { key: 'secret', label: 'Secret E2EE', icon: ShieldCheck },
          { key: 'group', label: 'Group', icon: Users },
          { key: 'channel', label: 'Channel', icon: Radio },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = mode === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setMode(tab.key as any)}
              className={`py-2 px-1 rounded-xl text-[11px] font-medium flex flex-col items-center gap-1 cursor-pointer transition ${
                active ? 'text-white shadow' : ''
              }`}
              style={
                active
                  ? { background: tab.key === 'secret' ? 'linear-gradient(135deg,#10b981,#06b6d4)' : 'linear-gradient(135deg,var(--accent),#6366f1)' }
                  : { color: 'var(--text-secondary)' }
              }
            >
              <Icon size={15} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {(mode === 'dm' || mode === 'secret') && (
        <div className="space-y-3">
          {mode === 'secret' && (
            <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-start gap-2">
              <ShieldCheck size={16} className="shrink-0 mt-0.5" />
              <span>
                End-to-end encrypted using <strong>ECDH P-256 + HKDF-SHA256 + AES-256-GCM</strong>. Attachments are encrypted before upload. The server cannot read contents.
              </span>
            </div>
          )}
          <div className="relative">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search users by @username or display name..."
              className="w-full glass-input rounded-xl pl-10 pr-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="max-h-56 overflow-y-auto space-y-1">
            {users.length === 0 ? (
              <p className="text-xs text-center py-6 opacity-60">
                {query ? 'No matching users found.' : 'Search by @username to start a conversation.'}
              </p>
            ) : (
              users.map((u) => (
                <button
                  key={u.id}
                  disabled={loading}
                  onClick={() => startDirect(u.id, mode === 'secret')}
                  className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-white/10 transition text-left cursor-pointer"
                >
                  <Avatar name={u.displayName} src={u.avatarUrl} seed={u.id} size={38} isOnline={u.isOnline} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{u.displayName}</div>
                    <div className="text-xs opacity-60 truncate">@{u.username}</div>
                  </div>
                  <span className="text-xs px-2.5 py-1 rounded-full bg-white/10">
                    {mode === 'secret' ? '🔒 Start' : 'Chat'}
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="pt-3 border-t" style={{ borderColor: 'var(--glass-border)' }}>
            <label className="text-xs font-medium opacity-75 block mb-1.5">Join group or channel with invite code</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="Paste invite code or link"
                className="flex-1 glass-input rounded-xl px-3 py-2 text-xs"
              />
              <button
                onClick={joinByInvite}
                disabled={loading || !inviteCode.trim()}
                className="px-3.5 py-2 rounded-xl accent-btn text-xs font-medium cursor-pointer"
              >
                Join
              </button>
            </div>
          </div>
        </div>
      )}

      {(mode === 'group' || mode === 'channel') && (
        <form onSubmit={createGroupOrChannel} className="space-y-3">
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={mode === 'channel' ? 'Channel name' : 'Group name'}
            className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
          />
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Description (optional)"
            className="w-full glass-input rounded-xl px-3.5 py-2 text-sm resize-none"
          />

          <div className="grid grid-cols-2 gap-2 text-xs">
            <label className="glass-card rounded-xl p-2.5 flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => {
                  setIsPublic(e.target.checked);
                  if (e.target.checked) setIsEncrypted(false);
                }}
              />
              <span>Public ({mode === 'channel' ? 'discoverable' : 'open link'})</span>
            </label>
            <label className="glass-card rounded-xl p-2.5 flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={requireJoinApproval}
                onChange={(e) => setRequireJoinApproval(e.target.checked)}
              />
              <span>Require join approval</span>
            </label>
            {mode === 'group' && (
              <>
                <label className="glass-card rounded-xl p-2.5 flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={topicsEnabled}
                    onChange={(e) => setTopicsEnabled(e.target.checked)}
                  />
                  <span>Enable Topics (Supergroup)</span>
                </label>
                <label className={`glass-card rounded-xl p-2.5 flex items-center gap-2 ${isPublic ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}>
                  <input
                    type="checkbox"
                    disabled={isPublic}
                    checked={isEncrypted}
                    onChange={(e) => setIsEncrypted(e.target.checked)}
                  />
                  <span className="flex items-center gap-1"><Lock size={12} /> E2EE Encrypted</span>
                </label>
              </>
            )}
          </div>

          {isPublic && (
            <input
              type="text"
              pattern="^[a-zA-Z0-9_]{4,32}$"
              value={username}
              onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
              placeholder="Public @username link (4+ chars)"
              className="w-full glass-input rounded-xl px-3.5 py-2 text-sm"
            />
          )}

          <div>
            <label className="text-xs opacity-75 block mb-1.5">Add initial members ({selectedIds.length} selected)</label>
            <div className="relative mb-2">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-50" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search @username..."
                className="w-full glass-input rounded-xl pl-9 pr-3 py-1.5 text-xs"
              />
            </div>
            <div className="max-h-32 overflow-y-auto space-y-1">
              {users.map((u) => {
                const picked = selectedIds.includes(u.id);
                return (
                  <button
                    type="button"
                    key={u.id}
                    onClick={() =>
                      setSelectedIds((prev) =>
                        picked ? prev.filter((id) => id !== u.id) : [...prev, u.id]
                      )
                    }
                    className={`w-full flex items-center gap-2.5 p-2 rounded-xl text-left text-xs cursor-pointer transition ${
                      picked ? 'bg-cyan-500/20 border border-cyan-400/40' : 'hover:bg-white/10'
                    }`}
                  >
                    <Avatar name={u.displayName} src={u.avatarUrl} seed={u.id} size={28} />
                    <div className="flex-1 min-w-0 truncate">
                      {u.displayName} <span className="opacity-50">@{u.username}</span>
                    </div>
                    {picked && <Check size={14} className="text-cyan-400" />}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || !title.trim()}
            className="w-full accent-btn rounded-xl py-2.5 text-sm font-semibold cursor-pointer"
          >
            {loading ? 'Creating...' : mode === 'channel' ? 'Create Channel' : 'Create Group'}
          </button>
        </form>
      )}
    </ModalShell>
  );
};

/* --- Forward Message Modal --- */
export const ForwardModal: React.FC<{
  chats: Chat[];
  count: number;
  onClose: () => void;
  onForward: (targetChatIds: string[]) => void;
}> = ({ chats, count, onClose, onForward }) => {
  const [selected, setSelected] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const filtered = chats.filter(
    (c) => !c.isEncrypted && c.title.toLowerCase().includes(q.toLowerCase())
  );

  return (
    <ModalShell title={`Forward ${count} message${count > 1 ? 's' : ''}`} onClose={onClose} maxWidth="max-w-sm">
      <input
        type="text"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Filter chats..."
        className="w-full glass-input rounded-xl px-3.5 py-2 text-sm mb-3"
      />
      <div className="max-h-64 overflow-y-auto space-y-1 mb-4">
        {filtered.map((c) => {
          const picked = selected.includes(c.id);
          return (
            <button
              key={c.id}
              onClick={() =>
                setSelected((prev) =>
                  picked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                )
              }
              className={`w-full flex items-center gap-3 p-2.5 rounded-xl text-left cursor-pointer transition ${
                picked ? 'bg-cyan-500/20 border border-cyan-400/40' : 'hover:bg-white/10'
              }`}
            >
              <Avatar name={c.title} src={c.avatarUrl} seed={c.id} size={34} chatType={c.type} />
              <div className="flex-1 min-w-0 truncate text-sm">{c.title}</div>
              {picked && <Check size={16} className="text-cyan-400" />}
            </button>
          );
        })}
      </div>
      <button
        disabled={selected.length === 0}
        onClick={() => onForward(selected)}
        className="w-full accent-btn rounded-xl py-2.5 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
      >
        <Forward size={16} /> Send to {selected.length || ''} chat{selected.length === 1 ? '' : 's'}
      </button>
    </ModalShell>
  );
};

/* --- Schedule Message Modal --- */
export const ScheduleModal: React.FC<{
  onClose: () => void;
  onSchedule: (isoDate: string) => void;
}> = ({ onClose, onSchedule }) => {
  const defaultDate = new Date(Date.now() + 15 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const localVal = `${defaultDate.getFullYear()}-${pad(defaultDate.getMonth() + 1)}-${pad(defaultDate.getDate())}T${pad(defaultDate.getHours())}:${pad(defaultDate.getMinutes())}`;
  const [dateTime, setDateTime] = useState(localVal);

  return (
    <ModalShell title="Schedule Message" onClose={onClose} maxWidth="max-w-sm">
      <div className="space-y-4">
        <p className="text-xs opacity-75">
          NEXUS will automatically deliver this message at the scheduled date and time.
        </p>
        <input
          type="datetime-local"
          value={dateTime}
          onChange={(e) => setDateTime(e.target.value)}
          className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
        />
        <div className="grid grid-cols-3 gap-2">
          {[
            { label: '+1 min', mins: 1 },
            { label: '+1 hour', mins: 60 },
            { label: 'Tomorrow', mins: 24 * 60 },
          ].map((preset) => (
            <button
              key={preset.label}
              onClick={() => {
                const d = new Date(Date.now() + preset.mins * 60 * 1000);
                setDateTime(
                  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
                );
              }}
              className="glass-card rounded-xl py-1.5 text-xs cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>
        <button
          onClick={() => onSchedule(new Date(dateTime).toISOString())}
          className="w-full accent-btn rounded-xl py-2.5 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Clock size={16} /> Schedule Send
        </button>
      </div>
    </ModalShell>
  );
};

/* --- Full-Screen Media Lightbox Viewer --- */
export const MediaViewer: React.FC<{
  attachment: AttachmentMeta;
  resolvedUrl: string;
  onClose: () => void;
}> = ({ attachment, resolvedUrl, onClose }) => {
  const [zoom, setZoom] = useState(1);
  const isVideo =
    attachment.mimeType?.startsWith('video/') ||
    attachment.encMetadata?.originalMimeType?.startsWith('video/');

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/90 backdrop-blur-xl flex flex-col animate-fade"
      onClick={onClose}
    >
      <div
        className="flex items-center justify-between px-5 py-3 border-b border-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          <div className="text-sm font-medium text-white truncate">
            {attachment.encMetadata?.originalName || attachment.originalName}
          </div>
          {attachment.isEncrypted && (
            <span className="text-[11px] text-emerald-400 flex items-center gap-1">
              <ShieldCheck size={12} /> Decrypted locally (E2EE)
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!isVideo && (
            <>
              <button
                onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
                className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <ZoomOut size={18} />
              </button>
              <button
                onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
                className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <ZoomIn size={18} />
              </button>
            </>
          )}
          <a
            href={resolvedUrl}
            download={attachment.encMetadata?.originalName || attachment.originalName}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white"
          >
            <Download size={18} />
          </a>
          <button
            onClick={onClose}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      <div
        className="flex-1 flex items-center justify-center p-4 overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {isVideo ? (
          <video
            src={resolvedUrl}
            controls
            autoPlay
            className="max-w-full max-h-full rounded-2xl shadow-2xl"
          />
        ) : (
          <img
            src={resolvedUrl}
            alt={attachment.originalName}
            style={{ transform: `scale(${zoom})`, transition: 'transform 0.15s ease' }}
            className="max-w-full max-h-full rounded-xl shadow-2xl select-none"
          />
        )}
      </div>
    </div>
  );
};

/* --- Folder Manager Modal --- */
export const FolderManagerModal: React.FC<{
  folders: Folder[];
  chats: Chat[];
  onClose: () => void;
  onChanged: () => void;
  onToast: (msg: string, type?: 'info' | 'error' | 'success') => void;
}> = ({ folders, chats, onClose, onChanged, onToast }) => {
  const [name, setName] = useState('');
  const [color, setColor] = useState('#22d3ee');
  const [pickedChats, setPickedChats] = useState<string[]>([]);

  const createFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      await api('/api/account/folders', {
        method: 'POST',
        body: JSON.stringify({ name, color, chatIds: pickedChats }),
      });
      setName('');
      setPickedChats([]);
      onChanged();
      onToast('Folder created', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const deleteFolder = async (id: string) => {
    try {
      await api(`/api/account/folders/${id}`, { method: 'DELETE' });
      onChanged();
      onToast('Folder removed', 'info');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  return (
    <ModalShell title="Chat Folders" onClose={onClose} maxWidth="max-w-md">
      <div className="space-y-4">
        <div className="space-y-1.5">
          {folders.map((f) => (
            <div key={f.id} className="glass-card rounded-xl px-3 py-2 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-3 h-3 rounded-full" style={{ background: f.color }} />
                <span className="text-sm font-medium">{f.name}</span>
                <span className="text-[11px] opacity-50">
                  {f.filters?.types?.length ? f.filters.types.join(', ') : `${f.chatIds.length} chats`}
                </span>
              </div>
              <button
                onClick={() => deleteFolder(f.id)}
                className="p-1.5 rounded-lg hover:bg-rose-500/20 text-rose-400 cursor-pointer"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={createFolder} className="pt-3 border-t space-y-2.5" style={{ borderColor: 'var(--glass-border)' }}>
          <h4 className="text-xs font-semibold flex items-center gap-1.5">
            <FolderPlus size={14} /> Create Custom Folder
          </h4>
          <div className="flex gap-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Folder name (e.g. Work)"
              className="flex-1 glass-input rounded-xl px-3 py-2 text-sm"
            />
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="w-10 h-10 rounded-xl cursor-pointer bg-transparent border border-white/15 p-0.5"
            />
          </div>
          <div className="max-h-32 overflow-y-auto space-y-1">
            {chats.slice(0, 20).map((c) => {
              const checked = pickedChats.includes(c.id);
              return (
                <label key={c.id} className="flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-white/5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setPickedChats((p) => (checked ? p.filter((x) => x !== c.id) : [...p, c.id]))
                    }
                  />
                  <span className="truncate">{c.title}</span>
                </label>
              );
            })}
          </div>
          <button type="submit" className="w-full accent-btn rounded-xl py-2 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer">
            <Plus size={14} /> Add Folder
          </button>
        </form>
      </div>
    </ModalShell>
  );
};

/* --- Notifications Drawer Modal --- */
export const NotificationsModal: React.FC<{
  notifications: AppNotification[];
  onClose: () => void;
  onReadAll: () => void;
  onClearAll: () => void;
}> = ({ notifications, onClose, onReadAll, onClearAll }) => (
  <ModalShell title="Notifications" onClose={onClose} maxWidth="max-w-md">
    <div className="flex items-center justify-between mb-3">
      <span className="text-xs opacity-60">{notifications.length} total</span>
      <div className="flex gap-2">
        <button onClick={onReadAll} className="text-xs flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 cursor-pointer">
          <CheckCheck size={13} /> Mark read
        </button>
        <button onClick={onClearAll} className="text-xs flex items-center gap-1 px-2.5 py-1 rounded-lg hover:bg-rose-500/20 text-rose-400 cursor-pointer">
          <Trash2 size={13} /> Clear
        </button>
      </div>
    </div>
    <div className="space-y-2 max-h-96 overflow-y-auto">
      {notifications.length === 0 ? (
        <div className="text-center py-10 opacity-60">
          <Bell size={28} className="mx-auto mb-2 opacity-50" />
          <p className="text-xs">No notifications yet.</p>
        </div>
      ) : (
        notifications.map((n) => (
          <div
            key={n.id}
            className={`p-3 rounded-2xl border ${
              n.isRead ? 'border-white/5 bg-white/[0.02]' : 'border-cyan-400/35 bg-cyan-500/10'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">{n.title}</span>
              <span className="text-[10px] opacity-50">{new Date(n.createdAt).toLocaleString()}</span>
            </div>
            <p className="text-xs opacity-75 mt-1">{n.body}</p>
          </div>
        ))
      )}
    </div>
  </ModalShell>
);

/* --- E2EE Safety Fingerprint Modal --- */
export const SafetyVerificationModal: React.FC<{
  chat: Chat;
  myFingerprint: string;
  onClose: () => void;
  onToast: (msg: string, type?: 'info' | 'error' | 'success') => void;
}> = ({ chat, myFingerprint, onClose, onToast }) => {
  const [peerKeys, setPeerKeys] = useState<DeviceKeyInfo[]>([]);
  const [safetyCode, setSafetyCode] = useState<string>('');

  useEffect(() => {
    (async () => {
      try {
        if (chat.peerUser) {
          const res = await api(`/api/users/${chat.peerUser.id}/device-keys`);
          setPeerKeys(res.keys || []);
          if (res.keys?.[0]?.fingerprint && myFingerprint) {
            const sc = await computePairSafetyCode(myFingerprint, res.keys[0].fingerprint);
            setSafetyCode(sc);
          }
        }
      } catch {
        // ignore
      }
    })();
  }, [chat, myFingerprint]);

  const copyText = (txt: string) => {
    navigator.clipboard?.writeText(txt);
    onToast('Copied fingerprint!', 'success');
  };

  return (
    <ModalShell title="E2EE Encryption & Verification" onClose={onClose} maxWidth="max-w-md">
      <div className="space-y-4">
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
            <ShieldCheck size={24} />
          </div>
          <div>
            <div className="text-sm font-semibold text-emerald-300">End-to-End Encrypted</div>
            <div className="text-[11px] opacity-80">
              Messages and attachments are encrypted using ECDH P-256 + HKDF-SHA256 + AES-256-GCM.
            </div>
          </div>
        </div>

        {safetyCode && (
          <div className="glass-card rounded-2xl p-4 text-center">
            <div className="text-[11px] uppercase tracking-wider opacity-60 mb-1">Combined Safety Number</div>
            <div className="font-mono text-base font-bold tracking-widest text-emerald-300">{safetyCode}</div>
            <p className="text-[11px] opacity-60 mt-1.5">
              Compare this code with {chat.title} in person to verify there is no interception.
            </p>
          </div>
        )}

        <div className="space-y-2">
          <div className="text-xs font-medium opacity-75">Your Device Key Fingerprint</div>
          <div className="glass-input rounded-xl p-2.5 flex items-center justify-between gap-2 font-mono text-[11px]">
            <span className="truncate">{myFingerprint || 'Generating...'}</span>
            <button onClick={() => copyText(myFingerprint)} className="opacity-70 hover:opacity-100 cursor-pointer">
              <Copy size={14} />
            </button>
          </div>
        </div>

        {chat.peerUser && (
          <div className="space-y-2">
            <div className="text-xs font-medium opacity-75">{chat.peerUser.displayName}'s Active Devices</div>
            {peerKeys.length === 0 ? (
              <p className="text-xs opacity-60">Peer has not yet registered a browser E2EE key on an active session.</p>
            ) : (
              peerKeys.map((k) => (
                <div key={k.sessionId} className="glass-card rounded-xl p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium">{k.deviceLabel}</div>
                    <div className="font-mono text-[10px] opacity-70 truncate">{k.fingerprint}</div>
                  </div>
                  <button onClick={() => copyText(k.fingerprint)} className="opacity-70 hover:opacity-100 cursor-pointer">
                    <Copy size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </ModalShell>
  );
};

/* --- Report Modal --- */
export const ReportModal: React.FC<{
  targetType: 'user' | 'chat' | 'message';
  targetId: string;
  label: string;
  onClose: () => void;
  onToast: (msg: string, type?: 'info' | 'error' | 'success') => void;
}> = ({ targetType, targetId, label, onClose, onToast }) => {
  const [reason, setReason] = useState('Spam');
  const [details, setDetails] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await api('/api/account/reports', {
        method: 'POST',
        body: JSON.stringify({ targetType, targetId, reason, details }),
      });
      onToast('Report submitted. Thank you for keeping NEXUS safe.', 'success');
      onClose();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell title={`Report ${label}`} onClose={onClose} maxWidth="max-w-sm">
      <form onSubmit={submit} className="space-y-3">
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
        >
          <option value="Spam">Spam</option>
          <option value="Harassment">Harassment or abuse</option>
          <option value="Impersonation">Impersonation</option>
          <option value="Scam">Scam or phishing</option>
          <option value="Violence">Violence or illegal content</option>
          <option value="Other">Other</option>
        </select>
        <textarea
          rows={3}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder="Optional details..."
          className="w-full glass-input rounded-xl px-3.5 py-2 text-sm resize-none"
        />
        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Flag size={15} /> {loading ? 'Submitting...' : 'Submit Report'}
        </button>
      </form>
    </ModalShell>
  );
};
