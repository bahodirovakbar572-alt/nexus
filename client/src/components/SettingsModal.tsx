import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  User as UserIcon,
  Mail,
  ShieldCheck,
  Monitor,
  Bell,
  HardDrive,
  MessageSquare,
  Palette,
  Globe,
  Smartphone,
  HelpCircle,
  Info,
  Camera,
  Trash2,
  Download,
  KeyRound,
  LogOut,
  Volume2,
  Copy,
  Check,
  FolderPlus,
  Search,
  Lock,
} from 'lucide-react';
import { api, getStoredToken, uploadFile } from '../api/client';
import { Avatar } from './Avatar';
import { ACCENT_PRESETS, formatFileSize, playNotificationChime } from '../utils/media';
import { LANGUAGE_LABELS, t, type LangCode } from '../i18n/translations';
import type {
  DeviceKeyInfo,
  PrivacyPref,
  PublicUser,
  SelfUser,
  SessionItem,
  SettingsSection,
  UserSettings,
} from '../types';

interface SettingsModalProps {
  user: SelfUser;
  settings: UserSettings;
  myFingerprint: string;
  onClose: () => void;
  onUserChange: (u: SelfUser) => void;
  onSettingsChange: (patch: Partial<UserSettings>) => Promise<void>;
  onOpenFolders: () => void;
  onAccountDeleted: () => void;
  onToast: (msg: string, type?: 'info' | 'error' | 'success') => void;
}

const ToggleRow: React.FC<{
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ label, desc, checked, onChange }) => (
  <label className="glass-card rounded-2xl px-4 py-3 flex items-center justify-between gap-3 cursor-pointer">
    <div>
      <div className="text-sm font-medium">{label}</div>
      {desc && <div className="text-xs opacity-60 mt-0.5">{desc}</div>}
    </div>
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        onChange(!checked);
      }}
      className={`w-11 h-6 rounded-full p-0.5 transition shrink-0 cursor-pointer ${
        checked ? 'bg-cyan-500' : 'bg-white/15'
      }`}
    >
      <div
        className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </label>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  user,
  settings,
  myFingerprint,
  onClose,
  onUserChange,
  onSettingsChange,
  onOpenFolders,
  onAccountDeleted,
  onToast,
}) => {
  const tr = t(settings.language);
  const [section, setSection] = useState<SettingsSection>('profile');

  // Profile
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username);
  const [bio, setBio] = useState(user.bio);
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // Account
  const [verifyCode, setVerifyCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Privacy / 2FA / Blocks
  const [blocked, setBlocked] = useState<PublicUser[]>([]);
  const [twoFaCurrentPw, setTwoFaCurrentPw] = useState('');
  const [twoFaNewPw, setTwoFaNewPw] = useState('');
  const [twoFaHint, setTwoFaHint] = useState(user.twoFactorHint || '');

  // Sessions & Devices
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [devices, setDevices] = useState<DeviceKeyInfo[]>([]);

  // Storage
  const [storage, setStorage] = useState<{ totalBytes: number; breakdown: Array<{ category: string; count: number; bytes: number }> } | null>(null);

  // Help
  const [faqQuery, setFaqQuery] = useState('');
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMsg, setSupportMsg] = useState('');

  useEffect(() => {
    setDisplayName(user.displayName);
    setUsername(user.username);
    setBio(user.bio);
  }, [user]);

  useEffect(() => {
    if (section === 'privacy') {
      api('/api/account/blocks').then((r) => setBlocked(r.blocked || [])).catch(() => {});
    } else if (section === 'sessions') {
      api('/api/account/sessions').then((r) => setSessions(r.sessions || [])).catch(() => {});
    } else if (section === 'devices') {
      api('/api/account/device-keys').then((r) => setDevices(r.devices || [])).catch(() => {});
    } else if (section === 'storage') {
      api('/api/account/storage').then((r) => setStorage(r)).catch(() => {});
    }
  }, [section]);

  const sections: Array<{ id: SettingsSection; label: string; icon: any }> = [
    { id: 'profile', label: tr.settingsSections.profile, icon: UserIcon },
    { id: 'account', label: tr.settingsSections.account, icon: Mail },
    { id: 'privacy', label: tr.settingsSections.privacy, icon: ShieldCheck },
    { id: 'sessions', label: tr.settingsSections.sessions, icon: Monitor },
    { id: 'notifications', label: tr.settingsSections.notifications, icon: Bell },
    { id: 'storage', label: tr.settingsSections.storage, icon: HardDrive },
    { id: 'chat', label: tr.settingsSections.chat, icon: MessageSquare },
    { id: 'appearance', label: tr.settingsSections.appearance, icon: Palette },
    { id: 'language', label: tr.settingsSections.language, icon: Globe },
    { id: 'devices', label: tr.settingsSections.devices, icon: Smartphone },
    { id: 'help', label: tr.settingsSections.help, icon: HelpCircle },
    { id: 'about', label: tr.settingsSections.about, icon: Info },
  ];

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({ displayName, username, bio }),
      });
      onUserChange(res.user);
      onToast('Profile updated!', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const handleAvatarUpload = async (file: File) => {
    try {
      const up = await uploadFile(file, {
        originalName: file.name,
        mimeType: file.type,
      });
      const res = await api('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({ avatarUrl: up.url }),
      });
      onUserChange(res.user);
      onToast('Profile photo updated!', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const updatePrivacy = async (patch: Partial<SelfUser['privacy']>) => {
    try {
      const res = await api('/api/account/privacy', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onUserChange(res.user);
      onToast('Privacy setting saved', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const toggle2FA = async (enable: boolean) => {
    try {
      const res = await api('/api/auth/two-factor', {
        method: 'POST',
        body: JSON.stringify({
          enabled: enable,
          password: twoFaNewPw,
          hint: twoFaHint,
          currentAccountPassword: twoFaCurrentPw,
        }),
      });
      onUserChange(res.user);
      setTwoFaCurrentPw('');
      setTwoFaNewPw('');
      onToast(enable ? 'Two-step verification enabled!' : 'Two-step verification disabled', 'success');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const exportAccountData = async () => {
    try {
      const res = await fetch('/api/auth/export', {
        headers: { Authorization: `Bearer ${getStoredToken()}` },
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nexus-export-${user.username}.json`;
      a.click();
      URL.revokeObjectURL(url);
      await onSettingsChange({ lastBackupAt: new Date().toISOString() });
      onToast('Account data exported!', 'success');
    } catch (err: any) {
      onToast(err.message || 'Export failed', 'error');
    }
  };

  const FAQS = [
    { q: 'How does NEXUS End-to-End Encryption work?', a: 'Secret Chats and encrypted private groups use standard WebCrypto ECDH P-256 key agreement, HKDF-SHA256 derivation, and AES-256-GCM authenticated encryption. Private keys stay in your browser IndexedDB.' },
    { q: 'What is the difference between Cloud Chats and Secret Chats?', a: 'Cloud Chats synchronize across all your devices so you can search messages and forward media. Secret Chats (marked with an emerald shield) encrypt messages and attachments end-to-end so the server cannot read them.' },
    { q: 'How do I revoke access from a lost device?', a: 'Open Settings → Active Sessions and click Terminate next to any session, or use Terminate All Other Sessions. That device is immediately disconnected via Socket.IO and its token is invalidated.' },
    { q: 'Does NEXUS have any cryptocurrency, tokens, or paid tiers?', a: 'No. NEXUS is purely a privacy-focused messaging platform with zero crypto wallets, stars, blockchain features, or paid subscriptions.' },
  ].filter((f) => !faqQuery.trim() || (f.q + f.a).toLowerCase().includes(faqQuery.toLowerCase()));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-6 bg-black/55 backdrop-blur-md animate-fade"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-[92vh] sm:h-[84vh] glass-strong rounded-3xl overflow-hidden flex flex-col sm:flex-row animate-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Navigation */}
        <nav
          className="sm:w-64 border-b sm:border-b-0 sm:border-r p-3 flex flex-row sm:flex-col gap-1 overflow-x-auto sm:overflow-y-auto shrink-0"
          style={{ borderColor: 'var(--glass-border)' }}
        >
          <div className="hidden sm:flex items-center justify-between px-2.5 py-2 mb-1">
            <h2 className="text-base font-bold">{tr.settings}</h2>
            <button onClick={onClose} className="p-1.5 rounded-full hover:bg-white/10 cursor-pointer">
              <X size={18} />
            </button>
          </div>
          {sections.map((s) => {
            const Icon = s.icon;
            const active = section === s.id;
            return (
              <button
                key={s.id}
                onClick={() => setSection(s.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap transition cursor-pointer ${
                  active ? 'text-white shadow-sm' : 'opacity-70 hover:opacity-100 hover:bg-white/8'
                }`}
                style={active ? { background: 'rgba(var(--accent-rgb), 0.25)', border: '1px solid rgba(var(--accent-rgb), 0.35)' } : { border: '1px solid transparent' }}
              >
                <Icon size={16} className="shrink-0" />
                <span className="truncate">{s.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right Content */}
        <div className="flex-1 flex flex-col overflow-hidden">
          <div
            className="px-6 py-4 border-b flex items-center justify-between shrink-0"
            style={{ borderColor: 'var(--glass-border)' }}
          >
            <h3 className="text-base font-semibold">
              {sections.find((s) => s.id === section)?.label}
            </h3>
            <button onClick={onClose} className="p-1.5 rounded-full hover:bg-white/10 cursor-pointer sm:hidden">
              <X size={18} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
            {/* 1. MY PROFILE */}
            {section === 'profile' && (
              <form onSubmit={saveProfile} className="space-y-4 max-w-lg">
                <div className="flex items-center gap-4">
                  <div className="relative">
                    <Avatar name={user.displayName} src={user.avatarUrl} seed={user.id} size={78} isOnline />
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleAvatarUpload(f);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => avatarInputRef.current?.click()}
                      className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full accent-btn flex items-center justify-center cursor-pointer"
                      title="Upload photo"
                    >
                      <Camera size={14} />
                    </button>
                  </div>

                  <div>
                    <div className="text-lg font-bold">{user.displayName}</div>
                    <div className="text-xs opacity-65">@{user.username}</div>
                    {user.avatarUrl && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await api('/api/account/profile', {
                            method: 'PATCH',
                            body: JSON.stringify({ avatarUrl: null }),
                          });
                          onUserChange(res.user);
                        }}
                        className="text-[11px] text-rose-400 hover:underline mt-1 cursor-pointer"
                      >
                        Remove photo
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="text-xs opacity-70 block mb-1">Display Name</label>
                  <input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs opacity-70 block mb-1">Unique @username</label>
                  <div className="flex gap-2">
                    <input
                      value={username}
                      onChange={(e) => {
                        const v = e.target.value.replace(/[^a-zA-Z0-9_]/g, '');
                        setUsername(v);
                        setUsernameStatus(null);
                      }}
                      className="flex-1 glass-input rounded-xl px-3.5 py-2.5 text-sm"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await api(`/api/account/check-username?username=${encodeURIComponent(username)}`);
                        setUsernameStatus(r.available ? '✓ Available' : `✗ ${r.reason}`);
                      }}
                      className="px-3 rounded-xl glass-card text-xs cursor-pointer"
                    >
                      Check
                    </button>
                  </div>
                  {usernameStatus && <div className="text-[11px] mt-1 opacity-80">{usernameStatus}</div>}
                </div>
                <div>
                  <label className="text-xs opacity-70 block mb-1">Bio / About</label>
                  <textarea
                    rows={3}
                    maxLength={300}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Tell people a bit about yourself..."
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm resize-none"
                  />
                  <div className="text-[10px] opacity-50 text-right">{bio.length}/300</div>
                </div>
                <button type="submit" className="accent-btn rounded-xl px-5 py-2.5 text-sm font-semibold cursor-pointer">
                  {tr.saveChanges}
                </button>
              </form>
            )}

            {/* 2. ACCOUNT INFORMATION */}
            {section === 'account' && (
              <div className="space-y-4 max-w-lg">
                <div className="glass-card rounded-2xl p-4 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="opacity-60">Account ID</span>
                    <span className="font-mono">{user.id}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="opacity-60">Email</span>
                    <span className="font-medium flex items-center gap-1.5">
                      {user.email}
                      {user.emailVerified ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px]">Verified</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px]">Unverified</span>
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="opacity-60">Created</span>
                    <span>{new Date(user.createdAt).toLocaleDateString()}</span>
                  </div>
                </div>

                {!user.emailVerified && (
                  <div className="glass-card rounded-2xl p-4 space-y-2.5">
                    <div className="text-xs font-semibold">Verify Email Address</div>
                    <div className="flex gap-2">
                      <button
                        onClick={async () => {
                          const r = await api('/api/auth/resend-code', {
                            method: 'POST',
                            body: JSON.stringify({ email: user.email, purpose: 'verify' }),
                          });
                          setDevCode(r.devPreviewCode || null);
                          onToast('Verification code sent!', 'info');
                        }}
                        className="px-3 py-2 rounded-xl glass-card text-xs cursor-pointer"
                      >
                        Send Code
                      </button>
                      <input
                        value={verifyCode}
                        onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="6-digit code"
                        className="flex-1 glass-input rounded-xl px-3 py-2 text-xs font-mono"
                      />
                      <button
                        onClick={async () => {
                          try {
                            const r = await api('/api/auth/verify-email', {
                              method: 'POST',
                              body: JSON.stringify({ email: user.email, code: verifyCode, purpose: 'verify' }),
                            });
                            onUserChange(r.user);
                            onToast('Email verified!', 'success');
                          } catch (err: any) {
                            onToast(err.message, 'error');
                          }
                        }}
                        className="px-3 py-2 rounded-xl accent-btn text-xs cursor-pointer"
                      >
                        Verify
                      </button>
                    </div>
                    {devCode && <div className="text-xs text-cyan-300 font-mono">Dev code: {devCode}</div>}
                  </div>
                )}

                <div className="glass-card rounded-2xl p-4 space-y-2.5">
                  <div className="text-xs font-semibold">Change Password</div>
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Current password"
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password (8+ chars)"
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                  <button
                    onClick={async () => {
                      try {
                        await api('/api/auth/change-password', {
                          method: 'POST',
                          body: JSON.stringify({ currentPassword, newPassword }),
                        });
                        setCurrentPassword('');
                        setNewPassword('');
                        onToast('Password changed!', 'success');
                      } catch (err: any) {
                        onToast(err.message, 'error');
                      }
                    }}
                    className="px-4 py-2 rounded-xl accent-btn text-xs font-semibold cursor-pointer"
                  >
                    Update Password
                  </button>
                </div>

                <div className="glass-card rounded-2xl p-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium">Export Account Data</div>
                    <div className="text-xs opacity-60">Download profile, chats, contacts & metadata as JSON.</div>
                  </div>
                  <button onClick={exportAccountData} className="px-3.5 py-2 rounded-xl glass-card text-xs flex items-center gap-1.5 cursor-pointer">
                    <Download size={14} /> Export
                  </button>
                </div>

                <div className="rounded-2xl p-4 border border-rose-500/35 bg-rose-500/10 space-y-2.5">
                  <div className="text-sm font-semibold text-rose-300">Delete Account</div>
                  <p className="text-xs opacity-75">This permanently anonymizes your profile and terminates all sessions.</p>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      placeholder="Confirm password"
                      className="flex-1 glass-input rounded-xl px-3 py-2 text-xs"
                    />
                    <button
                      onClick={async () => {
                        if (!confirm('Are you sure you want to permanently delete your NEXUS account?')) return;
                        try {
                          await api('/api/auth/account', {
                            method: 'DELETE',
                            body: JSON.stringify({ password: deletePassword }),
                          });
                          onAccountDeleted();
                        } catch (err: any) {
                          onToast(err.message, 'error');
                        }
                      }}
                      className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* 3. PRIVACY AND SECURITY */}
            {section === 'privacy' && (
              <div className="space-y-4 max-w-lg">
                <div className="space-y-2">
                  {[
                    { key: 'onlineStatus', label: 'Last Seen & Online Status' },
                    { key: 'profilePhoto', label: 'Profile Photo Visibility' },
                    { key: 'bio', label: 'Bio Visibility' },
                    { key: 'invites', label: 'Who can invite me to groups' },
                    { key: 'forwardLinks', label: 'Link to my account in forwards' },
                  ].map((item) => (
                    <div key={item.key} className="glass-card rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
                      <span className="text-xs font-medium">{item.label}</span>
                      <select
                        value={(user.privacy as any)[item.key]}
                        onChange={(e) => updatePrivacy({ [item.key]: e.target.value as PrivacyPref })}
                        className="glass-input rounded-xl px-2.5 py-1.5 text-xs"
                      >
                        <option value="everyone">Everyone</option>
                        <option value="contacts">My Contacts</option>
                        <option value="nobody">Nobody</option>
                      </select>
                    </div>
                  ))}
                </div>

                {/* Two-Step Verification */}
                <div className="glass-card rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold flex items-center gap-2">
                      <KeyRound size={16} className="text-cyan-400" /> Two-Step Verification
                    </div>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full ${user.twoFactorEnabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 opacity-60'}`}>
                      {user.twoFactorEnabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  <input
                    type="password"
                    value={twoFaCurrentPw}
                    onChange={(e) => setTwoFaCurrentPw(e.target.value)}
                    placeholder="Current account password"
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                  {!user.twoFactorEnabled && (
                    <>
                      <input
                        type="password"
                        value={twoFaNewPw}
                        onChange={(e) => setTwoFaNewPw(e.target.value)}
                        placeholder="New 2FA cloud password (6+ chars)"
                        className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                      />
                      <input
                        value={twoFaHint}
                        onChange={(e) => setTwoFaHint(e.target.value)}
                        placeholder="Password hint (optional)"
                        className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                      />
                    </>
                  )}
                  <button
                    onClick={() => toggle2FA(!user.twoFactorEnabled)}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                      user.twoFactorEnabled ? 'bg-rose-500/20 text-rose-300 border border-rose-500/35' : 'accent-btn'
                    }`}
                  >
                    {user.twoFactorEnabled ? 'Disable 2FA' : 'Enable 2FA'}
                  </button>
                </div>

                {/* Blocked Users */}
                <div className="glass-card rounded-2xl p-4 space-y-2">
                  <div className="text-sm font-semibold">Blocked Users ({blocked.length})</div>
                  {blocked.length === 0 ? (
                    <p className="text-xs opacity-60">You have not blocked anyone.</p>
                  ) : (
                    blocked.map((b) => (
                      <div key={b.id} className="flex items-center justify-between gap-2 py-1.5">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={b.displayName} src={b.avatarUrl} seed={b.id} size={30} />
                          <div className="text-xs">
                            <div className="font-medium">{b.displayName}</div>
                            <div className="opacity-55">@{b.username}</div>
                          </div>
                        </div>
                        <button
                          onClick={async () => {
                            await api(`/api/account/blocks/${b.id}`, { method: 'DELETE' });
                            setBlocked((prev) => prev.filter((x) => x.id !== b.id));
                            onToast('User unblocked', 'info');
                          }}
                          className="text-xs px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"
                        >
                          Unblock
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* 4. ACTIVE SESSIONS */}
            {section === 'sessions' && (
              <div className="space-y-4 max-w-xl">
                <div className="flex items-center justify-between">
                  <p className="text-xs opacity-70">{sessions.length} active session{sessions.length === 1 ? '' : 's'}</p>
                  <button
                    onClick={async () => {
                      const r = await api('/api/account/sessions/terminate-others', { method: 'POST' });
                      setSessions((prev) => prev.filter((s) => s.isCurrent));
                      onToast(`Terminated ${r.terminatedCount} other session(s)`, 'success');
                    }}
                    className="px-3 py-1.5 rounded-xl bg-rose-500/20 border border-rose-500/35 text-rose-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <LogOut size={13} /> Terminate all other sessions
                  </button>
                </div>
                <div className="space-y-2">
                  {sessions.map((s) => (
                    <div key={s.id} className="glass-card rounded-2xl p-3.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-300 flex items-center justify-center shrink-0">
                          {s.deviceType === 'mobile' ? <Smartphone size={18} /> : <Monitor size={18} />}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium flex items-center gap-2">
                            <span className="truncate">{s.deviceName}</span>
                            {s.isCurrent && (
                              <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[9px]">This device</span>
                            )}
                          </div>
                          <div className="text-[11px] opacity-60 truncate">
                            {s.ipAddress} · {s.locationLabel} · Active {new Date(s.lastActiveAt).toLocaleString()}
                          </div>
                          {s.keyFingerprint && (
                            <div className="text-[10px] font-mono text-emerald-400/80 truncate">
                              E2EE: {s.keyFingerprint}
                            </div>
                          )}
                        </div>
                      </div>
                      {!s.isCurrent && (
                        <button
                          onClick={async () => {
                            await api(`/api/account/sessions/${s.id}`, { method: 'DELETE' });
                            setSessions((prev) => prev.filter((x) => x.id !== s.id));
                            onToast('Session terminated', 'info');
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 text-rose-300 text-xs hover:bg-rose-500/25 cursor-pointer shrink-0"
                        >
                          Terminate
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 5. NOTIFICATIONS AND SOUNDS */}
            {section === 'notifications' && (
              <div className="space-y-2.5 max-w-lg">
                <ToggleRow
                  label="In-app Notifications"
                  desc="Show live toast alerts for new messages and invites"
                  checked={settings.notificationsEnabled}
                  onChange={(v) => onSettingsChange({ notificationsEnabled: v })}
                />
                <ToggleRow
                  label="Message Sounds"
                  desc="Play subtle chime on incoming messages"
                  checked={settings.soundEnabled}
                  onChange={(v) => onSettingsChange({ soundEnabled: v })}
                />
                <ToggleRow
                  label="Message Previews"
                  desc="Display message snippet inside notifications"
                  checked={settings.previewEnabled}
                  onChange={(v) => onSettingsChange({ previewEnabled: v })}
                />
                <ToggleRow
                  label="Group Notifications"
                  checked={settings.groupNotifications}
                  onChange={(v) => onSettingsChange({ groupNotifications: v })}
                />
                <ToggleRow
                  label="Channel Notifications"
                  checked={settings.channelNotifications}
                  onChange={(v) => onSettingsChange({ channelNotifications: v })}
                />
                <ToggleRow
                  label="New Login Security Alerts"
                  desc="Notify immediately when a new device signs into your account"
                  checked={settings.loginNotifications}
                  onChange={(v) => onSettingsChange({ loginNotifications: v })}
                />
                <button
                  onClick={() => playNotificationChime('incoming')}
                  className="glass-card rounded-2xl px-4 py-2.5 text-xs flex items-center gap-2 cursor-pointer"
                >
                  <Volume2 size={15} className="text-cyan-400" /> Test notification chime
                </button>
              </div>
            )}

            {/* 6. DATA AND STORAGE */}
            {section === 'storage' && (
              <div className="space-y-3 max-w-lg">
                <div className="glass-card rounded-2xl p-4">
                  <div className="text-xs opacity-60">Your Uploaded Storage Usage</div>
                  <div className="text-2xl font-bold mt-1">{formatFileSize(storage?.totalBytes || 0)}</div>
                  <div className="grid grid-cols-2 gap-2 mt-3 text-xs">
                    {(storage?.breakdown || []).map((b) => (
                      <div key={b.category} className="bg-white/5 rounded-xl p-2 flex justify-between">
                        <span className="capitalize opacity-75">{b.category}</span>
                        <span className="font-medium">{formatFileSize(b.bytes)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <ToggleRow label="Auto-download Photos" checked={settings.autoDownloadPhotos} onChange={(v) => onSettingsChange({ autoDownloadPhotos: v })} />
                <ToggleRow label="Auto-download Videos" checked={settings.autoDownloadVideos} onChange={(v) => onSettingsChange({ autoDownloadVideos: v })} />
                <ToggleRow label="Auto-download Voice Messages" checked={settings.autoDownloadVoice} onChange={(v) => onSettingsChange({ autoDownloadVoice: v })} />
                <ToggleRow label="Auto-download Documents" checked={settings.autoDownloadFiles} onChange={(v) => onSettingsChange({ autoDownloadFiles: v })} />
                <ToggleRow label="Data Saver Mode" desc="Reduce background media preloading" checked={settings.dataSaver} onChange={(v) => onSettingsChange({ dataSaver: v })} />
                <div className="glass-card rounded-2xl px-4 py-3 flex items-center justify-between">
                  <span className="text-xs font-medium">Local Cache Limit: {settings.mediaCacheLimitMb} MB</span>
                  <input
                    type="range"
                    min={128}
                    max={4096}
                    step={128}
                    value={settings.mediaCacheLimitMb}
                    onChange={(e) => onSettingsChange({ mediaCacheLimitMb: Number(e.target.value) })}
                  />
                </div>
              </div>
            )}

            {/* 7. CHAT SETTINGS */}
            {section === 'chat' && (
              <div className="space-y-3 max-w-lg">
                <ToggleRow label="Enter to Send" desc="Off means Ctrl+Enter or Send button sends" checked={settings.enterToSend} onChange={(v) => onSettingsChange({ enterToSend: v })} />
                <ToggleRow label="Show Timestamps" checked={settings.showTimestamps} onChange={(v) => onSettingsChange({ showTimestamps: v })} />
                <ToggleRow label="Compact Message Mode" checked={settings.compactMode} onChange={(v) => onSettingsChange({ compactMode: v })} />
                <ToggleRow label="Spellcheck" checked={settings.spellcheck} onChange={(v) => onSettingsChange({ spellcheck: v })} />
                <ToggleRow label="Automatic Cloud Backup Summary" desc={settings.lastBackupAt ? `Last backup: ${new Date(settings.lastBackupAt).toLocaleString()}` : 'Not backed up yet'} checked={settings.backupEnabled} onChange={(v) => onSettingsChange({ backupEnabled: v })} />
                <div className="glass-card rounded-2xl px-4 py-3 space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span>Message Font Size</span>
                    <span className="font-semibold">{settings.fontSize}px</span>
                  </div>
                  <input type="range" min={12} max={20} value={settings.fontSize} onChange={(e) => onSettingsChange({ fontSize: Number(e.target.value) })} className="w-full" />
                </div>
                <div className="glass-card rounded-2xl px-4 py-3 space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span>Bubble Corner Radius</span>
                    <span className="font-semibold">{settings.bubbleRadius}px</span>
                  </div>
                  <input type="range" min={8} max={26} value={settings.bubbleRadius} onChange={(e) => onSettingsChange({ bubbleRadius: Number(e.target.value) })} className="w-full" />
                </div>
                <div className="flex gap-2">
                  <button onClick={onOpenFolders} className="glass-card rounded-2xl px-4 py-2.5 text-xs flex items-center gap-2 cursor-pointer">
                    <FolderPlus size={15} className="text-cyan-400" /> Manage Chat Folders
                  </button>
                  <button onClick={exportAccountData} className="glass-card rounded-2xl px-4 py-2.5 text-xs flex items-center gap-2 cursor-pointer">
                    <Download size={15} /> Create Backup JSON
                  </button>
                </div>
              </div>
            )}

            {/* 8. APPEARANCE AND THEMES */}
            {section === 'appearance' && (
              <div className="space-y-4 max-w-lg">
                <div>
                  <div className="text-xs font-semibold opacity-75 mb-2">Theme Mode</div>
                  <div className="grid grid-cols-3 gap-2">
                    {(['dark', 'light', 'system'] as const).map((mode) => (
                      <button
                        key={mode}
                        onClick={() => onSettingsChange({ theme: mode })}
                        className={`glass-card rounded-2xl py-3 text-xs font-semibold capitalize cursor-pointer border ${
                          settings.theme === mode ? 'border-cyan-400 text-cyan-300 bg-cyan-500/15' : ''
                        }`}
                      >
                        {mode} Glass
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold opacity-75 mb-2">Accent Color</div>
                  <div className="flex flex-wrap items-center gap-2">
                    {ACCENT_PRESETS.map((p) => (
                      <button
                        key={p.color}
                        onClick={() => onSettingsChange({ accentColor: p.color })}
                        className={`w-9 h-9 rounded-full border-2 transition cursor-pointer flex items-center justify-center ${
                          settings.accentColor.toLowerCase() === p.color.toLowerCase() ? 'border-white scale-110' : 'border-transparent'
                        }`}
                        style={{ background: p.color }}
                        title={p.name}
                      >
                        {settings.accentColor.toLowerCase() === p.color.toLowerCase() && <Check size={14} className="text-white" />}
                      </button>
                    ))}
                    <input
                      type="color"
                      value={settings.accentColor}
                      onChange={(e) => onSettingsChange({ accentColor: e.target.value })}
                      className="w-9 h-9 rounded-full cursor-pointer bg-transparent border border-white/25 p-0.5"
                      title="Custom accent color"
                    />
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold opacity-75 mb-2">Liquid Glass Wallpaper</div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {(['aurora', 'midnight', 'emerald', 'sunset', 'minimal'] as const).map((wp) => (
                      <button
                        key={wp}
                        onClick={() => onSettingsChange({ wallpaper: wp })}
                        className={`h-16 rounded-2xl wallpaper-${wp} border-2 flex items-end p-1.5 text-[10px] capitalize font-medium cursor-pointer ${
                          settings.wallpaper === wp ? 'border-cyan-400' : 'border-white/10'
                        }`}
                      >
                        {wp}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="glass-card rounded-2xl px-4 py-3 space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span>Glass Blur Intensity</span>
                    <span className="font-semibold">{settings.glassIntensity}px</span>
                  </div>
                  <input type="range" min={4} max={36} value={settings.glassIntensity} onChange={(e) => onSettingsChange({ glassIntensity: Number(e.target.value) })} className="w-full" />
                </div>

                {/* Live Preview */}
                <div className={`rounded-2xl p-4 wallpaper-${settings.wallpaper} border border-white/10 space-y-2`}>
                  <div className="bubble-in px-3 py-2 text-xs max-w-[70%]">Hey! The Liquid Glass theme looks crisp.</div>
                  <div className="bubble-out px-3 py-2 text-xs max-w-[70%] ml-auto">Agreed — smooth blur and zero clutter!</div>
                </div>
              </div>
            )}

            {/* 9. LANGUAGE */}
            {section === 'language' && (
              <div className="space-y-2 max-w-md">
                {(Object.keys(LANGUAGE_LABELS) as LangCode[]).map((code) => {
                  const info = LANGUAGE_LABELS[code];
                  const active = settings.language === code;
                  return (
                    <button
                      key={code}
                      onClick={() => onSettingsChange({ language: code })}
                      className={`w-full glass-card rounded-2xl px-4 py-3 flex items-center justify-between cursor-pointer ${
                        active ? 'border-cyan-400 bg-cyan-500/15' : ''
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="text-xl">{info.flag}</span>
                        <div className="text-left">
                          <div className="text-sm font-medium">{info.native}</div>
                          <div className="text-xs opacity-60">{info.name}</div>
                        </div>
                      </div>
                      {active && <Check size={16} className="text-cyan-400" />}
                    </button>
                  );
                })}
              </div>
            )}

            {/* 10. DEVICES */}
            {section === 'devices' && (
              <div className="space-y-3 max-w-xl">
                <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-start gap-2.5">
                  <Lock size={16} className="shrink-0 mt-0.5" />
                  <span>Each signed-in browser session generates its own ECDH P-256 + ECDSA P-256 keypair stored locally in IndexedDB.</span>
                </div>
                <div className="glass-card rounded-2xl p-3.5">
                  <div className="text-[11px] opacity-60 mb-1">Current Device Fingerprint</div>
                  <div className="flex items-center justify-between gap-2 font-mono text-xs text-emerald-300">
                    <span>{myFingerprint || 'Generating...'}</span>
                    <button
                      onClick={() => {
                        navigator.clipboard?.writeText(myFingerprint);
                        onToast('Copied fingerprint', 'success');
                      }}
                      className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
                    >
                      <Copy size={14} />
                    </button>
                  </div>
                </div>
                {devices.map((d) => (
                  <div key={d.sessionId} className="glass-card rounded-2xl p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium flex items-center gap-2">
                        {d.deviceLabel}
                        {d.isCurrent && <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">Current</span>}
                      </div>
                      <div className="font-mono text-[10px] opacity-70 truncate mt-0.5">{d.fingerprint}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 11. HELP AND SUPPORT */}
            {section === 'help' && (
              <div className="space-y-4 max-w-xl">
                <div className="relative">
                  <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                  <input
                    value={faqQuery}
                    onChange={(e) => setFaqQuery(e.target.value)}
                    placeholder="Search help & FAQ..."
                    className="w-full glass-input rounded-xl pl-9 pr-3 py-2 text-xs"
                  />
                </div>
                <div className="space-y-2">
                  {FAQS.map((f) => (
                    <div key={f.q} className="glass-card rounded-2xl p-3.5">
                      <div className="text-xs font-semibold">{f.q}</div>
                      <p className="text-xs opacity-75 mt-1 leading-relaxed">{f.a}</p>
                    </div>
                  ))}
                </div>

                <div className="glass-card rounded-2xl p-4 space-y-2 text-xs">
                  <div className="font-semibold">Keyboard Shortcuts</div>
                  <div className="grid grid-cols-2 gap-1.5 opacity-80">
                    <span><kbd className="px-1.5 py-0.5 rounded bg-white/10">Ctrl+K</kbd> Global Search</span>
                    <span><kbd className="px-1.5 py-0.5 rounded bg-white/10">Ctrl+F</kbd> Search in Chat</span>
                    <span><kbd className="px-1.5 py-0.5 rounded bg-white/10">Ctrl+,</kbd> Open Settings</span>
                    <span><kbd className="px-1.5 py-0.5 rounded bg-white/10">Alt+↑/↓</kbd> Switch Chats</span>
                    <span><kbd className="px-1.5 py-0.5 rounded bg-white/10">↑</kbd> Edit Last Message</span>
                    <span><kbd className="px-1.5 py-0.5 rounded bg-white/10">Esc</kbd> Close Modal</span>
                  </div>
                </div>

                <div className="glass-card rounded-2xl p-4 space-y-2.5">
                  <div className="text-xs font-semibold">Contact Support / Report Bug</div>
                  <input
                    value={supportSubject}
                    onChange={(e) => setSupportSubject(e.target.value)}
                    placeholder="Subject"
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                  <textarea
                    rows={3}
                    value={supportMsg}
                    onChange={(e) => setSupportMsg(e.target.value)}
                    placeholder="Describe the issue..."
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs resize-none"
                  />
                  <button
                    onClick={async () => {
                      if (!supportSubject.trim()) return;
                      await api('/api/account/reports', {
                        method: 'POST',
                        body: JSON.stringify({
                          targetType: 'support',
                          targetId: 'platform',
                          reason: supportSubject,
                          details: supportMsg,
                        }),
                      });
                      setSupportSubject('');
                      setSupportMsg('');
                      onToast('Support ticket submitted!', 'success');
                    }}
                    className="accent-btn rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    Submit Ticket
                  </button>
                </div>
              </div>
            )}

            {/* 12. ABOUT NEXUS */}
            {section === 'about' && (
              <div className="space-y-4 max-w-lg">
                <div className="glass-card rounded-3xl p-6 text-center">
                  <div
                    className="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center mb-3 shadow-xl border border-white/25"
                    style={{ background: 'linear-gradient(135deg, var(--accent), #6366f1)' }}
                  >
                    <svg width="34" height="34" viewBox="0 0 64 64" fill="none">
                      <path d="M16 46V18l32 28V18" stroke="white" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                  <h4 className="text-xl font-bold">NEXUS Messenger</h4>
                  <p className="text-xs opacity-65 mt-1">Version 1.0.0 · Liquid Glass Architecture</p>
                </div>
                <div className="glass-card rounded-2xl p-4 space-y-2 text-xs opacity-85 leading-relaxed">
                  <p>
                    <strong>NEXUS</strong> is a complete, privacy-focused Telegram-style messaging platform built with React, Node.js, Express, Socket.IO, SQLite (WAL mode), and standard WebCrypto APIs.
                  </p>
                  <p>
                    <strong>Cryptography:</strong> ECDH P-256 key agreement, ECDSA P-256 identity keys, HKDF-SHA256 derivation, and AES-256-GCM authenticated encryption for Secret Chats, encrypted groups, and encrypted attachments. Passwords use salted scrypt hashing.
                  </p>
                  <p>
                    <strong>Design Principles:</strong> Pure communication without ads, cryptocurrency wallets, blockchain integrations, stars, or paid subscriptions.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
