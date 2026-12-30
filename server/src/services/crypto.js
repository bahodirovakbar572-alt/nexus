import crypto from 'node:crypto';

export function newId(prefix = '') {
  const id = crypto.randomUUID();
  return prefix ? `${prefix}_${id}` : id;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const expected = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function generateSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function generateVerificationCode() {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateInviteCode() {
  return crypto.randomBytes(9).toString('base64url');
}

export function nowIso() {
  return new Date().toISOString();
}

export function addMinutesIso(minutes) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

export function addSecondsIso(seconds) {
  return new Date(Date.now() + seconds * 1000).toISOString();
}

export function parseUserAgent(ua = '') {
  const s = ua || '';
  let browser = 'Web Browser';
  if (/Edg\//i.test(s)) browser = 'Microsoft Edge';
  else if (/OPR\//i.test(s) || /Opera/i.test(s)) browser = 'Opera';
  else if (/Chrome\//i.test(s)) browser = 'Chrome';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s) && !/Chrome/i.test(s)) browser = 'Safari';

  let os = 'Unknown OS';
  if (/Windows NT/i.test(s)) os = 'Windows';
  else if (/Mac OS X/i.test(s)) os = 'macOS';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  let deviceType = 'desktop';
  if (/iPad|Tablet/i.test(s)) deviceType = 'tablet';
  else if (/Mobile|Android|iPhone|iPod/i.test(s)) deviceType = 'mobile';

  return {
    browser,
    os,
    deviceType,
    deviceName: `${browser} on ${os}`,
  };
}
