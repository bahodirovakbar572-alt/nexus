import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Search,
  MoreVertical,
  PanelRight,
  ShieldCheck,
  Pin,
  Paperclip,
  Smile,
  Mic,
  Video,
  Send,
  X,
  Check,
  CheckCheck,
  Reply,
  Edit3,
  Forward,
  Bookmark,
  Trash2,
  Copy,
  Flag,
  Clock,
  Timer,
  Play,
  Pause,
  Download,
  FileText,
  Lock,
  Eye,
  Plus,
  CheckSquare,
  StopCircle,
  Sparkles,
  Upload,
} from 'lucide-react';
import { api, buildMediaUrl, uploadFile } from '../api/client';
import { Avatar } from './Avatar';
import {
  EMOJI_GROUPS,
  GIF_PRESETS,
  QUICK_REACTIONS,
  STICKER_PACK,
  formatDateDivider,
  formatDuration,
  formatFileSize,
  formatLastSeen,
  formatTime,
} from '../utils/media';
import type {
  AttachmentMeta,
  Chat,
  Message,
  SelfUser,
  Topic,
  UserSettings,
} from '../types';
import { decryptBinaryFile, encryptBinaryFile } from '../crypto/e2ee';
import { t } from '../i18n/translations';

interface ChatViewProps {
  chat: Chat;
  me: SelfUser;
  settings: UserSettings;
  messages: Message[];
  topics: Topic[];
  activeTopicId: string | null;
  typingInfo?: { displayName: string; mode?: string };
  showRightPanel: boolean;
  jumpToMessageId?: string | null;
  searchTrigger?: number;
  onBackMobile: () => void;
  onToggleRightPanel: () => void;
  onSelectTopic: (topicId: string | null) => void;
  onCreateTopic: (title: string) => void;
  onSendMessage: (payload: {
    type: string;
    text: string;
    topicId?: string | null;
    replyToId?: string | null;
    attachments?: AttachmentMeta[];
    scheduledAt?: string | null;
    expiresInSeconds?: number | null;
  }) => Promise<void>;
  onEditMessage: (messageId: string, text: string) => Promise<void>;
  onDeleteMessage: (messageId: string, forEveryone: boolean) => Promise<void>;
  onBulkDelete: (messageIds: string[], forEveryone: boolean) => Promise<void>;
  onForwardOpen: (messageIds: string[]) => void;
  onSaveMessage: (messageId: string) => Promise<void>;
  onPinMessage: (messageId: string) => Promise<void>;
  onReact: (messageId: string, emoji: string) => Promise<void>;
  onDraftChange: (text: string) => void;
  onTyping: (mode?: string) => void;
  onTypingStop: () => void;
  onOpenSafety: () => void;
  onOpenMedia: (att: AttachmentMeta, url: string) => void;
  onOpenReport: (targetType: 'message', targetId: string, label: string) => void;
  onOpenSchedule: (onPick: (iso: string) => void) => void;
  onToast: (msg: string, type?: 'info' | 'error' | 'success') => void;
}

/* Inline Voice Audio Player with Waveform */
const VoiceBubblePlayer: React.FC<{
  att: AttachmentMeta;
  resolvedUrl: string;
  onRequestDecrypt?: () => void;
}> = ({ att, resolvedUrl, onRequestDecrypt }) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(att.durationSec || 0);

  const bars = [22, 48, 72, 36, 90, 64, 42, 84, 58, 95, 40, 68, 76, 32, 88, 52, 62, 38, 74, 46, 80, 30, 56, 66];

  const toggle = () => {
    if (att.isEncrypted && !resolvedUrl.startsWith('blob:')) {
      onRequestDecrypt?.();
      return;
    }
    const el = audioRef.current;
    if (!el) return;
    if (playing) el.pause();
    else el.play().catch(() => {});
  };

  return (
    <div className="flex items-center gap-2.5 min-w-[200px] sm:min-w-[240px] py-1">
      <audio
        ref={audioRef}
        src={resolvedUrl}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setProgress(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          const d = e.currentTarget.duration || duration || 1;
          setProgress(e.currentTarget.currentTime / d);
        }}
      />
      <button
        onClick={toggle}
        className="w-9 h-9 rounded-full accent-btn flex items-center justify-center shrink-0 cursor-pointer"
      >
        {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="ml-0.5" />}
      </button>
      <div className="flex-1 flex flex-col gap-1">
        <div className="flex items-center gap-[2px] h-7">
          {bars.map((h, i) => {
            const filled = i / bars.length <= progress;
            return (
              <span
                key={i}
                className="flex-1 rounded-full transition-colors"
                style={{
                  height: `${Math.max(20, h)}%`,
                  background: filled ? 'var(--accent)' : 'rgba(255,255,255,0.28)',
                }}
              />
            );
          })}
        </div>
        <div className="flex items-center justify-between text-[10px] opacity-65">
          <span>{formatDuration(duration)}</span>
          {att.isEncrypted && <span className="text-emerald-400">E2EE</span>}
        </div>
      </div>
    </div>
  );
};

export const ChatView: React.FC<ChatViewProps> = ({
  chat,
  me,
  settings,
  messages,
  topics,
  activeTopicId,
  typingInfo,
  showRightPanel,
  jumpToMessageId,
  searchTrigger,
  onBackMobile,
  onToggleRightPanel,
  onSelectTopic,
  onCreateTopic,
  onSendMessage,
  onEditMessage,
  onDeleteMessage,
  onBulkDelete,
  onForwardOpen,
  onSaveMessage,
  onPinMessage,
  onReact,
  onDraftChange,
  onTyping,
  onTypingStop,
  onOpenSafety,
  onOpenMedia,
  onOpenReport,
  onOpenSchedule,
  onToast,
}) => {
  const tr = t(settings.language);
  const [text, setText] = useState(chat.membership?.draftText || '');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingMsg, setEditingMsg] = useState<Message | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [pickerTab, setPickerTab] = useState<'emoji' | 'stickers' | 'gifs'>('emoji');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [scheduledMsgs, setScheduledMsgs] = useState<Message[]>([]);
  const [disappearSec, setDisappearSec] = useState<number>(0);
  const [disappearMenu, setDisappearMenu] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectMode, setSelectMode] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; msg: Message } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [newTopicOpen, setNewTopicOpen] = useState(false);
  const [newTopicTitle, setNewTopicTitle] = useState('');
  const [decryptedUrls, setDecryptedUrls] = useState<Record<string, string>>({});

  // Voice & video-note recording
  const [recordingMode, setRecordingMode] = useState<'none' | 'voice' | 'video'>('none');
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<any>(null);
  const videoPreviewRef = useRef<HTMLVideoElement>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const canPost = chat.type !== 'channel' || Boolean(chat.membership?.permissions?.can_post);

  // Sync draft when switching chats
  useEffect(() => {
    setText(chat.membership?.draftText || '');
    setReplyTo(null);
    setEditingMsg(null);
    setSelectedIds([]);
    setSelectMode(false);
    setSearchOpen(false);
    setSearchQuery('');
    setScheduledOpen(false);
  }, [chat.id]);

  useEffect(() => {
    if (searchTrigger && searchTrigger > 0) {
      setSearchOpen(true);
    }
  }, [searchTrigger]);

  // Auto scroll on new messages
  useEffect(() => {
    if (!jumpToMessageId) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, chat.id]);

  // Scroll to specific message
  useEffect(() => {
    if (!jumpToMessageId) return;
    const el = document.getElementById(`msg-${jumpToMessageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-cyan-400');
      setTimeout(() => el.classList.remove('ring-2', 'ring-cyan-400'), 1800);
    }
  }, [jumpToMessageId]);

  useEffect(() => {
    const close = () => {
      setCtxMenu(null);
      setDisappearMenu(false);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  // Load scheduled messages
  useEffect(() => {
    if (!scheduledOpen) return;
    api(`/api/messages/chat/${chat.id}?scheduled=1`)
      .then((res) => setScheduledMsgs(res.messages || []))
      .catch(() => {});
  }, [scheduledOpen, chat.id]);

  // Decrypt an encrypted attachment on demand
  const resolveAttachmentBlob = async (att: AttachmentMeta): Promise<string> => {
    if (!att.isEncrypted || !att.encMetadata?.key || !att.encMetadata?.iv) {
      return buildMediaUrl(att.url);
    }
    if (decryptedUrls[att.id]) return decryptedUrls[att.id];
    const resp = await fetch(buildMediaUrl(att.url));
    const buf = await resp.arrayBuffer();
    const blob = await decryptBinaryFile(
      buf,
      att.encMetadata.key,
      att.encMetadata.iv,
      att.encMetadata.originalMimeType || 'application/octet-stream'
    );
    const objUrl = URL.createObjectURL(blob);
    setDecryptedUrls((prev) => ({ ...prev, [att.id]: objUrl }));
    return objUrl;
  };

  const handleSend = async (scheduledAt?: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onTypingStop();

    if (editingMsg) {
      await onEditMessage(editingMsg.id, trimmed);
      setEditingMsg(null);
      setText('');
      onDraftChange('');
      return;
    }

    setText('');
    onDraftChange('');
    const reply = replyTo;
    setReplyTo(null);
    await onSendMessage({
      type: 'text',
      text: trimmed,
      topicId: activeTopicId,
      replyToId: reply?.id || null,
      scheduledAt: scheduledAt || null,
      expiresInSeconds: disappearSec || null,
    });
    if (scheduledAt && scheduledOpen) {
      const res = await api(`/api/messages/chat/${chat.id}?scheduled=1`);
      setScheduledMsgs(res.messages || []);
    }
  };

  const handleFileUpload = async (files: FileList | File[], explicitType?: string, durationSec?: number) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploading(true);
    try {
      for (const file of list) {
        const mime = file.type || 'application/octet-stream';
        const isImg = mime.startsWith('image/');
        const isVid = mime.startsWith('video/');
        const isAud = mime.startsWith('audio/');
        const msgType = explicitType || (isImg ? 'image' : isVid ? 'video' : isAud ? 'audio' : 'file');

        let uploadBlob: File | Blob = file;
        let encMetaForMsg: any = null;
        let serverEncMeta: any = null;

        if (chat.isEncrypted) {
          const enc = await encryptBinaryFile(file);
          uploadBlob = enc.encryptedBlob;
          serverEncMeta = {
            iv: enc.ivB64,
            originalMimeType: mime,
            originalName: file instanceof File ? file.name : 'media.webm',
          };
          encMetaForMsg = { ...serverEncMeta, key: enc.fileKeyB64 };
        }

        const uploaded = await uploadFile(uploadBlob, {
          originalName: file instanceof File ? file.name : `${msgType}.webm`,
          mimeType: mime,
          chatId: chat.id,
          isEncrypted: chat.isEncrypted,
          encMetadata: serverEncMeta,
          durationSec,
        });

        const att: AttachmentMeta = {
          id: uploaded.id,
          url: uploaded.url,
          originalName: file instanceof File ? file.name : `${msgType}.webm`,
          mimeType: mime,
          sizeBytes: uploaded.sizeBytes,
          isEncrypted: chat.isEncrypted,
          encMetadata: encMetaForMsg,
          durationSec: durationSec || null,
        };

        await onSendMessage({
          type: msgType,
          text: '',
          topicId: activeTopicId,
          replyToId: replyTo?.id || null,
          attachments: [att],
          expiresInSeconds: disappearSec || null,
        });
      }
      setReplyTo(null);
    } catch (err: any) {
      onToast(err.message || 'Upload failed', 'error');
    } finally {
      setUploading(false);
    }
  };

  const startRecording = async (mode: 'voice' | 'video') => {
    try {
      const constraints = mode === 'video' ? { audio: true, video: { width: 320, height: 320 } } : { audio: true };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      recordStreamRef.current = stream;
      recordChunksRef.current = [];
      setRecordingMode(mode);
      setRecordSeconds(0);
      onTyping(mode === 'voice' ? 'recording_voice' : 'recording_video');

      if (mode === 'video' && videoPreviewRef.current) {
        videoPreviewRef.current.srcObject = stream;
        videoPreviewRef.current.play().catch(() => {});
      }

      const mr = new MediaRecorder(stream);
      mediaRecorderRef.current = mr;
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) recordChunksRef.current.push(e.data);
      };
      mr.start();
      recordTimerRef.current = setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err: any) {
      onToast(
        mode === 'video'
          ? 'Camera/microphone permission denied or unavailable.'
          : 'Microphone permission denied or unavailable.',
        'error'
      );
    }
  };

  const stopRecording = (send: boolean) => {
    const mode = recordingMode;
    const dur = recordSeconds;
    clearInterval(recordTimerRef.current);
    onTypingStop();

    const mr = mediaRecorderRef.current;
    if (!mr) {
      setRecordingMode('none');
      return;
    }

    mr.onstop = async () => {
      recordStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      recordStreamRef.current = null;
      if (send && recordChunksRef.current.length > 0) {
        const mime = mode === 'video' ? 'video/webm' : 'audio/webm';
        const fileName = mode === 'video' ? `video-note-${Date.now()}.webm` : `voice-${Date.now()}.webm`;
        const recordedFile = new File(recordChunksRef.current, fileName, { type: mime });
        await handleFileUpload([recordedFile], mode === 'video' ? 'video_note' : 'voice', dur);
      }
      setRecordingMode('none');
      setRecordSeconds(0);
    };
    mr.stop();
  };

  const visibleMessages = searchQuery.trim()
    ? messages.filter((m) =>
        (m.isEncrypted ? m.decryptedText || '' : m.text)
          .toLowerCase()
          .includes(searchQuery.toLowerCase())
      )
    : messages;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const getMessageText = (m: Message) => {
    if (m.isDeleted) return '';
    if (m.isEncrypted) return m.decryptedText ?? '';
    return m.text;
  };

  const getMessageAttachments = (m: Message): AttachmentMeta[] => {
    if (m.isDeleted) return [];
    if (m.isEncrypted && m.decryptedAttachments?.length) return m.decryptedAttachments;
    return m.attachments || [];
  };

  const renderLinkifiedText = (txt: string) => {
    const parts = txt.split(/(https?:\/\/[^\s]+)/g);
    return parts.map((p, i) =>
      /^https?:\/\//.test(p) ? (
        <a
          key={i}
          href={p}
          target="_blank"
          rel="noopener noreferrer"
          className="text-cyan-300 underline break-all"
        >
          {p}
        </a>
      ) : (
        <React.Fragment key={i}>{p}</React.Fragment>
      )
    );
  };

  return (
    <section
      className="w-full h-full flex flex-col relative overflow-hidden"
      style={{
        backgroundImage: chat.membership?.backgroundUrl
          ? `url("${buildMediaUrl(chat.membership.backgroundUrl)}")`
          : undefined,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (canPost) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (canPost && e.dataTransfer.files?.length) {
          handleFileUpload(e.dataTransfer.files);
        }
      }}
    >
      {/* Drag Overlay */}
      {dragOver && (
        <div className="absolute inset-0 z-40 bg-cyan-500/20 backdrop-blur-md border-2 border-dashed border-cyan-400 flex flex-col items-center justify-center gap-2 pointer-events-none">
          <Upload size={42} className="text-cyan-300" />
          <div className="text-lg font-semibold">Drop files to send {chat.isEncrypted ? '(E2EE encrypted)' : ''}</div>
        </div>
      )}

      {/* Header */}
      <header
        className="px-3.5 py-2.5 glass-panel border-x-0 border-t-0 flex items-center justify-between gap-2 shrink-0 z-20"
        style={{ borderBottomColor: 'var(--glass-border)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <button
            onClick={onBackMobile}
            className="md:hidden p-2 rounded-xl hover:bg-white/10 cursor-pointer shrink-0"
          >
            <ArrowLeft size={20} />
          </button>
          <button
            onClick={onToggleRightPanel}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            <Avatar
              name={chat.title}
              src={chat.avatarUrl}
              seed={chat.peerUser?.id || chat.id}
              size={40}
              isOnline={chat.peerUser?.isOnline}
              chatType={chat.type}
              isEncrypted={chat.isEncrypted}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold truncate">{chat.title}</span>
                {chat.isEncrypted ? (
                  <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-0.5 shrink-0">
                    <ShieldCheck size={10} /> E2EE
                  </span>
                ) : chat.type === 'dm' ? (
                  <span className="px-1.5 py-0.5 rounded-full text-[9px] font-medium bg-white/10 opacity-65 shrink-0 hidden sm:inline">
                    Cloud
                  </span>
                ) : null}
              </div>
              <div className="text-[11px] opacity-65 truncate">
                {typingInfo ? (
                  <span className="text-cyan-400 font-medium">
                    {typingInfo.mode === 'recording_voice'
                      ? 'recording voice message...'
                      : typingInfo.mode === 'recording_video'
                      ? 'recording video message...'
                      : `${typingInfo.displayName} is typing...`}
                  </span>
                ) : chat.peerUser ? (
                  chat.peerUser.isOnline ? (
                    <span className="text-emerald-400">online</span>
                  ) : chat.peerUser.statusHidden ? (
                    'last seen recently'
                  ) : (
                    formatLastSeen(chat.peerUser.lastSeen)
                  )
                ) : chat.type === 'saved' ? (
                  'Private cloud notes'
                ) : (
                  `${chat.membersCount} ${chat.type === 'channel' ? tr.subscribers : tr.members}`
                )}
              </div>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {chat.isEncrypted && (
            <button
              onClick={onOpenSafety}
              className="p-2 rounded-xl hover:bg-emerald-500/15 text-emerald-400 cursor-pointer"
              title="Verify E2EE fingerprints"
            >
              <ShieldCheck size={18} />
            </button>
          )}
          <button
            onClick={() => setSearchOpen((o) => !o)}
            className={`p-2 rounded-xl hover:bg-white/10 cursor-pointer ${searchOpen ? 'bg-white/15 text-cyan-400' : ''}`}
            title="Search in chat (Ctrl+F)"
          >
            <Search size={18} />
          </button>
          {canPost && (
            <button
              onClick={() => setScheduledOpen((o) => !o)}
              className={`p-2 rounded-xl hover:bg-white/10 cursor-pointer ${scheduledOpen ? 'bg-white/15 text-cyan-400' : ''}`}
              title="Scheduled messages"
            >
              <Clock size={18} />
            </button>
          )}
          <button
            onClick={() => {
              setSelectMode((s) => !s);
              setSelectedIds([]);
            }}
            className={`p-2 rounded-xl hover:bg-white/10 cursor-pointer hidden sm:flex ${selectMode ? 'bg-white/15 text-cyan-400' : ''}`}
            title="Select multiple messages"
          >
            <CheckSquare size={18} />
          </button>
          <button
            onClick={onToggleRightPanel}
            className={`p-2 rounded-xl hover:bg-white/10 cursor-pointer ${showRightPanel ? 'bg-white/15 text-cyan-400' : ''}`}
            title="Toggle info panel"
          >
            <PanelRight size={18} />
          </button>
        </div>
      </header>

      {/* In-chat Search Bar */}
      {searchOpen && (
        <div
          className="px-4 py-2 glass-panel border-x-0 border-t-0 flex items-center gap-2 shrink-0 animate-fade"
          style={{ borderBottomColor: 'var(--glass-border)' }}
        >
          <Search size={14} className="opacity-60" />
          <input
            autoFocus
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search messages in this conversation..."
            className="flex-1 bg-transparent text-xs outline-none"
          />
          <span className="text-[10px] opacity-60">{visibleMessages.length}</span>
          <button
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
            }}
            className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Pinned Message Banner */}
      {chat.pinnedMessage && !searchOpen && (
        <div
          className="px-4 py-2 glass-panel border-x-0 border-t-0 flex items-center justify-between gap-3 shrink-0"
          style={{ borderBottomColor: 'var(--glass-border)' }}
        >
          <button
            onClick={() => {
              const el = document.getElementById(`msg-${chat.pinnedMessage!.id}`);
              el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            <Pin size={14} className="text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] font-semibold text-cyan-400">{tr.pinnedMessage}</div>
              <div className="text-xs opacity-75 truncate">{chat.pinnedMessage.text}</div>
            </div>
          </button>
          <button
            onClick={() => onPinMessage(chat.pinnedMessage!.id)}
            className="p-1 rounded-lg hover:bg-white/10 opacity-60 hover:opacity-100 cursor-pointer"
            title="Unpin"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Supergroup Topics Bar */}
      {chat.topicsEnabled && (
        <div
          className="px-3 py-2 flex items-center gap-1.5 overflow-x-auto border-b shrink-0"
          style={{ borderColor: 'var(--glass-border)' }}
        >
          <button
            onClick={() => onSelectTopic(null)}
            className={`px-3 py-1 rounded-full text-xs whitespace-nowrap cursor-pointer border ${
              activeTopicId === null ? 'text-white border-cyan-400/50 bg-cyan-500/20' : 'border-transparent hover:bg-white/10 opacity-70'
            }`}
          >
            All Topics
          </button>
          {topics.map((tp) => (
            <button
              key={tp.id}
              onClick={() => onSelectTopic(tp.id)}
              className={`px-3 py-1 rounded-full text-xs whitespace-nowrap flex items-center gap-1.5 cursor-pointer border ${
                activeTopicId === tp.id ? 'text-white border-cyan-400/50 bg-cyan-500/20' : 'border-transparent hover:bg-white/10 opacity-75'
              }`}
            >
              <span>{tp.iconEmoji}</span>
              <span>{tp.title}</span>
              <span className="text-[10px] opacity-55">{tp.messageCount}</span>
            </button>
          ))}
          {chat.membership?.permissions?.can_manage_topics && (
            newTopicOpen ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (newTopicTitle.trim()) {
                    onCreateTopic(newTopicTitle.trim());
                    setNewTopicTitle('');
                    setNewTopicOpen(false);
                  }
                }}
                className="flex items-center gap-1"
              >
                <input
                  autoFocus
                  value={newTopicTitle}
                  onChange={(e) => setNewTopicTitle(e.target.value)}
                  placeholder="Topic title"
                  className="glass-input rounded-full px-2.5 py-0.5 text-xs w-28"
                />
                <button type="submit" className="text-xs px-2 py-0.5 rounded-full accent-btn cursor-pointer">Add</button>
                <button type="button" onClick={() => setNewTopicOpen(false)} className="p-0.5 cursor-pointer"><X size={12} /></button>
              </form>
            ) : (
              <button
                onClick={() => setNewTopicOpen(true)}
                className="px-2 py-1 rounded-full text-xs opacity-60 hover:opacity-100 hover:bg-white/10 flex items-center gap-1 cursor-pointer"
              >
                <Plus size={12} /> Topic
              </button>
            )
          )}
        </div>
      )}

      {/* Scheduled Queue Drawer */}
      {scheduledOpen && (
        <div
          className="px-4 py-2.5 border-b max-h-44 overflow-y-auto glass-panel border-x-0 shrink-0"
          style={{ borderColor: 'var(--glass-border)' }}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold flex items-center gap-1.5 text-cyan-300">
              <Clock size={13} /> Scheduled Queue ({scheduledMsgs.length})
            </span>
            <button onClick={() => setScheduledOpen(false)} className="cursor-pointer opacity-60 hover:opacity-100">
              <X size={14} />
            </button>
          </div>
          {scheduledMsgs.length === 0 ? (
            <p className="text-[11px] opacity-60">No scheduled messages queued.</p>
          ) : (
            <div className="space-y-1.5">
              {scheduledMsgs.map((sm) => (
                <div key={sm.id} className="glass-card rounded-xl px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 truncate">
                    <span className="opacity-55 mr-2">{sm.scheduledAt ? new Date(sm.scheduledAt).toLocaleString() : ''}</span>
                    <span>{sm.text || '🔒 Encrypted scheduled message'}</span>
                  </div>
                  <button
                    onClick={async () => {
                      await onDeleteMessage(sm.id, true);
                      setScheduledMsgs((p) => p.filter((x) => x.id !== sm.id));
                    }}
                    className="text-rose-400 hover:bg-rose-500/20 p-1 rounded-lg cursor-pointer"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Message Stream */}
      <div
        className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-2"
        style={chat.membership?.backgroundUrl ? { background: 'rgba(0,0,0,0.28)' } : undefined}
      >
        {visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center opacity-70 px-6">
            <div className="glass-card rounded-3xl px-6 py-5 max-w-xs">
              {chat.isEncrypted ? (
                <ShieldCheck size={30} className="mx-auto mb-2 text-emerald-400" />
              ) : (
                <Sparkles size={28} className="mx-auto mb-2 text-cyan-400" />
              )}
              <div className="text-sm font-semibold">
                {chat.isEncrypted ? 'End-to-End Encrypted Chat' : 'Start the conversation'}
              </div>
              <p className="text-xs opacity-70 mt-1">
                {chat.isEncrypted
                  ? 'Every message and attachment here is encrypted on your device before upload.'
                  : 'Send a message, voice note, photo, file, or sticker.'}
              </p>
            </div>
          </div>
        ) : (
          visibleMessages.map((msg, idx) => {
            const prev = visibleMessages[idx - 1];
            const showDate =
              !prev ||
              new Date(prev.createdAt).toDateString() !== new Date(msg.createdAt).toDateString();
            const isMine = msg.senderId === me.id;
            const showSender =
              !isMine &&
              (chat.type === 'group' || chat.type === 'supergroup') &&
              (!prev || prev.senderId !== msg.senderId || prev.type === 'system');
            const selected = selectedIds.includes(msg.id);
            const displayTxt = getMessageText(msg);
            const atts = getMessageAttachments(msg);
            const sticker = msg.type === 'sticker' ? STICKER_PACK.find((s) => s.id === displayTxt) : null;
            const gif = msg.type === 'gif' ? GIF_PRESETS.find((g) => g.id === displayTxt) : null;

            return (
              <React.Fragment key={msg.id}>
                {showDate && (
                  <div className="flex justify-center my-3">
                    <span className="glass-card rounded-full px-3 py-1 text-[10px] font-medium opacity-75">
                      {formatDateDivider(msg.createdAt)}
                    </span>
                  </div>
                )}

                {msg.type === 'system' ? (
                  <div className="flex justify-center my-1.5">
                    <span className="glass-card rounded-full px-3.5 py-1 text-[11px] opacity-70 text-center max-w-md">
                      {msg.text}
                    </span>
                  </div>
                ) : (
                  <div
                    id={`msg-${msg.id}`}
                    className={`flex items-end gap-2 group animate-msg rounded-2xl transition ${
                      isMine ? 'justify-end' : 'justify-start'
                    } ${selected ? 'bg-cyan-500/15 p-1' : ''}`}
                    onClick={() => selectMode && toggleSelect(msg.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setCtxMenu({ x: e.clientX, y: e.clientY, msg });
                    }}
                  >
                    {selectMode && (
                      <div
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 mb-2 cursor-pointer ${
                          selected ? 'bg-cyan-500 border-cyan-400 text-white' : 'border-white/30'
                        }`}
                      >
                        {selected && <Check size={12} />}
                      </div>
                    )}

                    {!isMine && (chat.type === 'group' || chat.type === 'supergroup') && (
                      <div className="w-8 shrink-0">
                        {(!visibleMessages[idx + 1] || visibleMessages[idx + 1].senderId !== msg.senderId) && (
                          <Avatar
                            name={msg.sender?.displayName || 'M'}
                            src={msg.sender?.avatarUrl}
                            seed={msg.senderId || 'm'}
                            size={30}
                          />
                        )}
                      </div>
                    )}

                    <div className={`relative max-w-[82%] sm:max-w-[66%] flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                      {/* Quick Hover Actions */}
                      {!selectMode && !msg.isDeleted && (
                        <div
                          className={`hidden group-hover:flex items-center gap-0.5 glass-strong rounded-full px-1.5 py-0.5 absolute -top-7 z-10 shadow-lg ${
                            isMine ? 'right-0' : 'left-0'
                          }`}
                        >
                          {QUICK_REACTIONS.slice(0, 5).map((em) => (
                            <button
                              key={em}
                              onClick={() => onReact(msg.id, em)}
                              className="px-1 py-0.5 hover:scale-125 transition text-xs cursor-pointer"
                            >
                              {em}
                            </button>
                          ))}
                          <button
                            onClick={() => {
                              setReplyTo(msg);
                              inputRef.current?.focus();
                            }}
                            className="p-1 rounded-full hover:bg-white/10 cursor-pointer"
                            title="Reply"
                          >
                            <Reply size={12} />
                          </button>
                        </div>
                      )}

                      {/* Sticker / GIF standalone */}
                      {sticker && !msg.isDeleted ? (
                        <div
                          className="w-36 h-36 rounded-3xl flex flex-col items-center justify-center shadow-xl border border-white/20 select-none"
                          style={{ background: sticker.bg }}
                        >
                          <span className="text-6xl drop-shadow">{sticker.emoji}</span>
                          <span className="text-xs font-bold tracking-widest text-white/95 mt-1">{sticker.sub}</span>
                        </div>
                      ) : gif && !msg.isDeleted ? (
                        <div
                          className="w-56 h-32 rounded-3xl flex flex-col items-center justify-center shadow-xl border border-white/20 animate-pulse"
                          style={{ background: gif.bg }}
                        >
                          <span className="text-4xl">{gif.icon}</span>
                          <span className="text-sm font-black tracking-widest text-white mt-1">{gif.text}</span>
                        </div>
                      ) : (
                        /* Normal Bubble */
                        <div
                          className={`px-3.5 py-2 shadow-sm ${
                            isMine ? 'bubble-out' : 'bubble-in'
                          } ${settings.compactMode ? 'bubble-compact' : ''}`}
                          style={{ fontSize: `${settings.fontSize}px` }}
                        >
                          {showSender && (
                            <div className="text-xs font-semibold text-cyan-400 mb-0.5">
                              {msg.sender?.displayName || 'Member'}
                            </div>
                          )}

                          {msg.forwardedFrom && !msg.isDeleted && (
                            <div className="text-[11px] opacity-70 mb-1 flex items-center gap-1 text-cyan-300">
                              <Forward size={11} /> Forwarded from {msg.forwardedFrom.chatTitle || msg.forwardedFrom.senderName}
                            </div>
                          )}

                          {msg.replyTo && !msg.isDeleted && (
                            <button
                              onClick={() => {
                                const el = document.getElementById(`msg-${msg.replyTo!.id}`);
                                el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                              }}
                              className="w-full text-left mb-1.5 pl-2.5 pr-2 py-1 rounded-lg bg-black/15 border-l-2 border-cyan-400 cursor-pointer"
                            >
                              <div className="text-[10px] font-semibold text-cyan-300">{msg.replyTo.senderName}</div>
                              <div className="text-[11px] opacity-75 truncate">{msg.replyTo.text}</div>
                            </button>
                          )}

                          {msg.isDeleted ? (
                            <div className="text-xs italic opacity-55">Message deleted</div>
                          ) : msg.isEncrypted && msg.decryptFailed ? (
                            <div className="text-xs text-amber-300 flex items-center gap-1.5">
                              <Lock size={13} /> Encrypted for another session/device key
                            </div>
                          ) : (
                            <>
                              {/* Attachments */}
                              {atts.length > 0 && (
                                <div className="space-y-1.5 mb-1">
                                  {atts.map((att) => {
                                    const origMime = att.encMetadata?.originalMimeType || att.mimeType || '';
                                    const origName = att.encMetadata?.originalName || att.originalName;
                                    const resolved = decryptedUrls[att.id] || buildMediaUrl(att.url);

                                    if (msg.type === 'voice' || origMime.startsWith('audio/')) {
                                      return (
                                        <VoiceBubblePlayer
                                          key={att.id}
                                          att={att}
                                          resolvedUrl={resolved}
                                          onRequestDecrypt={() => resolveAttachmentBlob(att)}
                                        />
                                      );
                                    }

                                    if (msg.type === 'video_note') {
                                      return (
                                        <div key={att.id} className="w-48 h-48 rounded-full overflow-hidden border-2 border-cyan-400/50 bg-black relative">
                                          {att.isEncrypted && !decryptedUrls[att.id] ? (
                                            <button
                                              onClick={() => resolveAttachmentBlob(att)}
                                              className="w-full h-full flex flex-col items-center justify-center gap-1 text-emerald-300 text-xs cursor-pointer"
                                            >
                                              <Lock size={22} /> Decrypt Video
                                            </button>
                                          ) : (
                                            <video src={resolved} controls className="w-full h-full object-cover" />
                                          )}
                                        </div>
                                      );
                                    }

                                    if (origMime.startsWith('image/')) {
                                      return (
                                        <div key={att.id} className="rounded-xl overflow-hidden max-w-xs">
                                          {att.isEncrypted && !decryptedUrls[att.id] ? (
                                            <button
                                              onClick={async () => {
                                                const u = await resolveAttachmentBlob(att);
                                                onOpenMedia(att, u);
                                              }}
                                              className="w-56 h-36 bg-emerald-500/15 border border-emerald-500/30 rounded-xl flex flex-col items-center justify-center gap-1.5 text-emerald-300 text-xs cursor-pointer"
                                            >
                                              <ShieldCheck size={24} />
                                              <span>Decrypt & view encrypted photo</span>
                                            </button>
                                          ) : (
                                            <img
                                              src={resolved}
                                              alt={origName}
                                              onClick={() => onOpenMedia(att, resolved)}
                                              className="max-h-72 w-auto rounded-xl object-cover cursor-pointer hover:opacity-95 transition"
                                            />
                                          )}
                                        </div>
                                      );
                                    }

                                    if (origMime.startsWith('video/')) {
                                      return (
                                        <div key={att.id} className="rounded-xl overflow-hidden max-w-xs">
                                          {att.isEncrypted && !decryptedUrls[att.id] ? (
                                            <button
                                              onClick={async () => {
                                                const u = await resolveAttachmentBlob(att);
                                                onOpenMedia(att, u);
                                              }}
                                              className="w-56 h-36 bg-emerald-500/15 border border-emerald-500/30 rounded-xl flex flex-col items-center justify-center gap-1.5 text-emerald-300 text-xs cursor-pointer"
                                            >
                                              <ShieldCheck size={24} />
                                              <span>Decrypt & play video</span>
                                            </button>
                                          ) : (
                                            <video src={resolved} controls className="max-h-72 rounded-xl" />
                                          )}
                                        </div>
                                      );
                                    }

                                    return (
                                      <button
                                        key={att.id}
                                        onClick={async () => {
                                          const u = await resolveAttachmentBlob(att);
                                          const a = document.createElement('a');
                                          a.href = att.isEncrypted ? u : buildMediaUrl(att.url, true);
                                          a.download = origName;
                                          a.click();
                                        }}
                                        className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-black/15 hover:bg-black/25 transition min-w-[200px] text-left cursor-pointer"
                                      >
                                        <div className="w-9 h-9 rounded-xl bg-cyan-500/20 text-cyan-300 flex items-center justify-center shrink-0">
                                          <FileText size={18} />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                          <div className="text-xs font-medium truncate">{origName}</div>
                                          <div className="text-[10px] opacity-60 flex items-center gap-1">
                                            <span>{formatFileSize(att.sizeBytes)}</span>
                                            {att.isEncrypted && <span className="text-emerald-400">· E2EE</span>}
                                          </div>
                                        </div>
                                        <Download size={14} className="opacity-70 shrink-0" />
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              {displayTxt && (
                                <div className="whitespace-pre-wrap break-words leading-relaxed">
                                  {renderLinkifiedText(displayTxt)}
                                </div>
                              )}
                            </>
                          )}

                          {/* Meta Footer */}
                          <div className="flex items-center justify-end gap-1.5 mt-1 text-[10px] opacity-60 select-none">
                            {msg.expiresAt && !msg.isDeleted && (
                              <span className="flex items-center gap-0.5 text-amber-300" title={`Expires ${new Date(msg.expiresAt).toLocaleString()}`}>
                                <Timer size={10} />
                              </span>
                            )}
                            {msg.isEncrypted && !msg.isDeleted && (
                              <Lock size={10} className="text-emerald-400" />
                            )}
                            {chat.type === 'channel' && !msg.isDeleted && (
                              <span className="flex items-center gap-0.5">
                                <Eye size={10} /> {msg.viewsCount}
                              </span>
                            )}
                            {msg.isEdited && !msg.isDeleted && <span>edited</span>}
                            {settings.showTimestamps && <span>{formatTime(msg.createdAt)}</span>}
                            {isMine && !msg.isDeleted && (
                              <span className={msg.readByOthersCount > 0 ? 'text-cyan-300 opacity-100' : ''}>
                                {msg.readByOthersCount > 0 ? <CheckCheck size={12} /> : <Check size={12} />}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Reactions Row */}
                      {msg.reactions?.length > 0 && !msg.isDeleted && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {msg.reactions.map((r) => (
                            <button
                              key={r.emoji}
                              onClick={() => onReact(msg.id, r.emoji)}
                              className={`px-2 py-0.5 rounded-full text-xs flex items-center gap-1 border cursor-pointer transition ${
                                r.reactedByMe
                                  ? 'bg-cyan-500/25 border-cyan-400/50 text-white'
                                  : 'glass-card border-white/10 opacity-85 hover:opacity-100'
                              }`}
                            >
                              <span>{r.emoji}</span>
                              <span className="text-[10px] font-semibold">{r.count}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </React.Fragment>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Multi-Select Action Bar */}
      {selectMode && (
        <div className="px-4 py-3 glass-strong border-x-0 border-b-0 flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs font-semibold">{selectedIds.length} selected</span>
          <div className="flex items-center gap-2">
            {!chat.isEncrypted && (
              <button
                disabled={selectedIds.length === 0}
                onClick={() => {
                  onForwardOpen(selectedIds);
                  setSelectMode(false);
                  setSelectedIds([]);
                }}
                className="px-3 py-1.5 rounded-xl glass-card text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Forward size={14} /> Forward
              </button>
            )}
            <button
              disabled={selectedIds.length === 0}
              onClick={async () => {
                await onBulkDelete(selectedIds, true);
                setSelectMode(false);
                setSelectedIds([]);
              }}
              className="px-3 py-1.5 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <Trash2 size={14} /> Delete
            </button>
            <button
              onClick={() => {
                setSelectMode(false);
                setSelectedIds([]);
              }}
              className="px-2.5 py-1.5 rounded-xl hover:bg-white/10 text-xs cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Composer */}
      {!selectMode && (
        canPost ? (
          <div
            className="px-3 sm:px-5 py-3 glass-panel border-x-0 border-b-0 shrink-0 relative z-20"
            style={{ borderTopColor: 'var(--glass-border)' }}
          >
            {/* Reply / Edit Banner */}
            {(replyTo || editingMsg) && (
              <div className="mb-2 px-3 py-1.5 rounded-xl bg-cyan-500/12 border-l-2 border-cyan-400 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold text-cyan-300 flex items-center gap-1">
                    {editingMsg ? <Edit3 size={11} /> : <Reply size={11} />}
                    {editingMsg ? 'Editing message' : `Replying to ${replyTo?.sender?.displayName || 'message'}`}
                  </div>
                  <div className="truncate opacity-75">
                    {getMessageText(editingMsg || replyTo!) || 'Attachment'}
                  </div>
                </div>
                <button
                  onClick={() => {
                    setReplyTo(null);
                    setEditingMsg(null);
                    if (editingMsg) setText('');
                  }}
                  className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {/* Live Recording Overlay */}
            {recordingMode !== 'none' ? (
              <div className="flex items-center justify-between gap-3 py-1.5 px-3 rounded-2xl bg-rose-500/15 border border-rose-500/35">
                <div className="flex items-center gap-2.5">
                  {recordingMode === 'video' && (
                    <video ref={videoPreviewRef} muted className="w-12 h-12 rounded-full object-cover border border-white/30" />
                  )}
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
                  <span className="text-sm font-mono font-semibold">{formatDuration(recordSeconds)}</span>
                  <span className="text-xs opacity-75">
                    Recording {recordingMode === 'video' ? 'video circle' : 'voice'}...
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => stopRecording(false)}
                    className="px-3 py-1.5 rounded-xl hover:bg-white/10 text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => stopRecording(true)}
                    className="px-3.5 py-1.5 rounded-xl accent-btn text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <StopCircle size={14} /> Send
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-end gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) handleFileUpload(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="p-2.5 rounded-xl hover:bg-white/10 transition shrink-0 cursor-pointer"
                  title="Attach file, image, video, or audio"
                >
                  <Paperclip size={19} className={uploading ? 'animate-spin opacity-60' : 'opacity-75'} />
                </button>

                {/* Emoji / Sticker / GIF Picker */}
                <div className="relative shrink-0">
                  <button
                    onClick={() => setShowPicker((p) => !p)}
                    className="p-2.5 rounded-xl hover:bg-white/10 transition cursor-pointer"
                    title="Emoji, stickers, GIFs"
                  >
                    <Smile size={19} className={showPicker ? 'text-cyan-400' : 'opacity-75'} />
                  </button>
                  {showPicker && (
                    <div className="absolute bottom-14 left-0 w-72 sm:w-80 glass-strong rounded-3xl p-3 shadow-2xl z-40 animate-modal">
                      <div className="flex gap-1 mb-2.5 p-1 rounded-xl bg-black/20">
                        {(['emoji', 'stickers', 'gifs'] as const).map((pt) => (
                          <button
                            key={pt}
                            onClick={() => setPickerTab(pt)}
                            className={`flex-1 py-1 rounded-lg text-xs capitalize cursor-pointer ${
                              pickerTab === pt ? 'bg-white/15 font-semibold text-white' : 'opacity-65'
                            }`}
                          >
                            {pt}
                          </button>
                        ))}
                      </div>
                      <div className="h-56 overflow-y-auto pr-1">
                        {pickerTab === 'emoji' && (
                          <div className="space-y-3">
                            {EMOJI_GROUPS.map((g) => (
                              <div key={g.label}>
                                <div className="text-[10px] opacity-55 mb-1">{g.label}</div>
                                <div className="grid grid-cols-8 gap-1">
                                  {g.emojis.map((em) => (
                                    <button
                                      key={em}
                                      onClick={() => setText((prev) => prev + em)}
                                      className="text-xl p-1 rounded-lg hover:bg-white/10 cursor-pointer"
                                    >
                                      {em}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        {pickerTab === 'stickers' && (
                          <div className="grid grid-cols-3 gap-2">
                            {STICKER_PACK.map((s) => (
                              <button
                                key={s.id}
                                onClick={async () => {
                                  setShowPicker(false);
                                  await onSendMessage({
                                    type: 'sticker',
                                    text: s.id,
                                    topicId: activeTopicId,
                                    expiresInSeconds: disappearSec || null,
                                  });
                                }}
                                className="h-20 rounded-2xl flex flex-col items-center justify-center hover:scale-105 transition cursor-pointer border border-white/15"
                                style={{ background: s.bg }}
                              >
                                <span className="text-3xl">{s.emoji}</span>
                                <span className="text-[9px] font-bold text-white/90">{s.sub}</span>
                              </button>
                            ))}
                          </div>
                        )}
                        {pickerTab === 'gifs' && (
                          <div className="grid grid-cols-2 gap-2">
                            {GIF_PRESETS.map((g) => (
                              <button
                                key={g.id}
                                onClick={async () => {
                                  setShowPicker(false);
                                  await onSendMessage({
                                    type: 'gif',
                                    text: g.id,
                                    topicId: activeTopicId,
                                    expiresInSeconds: disappearSec || null,
                                  });
                                }}
                                className="h-20 rounded-2xl flex flex-col items-center justify-center hover:scale-105 transition cursor-pointer border border-white/15"
                                style={{ background: g.bg }}
                              >
                                <span className="text-2xl">{g.icon}</span>
                                <span className="text-[10px] font-bold text-white">{g.text}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Disappearing Timer */}
                <div className="relative shrink-0 hidden sm:block">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setDisappearMenu((o) => !o);
                    }}
                    className={`p-2.5 rounded-xl hover:bg-white/10 transition cursor-pointer ${
                      disappearSec > 0 ? 'text-amber-400' : 'opacity-70'
                    }`}
                    title="Disappearing message timer"
                  >
                    <Timer size={18} />
                  </button>
                  {disappearMenu && (
                    <div
                      className="absolute bottom-14 left-0 w-36 glass-strong rounded-2xl p-1.5 shadow-xl z-40"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="px-2 py-1 text-[10px] opacity-55">Self-destruct</div>
                      {[
                        { s: 0, l: 'Off' },
                        { s: 15, l: '15 seconds' },
                        { s: 60, l: '1 minute' },
                        { s: 3600, l: '1 hour' },
                        { s: 86400, l: '24 hours' },
                      ].map((opt) => (
                        <button
                          key={opt.s}
                          onClick={() => {
                            setDisappearSec(opt.s);
                            setDisappearMenu(false);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs hover:bg-white/10 cursor-pointer ${
                            disappearSec === opt.s ? 'text-amber-300 font-semibold' : ''
                          }`}
                        >
                          {opt.l}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <textarea
                  ref={inputRef}
                  rows={1}
                  spellCheck={settings.spellcheck}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    onDraftChange(e.target.value);
                    onTyping('typing');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && settings.enterToSend && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                    if (e.key === 'ArrowUp' && !text) {
                      const lastOwn = [...messages].reverse().find((m) => m.senderId === me.id && !m.isDeleted && m.type === 'text');
                      if (lastOwn) {
                        setEditingMsg(lastOwn);
                        setText(getMessageText(lastOwn));
                      }
                    }
                  }}
                  placeholder={chat.isEncrypted ? 'Write an encrypted message...' : tr.typeMessage}
                  className="flex-1 glass-input rounded-2xl px-4 py-2.5 text-sm resize-none max-h-32 leading-snug"
                />

                {text.trim() ? (
                  <div className="flex items-center gap-1 shrink-0">
                    {!editingMsg && (
                      <button
                        onClick={() => onOpenSchedule((iso) => handleSend(iso))}
                        className="p-2.5 rounded-xl hover:bg-white/10 opacity-75 hover:opacity-100 cursor-pointer"
                        title="Schedule message"
                      >
                        <Clock size={18} />
                      </button>
                    )}
                    <button
                      onClick={() => handleSend()}
                      className="w-10 h-10 rounded-xl accent-btn flex items-center justify-center cursor-pointer"
                      title="Send"
                    >
                      {editingMsg ? <Check size={18} /> : <Send size={17} />}
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => startRecording('video')}
                      className="p-2.5 rounded-xl hover:bg-white/10 opacity-75 hover:opacity-100 cursor-pointer hidden sm:flex"
                      title="Record video circle message"
                    >
                      <Video size={19} />
                    </button>
                    <button
                      onClick={() => startRecording('voice')}
                      className="w-10 h-10 rounded-xl accent-btn flex items-center justify-center cursor-pointer"
                      title="Record voice message"
                    >
                      <Mic size={18} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="px-4 py-3 glass-panel border-x-0 border-b-0 text-center text-xs opacity-65">
            Only administrators can publish posts in this channel.
          </div>
        )
      )}

      {/* Message Context Menu */}
      {ctxMenu && !ctxMenu.msg.isDeleted && (
        <div
          className="fixed z-50 w-52 glass-strong rounded-2xl p-1.5 shadow-2xl animate-fade"
          style={{
            top: Math.min(ctxMenu.y, window.innerHeight - 330),
            left: Math.min(ctxMenu.x, window.innerWidth - 220),
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-around py-1.5 mb-1 border-b" style={{ borderColor: 'var(--glass-border)' }}>
            {QUICK_REACTIONS.slice(0, 6).map((em) => (
              <button
                key={em}
                onClick={() => {
                  onReact(ctxMenu.msg.id, em);
                  setCtxMenu(null);
                }}
                className="text-base hover:scale-125 transition cursor-pointer"
              >
                {em}
              </button>
            ))}
          </div>
          <button
            onClick={() => {
              setReplyTo(ctxMenu.msg);
              setCtxMenu(null);
              inputRef.current?.focus();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
          >
            <Reply size={14} /> {tr.reply}
          </button>
          {getMessageText(ctxMenu.msg) && (
            <button
              onClick={() => {
                navigator.clipboard?.writeText(getMessageText(ctxMenu.msg));
                onToast('Copied to clipboard', 'success');
                setCtxMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
            >
              <Copy size={14} /> {tr.copy}
            </button>
          )}
          {ctxMenu.msg.senderId === me.id && ctxMenu.msg.type === 'text' && (
            <button
              onClick={() => {
                setEditingMsg(ctxMenu.msg);
                setText(getMessageText(ctxMenu.msg));
                setCtxMenu(null);
                inputRef.current?.focus();
              }}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
            >
              <Edit3 size={14} /> {tr.edit}
            </button>
          )}
          {!ctxMenu.msg.isEncrypted && (
            <button
              onClick={() => {
                onForwardOpen([ctxMenu.msg.id]);
                setCtxMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
            >
              <Forward size={14} /> {tr.forward}
            </button>
          )}
          <button
            onClick={() => {
              onSaveMessage(ctxMenu.msg.id);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
          >
            <Bookmark size={14} /> Save to Saved
          </button>
          <button
            onClick={() => {
              onPinMessage(ctxMenu.msg.id);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
          >
            <Pin size={14} /> {ctxMenu.msg.isPinned ? tr.unpin : tr.pin}
          </button>
          <button
            onClick={() => {
              setSelectMode(true);
              setSelectedIds([ctxMenu.msg.id]);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
          >
            <CheckSquare size={14} /> {tr.select}
          </button>
          {ctxMenu.msg.senderId !== me.id && (
            <button
              onClick={() => {
                onOpenReport('message', ctxMenu.msg.id, 'message');
                setCtxMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs hover:bg-white/10 cursor-pointer"
            >
              <Flag size={14} /> {tr.report}
            </button>
          )}
          <div className="h-px my-1" style={{ background: 'var(--glass-border)' }} />
          <button
            onClick={() => {
              onDeleteMessage(ctxMenu.msg.id, false);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs text-rose-300 hover:bg-rose-500/15 cursor-pointer"
          >
            <Trash2 size={14} /> Delete for me
          </button>
          {(ctxMenu.msg.senderId === me.id || chat.membership?.permissions?.can_delete_messages) && (
            <button
              onClick={() => {
                onDeleteMessage(ctxMenu.msg.id, true);
                setCtxMenu(null);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs text-rose-400 hover:bg-rose-500/20 cursor-pointer"
            >
              <Trash2 size={14} /> Delete for everyone
            </button>
          )}
        </div>
      )}
    </section>
  );
};
