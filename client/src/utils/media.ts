export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatChatListTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (d.toDateString() === now.toDateString()) return formatTime(iso);
  if (diffDays < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatDateDivider(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
}

export function formatLastSeen(iso: string | null | undefined): string {
  if (!iso) return 'last seen recently';
  const diffMin = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return 'last seen just now';
  if (diffMin < 60) return `last seen ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `last seen ${diffHr}h ago`;
  return `last seen ${new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function getInitials(name: string): string {
  const parts = (name || '?').trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

export function getAvatarGradient(seed: string): string {
  const palettes = [
    'linear-gradient(135deg, #22d3ee, #6366f1)',
    'linear-gradient(135deg, #a855f7, #ec4899)',
    'linear-gradient(135deg, #10b981, #06b6d4)',
    'linear-gradient(135deg, #f59e0b, #ef4444)',
    'linear-gradient(135deg, #3b82f6, #8b5cf6)',
    'linear-gradient(135deg, #14b8a6, #3b82f6)',
    'linear-gradient(135deg, #f43f5e, #fb923c)',
  ];
  let hash = 0;
  for (let i = 0; i < (seed || '').length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) % 99999;
  }
  return palettes[Math.abs(hash) % palettes.length];
}

export function hexToRgbString(hex: string): string {
  const clean = (hex || '#22d3ee').replace('#', '');
  if (clean.length !== 6) return '34, 211, 238';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

export function playNotificationChime(kind: 'incoming' | 'sent' = 'incoming') {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (kind === 'incoming') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.11);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
      osc.start();
      osc.stop(ctx.currentTime + 0.29);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.06);
      gain.gain.setValueAtTime(0.04, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);
      osc.start();
      osc.stop(ctx.currentTime + 0.11);
    }
  } catch {
    // ignore autoplay restriction
  }
}

export const QUICK_REACTIONS = ['👍', '❤️', '🔥', '😂', '😮', '😢', '🎉', '🙏'];

export const EMOJI_GROUPS: Array<{ label: string; emojis: string[] }> = [
  {
    label: 'Smileys',
    emojis: ['😀', '😃', '😄', '😁', '😆', '😂', '🤣', '😊', '😇', '🙂', '😉', '😍', '🥰', '😘', '😎', '🤩', '🥳', '🤔', '🫡', '😴', '🤯', '😭', '😤', '😱'],
  },
  {
    label: 'Gestures',
    emojis: ['👍', '👎', '👏', '🙌', '🤝', '🙏', '✌️', '🤞', '🤟', '👌', '💪', '🫶', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🔥', '✨', '⭐', '💯'],
  },
  {
    label: 'Objects & Mood',
    emojis: ['🚀', '🎧', '🎮', '🎬', '📸', '💻', '🔒', '🛡️', '🔔', '📌', '🎉', '🎁', '☕', '🍕', '🌙', '☀️', '🌈', '🌊', '⚡', '💎', '🏆', '📣', '💬', '✅'],
  },
];

// Curated built-in vector stickers (zero broken external image dependencies)
export const STICKER_PACK = [
  { id: 'nx-wave', label: 'Hey!', bg: 'linear-gradient(135deg,#22d3ee,#6366f1)', emoji: '👋', sub: 'NEXUS' },
  { id: 'nx-fire', label: 'On Fire', bg: 'linear-gradient(135deg,#f97316,#ef4444)', emoji: '🔥', sub: 'HOT' },
  { id: 'nx-love', label: 'Love It', bg: 'linear-gradient(135deg,#ec4899,#f43f5e)', emoji: '💖', sub: 'PURE' },
  { id: 'nx-cool', label: 'Smooth', bg: 'linear-gradient(135deg,#0ea5e9,#8b5cf6)', emoji: '😎', sub: 'VIBE' },
  { id: 'nx-lock', label: 'Private', bg: 'linear-gradient(135deg,#10b981,#06b6d4)', emoji: '🛡️', sub: 'E2EE' },
  { id: 'nx-rocket', label: 'Ship It', bg: 'linear-gradient(135deg,#6366f1,#a855f7)', emoji: '🚀', sub: 'LAUNCH' },
  { id: 'nx-party', label: 'Cheers', bg: 'linear-gradient(135deg,#f59e0b,#ec4899)', emoji: '🥳', sub: 'GG' },
  { id: 'nx-think', label: 'Hmm...', bg: 'linear-gradient(135deg,#334155,#6366f1)', emoji: '🤔', sub: 'WAIT' },
  { id: 'nx-coffee', label: 'Break', bg: 'linear-gradient(135deg,#78350f,#d97706)', emoji: '☕', sub: 'CHILL' },
  { id: 'nx-ok', label: 'Done!', bg: 'linear-gradient(135deg,#059669,#34d399)', emoji: '✅', sub: 'NICE' },
  { id: 'nx-moon', label: 'Gn', bg: 'linear-gradient(135deg,#1e1b4b,#4338ca)', emoji: '🌙', sub: 'NIGHT' },
  { id: 'nx-lol', label: 'Haha', bg: 'linear-gradient(135deg,#eab308,#f97316)', emoji: '😂', sub: 'LOL' },
];

export const GIF_PRESETS = [
  { id: 'gif-aurora', label: 'Aurora Pulse', bg: 'linear-gradient(125deg,#0ea5e9,#6366f1,#10b981)', icon: '✨', text: 'PURE VIBES' },
  { id: 'gif-clap', label: 'Applause', bg: 'linear-gradient(125deg,#f59e0b,#ef4444,#ec4899)', icon: '👏', text: 'BRAVO!' },
  { id: 'gif-yes', label: 'Big Yes', bg: 'linear-gradient(125deg,#10b981,#22d3ee,#3b82f6)', icon: '💯', text: '100% YES' },
  { id: 'gif-soon', label: 'Loading...', bg: 'linear-gradient(125deg,#4f46e5,#06b6d4,#a855f7)', icon: '⏳', text: 'ON MY WAY' },
  { id: 'gif-gg', label: 'Game On', bg: 'linear-gradient(125deg,#f43f5e,#a855f7,#6366f1)', icon: '🎮', text: 'GG WP' },
  { id: 'gif-sleep', label: 'Zzz', bg: 'linear-gradient(125deg,#0f172a,#312e81,#1e293b)', icon: '💤', text: 'GOOD NIGHT' },
];

export const ACCENT_PRESETS = [
  { name: 'Cyan', color: '#22d3ee' },
  { name: 'Indigo', color: '#818cf8' },
  { name: 'Violet', color: '#a855f7' },
  { name: 'Emerald', color: '#10b981' },
  { name: 'Rose', color: '#f43f5e' },
  { name: 'Amber', color: '#f59e0b' },
  { name: 'Azure', color: '#3b82f6' },
];
