import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { newId, nowIso } from '../services/crypto.js';
import { parseJson } from '../services/serializers.js';

const router = Router();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    if (!fs.existsSync(config.uploadDir)) {
      fs.mkdirSync(config.uploadDir, { recursive: true });
    }
    cb(null, config.uploadDir);
  },
  filename: (_req, file, cb) => {
    const safeExt = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    cb(null, `${newId('att')}${safeExt || '.bin'}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: config.maxUploadBytes,
  },
});

router.post('/', requireAuth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  const db = getDb();
  const id = req.file.filename.split('.')[0];
  const isEncrypted = String(req.body?.isEncrypted || 'false') === 'true';
  const originalName = String(req.body?.originalName || req.file.originalname || 'file').slice(0, 180);
  const mimeType = String(req.body?.mimeType || req.file.mimetype || 'application/octet-stream').slice(0, 120);
  const chatId = req.body?.chatId || null;
  const encMetadata = req.body?.encMetadata ? parseJson(req.body.encMetadata, null) : null;
  const width = req.body?.width ? Number(req.body.width) : null;
  const height = req.body?.height ? Number(req.body.height) : null;
  const durationSec = req.body?.durationSec ? Number(req.body.durationSec) : null;

  db.prepare(`
    INSERT INTO attachments (id, owner_id, chat_id, original_name, mime_type, size_bytes, storage_name, is_encrypted, enc_metadata_json, width, height, duration_sec, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    req.userId,
    chatId,
    originalName,
    isEncrypted ? 'application/octet-stream' : mimeType,
    req.file.size,
    req.file.filename,
    isEncrypted ? 1 : 0,
    encMetadata ? JSON.stringify(encMetadata) : null,
    Number.isFinite(width) ? width : null,
    Number.isFinite(height) ? height : null,
    Number.isFinite(durationSec) ? durationSec : null,
    nowIso()
  );

  return res.status(201).json({
    id,
    url: `/api/uploads/${id}`,
    originalName,
    mimeType: isEncrypted ? 'application/octet-stream' : mimeType,
    sizeBytes: req.file.size,
    isEncrypted,
    encMetadata,
    width: Number.isFinite(width) ? width : null,
    height: Number.isFinite(height) ? height : null,
    durationSec: Number.isFinite(durationSec) ? durationSec : null,
  });
});

// Download / stream attachment with optional Range requests (for audio/video scrubbing)
router.get('/:attachmentId', (req, res) => {
  const db = getDb();
  const att = db.prepare('SELECT * FROM attachments WHERE id = ?').get(req.params.attachmentId);
  if (!att) return res.status(404).json({ error: 'Attachment not found' });

  // Public avatars can be fetched cleanly; chat attachments require auth + membership (via header or ?token=)
  if (att.chat_id) {
    const authToken = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || String(req.query.token || '');
    if (!authToken) return res.status(401).json({ error: 'Authentication required for attachment' });
    // Quick session check
    return requireAuth(req, res, () => {
      const isMember = db
        .prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?')
        .get(att.chat_id, req.userId);
      const chat = db.prepare('SELECT is_public FROM chats WHERE id = ?').get(att.chat_id);
      if (!isMember && !chat?.is_public && att.owner_id !== req.userId) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      streamFile(att, req, res);
    });
  }

  streamFile(att, req, res);
});

function streamFile(att, req, res) {
  const filePath = path.join(config.uploadDir, att.storage_name);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File missing on server' });

  const stat = fs.statSync(filePath);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', att.mime_type || 'application/octet-stream');
  res.setHeader('Cache-Control', att.is_encrypted ? 'private, no-store' : 'private, max-age=3600');
  if (req.query.download === '1') {
    const safeName = att.original_name.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  }

  const range = req.headers.range;
  if (range && !att.is_encrypted) {
    const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
    const start = parseInt(startStr, 10);
    const end = endStr ? parseInt(endStr, 10) : stat.size - 1;
    if (Number.isNaN(start) || start >= stat.size) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      return;
    }
    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', chunkSize);
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', stat.size);
  fs.createReadStream(filePath).pipe(res);
}

export default router;
