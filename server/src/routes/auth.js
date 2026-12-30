import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { getDb, withTransaction } from '../db/database.js';
import {
  addMinutesIso,
  generateSessionToken,
  generateVerificationCode,
  hashPassword,
  hashToken,
  newId,
  nowIso,
  parseUserAgent,
  verifyPassword,
} from '../services/crypto.js';
import { sendVerificationEmail } from '../services/mailer.js';
import { requireAuth } from '../middleware/auth.js';
import { serializeSelfUser, serializeSettings } from '../services/serializers.js';
import { createNotification, disconnectSession } from '../services/realtime.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts, please try again later.' },
});

const registerSchema = z.object({
  email: z.string().email().max(200),
  username: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/, 'Username may only contain letters, numbers, and underscores'),
  displayName: z.string().min(1).max(64),
  password: z.string().min(8).max(128),
  deviceName: z.string().max(100).optional(),
});

const loginSchema = z.object({
  identifier: z.string().min(1).max(200), // email or username
  password: z.string().min(1).max(128),
  twoFactorPassword: z.string().max(128).optional(),
  deviceName: z.string().max(100).optional(),
});

const verifyCodeSchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/),
  purpose: z.enum(['register', 'verify', 'login', 'reset', 'delete']).default('register'),
});

function createSessionForUser(req, userId, customDeviceName) {
  const db = getDb();
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const sessionId = newId('ses');
  const ua = parseUserAgent(req.headers['user-agent'] || '');
  const now = nowIso();
  const ip =
    (req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress || '').replace(
      '::ffff:',
      ''
    );

  db.prepare(`
    INSERT INTO sessions (id, user_id, token_hash, device_name, device_type, browser, os, ip_address, location_label, push_enabled, created_at, last_active_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    sessionId,
    userId,
    tokenHash,
    customDeviceName || ua.deviceName,
    ua.deviceType,
    ua.browser,
    ua.os,
    ip || '127.0.0.1',
    ip === '127.0.0.1' || ip === '::1' ? 'Localhost' : 'Web Network',
    now,
    now
  );

  return { token, sessionId, deviceName: customDeviceName || ua.deviceName, browser: ua.browser, os: ua.os };
}

function ensureSavedChat(userId) {
  const db = getDb();
  const existing = db
    .prepare("SELECT c.id FROM chats c JOIN chat_members cm ON cm.chat_id = c.id WHERE c.type = 'saved' AND cm.user_id = ? LIMIT 1")
    .get(userId);
  if (existing) return existing.id;

  const chatId = newId('cht');
  const now = nowIso();
  db.prepare(`
    INSERT INTO chats (id, type, title, description, is_public, is_encrypted, created_by, created_at, updated_at, last_message_at)
    VALUES (?, 'saved', 'Saved Messages', 'Your private cloud notes and saved items', 0, 0, ?, ?, ?, ?)
  `).run(chatId, userId, now, now, now);

  db.prepare(`
    INSERT INTO chat_members (chat_id, user_id, role, joined_at, is_pinned, pinned_at)
    VALUES (?, ?, 'owner', ?, 1, ?)
  `).run(chatId, userId, now, now);
  return chatId;
}

function ensureDefaultFolders(userId) {
  const db = getDb();
  const count = db.prepare('SELECT COUNT(*) as c FROM folders WHERE user_id = ?').get(userId)?.c || 0;
  if (count > 0) return;
  const now = nowIso();
  const defaults = [
    { name: 'Personal', icon: 'user', color: '#22d3ee', filters: { types: ['dm', 'secret'] }, order: 1 },
    { name: 'Groups', icon: 'users', color: '#818cf8', filters: { types: ['group', 'supergroup'] }, order: 2 },
    { name: 'Channels', icon: 'radio', color: '#34d399', filters: { types: ['channel'] }, order: 3 },
  ];
  const stmt = db.prepare(`
    INSERT INTO folders (id, user_id, name, icon, color, sort_order, filters_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const d of defaults) {
    stmt.run(newId('fld'), userId, d.name, d.icon, d.color, d.order, JSON.stringify(d.filters), now);
  }
}

async function issueVerificationCode(email, userId, purpose) {
  const db = getDb();
  const code = generateVerificationCode();
  const codeHash = hashToken(code);
  const id = newId('vcd');
  const now = nowIso();
  const expiresAt = addMinutesIso(10);

  db.prepare(`
    INSERT INTO verification_codes (id, email, user_id, purpose, code_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, email.toLowerCase(), userId || null, purpose, codeHash, expiresAt, now);

  const delivery = await sendVerificationEmail({ to: email.toLowerCase(), code, purpose });
  return { expiresAt, ...delivery };
}

router.post('/register', authLimiter, async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data' });
    }
    const email = parsed.data.email.trim().toLowerCase();
    const username = parsed.data.username.trim().toLowerCase();
    const displayName = parsed.data.displayName.trim();
    const passwordHash = hashPassword(parsed.data.password);

    const db = getDb();
    const existingEmail = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existingEmail) return res.status(409).json({ error: 'An account with this email already exists' });
    const existingUser = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existingUser) return res.status(409).json({ error: 'That @username is already taken' });
    const pendingEmail = db.prepare('SELECT email FROM pending_registrations WHERE email = ?').get(email);
    if (pendingEmail) return res.status(409).json({ error: 'A verification is already pending for this email. Resend the code.' });
    const pendingUsername = db.prepare('SELECT email FROM pending_registrations WHERE username = ?').get(username);
    if (pendingUsername) return res.status(409).json({ error: 'That @username is already pending verification' });

    const now = nowIso();
    db.prepare(`
      INSERT INTO pending_registrations (email, username, display_name, password_hash, device_name, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(email, username, displayName, passwordHash, parsed.data.deviceName || '', now, addMinutesIso(1440));

    const verification = await issueVerificationCode(email, null, 'register');

    return res.status(201).json({
      pendingEmail: email,
      verificationRequired: true,
      verification: {
        mode: verification.mode,
        delivered: verification.delivered,
        expiresAt: verification.expiresAt,
        devPreviewCode: verification.devPreviewCode,
      },
    });
  } catch (err) {
    console.error('[Register]', err);
    return res.status(500).json({ error: 'Registration failed' });
  }
});

router.post('/verify-email', authLimiter, (req, res) => {
  const parsed = verifyCodeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification code' });
  }
  const email = parsed.data.email.trim().toLowerCase();
  const codeHash = hashToken(parsed.data.code);
  const db = getDb();

  const row = db
    .prepare(`
      SELECT * FROM verification_codes
      WHERE email = ? AND purpose IN ('register', 'verify') AND used_at IS NULL
      ORDER BY created_at DESC LIMIT 1
    `)
    .get(email);

  if (!row) return res.status(400).json({ error: 'No active verification code found for this email' });
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return res.status(400).json({ error: 'Verification code expired. Please request a new code.' });
  }
  if (row.attempts >= 5) {
    return res.status(429).json({ error: 'Too many invalid code attempts. Request a new code.' });
  }
  if (row.code_hash !== codeHash) {
    db.prepare('UPDATE verification_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return res.status(400).json({ error: 'Incorrect verification code' });
  }

  const now = nowIso();
  db.prepare('UPDATE verification_codes SET used_at = ? WHERE id = ?').run(now, row.id);

  if (row.purpose === 'register') {
    const pending = db.prepare('SELECT * FROM pending_registrations WHERE email = ?').get(email);
    if (!pending) return res.status(400).json({ error: 'Pending registration not found. Please register again.' });
    if (new Date(pending.expires_at).getTime() < Date.now()) {
      return res.status(400).json({ error: 'Registration expired. Please register again.' });
    }

    const userId = newId('usr');
    withTransaction(() => {
      db.prepare(`
        INSERT INTO users (id, email, username, display_name, password_hash, email_verified, last_seen, created_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?)
      `).run(userId, pending.email, pending.username, pending.display_name, pending.password_hash, now, now);
      db.prepare('INSERT INTO user_settings (user_id, updated_at) VALUES (?, ?)').run(userId, now);
      ensureSavedChat(userId);
      ensureDefaultFolders(userId);
      db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(email);
    });

    const session = createSessionForUser(req, userId, pending.device_name || undefined);
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    const settingsRow = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId);
    return res.json({
      verified: true,
      token: session.token,
      sessionId: session.sessionId,
      user: serializeSelfUser(userRow),
      settings: serializeSettings(settingsRow),
    });
  }

  db.prepare('UPDATE users SET email_verified = 1 WHERE email = ?').run(email);
  const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  return res.json({ verified: true, user: serializeSelfUser(userRow) });
});

router.post('/resend-code', authLimiter, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const purpose = ['register', 'verify', 'reset', 'delete'].includes(req.body?.purpose)
    ? req.body.purpose
    : 'verify';
  if (!email) return res.status(400).json({ error: 'Email is required' });

  const db = getDb();
  const latest = db
    .prepare('SELECT created_at FROM verification_codes WHERE email = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1')
    .get(email, purpose);
  if (latest && Date.now() - new Date(latest.created_at).getTime() < 20_000) {
    return res.status(429).json({ error: 'Please wait 20 seconds before requesting another code.', retryAfter: 20 });
  }

  let userId = null;
  let targetEmail = email;
  if (purpose === 'register') {
    const pending = db.prepare('SELECT email FROM pending_registrations WHERE email = ?').get(email);
    if (!pending) return res.status(404).json({ error: 'Pending registration not found. Please register again.' });
  } else {
    const user = db.prepare('SELECT id, email FROM users WHERE email = ? AND is_deleted = 0').get(email);
    if (!user) return res.status(404).json({ error: 'Account not found' });
    userId = user.id;
    targetEmail = user.email;
  }

  const verification = await issueVerificationCode(targetEmail, userId, purpose);
  return res.json({
    sent: true,
    mode: verification.mode,
    delivered: verification.delivered,
    expiresAt: verification.expiresAt,
    devPreviewCode: verification.devPreviewCode,
  });
});

router.post('/login', authLimiter, (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please provide your email/username and password' });
  }
  const identifier = parsed.data.identifier.trim().toLowerCase().replace(/^@/, '');
  const db = getDb();
  const user = db
    .prepare('SELECT * FROM users WHERE (email = ? OR username = ?) AND is_deleted = 0')
    .get(identifier, identifier);

  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  if (user.two_factor_enabled) {
    if (!parsed.data.twoFactorPassword) {
      return res.status(403).json({
        error: 'Two-step verification password required',
        requiresTwoFactor: true,
        twoFactorHint: user.two_factor_hint || '',
      });
    }
    if (!verifyPassword(parsed.data.twoFactorPassword, user.two_factor_password_hash)) {
      return res.status(401).json({
        error: 'Incorrect two-step verification password',
        requiresTwoFactor: true,
        twoFactorHint: user.two_factor_hint || '',
      });
    }
  }

  ensureSavedChat(user.id);
  ensureDefaultFolders(user.id);

  const session = createSessionForUser(req, user.id, parsed.data.deviceName);
  const now = nowIso();
  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(now, user.id);

  const settingsRow = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(user.id);
  if (settingsRow?.login_notifications) {
    createNotification({
      userId: user.id,
      type: 'login',
      title: 'New login detected',
      body: `Signed in on ${session.deviceName} (${new Date(now).toLocaleString()}). If this wasn't you, terminate the session immediately.`,
      data: { sessionId: session.sessionId, deviceName: session.deviceName },
    });
  }

  return res.json({
    token: session.token,
    sessionId: session.sessionId,
    user: serializeSelfUser(user),
    settings: serializeSettings(settingsRow),
  });
});

router.post('/reset-password', authLimiter, (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const code = String(req.body?.code || '').trim();
  const newPassword = String(req.body?.newPassword || '');

  if (!email || !/^\d{6}$/.test(code) || newPassword.length < 8) {
    return res.status(400).json({ error: 'Valid email, 6-digit code, and 8+ character password required' });
  }

  const db = getDb();
  const row = db
    .prepare("SELECT * FROM verification_codes WHERE email = ? AND purpose = 'reset' AND used_at IS NULL ORDER BY created_at DESC LIMIT 1")
    .get(email);
  if (!row || new Date(row.expires_at).getTime() < Date.now() || row.code_hash !== hashToken(code)) {
    return res.status(400).json({ error: 'Invalid or expired reset code' });
  }

  const now = nowIso();
  db.prepare('UPDATE verification_codes SET used_at = ? WHERE id = ?').run(now, row.id);
  db.prepare('UPDATE users SET password_hash = ? WHERE email = ?').run(hashPassword(newPassword), email);

  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (user) {
    const sessions = db.prepare('SELECT id FROM sessions WHERE user_id = ? AND revoked_at IS NULL').all(user.id);
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, user.id);
    for (const s of sessions) disconnectSession(s.id, 'Password changed');
  }

  return res.json({ success: true });
});

router.post('/logout', requireAuth, (req, res) => {
  const db = getDb();
  const now = nowIso();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(now, req.sessionId);
  disconnectSession(req.sessionId, 'Logged out');
  return res.json({ success: true });
});

router.get('/me', requireAuth, (req, res) => {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
  const settings = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(req.userId);
  const deviceKey = db
    .prepare('SELECT id, device_label, key_fingerprint, created_at FROM device_keys WHERE session_id = ?')
    .get(req.sessionId);
  return res.json({
    sessionId: req.sessionId,
    user: serializeSelfUser(user),
    settings: serializeSettings(settings),
    deviceKey: deviceKey
      ? {
          id: deviceKey.id,
          deviceLabel: deviceKey.device_label,
          fingerprint: deviceKey.key_fingerprint,
          createdAt: deviceKey.created_at,
        }
      : null,
  });
});

router.post('/change-password', requireAuth, (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters' });
  }
  const db = getDb();
  const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.userId);
  if (!verifyPassword(currentPassword, user.password_hash)) {
    return res.status(400).json({ error: 'Current password is incorrect' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), req.userId);
  return res.json({ success: true });
});

router.post('/two-factor', requireAuth, (req, res) => {
  const { enabled, password, hint = '', currentAccountPassword } = req.body || {};
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
  if (!verifyPassword(String(currentAccountPassword || ''), user.password_hash)) {
    return res.status(400).json({ error: 'Current account password is required' });
  }

  if (enabled) {
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'Two-step password must be at least 6 characters' });
    }
    db.prepare('UPDATE users SET two_factor_enabled = 1, two_factor_password_hash = ?, two_factor_hint = ? WHERE id = ?')
      .run(hashPassword(String(password)), String(hint).slice(0, 80), req.userId);
  } else {
    db.prepare('UPDATE users SET two_factor_enabled = 0, two_factor_password_hash = NULL, two_factor_hint = ? WHERE id = ?')
      .run('', req.userId);
  }

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
  return res.json({ user: serializeSelfUser(updated) });
});

router.get('/export', requireAuth, (req, res) => {
  const db = getDb();
  const user = serializeSelfUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId));
  const settings = serializeSettings(db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(req.userId));
  const contacts = db
    .prepare(`
      SELECT u.username, u.display_name, c.alias, c.is_favorite, c.created_at
      FROM contacts c JOIN users u ON u.id = c.contact_user_id
      WHERE c.user_id = ?
    `)
    .all(req.userId);
  const chats = db
    .prepare(`
      SELECT c.id, c.type, c.title, c.username, c.description, c.is_encrypted, c.created_at, cm.role
      FROM chats c JOIN chat_members cm ON cm.chat_id = c.id
      WHERE cm.user_id = ?
    `)
    .all(req.userId);
  const messages = db
    .prepare(`
      SELECT id, chat_id, type, text, is_encrypted, created_at, is_edited
      FROM messages
      WHERE sender_id = ? AND is_deleted = 0
      ORDER BY created_at DESC LIMIT 5000
    `)
    .all(req.userId);
  const sessions = db
    .prepare('SELECT id, device_name, browser, os, ip_address, created_at, last_active_at, revoked_at FROM sessions WHERE user_id = ?')
    .all(req.userId);

  const exportPayload = {
    exportedAt: nowIso(),
    platform: 'NEXUS',
    note: 'E2EE message contents remain encrypted end-to-end and are not readable by the server.',
    account: user,
    settings,
    contacts,
    chats,
    authoredMessages: messages,
    sessions,
  };

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="nexus-export-${user.username}.json"`);
  return res.send(JSON.stringify(exportPayload, null, 2));
});

router.delete('/account', requireAuth, (req, res) => {
  const password = String(req.body?.password || '');
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
  if (!verifyPassword(password, user.password_hash)) {
    return res.status(400).json({ error: 'Password verification failed' });
  }

  const now = nowIso();
  const anonymized = `deleted_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const activeSessions = db.prepare('SELECT id FROM sessions WHERE user_id = ? AND revoked_at IS NULL').all(req.userId);

  withTransaction(() => {
    db.prepare(`
      UPDATE users
      SET email = ?, username = ?, display_name = 'Deleted Account', bio = '', avatar_url = NULL,
          is_deleted = 1, deleted_at = ?, two_factor_enabled = 0, two_factor_password_hash = NULL
      WHERE id = ?
    `).run(`${anonymized}@deleted.local`, anonymized, now, req.userId);

    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, req.userId);
    db.prepare('DELETE FROM device_keys WHERE user_id = ?').run(req.userId);
  });

  for (const s of activeSessions) disconnectSession(s.id, 'Account deleted');
  return res.json({ deleted: true });
});

export default router;
