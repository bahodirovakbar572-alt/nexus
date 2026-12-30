import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { Server as SocketIOServer } from 'socket.io';

import { config } from './config.js';
import { getDb } from './db/database.js';
import { resolveSessionFromToken } from './middleware/auth.js';
import {
  setIO,
  startBackgroundScheduler,
  stopBackgroundScheduler,
  trackSocketConnect,
  trackSocketDisconnect,
} from './services/realtime.js';

import authRoutes from './routes/auth.js';
import accountRoutes from './routes/account.js';
import usersRoutes from './routes/users.js';
import chatsRoutes from './routes/chats.js';
import messagesRoutes from './routes/messages.js';
import uploadsRoutes from './routes/uploads.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Initialize database eagerly
getDb();

const app = express();
app.set('trust proxy', config.trustProxy);
const server = http.createServer(app);

const allowedOrigins = config.clientOrigin
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
  })
);
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin) || config.isDev) return cb(null, true);
      return cb(new Error('Not allowed by CORS'));
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '10mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'NEXUS Messenger API',
    version: config.appVersion,
    time: new Date().toISOString(),
  });
});

// Mount API routes
app.use('/api/auth', authRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/chats', chatsRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/uploads', uploadsRoutes);

// Serve built client static files in production if present (with gzip/brotli + immutable asset caching)
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  const mimeTypes = {
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
  };
  const compressedCache = new Map();

  app.use((req, res, next) => {
    if (req.method !== 'GET' || !req.path.startsWith('/assets/')) return next();
    const safeRel = path.normalize(req.path).replace(/^(\.\.(\/|\\|$))+/, '');
    const filePath = path.join(clientDist, safeRel);
    if (!filePath.startsWith(clientDist) || !fs.existsSync(filePath)) return next();

    const ext = path.extname(filePath).toLowerCase();
    const contentType = mimeTypes[ext];
    if (!contentType) return next();

    const accept = String(req.headers['accept-encoding'] || '');
    const useBr = accept.includes('br');
    const useGzip = !useBr && accept.includes('gzip');
    const encoding = useBr ? 'br' : useGzip ? 'gzip' : 'identity';

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Vary', 'Accept-Encoding');

    const cacheKey = `${filePath}:${encoding}`;
    if (!compressedCache.has(cacheKey)) {
      const raw = fs.readFileSync(filePath);
      const data =
        encoding === 'br'
          ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })
          : encoding === 'gzip'
          ? zlib.gzipSync(raw, { level: 6 })
          : raw;
      compressedCache.set(cacheKey, data);
    }

    if (encoding !== 'identity') res.setHeader('Content-Encoding', encoding);
    const body = compressedCache.get(cacheKey);
    res.setHeader('Content-Length', body.length);
    res.end(body);
  });

  app.use(express.static(clientDist, { maxAge: '1h', index: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// Error handler
app.use((err, _req, res, _next) => {
  console.error('[NEXUS API Error]', err);
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: `File too large. Maximum size is ${config.maxUploadBytes / (1024 * 1024)} MB.` });
  }
  return res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

// Socket.IO Real-Time Layer
const io = new SocketIOServer(server, {
  cors: {
    origin: config.isDev ? true : allowedOrigins,
    credentials: true,
  },
  pingInterval: 25000,
  pingTimeout: 20000,
});
setIO(io);

io.use((socket, next) => {
  try {
    const token =
      socket.handshake.auth?.token ||
      (socket.handshake.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const sessionUser = resolveSessionFromToken(token);
    if (!sessionUser) return next(new Error('Unauthorized'));
    socket.userId = sessionUser.user_id;
    socket.sessionId = sessionUser.session_id;
    socket.username = sessionUser.username;
    socket.displayName = sessionUser.display_name;
    next();
  } catch {
    next(new Error('Authentication failed'));
  }
});

io.on('connection', (socket) => {
  trackSocketConnect(socket.userId, socket.sessionId, socket);

  socket.on('chat:join', ({ chatId }) => {
    if (!chatId) return;
    const db = getDb();
    const ok = db
      .prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?')
      .get(chatId, socket.userId);
    if (ok) socket.join(`chat:${chatId}`);
  });

  socket.on('typing:start', ({ chatId, mode = 'typing' }) => {
    if (!chatId) return;
    socket.to(`chat:${chatId}`).emit('typing:update', {
      chatId,
      userId: socket.userId,
      displayName: socket.displayName,
      isTyping: true,
      mode, // 'typing' | 'recording_voice' | 'recording_video'
    });
  });

  socket.on('typing:stop', ({ chatId }) => {
    if (!chatId) return;
    socket.to(`chat:${chatId}`).emit('typing:update', {
      chatId,
      userId: socket.userId,
      displayName: socket.displayName,
      isTyping: false,
    });
  });

  socket.on('disconnect', () => {
    trackSocketDisconnect(socket.userId, socket.sessionId, socket);
  });
});

startBackgroundScheduler();

server.listen(config.port, config.host, () => {
  console.log(`NEXUS Server running on http://${config.host}:${config.port} (${config.nodeEnv})`);
});

process.on('SIGINT', () => {
  stopBackgroundScheduler();
  server.close(() => process.exit(0));
});
process.on('SIGTERM', () => {
  stopBackgroundScheduler();
  server.close(() => process.exit(0));
});
