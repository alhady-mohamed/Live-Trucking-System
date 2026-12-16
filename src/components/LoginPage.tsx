import React, { useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  Package,
  ShieldCheck,
} from 'lucide-react';
import type {
  LocaleCode,
  PublicSystemUser,
  RolePreset,
  SystemSettings,
} from '../types/logistics.ts';
import { apiRequest } from '../lib/api.ts';
import { tr, translate } from '../lib/i18n.ts';
import { useFirebase } from '../context/FirebaseProvider.tsx';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { BrandLogo } from './BrandLogo.tsx';
import { LiquidGlassUtilityGroup } from './LiquidGlassUtilityGroup.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface AuthPayload {
  token: string;
  user: PublicSystemUser;
  role: RolePreset;
  roles: RolePreset[];
  settings: SystemSettings;
}

interface LoginPageProps {
  bootstrapped: boolean;
  envPasscodeActive: boolean;
  locale: LocaleCode;
  onChangeLocale: (loc: LocaleCode) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  onAuthenticated: (payload: AuthPayload) => void;
  onOpenPublicTracking: (code?: string) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  bootstrapped,
  envPasscodeActive,
  locale,
  onChangeLocale,
  darkMode,
  onToggleDark,
  onAuthenticated,
  onOpenPublicTracking,
}) => {
  const { signInWithGoogle } = useFirebase();
  const isOnline = useOnlineStatus();

  const [tab, setTab] = useState<'password' | 'passkey'>('password');
  const [setupMode, setSetupMode] = useState<boolean>(false);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('Abdirahman Farah');
  const [email, setEmail] = useState('admin@sahanxamuul.so');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isOnline) {
      setError(tr(locale, 'You are currently offline. Connect to the internet to sign in.'));
      return;
    }
    if (password.length < 8) {
      setError(tr(locale, 'Administrator password must be at least 8 characters.'));
      return;
    }
    if (password !== confirmPassword) {
      setError(tr(locale, 'Passwords do not match.'));
      return;
    }
    setBusy(true);
    try {
      const data = await apiRequest<AuthPayload>('/api/auth/bootstrap-admin', {
        method: 'POST',
        body: JSON.stringify({
          username: identifier.trim() || 'admin',
          email,
          fullName,
          password,
        }),
      });
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr(locale, 'Unable to initialize Super Admin.'));
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isOnline) {
      setError(tr(locale, 'You are currently offline. Connect to the internet to sign in.'));
      return;
    }
    setBusy(true);
    try {
      const data = await apiRequest<AuthPayload>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr(locale, 'Authentication failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handlePasskeyLogin = async () => {
    setError(null);
    if (!isOnline) {
      setError(tr(locale, 'You are currently offline. Connect to the internet to sign in.'));
      return;
    }
    setBusy(true);
    try {
      const { options, challengeKey } = await apiRequest<{
        options: Parameters<typeof startAuthentication>[0]['optionsJSON'];
        challengeKey: string;
      }>('/api/auth/passkey/login-options', {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim() || undefined }),
      });
      const assertion = await startAuthentication({ optionsJSON: options });
      const data = await apiRequest<AuthPayload>('/api/auth/passkey/login-verify', {
        method: 'POST',
        body: JSON.stringify({ challengeKey, response: assertion }),
      });
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr(locale, 'Passkey authentication cancelled or failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    if (!isOnline) {
      setError(tr(locale, 'You are currently offline. Connect to the internet to sign in.'));
      return;
    }
    setBusy(true);
    try {
      const fbUser = await signInWithGoogle(locale);
      const idToken = await fbUser.getIdToken();
      const data = await apiRequest<AuthPayload>('/api/auth/firebase-session', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr(locale, 'Google sign-in cancelled or failed.'));
    } finally {
      setBusy(false);
    }
  };

  const showBootstrapForm = !bootstrapped && setupMode;

  return (
    <div className="relative min-h-screen flex flex-col overflow-x-clip bg-gradient-to-br from-[#E6EEF6] via-[#EDF2F7] to-[#DCE6F2] dark:from-[#060D1A] dark:via-[#0A1426] dark:to-[#071020] text-slate-900 dark:text-slate-100">
      {/* Ambient Atmospheric Refraction Orbs (No Neon/Slop) */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -top-32 start-[-8%] h-[420px] w-[420px] rounded-full bg-sky-300/35 dark:bg-sky-500/12 blur-[110px]" />
        <div className="absolute top-[28%] end-[-6%] h-[380px] w-[380px] rounded-full bg-[#0F4C81]/18 dark:bg-[#0F4C81]/24 blur-[120px]" />
        <div className="absolute -bottom-36 start-[28%] h-[360px] w-[480px] rounded-full bg-slate-300/45 dark:bg-sky-400/8 blur-[120px]" />
      </div>

      {/* Top Liquid Glass Navigation Header */}
      <header className="relative z-40 h-16 w-full border-b border-white/75 dark:border-white/[0.10] bg-white/55 dark:bg-[#0D1526]/60 bg-gradient-to-b from-white/75 to-white/45 dark:from-white/[0.07] dark:to-transparent backdrop-blur-2xl backdrop-saturate-[1.8] shadow-[0_4px_20px_-6px_rgba(15,23,42,0.08),inset_0_-1px_0_rgba(255,255,255,0.7)] dark:shadow-[0_8px_24px_-6px_rgba(0,0,0,0.45)] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 shrink-0">
        <div className="shrink-0">
          <div className="md:hidden">
            <BrandLogo variant="icon" size="md" />
          </div>
          <div className="hidden md:block">
            <BrandLogo
              variant="horizontal"
              size="md"
              subtitle={tr(locale, 'Horn of Africa Freight')}
            />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <LiquidGlassUtilityGroup
            locale={locale}
            darkMode={darkMode}
            onChangeLocale={onChangeLocale}
            onToggleDark={onToggleDark}
          />

          <PWAInstallButton
            variant="glass"
            label={translate(locale, 'install_app')}
          />

          <button
            type="button"
            onClick={() => onOpenPublicTracking('SOM-2026-4810')}
            className="h-9 inline-flex items-center gap-1.5 rounded-full border border-white/80 dark:border-white/[0.16] bg-white/60 dark:bg-white/[0.07] bg-gradient-to-b from-white/80 to-white/45 dark:from-white/[0.11] dark:to-white/[0.03] backdrop-blur-xl backdrop-saturate-[1.8] px-3.5 text-xs font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shadow-[0_4px_14px_-4px_rgba(15,23,42,0.08),inset_0_1px_0_rgba(255,255,255,0.92)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-white/85 dark:hover:bg-white/[0.12] active:scale-[0.98] transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Package className="h-3.5 w-3.5 shrink-0" />
            <span>{tr(locale, 'Track Load')}</span>
          </button>
        </div>
      </header>

      {/* Centered Split Liquid Glass Authentication Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="relative w-full max-w-[960px] grid md:grid-cols-2 items-stretch rounded-3xl overflow-hidden border border-white/85 dark:border-white/[0.16] bg-white/45 dark:bg-slate-900/45 bg-gradient-to-br from-white/75 via-white/45 to-slate-100/45 dark:from-white/[0.09] dark:via-white/[0.03] dark:to-slate-950/65 backdrop-blur-2xl backdrop-saturate-[1.9] ring-1 ring-slate-900/[0.06] dark:ring-white/[0.07] shadow-[0_32px_80px_-18px_rgba(15,35,66,0.24),0_8px_24px_-6px_rgba(15,35,66,0.08),inset_0_1.5px_0_rgba(255,255,255,0.95),inset_0_-1px_0_rgba(255,255,255,0.35)] dark:shadow-[0_36px_84px_-16px_rgba(0,0,0,0.78),inset_0_1px_0_rgba(255,255,255,0.22)]">
          {/* Top Liquid Glass Specular Rim */}
          <div
            className="pointer-events-none absolute inset-x-10 top-0 z-20 h-px bg-gradient-to-r from-transparent via-white to-transparent dark:via-white/50"
            aria-hidden="true"
          />

          {/* Left Panel — Frosted Liquid Glass Auth Surface */}
          <div className="relative bg-gradient-to-br from-white/55 via-[#DCE6F2]/40 to-[#CBD9EA]/35 dark:from-slate-900/60 dark:via-slate-900/45 dark:to-slate-950/75 md:border-e border-white/65 dark:border-white/[0.08] px-6 py-6 sm:px-8 sm:py-7 flex flex-col justify-center">
            {showBootstrapForm ? (
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] mb-1">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>{tr(locale, 'First-Run Workspace Setup')}</span>
                </div>
                <h1 className="font-display text-xl sm:text-[23px] font-bold tracking-tight text-slate-950 dark:text-white leading-tight">
                  {translate(locale, 'welcome_back')}
                </h1>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {tr(locale, 'Create your local Super Admin account or sign in instantly with Google (Firebase Auth).')}
                </p>

                <form onSubmit={handleBootstrap} className="mt-3.5 space-y-2.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        {tr(locale, 'Full Name')}
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full h-9 rounded-xl bg-white/70 dark:bg-white/[0.06] border border-white/90 dark:border-white/[0.14] backdrop-blur-md px-3 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 shadow-[inset_0_1px_1px_rgba(15,23,42,0.04)] focus:bg-white/95 dark:focus:bg-slate-900/90 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-none transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        {tr(locale, 'Username')}
                      </label>
                      <input
                        type="text"
                        required
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="admin"
                        className="w-full h-9 rounded-xl bg-white/70 dark:bg-white/[0.06] border border-white/90 dark:border-white/[0.14] backdrop-blur-md px-3 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 shadow-[inset_0_1px_1px_rgba(15,23,42,0.04)] focus:bg-white/95 dark:focus:bg-slate-900/90 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-none transition-all"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      {tr(locale, 'Work Email')}
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      dir="ltr"
                      className="w-full h-9 rounded-xl bg-white/70 dark:bg-white/[0.06] border border-white/90 dark:border-white/[0.14] backdrop-blur-md px-3 text-xs text-slate-900 dark:text-white shadow-[inset_0_1px_1px_rgba(15,23,42,0.04)] focus:bg-white/95 dark:focus:bg-slate-900/90 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-none transition-all"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        {tr(locale, 'Password')}
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={tr(locale, 'Min 8 chars')}
                        className="w-full h-9 rounded-xl bg-white/70 dark:bg-white/[0.06] border border-white/90 dark:border-white/[0.14] backdrop-blur-md px-3 text-xs text-slate-900 dark:text-white shadow-[inset_0_1px_1px_rgba(15,23,42,0.04)] focus:bg-white/95 dark:focus:bg-slate-900/90 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-none transition-all"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        {tr(locale, 'Confirm')}
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={tr(locale, 'Repeat')}
                        className="w-full h-9 rounded-xl bg-white/70 dark:bg-white/[0.06] border border-white/90 dark:border-white/[0.14] backdrop-blur-md px-3 text-xs text-slate-900 dark:text-white shadow-[inset_0_1px_1px_rgba(15,23,42,0.04)] focus:bg-white/95 dark:focus:bg-slate-900/90 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-none transition-all"
                      />
                    </div>
                  </div>

                  {error && (
                    <p className="rounded-xl bg-rose-500/12 dark:bg-rose-950/60 backdrop-blur-md border border-rose-300/70 dark:border-rose-800/70 px-3 py-2 text-xs text-rose-800 dark:text-rose-200">
                      {error}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] border border-white/25 px-4 text-xs font-semibold text-white shadow-[0_10px_24px_-6px_var(--brand-primary),inset_0_1px_0_rgba(255,255,255,0.38)] active:scale-[0.985] disabled:opacity-60 transition-all duration-150 cursor-pointer"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>{busy ? tr(locale, 'Initializing...') : tr(locale, 'Create Admin & Sign In')}</span>
                    <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                  </button>
                </form>

                <div className="mt-3 pt-3 border-t border-slate-900/10 dark:border-white/[0.10] space-y-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleGoogleSignIn()}
                    className="w-full h-9.5 inline-flex items-center justify-center gap-2 rounded-xl border border-white/85 dark:border-white/[0.16] bg-white/70 dark:bg-white/[0.08] bg-gradient-to-b from-white/85 to-white/55 dark:from-white/[0.12] dark:to-white/[0.04] backdrop-blur-md px-4 text-xs font-semibold text-slate-800 dark:text-slate-100 shadow-[0_4px_14px_-4px_rgba(15,23,42,0.08),inset_0_1px_0_rgba(255,255,255,0.92)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-white/95 dark:hover:bg-white/[0.14] active:scale-[0.985] transition-all duration-150 cursor-pointer"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.29A7.18 7.18 0 0 1 4.9 12c0-.79.14-1.56.38-2.29v-3.1H1.28a12 12 0 0 0 0 10.78l4-3.1Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1c.95-2.84 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                    <span>{tr(locale, 'Continue with Google (Firebase)')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSetupMode(false)}
                    className="w-full text-center text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer"
                  >
                    {tr(locale, 'Already have credentials? Switch to Sign In')}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <h1 className="font-display text-xl sm:text-[23px] font-bold tracking-tight text-slate-950 dark:text-white leading-tight">
                  {translate(locale, 'welcome_back')}
                </h1>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {tr(locale, 'Sign in with your username or work email to manage shipments and live fleet tracking.')}
                </p>

                {envPasscodeActive && (
                  <p className="mt-2.5 text-[11px] text-slate-700 dark:text-slate-200 rounded-xl border border-white/75 dark:border-white/[0.12] bg-white/55 dark:bg-white/[0.06] backdrop-blur-md px-3 py-1.5">
                    {tr(locale, 'Environment passcode override (ADMIN_PASSCODE) is active.')}
                  </p>
                )}

                {/* Frosted Liquid Glass Segmented Password / Passkey Control */}
                <div className="mt-4 grid grid-cols-2 gap-1 rounded-2xl border border-white/70 dark:border-white/[0.12] bg-slate-900/[0.06] dark:bg-white/[0.05] backdrop-blur-md p-1 shadow-[inset_0_1px_2px_rgba(15,23,42,0.08)]">
                  <button
                    type="button"
                    onClick={() => {
                      setTab('password');
                      setError(null);
                    }}
                    className={`h-8.5 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-all duration-150 cursor-pointer ${
                      tab === 'password'
                        ? 'bg-white/90 dark:bg-white/[0.15] border border-white dark:border-white/[0.24] text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shadow-[0_4px_12px_-3px_rgba(15,76,129,0.18),inset_0_1px_0_rgba(255,255,255,0.95)] dark:shadow-[0_4px_14px_-3px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.24)]'
                        : 'border border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>{translate(locale, 'password_tab')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('passkey');
                      setError(null);
                    }}
                    className={`h-8.5 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-all duration-150 cursor-pointer ${
                      tab === 'passkey'
                        ? 'bg-white/90 dark:bg-white/[0.15] border border-white dark:border-white/[0.24] text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shadow-[0_4px_12px_-3px_rgba(15,76,129,0.18),inset_0_1px_0_rgba(255,255,255,0.95)] dark:shadow-[0_4px_14px_-3px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.24)]'
                        : 'border border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Fingerprint className="h-3.5 w-3.5" />
                    <span>{translate(locale, 'passkey_tab')}</span>
                  </button>
                </div>

                {tab === 'password' ? (
                  <form onSubmit={handlePasswordLogin} className="mt-3.5 space-y-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        {tr(locale, 'Username or email')}
                      </label>
                      <input
                        type="text"
                        required
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder={tr(locale, 'Enter your username or email')}
                        className="w-full h-9.5 rounded-xl bg-white/70 dark:bg-white/[0.06] border border-white/90 dark:border-white/[0.14] backdrop-blur-md px-3 text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 shadow-[inset_0_1px_1px_rgba(15,23,42,0.04)] focus:bg-white/95 dark:focus:bg-slate-900/90 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-none transition-all"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        {tr(locale, 'Password')}
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full h-9.5 rounded-xl bg-white/70 dark:bg-white/[0.06] border border-white/90 dark:border-white/[0.14] backdrop-blur-md ps-3 pe-10 text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 shadow-[inset_0_1px_1px_rgba(15,23,42,0.04)] focus:bg-white/95 dark:focus:bg-slate-900/90 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-none transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? tr(locale, 'Hide password') : tr(locale, 'Show password')}
                          className="absolute end-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    {error && (
                      <p className="rounded-xl bg-rose-500/12 dark:bg-rose-950/60 backdrop-blur-md border border-rose-300/70 dark:border-rose-800/70 px-3 py-2 text-xs text-rose-800 dark:text-rose-200">
                        {error}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] border border-white/25 px-4 text-[13px] font-semibold text-white shadow-[0_10px_24px_-6px_var(--brand-primary),inset_0_1px_0_rgba(255,255,255,0.38)] active:scale-[0.985] disabled:opacity-60 transition-all duration-150 cursor-pointer"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>{busy ? tr(locale, 'Verifying...') : translate(locale, 'sign_in')}</span>
                      <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                    </button>
                  </form>
                ) : (
                  <div className="mt-3.5 space-y-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                        {tr(locale, 'Username or email (optional)')}
                      </label>
                      <input
                        type="text"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder={tr(locale, 'Enter your username or email')}
                        className="w-full h-9.5 rounded-xl bg-white/70 dark:bg-white/[0.06] border border-white/90 dark:border-white/[0.14] backdrop-blur-md px-3 text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 shadow-[inset_0_1px_1px_rgba(15,23,42,0.04)] focus:bg-white/95 dark:focus:bg-slate-900/90 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-none transition-all"
                      />
                    </div>

                    {error && (
                      <p className="rounded-xl bg-rose-500/12 dark:bg-rose-950/60 backdrop-blur-md border border-rose-300/70 dark:border-rose-800/70 px-3 py-2 text-xs text-rose-800 dark:text-rose-200">
                        {error}
                      </p>
                    )}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePasskeyLogin()}
                      className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] border border-white/25 px-4 text-[13px] font-semibold text-white shadow-[0_10px_24px_-6px_var(--brand-primary),inset_0_1px_0_rgba(255,255,255,0.38)] active:scale-[0.985] disabled:opacity-60 transition-all duration-150 cursor-pointer"
                    >
                      <Fingerprint className="h-3.5 w-3.5" />
                      <span>
                        {busy ? tr(locale, 'Waiting for Authenticator...') : tr(locale, 'Authenticate with Passkey')}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                    </button>
                  </div>
                )}

                {/* Firebase Google Sign-In Option */}
                <div className="mt-3.5 pt-3.5 border-t border-slate-900/10 dark:border-white/[0.10] space-y-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleGoogleSignIn()}
                    className="w-full h-9.5 inline-flex items-center justify-center gap-2 rounded-xl border border-white/85 dark:border-white/[0.16] bg-white/70 dark:bg-white/[0.08] bg-gradient-to-b from-white/85 to-white/55 dark:from-white/[0.12] dark:to-white/[0.04] backdrop-blur-md px-4 text-xs font-semibold text-slate-800 dark:text-slate-100 shadow-[0_4px_14px_-4px_rgba(15,23,42,0.08),inset_0_1px_0_rgba(255,255,255,0.92)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-white/95 dark:hover:bg-white/[0.14] active:scale-[0.985] transition-all duration-150 cursor-pointer"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.29A7.18 7.18 0 0 1 4.9 12c0-.79.14-1.56.38-2.29v-3.1H1.28a12 12 0 0 0 0 10.78l4-3.1Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1c.95-2.84 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                    <span>{tr(locale, 'Continue with Google (Firebase)')}</span>
                  </button>

                  {!bootstrapped && (
                    <button
                      type="button"
                      onClick={() => setSetupMode(true)}
                      className="w-full text-center text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors cursor-pointer"
                    >
                      {tr(locale, 'First time here? Create Super Admin account')}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right Panel — Illuminated Night Container Port & Liquid Glass Overlay Card */}
          <div className="relative min-h-[220px] md:min-h-[410px] md:h-full bg-[#08223D] flex flex-col justify-end overflow-hidden">
            <img
              src="/src/assets/images/sahan_port_night_1797197500145.jpg"
              alt={tr(locale, 'Illuminated maritime container port and freight highway interchange at night')}
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-[#08223D]/25 to-[#08223D]/30" />

            <div className="relative z-10 p-5 sm:p-6">
              <div className="relative rounded-2xl border border-white/30 bg-slate-950/40 bg-gradient-to-br from-white/[0.16] via-white/[0.06] to-slate-950/35 backdrop-blur-xl backdrop-saturate-[1.7] p-4 shadow-[0_18px_44px_-10px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.42)] overflow-hidden">
                <div
                  className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/75 to-transparent"
                  aria-hidden="true"
                />
                <p className="text-[11px] font-semibold text-sky-300 tracking-wide">
                  {tr(locale, 'Fleet & Cargo Network')}
                </p>
                <h2 className="mt-0.5 font-display text-base sm:text-[17px] font-bold text-white leading-snug">
                  {tr(locale, 'Keep every shipment moving.')}
                </h2>
                <p className="mt-1 text-[11.5px] leading-relaxed text-slate-100/90">
                  {tr(locale, 'Manage daily dispatches, follow live GPS truck routes, and verify deliveries across all regional hubs.')}
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
