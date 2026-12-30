import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Mail,
  Lock,
  User as UserIcon,
  AtSign,
  ArrowRight,
  KeyRound,
  RefreshCw,
  CheckCircle2,
  Eye,
  EyeOff,
} from 'lucide-react';
import { api, setStoredToken } from '../api/client';
import type { SelfUser, UserSettings } from '../types';

interface AuthScreenProps {
  onAuthenticated: (payload: {
    token: string;
    sessionId: string;
    user: SelfUser;
    settings: UserSettings;
  }) => void;
}

type Mode = 'login' | 'register' | 'verify' | 'forgot' | 'reset';

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<Mode>('login');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [twoFactorPassword, setTwoFactorPassword] = useState('');
  const [requiresTwoFactor, setRequiresTwoFactor] = useState(false);
  const [twoFactorHint, setTwoFactorHint] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pendingAuth, setPendingAuth] = useState<any>(null);
  const [devPreviewCode, setDevPreviewCode] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier,
          password,
          twoFactorPassword: requiresTwoFactor ? twoFactorPassword : undefined,
        }),
      });
      setStoredToken(res.token);
      onAuthenticated(res);
    } catch (err: any) {
      if (err.data?.requiresTwoFactor) {
        setRequiresTwoFactor(true);
        setTwoFactorHint(err.data.twoFactorHint || '');
      }
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, username, displayName, password }),
      });
      setPendingAuth(res);
      setDevPreviewCode(res.verification?.devPreviewCode || null);
      setStatusMessage(
        res.verification?.delivered
          ? `Verification code sent to ${email}.`
          : `Development mode: SMTP not configured. Your 6-digit code was logged on the server.`
      );
      setMode('verify');
      setResendCooldown(20);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api('/api/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ email: email || pendingAuth?.pendingEmail, code, purpose: 'register' }),
      });
      setStoredToken(res.token);
      onAuthenticated(res);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async (purpose: 'register' | 'reset') => {
    if (resendCooldown > 0) return;
    setError(null);
    try {
      const targetEmail = email || pendingAuth?.pendingEmail;
      const res = await api('/api/auth/resend-code', {
        method: 'POST',
        body: JSON.stringify({ email: targetEmail, purpose }),
      });
      setDevPreviewCode(res.devPreviewCode || null);
      setStatusMessage(res.delivered ? `Code re-sent to ${targetEmail}.` : 'New code generated (see server console or preview below).');
      setResendCooldown(20);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api('/api/auth/resend-code', {
        method: 'POST',
        body: JSON.stringify({ email, purpose: 'reset' }),
      });
      setDevPreviewCode(res.devPreviewCode || null);
      setStatusMessage(res.delivered ? `Reset code sent to ${email}.` : 'Reset code generated (SMTP not configured).');
      setMode('reset');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, code, newPassword }),
      });
      setStatusMessage('Password updated successfully! Sign in with your new password.');
      setMode('login');
      setPassword('');
      setCode('');
      setDevPreviewCode(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full h-full wallpaper-aurora flex items-center justify-center p-4 overflow-y-auto relative">
      {/* Subtle floating glass orbs */}
      <div
        className="pointer-events-none fixed w-96 h-96 rounded-full blur-3xl opacity-25"
        style={{ background: 'var(--accent)', top: '-6%', left: '8%' }}
      />
      <div
        className="pointer-events-none fixed w-[26rem] h-[26rem] rounded-full blur-3xl opacity-20"
        style={{ background: '#6366f1', bottom: '-10%', right: '6%' }}
      />

      <div className="w-full max-w-[440px] glass-strong rounded-3xl p-7 sm:p-8 animate-modal relative z-10">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center mb-6">
          <div
            className="w-16 h-16 rounded-2xl flex items-center justify-center mb-3 shadow-2xl border border-white/25"
            style={{ background: 'linear-gradient(135deg, var(--accent), #6366f1)' }}
          >
            <svg width="34" height="34" viewBox="0 0 64 64" fill="none">
              <path
                d="M16 46V18l32 28V18"
                stroke="white"
                strokeWidth="7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            NEXUS
          </h1>
          <p className="text-xs mt-1 flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
            <ShieldCheck size={14} className="text-emerald-400" />
            Private Liquid Glass Messenger · Real WebCrypto E2EE
          </p>
        </div>

        {/* Mode Switcher */}
        {(mode === 'login' || mode === 'register') && (
          <div
            className="grid grid-cols-2 p-1 rounded-2xl mb-5 border"
            style={{ background: 'var(--input-bg)', borderColor: 'var(--glass-border)' }}
          >
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setRequiresTwoFactor(false);
              }}
              className={`py-2 text-sm font-medium rounded-xl transition cursor-pointer ${
                mode === 'login' ? 'text-white shadow' : ''
              }`}
              style={
                mode === 'login'
                  ? { background: 'linear-gradient(135deg, var(--accent), #6366f1)' }
                  : { color: 'var(--text-secondary)' }
              }
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-2 text-sm font-medium rounded-xl transition cursor-pointer ${
                mode === 'register' ? 'text-white shadow' : ''
              }`}
              style={
                mode === 'register'
                  ? { background: 'linear-gradient(135deg, var(--accent), #6366f1)' }
                  : { color: 'var(--text-secondary)' }
              }
            >
              Create Account
            </button>
          </div>
        )}

        {error && (
          <div className="mb-4 px-3.5 py-2.5 rounded-xl text-xs bg-rose-500/15 border border-rose-500/35 text-rose-300">
            {error}
          </div>
        )}

        {statusMessage && (
          <div className="mb-4 px-3.5 py-2.5 rounded-xl text-xs bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 flex items-start gap-2">
            <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
            <span>{statusMessage}</span>
          </div>
        )}

        {devPreviewCode && (mode === 'verify' || mode === 'reset') && (
          <div className="mb-4 px-3.5 py-2.5 rounded-xl text-xs bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-between">
            <span className="text-cyan-200">Dev verification code:</span>
            <button
              type="button"
              onClick={() => setCode(devPreviewCode)}
              className="font-mono font-bold text-sm tracking-widest text-white px-2.5 py-0.5 rounded-lg bg-cyan-500/30 hover:bg-cyan-500/40 cursor-pointer"
              title="Click to autofill"
            >
              {devPreviewCode}
            </button>
          </div>
        )}

        {/* LOGIN FORM */}
        {mode === 'login' && (
          <form onSubmit={handleLogin} className="space-y-3.5">
            <div>
              <label className="text-xs font-medium mb-1.5 block" style={{ color: 'var(--text-secondary)' }}>
                Email or @username
              </label>
              <div className="relative">
                <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="you@example.com or @username"
                  className="w-full glass-input rounded-xl pl-10 pr-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium mb-1.5 block" style={{ color: 'var(--text-secondary)' }}>
                Password
              </label>
              <div className="relative">
                <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full glass-input rounded-xl pl-10 pr-10 py-2.5 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 opacity-50 hover:opacity-100 cursor-pointer"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {requiresTwoFactor && (
              <div className="p-3 rounded-2xl border border-amber-400/35 bg-amber-500/10 space-y-2">
                <label className="text-xs font-medium flex items-center gap-1.5 text-amber-200">
                  <KeyRound size={14} /> Two-Step Verification Password
                </label>
                {twoFactorHint && (
                  <p className="text-[11px] text-amber-200/80">Hint: {twoFactorHint}</p>
                )}
                <input
                  type="password"
                  required
                  value={twoFactorPassword}
                  onChange={(e) => setTwoFactorPassword(e.target.value)}
                  placeholder="Enter cloud password"
                  className="w-full glass-input rounded-xl px-3.5 py-2 text-sm"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full accent-btn rounded-xl py-2.5 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer mt-2"
            >
              {loading ? 'Signing in...' : 'Sign In'} <ArrowRight size={16} />
            </button>

            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => {
                  setMode('forgot');
                  setError(null);
                  setStatusMessage(null);
                }}
                className="text-xs hover:underline cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                Forgot your password?
              </button>
            </div>
          </form>
        )}

        {/* REGISTER FORM */}
        {mode === 'register' && (
          <form onSubmit={handleRegister} className="space-y-3">
            <div>
              <label className="text-xs font-medium mb-1 block" style={{ color: 'var(--text-secondary)' }}>
                Display Name
              </label>
              <div className="relative">
                <UserIcon size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="w-full glass-input rounded-xl pl-10 pr-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium mb-1 block" style={{ color: 'var(--text-secondary)' }}>
                Unique Username
              </label>
              <div className="relative">
                <AtSign size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="text"
                  required
                  pattern="^[a-zA-Z0-9_]{3,32}$"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
                  placeholder="alex_mercer"
                  className="w-full glass-input rounded-xl pl-10 pr-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium mb-1 block" style={{ color: 'var(--text-secondary)' }}>
                Email Address
              </label>
              <div className="relative">
                <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex@example.com"
                  className="w-full glass-input rounded-xl pl-10 pr-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium mb-1 block" style={{ color: 'var(--text-secondary)' }}>
                Password (8+ characters)
              </label>
              <div className="relative">
                <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Strong password"
                  className="w-full glass-input rounded-xl pl-10 pr-10 py-2.5 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 opacity-50 hover:opacity-100 cursor-pointer"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full accent-btn rounded-xl py-2.5 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer mt-2"
            >
              {loading ? 'Creating account...' : 'Create NEXUS Account'} <ArrowRight size={16} />
            </button>
          </form>
        )}

        {/* VERIFY EMAIL FORM */}
        {mode === 'verify' && (
          <form onSubmit={handleVerify} className="space-y-4">
            <div className="text-center">
              <h2 className="text-lg font-semibold">Verify your email</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                Enter the 6-digit code for <strong>{email || pendingAuth?.pendingEmail}</strong>
              </p>
            </div>
            <input
              type="text"
              required
              maxLength={6}
              pattern="\d{6}"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              className="w-full glass-input rounded-2xl py-3.5 text-center text-2xl font-mono tracking-[0.5em]"
            />
            <button
              type="submit"
              disabled={loading || code.length !== 6}
              className="w-full accent-btn rounded-xl py-2.5 text-sm font-semibold cursor-pointer"
            >
              {loading ? 'Verifying...' : 'Verify & Open NEXUS'}
            </button>
            <div className="flex items-center justify-between text-xs pt-1" style={{ color: 'var(--text-secondary)' }}>
              <button
                type="button"
                disabled={resendCooldown > 0}
                onClick={() => handleResend('register')}
                className="flex items-center gap-1 hover:underline cursor-pointer disabled:opacity-60 disabled:no-underline"
              >
                <RefreshCw size={13} /> {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
              </button>
            </div>
          </form>
        )}

        {/* FORGOT PASSWORD */}
        {mode === 'forgot' && (
          <form onSubmit={handleForgot} className="space-y-4">
            <div className="text-center">
              <h2 className="text-lg font-semibold">Reset Password</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                We'll generate a 6-digit reset code for your account email.
              </p>
            </div>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full glass-input rounded-xl px-4 py-2.5 text-sm"
            />
            <button type="submit" disabled={loading} className="w-full accent-btn rounded-xl py-2.5 text-sm font-semibold cursor-pointer">
              {loading ? 'Sending...' : 'Send Reset Code'}
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className="w-full text-xs py-1 hover:underline cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              Back to Sign In
            </button>
          </form>
        )}

        {/* RESET PASSWORD */}
        {mode === 'reset' && (
          <form onSubmit={handleResetPassword} className="space-y-3.5">
            <h2 className="text-lg font-semibold text-center">Set New Password</h2>
            <input
              type="text"
              required
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="6-digit code"
              className="w-full glass-input rounded-xl px-4 py-2.5 text-center font-mono tracking-widest text-lg"
            />
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (8+ chars)"
              className="w-full glass-input rounded-xl px-4 py-2.5 text-sm"
            />
            <button type="submit" disabled={loading} className="w-full accent-btn rounded-xl py-2.5 text-sm font-semibold cursor-pointer">
              {loading ? 'Updating...' : 'Reset Password'}
            </button>
            <button
              type="button"
              onClick={() => handleResend('reset')}
              className="w-full text-xs py-1 hover:underline cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              Resend reset code
            </button>
          </form>
        )}

        <p className="text-[11px] text-center mt-6 opacity-60">
          Zero ads · Zero crypto or tokens · Standard WebCrypto E2EE
        </p>
      </div>
    </div>
  );
};
