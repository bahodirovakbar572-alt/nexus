import { getDb } from '../db/database.js';
import { hashToken, nowIso } from '../services/crypto.js';

export function resolveSessionFromToken(token) {
  if (!token) return null;
  const db = getDb();
  const tokenHash = hashToken(token);
  const row = db
    .prepare(`
      SELECT s.id as session_id, s.user_id, s.device_name, s.revoked_at,
             u.*
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND u.is_deleted = 0
    `)
    .get(tokenHash);
  if (!row) return null;
  return row;
}

export function requireAuth(req, res, next) {
  try {
    let token = '';
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (typeof req.query.token === 'string' && req.query.token) {
      token = req.query.token;
    }

    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const sessionUser = resolveSessionFromToken(token);
    if (!sessionUser) {
      return res.status(401).json({ error: 'Session expired or revoked' });
    }

    const db = getDb();
    const now = nowIso();
    db.prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?').run(now, sessionUser.session_id);
    db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(now, sessionUser.user_id);

    req.user = sessionUser;
    req.userId = sessionUser.user_id;
    req.sessionId = sessionUser.session_id;
    req.authToken = token;
    next();
  } catch (err) {
    console.error('[AuthMiddleware]', err);
    return res.status(500).json({ error: 'Authentication check failed' });
  }
}

export function requireMembership(req, res, next) {
  const chatId = req.params.chatId || req.body?.chatId;
  if (!chatId) return res.status(400).json({ error: 'chatId is required' });
  const db = getDb();
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });

  const member = db
    .prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(chatId, req.userId);

  if (!member) {
    return res.status(403).json({ error: 'You are not a member of this chat' });
  }

  req.chat = chat;
  req.membership = member;
  next();
}
