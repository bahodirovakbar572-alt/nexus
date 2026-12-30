import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../server/src/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const requireFromServer = createRequire(path.resolve(__dirname, '../server/package.json'));
const nodemailer = requireFromServer('nodemailer');

if (!config.smtp.host || !config.smtp.user || !config.smtp.pass) {
  console.error("SMTP sozlanmagan: server/.env da SMTP_HOST, SMTP_USER va SMTP_PASS ni to'ldiring.");
  process.exit(1);
}

const transporter = nodemailer.createTransport({
  host: config.smtp.host,
  port: config.smtp.port,
  secure: config.smtp.secure,
  auth: {
    user: config.smtp.user,
    pass: config.smtp.pass,
  },
});

console.log(`SMTP tekshirilmoqda: ${config.smtp.host}:${config.smtp.port} (secure=${config.smtp.secure}, user=${config.smtp.user})...`);

try {
  await transporter.verify();
  console.log('OK: SMTP ulanishi muvaffaqiyatli tasdiqlandi!');
} catch (err) {
  console.error('XATO: SMTP ulanmadi:', err.message);
  process.exit(1);
}
