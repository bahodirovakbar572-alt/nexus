# NEXUS — Private Liquid Glass Messenger Platform

NEXUS is a complete, production-oriented Telegram-style messaging platform built with a **Liquid Glass** aesthetic, real-time WebSocket synchronization, persistent SQLite database (WAL mode), and standard **WebCrypto End-to-End Encryption (E2EE)**.

> **No Crypto / No Stars / No Payments:** NEXUS explicitly excludes cryptocurrency wallets, Telegram Stars, blockchain integrations, and paid subscriptions.

## Features Implemented

### Core Messaging
- **Private 1-to-1 Cloud Chats** & **E2EE Secret Chats** (clearly distinguished with `Cloud` vs emerald `E2EE` badges)
- **Groups & Supergroups** with Topics / discussion threads, admin roles, granular permissions, slow mode, auto-delete timer, invite links, and join request approval queues
- **Public & Private Channels** with subscriber counts, deduplicated post view tracking, channel statistics (KPIs, views bar chart, top posts, engagement rate), linked discussion groups, and scheduled posts
- **Voice Messages & Audio Playback** (in-browser `MediaRecorder` + waveform player)
- **Circular Video Messages** (`MediaRecorder` webcam circle)
- **Image, Video, Document & File Sharing** with drag-and-drop uploads, full-screen Lightbox Media Viewer (zoom + download), and Range streaming for audio/video
- **Emoji, Curated SVG Sticker Pack & Animated GIF Picker**
- **Reactions, Reply, Forward, Edit, Delete (for me / for everyone), Multi-Select Bulk Actions, Pin, and Save to Saved Messages**
- **Message Drafts** synced to the server
- **Typing Indicators** (typing, recording voice, recording video), **Online & Last-Seen Status**, **Read Receipts & Delivery Ticks**
- **Scheduled Messages** & **Disappearing Messages** (enforced by server background worker)
- **Chat Folders & Filters**, **Archived Chats**, **Muted Conversations**, **Pinned Conversations**
- **Contacts & Global Search** (`@username`, public channels/groups, messages)
- **In-App Notifications & Login Security Alerts**
- **Multiple Devices & Synchronized Sessions**

### Privacy & Security (Standard WebCrypto)
- **No custom encryption algorithms** — uses native browser `crypto.subtle`:
  - **ECDH P-256** key agreement
  - **ECDSA P-256** device identity signing
  - **HKDF-SHA256** key derivation
  - **AES-256-GCM** (random 96-bit IV) authenticated encryption
- **Per-device Key Vault** stored locally in IndexedDB; only public JWKs and SHA-256 safety fingerprints reach the server
- **Safety Number Verification Modal** to compare key fingerprints
- **Client-side Encrypted Attachments** for E2EE chats (encrypted bytes uploaded as opaque ciphertext)
- **Encrypted Private Groups** with wrapped group symmetric keys distributed per member device
- **Salted `scrypt` password hashing**, SHA-256 hashed opaque session tokens, timing-safe comparisons, live session revocation over Socket.IO, optional **Two-Step Verification (2FA)**, rate limiting, and server-side RBAC authorization on every route and socket event

### Complete 12-Section Settings Interface
1. **My Profile** (avatar upload/remove, display name, `@username` uniqueness check, bio)
2. **Account Information** (email verification status, re-verify email, password change, JSON data export, account deletion)
3. **Privacy and Security** (2FA setup/disable, visibility controls for online status/photo/bio/invites/forwards, blocked users)
4. **Active Sessions** (view all devices/IPs/last active, terminate individual or all other sessions)
5. **Notifications and Sounds** (toggles + synthesized Web Audio chime tester)
6. **Data and Storage** (server upload usage breakdown, auto-download controls, data saver, cache limit)
7. **Chat Settings** (enter-to-send, font size, bubble radius, timestamps, compact mode, spellcheck, folders, backup export)
8. **Appearance and Themes** (Dark / Light / System Glass, 7 accent presets + custom picker, blur slider, 5 wallpapers, live preview)
9. **Language** (English, Русский, O'zbekcha, Español, Français, Deutsch)
10. **Devices** (paired E2EE device keys and SHA-256 fingerprints)
11. **Help and Support** (searchable FAQ, keyboard shortcuts, ticket/report submission)
12. **About NEXUS**

### Keyboard Shortcuts
- `Ctrl/Cmd + K` — Focus global search
- `Ctrl/Cmd + F` — Search inside current chat
- `Ctrl/Cmd + ,` — Open Settings
- `Alt + ↑ / ↓` — Switch between chats
- `↑` (empty composer) — Edit last sent message
- `Esc` — Close active modal/viewer

## Architecture

- **`server/`**: Node.js (ESM), Express, Socket.IO, `node:sqlite` (`DatabaseSync` with WAL mode & foreign keys), Zod validation, Multer uploads, Helmet, CORS, rate-limiting, Nodemailer (optional SMTP with dev-console code fallback).
- **`client/`**: React 19, Vite, TypeScript, Tailwind CSS v4, Lucide Icons, Socket.IO Client, WebCrypto E2EE engine.

## Requirements
- **Node.js 22.5+ / 24+ / 26+** (built-in `node:sqlite` is used so no native C++ compilation is required!)

## Setup & Running Locally

### 1. Install dependencies
```bash
npm run install:all
```

### 2. Configure environment (optional)
Copy `server/.env.example` to `server/.env` if you want to customize ports or connect SMTP for real email delivery:
```bash
cp server/.env.example server/.env
```
When `SMTP_HOST` / `SMTP_USER` are omitted in development mode, real 6-digit verification codes are still generated, hashed, stored in SQLite, logged to the server console, and surfaced as a dev preview banner for immediate testing.

### 3. Run in development
Start the server (port `4000`):
```bash
npm run dev:server
```
In a second terminal, start the Vite client (port `5173`, proxying `/api` and `/socket.io` to port `4000`):
```bash
npm run dev:client
```
Open **http://localhost:5173** and create two accounts (e.g., in two browser profiles or an incognito window) to experience live messaging, Secret E2EE chats, groups, channels, join requests, typing indicators, read receipts, and multi-device session revocation!

### 4. Production build
```bash
npm run build
npm start
```
The Express server automatically serves `client/dist` on `http://localhost:4000` (configure `NODE_ENV=production` and `CLIENT_ORIGIN` in `server/.env`).

## Security Notes
- Use HTTPS / WSS in production so WebCrypto (`crypto.subtle`) and `MediaRecorder` APIs remain available and traffic is transport-encrypted.
- E2EE message contents and encrypted attachments are unreadable by the server; backups/exports do not include plaintext E2EE content.
- Uploaded files are stored under UUID filenames outside executable paths and served only after membership authorization checks.
# nexus
