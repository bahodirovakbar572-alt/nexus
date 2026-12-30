/**
 * NEXUS End-to-End Encryption Engine
 * Uses ONLY standard WebCrypto API primitives:
 *   - ECDH P-256 for key agreement
 *   - ECDSA P-256 for device identity signing
 *   - HKDF-SHA256 for domain-separated key derivation
 *   - AES-256-GCM (random 96-bit IV) for authenticated encryption
 *
 * Private keys are stored locally in IndexedDB, scoped to session ID.
 * The server ONLY sees public JWKs, safety fingerprints, and opaque ciphertext.
 */

import type { AttachmentMeta, DeviceKeyInfo, EncryptedPayload } from '../types';

const DB_NAME = 'nexus_e2ee_vault';
const STORE_NAME = 'device_keys';
const GROUP_KEY_STORE = 'group_keys';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface LocalDeviceIdentity {
  sessionId: string;
  identityPrivateJwk: JsonWebKey;
  identityPublicJwk: JsonWebKey;
  signingPrivateJwk: JsonWebKey;
  signingPublicJwk: JsonWebKey;
  fingerprint: string;
  createdAt: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'sessionId' });
      }
      if (!db.objectStoreNames.contains(GROUP_KEY_STORE)) {
        db.createObjectStore(GROUP_KEY_STORE, { keyPath: 'cacheKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(storeName: string, key: string): Promise<T | undefined> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut<T>(storeName: string, value: T): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function computeFingerprint(identityPub: JsonWebKey, signingPub: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({
    ix: identityPub.x,
    iy: identityPub.y,
    sx: signingPub.x,
    sy: signingPub.y,
  });
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(canonical));
  const hex = Array.from(new Uint8Array(hash))
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return hex.match(/.{1,4}/g)?.join(' ') || hex;
}

export async function ensureDeviceIdentity(sessionId: string): Promise<LocalDeviceIdentity> {
  const existing = await idbGet<LocalDeviceIdentity>(STORE_NAME, sessionId);
  if (existing) return existing;

  const ecdhPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const ecdsaPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );

  const identityPrivateJwk = await crypto.subtle.exportKey('jwk', ecdhPair.privateKey);
  const identityPublicJwk = await crypto.subtle.exportKey('jwk', ecdhPair.publicKey);
  const signingPrivateJwk = await crypto.subtle.exportKey('jwk', ecdsaPair.privateKey);
  const signingPublicJwk = await crypto.subtle.exportKey('jwk', ecdsaPair.publicKey);
  const fingerprint = await computeFingerprint(identityPublicJwk, signingPublicJwk);

  const record: LocalDeviceIdentity = {
    sessionId,
    identityPrivateJwk,
    identityPublicJwk,
    signingPrivateJwk,
    signingPublicJwk,
    fingerprint,
    createdAt: new Date().toISOString(),
  };

  await idbPut(STORE_NAME, record);
  return record;
}

async function deriveSharedAesKey(
  myPrivateJwk: JsonWebKey,
  peerPublicJwk: JsonWebKey,
  infoLabel: string
): Promise<CryptoKey> {
  const myPriv = await crypto.subtle.importKey(
    'jwk',
    myPrivateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const peerPub = await crypto.subtle.importKey(
    'jwk',
    peerPublicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedBits = await crypto.subtle.deriveBits({ name: 'ECDH', public: peerPub }, myPriv, 256);
  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode('NEXUS-E2EE-v1'),
      info: encoder.encode(infoLabel),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts a Secret Chat message using a fresh 256-bit AES-GCM content key,
 * then wraps that key individually for every recipient & sender device session
 * using ECDH P-256 + HKDF-SHA256 + AES-256-GCM.
 */
export async function encryptSecretMessagePayload(
  plaintextObj: { text: string; attachments?: AttachmentMeta[] },
  myIdentity: LocalDeviceIdentity,
  deviceKeys: DeviceKeyInfo[]
): Promise<EncryptedPayload> {
  const contentKeyRaw = crypto.getRandomValues(new Uint8Array(32));
  const contentKey = await crypto.subtle.importKey('raw', contentKeyRaw, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    contentKey,
    encoder.encode(JSON.stringify(plaintextObj))
  );

  const recipientEnvelopes: Record<string, { iv: string; wrappedKey: string; senderPub: JsonWebKey }> = {};
  const uniqueTargets = new Map<string, JsonWebKey>();
  uniqueTargets.set(myIdentity.sessionId, myIdentity.identityPublicJwk);
  for (const dk of deviceKeys) {
    if (dk.sessionId && dk.identityKeyPub) {
      uniqueTargets.set(dk.sessionId, dk.identityKeyPub);
    }
  }

  for (const [targetSessionId, targetPub] of uniqueTargets.entries()) {
    const wrapKey = await deriveSharedAesKey(
      myIdentity.identityPrivateJwk,
      targetPub,
      `msg-wrap:${targetSessionId}`
    );
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wrapIv }, wrapKey, contentKeyRaw);
    recipientEnvelopes[targetSessionId] = {
      iv: bytesToBase64(wrapIv),
      wrappedKey: bytesToBase64(new Uint8Array(wrapped)),
      senderPub: myIdentity.identityPublicJwk,
    };
  }

  return {
    v: 1,
    alg: 'ECDH-P256-HKDF-AES256GCM',
    mode: 'secret',
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    senderSessionId: myIdentity.sessionId,
    senderPub: myIdentity.identityPublicJwk,
    recipientEnvelopes,
  };
}

export async function decryptSecretMessagePayload(
  payload: EncryptedPayload,
  myIdentity: LocalDeviceIdentity
): Promise<{ text: string; attachments?: AttachmentMeta[] } | null> {
  try {
    const env = payload.recipientEnvelopes?.[myIdentity.sessionId];
    if (!env) return null;
    const wrapKey = await deriveSharedAesKey(
      myIdentity.identityPrivateJwk,
      env.senderPub || payload.senderPub!,
      `msg-wrap:${myIdentity.sessionId}`
    );
    const rawKey = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(env.iv) as BufferSource },
      wrapKey,
      base64ToBytes(env.wrappedKey) as BufferSource
    );
    const contentKey = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
    const plainBytes = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(payload.iv) as BufferSource },
      contentKey,
      base64ToBytes(payload.ciphertext) as BufferSource
    );
    return JSON.parse(decoder.decode(plainBytes));
  } catch {
    return null;
  }
}

// --- Encrypted Group Keys ---
export async function generateAndWrapGroupKey(
  myIdentity: LocalDeviceIdentity,
  chatId: string,
  keyVersion: number,
  deviceKeys: DeviceKeyInfo[]
) {
  const groupKeyRaw = crypto.getRandomValues(new Uint8Array(32));
  const groupKeyB64 = bytesToBase64(groupKeyRaw);
  await idbPut(GROUP_KEY_STORE, {
    cacheKey: `${myIdentity.sessionId}:${chatId}:${keyVersion}`,
    rawKeyB64: groupKeyB64,
  });

  const envelopes = [];
  for (const dk of deviceKeys) {
    if (!dk.sessionId || !dk.userId || !dk.identityKeyPub) continue;
    const wrapKey = await deriveSharedAesKey(
      myIdentity.identityPrivateJwk,
      dk.identityKeyPub,
      `group-key:${chatId}:${keyVersion}:${dk.sessionId}`
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, groupKeyRaw);
    envelopes.push({
      userId: dk.userId,
      sessionId: dk.sessionId,
      encryptedGroupKey: {
        iv: bytesToBase64(iv),
        wrappedKey: bytesToBase64(new Uint8Array(wrapped)),
        senderPub: myIdentity.identityPublicJwk,
      },
    });
  }
  return { rawKeyB64: groupKeyB64, envelopes };
}

export async function unwrapAndCacheGroupKey(
  myIdentity: LocalDeviceIdentity,
  chatId: string,
  keyVersion: number,
  envelope: { iv: string; wrappedKey: string; senderPub: JsonWebKey }
): Promise<string | null> {
  try {
    const wrapKey = await deriveSharedAesKey(
      myIdentity.identityPrivateJwk,
      envelope.senderPub,
      `group-key:${chatId}:${keyVersion}:${myIdentity.sessionId}`
    );
    const raw = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.iv) as BufferSource },
      wrapKey,
      base64ToBytes(envelope.wrappedKey) as BufferSource
    );
    const b64 = bytesToBase64(new Uint8Array(raw));
    await idbPut(GROUP_KEY_STORE, {
      cacheKey: `${myIdentity.sessionId}:${chatId}:${keyVersion}`,
      rawKeyB64: b64,
    });
    return b64;
  } catch {
    return null;
  }
}

export async function getCachedGroupKey(
  sessionId: string,
  chatId: string,
  keyVersion: number
): Promise<string | null> {
  const row = await idbGet<{ cacheKey: string; rawKeyB64: string }>(
    GROUP_KEY_STORE,
    `${sessionId}:${chatId}:${keyVersion}`
  );
  return row?.rawKeyB64 || null;
}

export async function encryptGroupMessagePayload(
  plaintextObj: { text: string; attachments?: AttachmentMeta[] },
  myIdentity: LocalDeviceIdentity,
  groupKeyB64: string,
  keyVersion: number
): Promise<EncryptedPayload> {
  const key = await crypto.subtle.importKey('raw', base64ToBytes(groupKeyB64) as BufferSource, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(JSON.stringify(plaintextObj))
  );
  return {
    v: 1,
    alg: 'ECDH-P256-HKDF-AES256GCM',
    mode: 'group',
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ct)),
    senderSessionId: myIdentity.sessionId,
    keyVersion,
  };
}

export async function decryptGroupMessagePayload(
  payload: EncryptedPayload,
  groupKeyB64: string
): Promise<{ text: string; attachments?: AttachmentMeta[] } | null> {
  try {
    const key = await crypto.subtle.importKey('raw', base64ToBytes(groupKeyB64) as BufferSource, 'AES-GCM', false, ['decrypt']);
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(payload.iv) as BufferSource },
      key,
      base64ToBytes(payload.ciphertext) as BufferSource
    );
    return JSON.parse(decoder.decode(pt));
  } catch {
    return null;
  }
}

// --- Client-Side Encrypted Attachments ---
export async function encryptBinaryFile(file: File | Blob): Promise<{
  encryptedBlob: Blob;
  fileKeyB64: string;
  ivB64: string;
}> {
  const fileKeyRaw = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey('raw', fileKeyRaw, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const buf = await file.arrayBuffer();
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, buf);
  return {
    encryptedBlob: new Blob([encrypted], { type: 'application/octet-stream' }),
    fileKeyB64: bytesToBase64(fileKeyRaw),
    ivB64: bytesToBase64(iv),
  };
}

export async function decryptBinaryFile(
  encryptedBytes: ArrayBuffer,
  fileKeyB64: string,
  ivB64: string,
  mimeType: string
): Promise<Blob> {
  const key = await crypto.subtle.importKey('raw', base64ToBytes(fileKeyB64) as BufferSource, 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(ivB64) as BufferSource },
    key,
    encryptedBytes
  );
  return new Blob([plain], { type: mimeType || 'application/octet-stream' });
}

export async function computePairSafetyCode(myFingerprint: string, peerFingerprint: string): Promise<string> {
  const sorted = [myFingerprint, peerFingerprint].sort().join('|');
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(sorted));
  const hex = Array.from(new Uint8Array(hash))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return hex.match(/.{1,4}/g)?.join(' ') || hex;
}
