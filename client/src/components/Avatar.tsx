import React from 'react';
import { Bookmark, ShieldCheck, Radio, Users } from 'lucide-react';
import { buildMediaUrl } from '../api/client';
import { getAvatarGradient, getInitials } from '../utils/media';
import type { ChatType } from '../types';

interface AvatarProps {
  name: string;
  src?: string | null;
  seed?: string;
  size?: number;
  isOnline?: boolean;
  chatType?: ChatType;
  isEncrypted?: boolean;
  className?: string;
}

export const Avatar: React.FC<AvatarProps> = ({
  name,
  src,
  seed,
  size = 44,
  isOnline,
  chatType,
  isEncrypted,
  className = '',
}) => {
  const dimension = { width: size, height: size, minWidth: size, minHeight: size };

  if (chatType === 'saved') {
    return (
      <div
        className={`relative rounded-full flex items-center justify-center text-white shadow-lg border border-white/20 ${className}`}
        style={{
          ...dimension,
          background: 'linear-gradient(135deg, var(--accent), #6366f1)',
        }}
      >
        <Bookmark size={Math.round(size * 0.44)} fill="currentColor" />
      </div>
    );
  }

  return (
    <div className={`relative select-none ${className}`} style={dimension}>
      {src ? (
        <img
          src={buildMediaUrl(src)}
          alt={name}
          className="w-full h-full rounded-full object-cover border border-white/15"
        />
      ) : (
        <div
          className="w-full h-full rounded-full flex items-center justify-center font-semibold text-white border border-white/15 shadow-inner"
          style={{
            background: getAvatarGradient(seed || name || 'nexus'),
            fontSize: Math.max(11, Math.round(size * 0.36)),
          }}
        >
          {getInitials(name)}
        </div>
      )}

      {isOnline && (
        <span
          className="absolute bottom-0 right-0 rounded-full bg-emerald-400 border-2"
          style={{
            width: Math.max(10, Math.round(size * 0.25)),
            height: Math.max(10, Math.round(size * 0.25)),
            borderColor: 'var(--bg-base)',
          }}
        />
      )}

      {!isOnline && isEncrypted && size >= 36 && (
        <span
          className="absolute -bottom-0.5 -right-0.5 rounded-full bg-emerald-500 text-white flex items-center justify-center border"
          style={{
            width: Math.max(15, Math.round(size * 0.34)),
            height: Math.max(15, Math.round(size * 0.34)),
            borderColor: 'var(--bg-base)',
          }}
          title="End-to-End Encrypted"
        >
          <ShieldCheck size={Math.round(size * 0.2)} />
        </span>
      )}

      {!isOnline && !isEncrypted && chatType === 'channel' && size >= 40 && (
        <span
          className="absolute -bottom-0.5 -right-0.5 rounded-full bg-indigo-500 text-white flex items-center justify-center border"
          style={{ width: 16, height: 16, borderColor: 'var(--bg-base)' }}
        >
          <Radio size={9} />
        </span>
      )}

      {!isOnline && !isEncrypted && (chatType === 'group' || chatType === 'supergroup') && size >= 40 && (
        <span
          className="absolute -bottom-0.5 -right-0.5 rounded-full bg-sky-500 text-white flex items-center justify-center border"
          style={{ width: 16, height: 16, borderColor: 'var(--bg-base)' }}
        >
          <Users size={9} />
        </span>
      )}
    </div>
  );
};
