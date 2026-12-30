import nodemailer from 'nodemailer';
import { config } from '../config.js';

let transporter = null;

function getTransporter() {
  if (!config.smtp.host || !config.smtp.user) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: {
        user: config.smtp.user,
        pass: config.smtp.pass,
      },
    });
  }
  return transporter;
}

export async function sendVerificationEmail({ to, code, purpose }) {
  const subjects = {
    register: 'NEXUS — Verify your email address',
    login: 'NEXUS — Your login verification code',
    reset: 'NEXUS — Password reset code',
    delete: 'NEXUS — Account deletion confirmation code',
    verify: 'NEXUS — Email verification code',
  };
  const subject = subjects[purpose] || 'NEXUS — Verification code';
  const text = `Your NEXUS verification code is: ${code}\n\nThis code expires in 10 minutes. If you did not request it, ignore this email.`;
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 0 auto; padding: 28px; background: #0a1020; color: #e6eefc; border-radius: 18px; border: 1px solid rgba(255,255,255,0.1);">
      <h2 style="margin: 0 0 12px; color: #22d3ee;">NEXUS</h2>
      <p style="margin: 0 0 18px; color: #a7b6d6;">Use this 6-digit verification code to continue (${purpose}):</p>
      <div style="font-size: 32px; letter-spacing: 8px; font-weight: 700; text-align: center; padding: 16px; background: rgba(34,211,238,0.08); border: 1px solid rgba(34,211,238,0.3); border-radius: 12px; color: #ffffff;">${code}</div>
      <p style="margin: 18px 0 0; font-size: 12px; color: #7e90b3;">Expires in 10 minutes. Never share this code with anyone.</p>
    </div>
  `;

  const tx = getTransporter();
  if (tx) {
    try {
      await tx.sendMail({
        from: config.smtp.from,
        to,
        subject,
        text,
        html,
      });
      return { delivered: true, mode: 'smtp' };
    } catch (err) {
      console.error('[NEXUS Mailer] SMTP delivery failed:', err.message);
    }
  }

  console.log(`\n[NEXUS Verification Code] to=${to} purpose=${purpose} code=${code}\n`);
  return {
    delivered: false,
    mode: 'dev-console',
    devPreviewCode: config.isDev ? code : undefined,
  };
}
