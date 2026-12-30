const API_BASE = import.meta.env.VITE_API_URL || '';

const TOKEN_STORAGE_KEY = 'nexus_session_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function buildMediaUrl(url: string | null | undefined, download = false): string {
  if (!url) return '';
  if (url.startsWith('blob:') || url.startsWith('data:')) return url;
  const token = getStoredToken();
  const base = url.startsWith('http') ? url : `${API_BASE}${url}`;
  const params = new URLSearchParams();
  if (token) params.set('token', token);
  if (download) params.set('download', '1');
  const qs = params.toString();
  if (!qs) return base;
  return `${base}${base.includes('?') ? '&' : '?'}${qs}`;
}

export class ApiError extends Error {
  status: number;
  data: any;
  constructor(message: string, status: number, data?: any) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function api<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };

  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (!(options.body instanceof FormData) && options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();

  if (!res.ok) {
    const message = (typeof data === 'object' && data?.error) || `Request failed (${res.status})`;
    throw new ApiError(message, res.status, data);
  }

  return data as T;
}

export async function uploadFile(
  file: File | Blob,
  meta: {
    originalName: string;
    mimeType: string;
    chatId?: string;
    isEncrypted?: boolean;
    encMetadata?: any;
    width?: number;
    height?: number;
    durationSec?: number;
  }
) {
  const form = new FormData();
  form.append('file', file, meta.originalName || 'file.bin');
  form.append('originalName', meta.originalName || 'file.bin');
  form.append('mimeType', meta.mimeType || 'application/octet-stream');
  if (meta.chatId) form.append('chatId', meta.chatId);
  if (meta.isEncrypted) form.append('isEncrypted', 'true');
  if (meta.encMetadata) form.append('encMetadata', JSON.stringify(meta.encMetadata));
  if (meta.width) form.append('width', String(meta.width));
  if (meta.height) form.append('height', String(meta.height));
  if (meta.durationSec) form.append('durationSec', String(meta.durationSec));

  return api<{
    id: string;
    url: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    isEncrypted: boolean;
    encMetadata: any;
    width: number | null;
    height: number | null;
    durationSec: number | null;
  }>('/api/uploads', {
    method: 'POST',
    body: form,
  });
}
