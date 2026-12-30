import { Router } from 'express';
import { getDb } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { getOnlineUserIds } from '../services/realtime.js';
import { isBlockedBetween, parseJson, serializePublicUser } from '../services/serializers.js';

const router = Router();
router.use(requireAuth);

router.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase().replace(/^@/, '');
  if (!q) return res.json({ users: [], chats: [] });
  const like = `%${q}%`;
  const db = getDb();
  const onlineSet = getOnlineUserIds();

  const userRows = db
    .prepare(`
      SELECT * FROM users
      WHERE is_deleted = 0 AND id != ?
        AND (LOWER(username) LIKE ? OR LOWER(display_name) LIKE ?)
      ORDER BY CASE WHEN LOWER(username) = ? THEN 0 WHEN LOWER(username) LIKE ? THEN 1 ELSE 2 END, display_name ASC
      LIMIT 25
    `)
    .all(req.userId, like, like, q, `${q}%`);

  const publicChats = db
    .prepare(`
      SELECT * FROM chats
      WHERE is_public = 1 AND type IN ('group', 'supergroup', 'channel')
        AND (LOWER(title) LIKE ? OR LOWER(COALESCE(username, '')) LIKE ?)
      ORDER BY subscribers_count DESC
      LIMIT 20
    `)
    .all(like, like);

  return res.json({
    users: userRows.map((u) => serializePublicUser(u, req.userId, onlineSet)),
    chats: publicChats.map((c) => {
      const isMember = Boolean(
        db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(c.id, req.userId)
      );
      return {
        id: c.id,
        type: c.type,
        title: c.title,
        username: c.username,
        description: c.description,
        avatarUrl: c.avatar_url,
        isPublic: true,
        membersCount: db.prepare('SELECT COUNT(*) as cnt FROM chat_members WHERE chat_id = ?').get(c.id)?.cnt || c.subscribers_count,
        isMember,
      };
    }),
  });
});

router.get('/:userId', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.userId);
  if (!row) return res.status(404).json({ error: 'User not found' });
  const onlineSet = getOnlineUserIds();
  const mutualGroups = db
    .prepare(`
      SELECT c.id, c.title, c.type, c.avatar_url
      FROM chats c
      JOIN chat_members cm1 ON cm1.chat_id = c.id AND cm1.user_id = ?
      JOIN chat_members cm2 ON cm2.chat_id = c.id AND cm2.user_id = ?
      WHERE c.type IN ('group', 'supergroup')
    `)
    .all(req.userId, req.params.userId);
  const blockInfo = isBlockedBetween(req.userId, req.params.userId);
  const isContact = Boolean(
    db.prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_user_id = ?').get(req.userId, req.params.userId)
  );
  return res.json({
    user: serializePublicUser(row, req.userId, onlineSet),
    mutualGroups,
    isContact,
    ...blockInfo,
  });
});

// Active E2EE public device keys for a user (multi-device key exchange!)
router.get('/:userId/device-keys', (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT dk.session_id, dk.device_label, dk.identity_key_pub, dk.signing_key_pub, dk.key_fingerprint, dk.updated_at,
             s.device_name, s.last_active_at
      FROM device_keys dk
      JOIN sessions s ON s.id = dk.session_id
      WHERE dk.user_id = ? AND s.revoked_at IS NULL
      ORDER BY s.last_active_at DESC
    `)
    .all(req.params.userId);

  return res.json({
    userId: req.params.userId,
    keys: rows.map((r) => ({
      sessionId: r.session_id,
      deviceLabel: r.device_label || r.device_name,
      identityKeyPub: parseJson(r.identity_key_pub, null),
      signingKeyPub: parseJson(r.signing_key_pub, null),
      fingerprint: r.key_fingerprint,
      lastActiveAt: r.last_active_at,
    })),
  });
});

export default router;
