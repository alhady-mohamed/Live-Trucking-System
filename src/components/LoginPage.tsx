import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Package,
  ShieldCheck,
  User,
} from 'lucide-react';
import type { LocaleCode } from '../types/logistics.ts';
import {
  registerAccountWithCredentials,
  signInWithCredentials,
} from '../firebase.ts';
import {
  getWorkspaceDb,
  saveWorkspaceSections,
  syncUserRecordToFirestore,
} from '../lib/firestoreWorkspace.ts';
import { tr, translate } from '../lib/i18n.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { BrandLogo } from './BrandLogo.tsx';
import { LiquidGlassUtilityGroup } from './LiquidGlassUtilityGroup.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface LoginPageProps {
  locale: LocaleCode;
  onChangeLocale: (loc: LocaleCode) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  onOpenPublicTracking: (code?: string) => void;
  externalError?: string | null;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  locale,
  onChangeLocale,
  darkMode,
  onToggleDark,
  onOpenPublicTracking,
  externalError,
}) => {
  const isOnline = useOnlineStatus();
  const [setupMode, setSetupMode] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isOnline) {
      setError(tr(locale, 'You are currently offline. Connect to the internet to sign in.'));
      return;
    }
    const cleanId = identifier.trim();
    if (!cleanId || !password) {
      setError(tr(locale, 'Please enter your username/email and password.'));
      return;
    }
    setBusy(true);
    try {
      // Check locally cached user directory to map username -> stored email (never stores password)
      const dbState = getWorkspaceDb();
      const lower = cleanId.toLowerCase();
      const matched = dbState.users.find(
        (u) => u.username.toLowerCase() === lower || u.email.toLowerCase() === lower
      );
      if (matched && (matched.status === 'Locked' || matched.status === 'Disabled')) {
        throw new Error(tr(locale, 'This account is {0}. Contact your administrator.', matched.status));
      }
      await signInWithCredentials(cleanId, password, matched?.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr(locale, 'Authentication failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isOnline) {
      setError(tr(locale, 'You are currently offline. Connect to the internet to create an account.'));
      return;
    }
    if (password.length < 6) {
      setError(tr(locale, 'Password must be at least 6 characters.'));
      return;
    }
    if (password !== confirmPassword) {
      setError(tr(locale, 'Passwords do not match.'));
      return;
    }
    const username = identifier.trim().toLowerCase() || 'admin';
    const userEmail = email.trim().toLowerCase() || `${username}@sahanxamuul.app`;
    const displayName = fullName.trim() || username;

    setBusy(true);
    try {
      const fbUser = await registerAccountWithCredentials({
        fullName: displayName,
        username,
        email: userEmail,
        password,
      });

      // Upsert public profile (NO password) in workspace users directory & Firestore /users/{uid}
      const dbState = getWorkspaceDb();
      const nowIso = new Date().toISOString();
      const existing = dbState.users.find(
        (u) => u.username.toLowerCase() === username || u.email.toLowerCase() === userEmail
      );
      let profile = existing;
      if (existing) {
        existing.id = fbUser.uid;
        existing.fullName = displayName;
        existing.email = userEmail;
        existing.status = 'Active';
        existing.updatedAt = nowIso;
      } else {
        const superRole =
          dbState.roles.find((r) => r.id === 'role-super-admin') || dbState.roles[0];
        profile = {
          id: fbUser.uid,
          username,
          email: userEmail,
          fullName: displayName,
          phone: '',
          roleId: superRole.id,
          roleName: superRole.name,
          status: 'Active',
          passwordHash: '',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        dbState.users.unshift(profile);
      }
      saveWorkspaceSections(dbState, ['users']);
      if (profile) {
        syncUserRecordToFirestore(profile, { isCreate: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : tr(locale, 'Unable to create account.'));
    } finally {
      setBusy(false);
    }
  };

  const displayError = error || externalError;

  return (
    <div className="relative min-h-screen flex flex-col overflow-x-clip bg-gradient-to-br from-[#E6EEF6] via-[#EDF2F7] to-[#DCE6F2] dark:from-[#060D1A] dark:via-[#0A1426] dark:to-[#071020] text-slate-900 dark:text-slate-100">
      {/* Ambient Atmospheric Refraction Orbs */}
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
        <div className="relative w-full max-w-[960px] grid md:grid-cols-2 items-stretch gap-2 md:gap-3 rounded-[28px] p-2.5 sm:p-3.5 border border-white/90 dark:border-white/[0.14] bg-white/85 dark:bg-[#0D1526]/85 backdrop-blur-2xl backdrop-saturate-[1.8] ring-1 ring-slate-900/[0.06] dark:ring-white/[0.07] shadow-[0_32px_80px_-18px_rgba(15,35,66,0.22),0_8px_24px_-6px_rgba(15,35,66,0.08),inset_0_1.5px_0_rgba(255,255,255,0.95)] dark:shadow-[0_36px_84px_-16px_rgba(0,0,0,0.78),inset_0_1px_0_rgba(255,255,255,0.18)]">
          <div
            className="pointer-events-none absolute inset-x-10 top-0 z-20 h-px bg-gradient-to-r from-transparent via-white to-transparent dark:via-white/40"
            aria-hidden="true"
          />

          {/* Left Panel — Username/Email & Password */}
          <div className="relative px-5 py-7 sm:px-9 sm:py-10 flex flex-col justify-center">
            {setupMode ? (
              <div className="w-full max-w-[384px] mx-auto">
                <div className="text-center">
                  <div className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] mb-2">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span>{tr(locale, 'Create Account')}</span>
                  </div>
                  <h1 className="font-display text-2xl sm:text-[26px] font-bold tracking-tight text-slate-950 dark:text-white leading-tight text-balance">
                    {tr(locale, 'Create Admin Account')}
                  </h1>
                  <p className="mt-2 text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {tr(locale, 'Set up your username, email, and password to sign in.')}
                  </p>
                </div>

                <form onSubmit={handleRegister} className="mt-6 space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="setup-fullname" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                        {tr(locale, 'Full Name')}
                      </label>
                      <input
                        id="setup-fullname"
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Abdirahman Farah"
                        className="w-full h-11 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/[0.12] px-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-4 focus:ring-[var(--brand-primary)]/12 focus:outline-none transition-all duration-150"
                      />
                    </div>
                    <div>
                      <label htmlFor="setup-username" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                        {tr(locale, 'Username')}
                      </label>
                      <input
                        id="setup-username"
                        type="text"
                        required
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="admin"
                        className="w-full h-11 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/[0.12] px-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-4 focus:ring-[var(--brand-primary)]/12 focus:outline-none transition-all duration-150"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="setup-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      {tr(locale, 'Email')}
                    </label>
                    <input
                      id="setup-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@sahanxamuul.so"
                      dir="ltr"
                      className="w-full h-11 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/[0.12] px-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-4 focus:ring-[var(--brand-primary)]/12 focus:outline-none transition-all duration-150"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="setup-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                        {tr(locale, 'Password')}
                      </label>
                      <input
                        id="setup-password"
                        type="password"
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={tr(locale, 'Min 6 chars')}
                        className="w-full h-11 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/[0.12] px-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-4 focus:ring-[var(--brand-primary)]/12 focus:outline-none transition-all duration-150"
                      />
                    </div>
                    <div>
                      <label htmlFor="setup-confirm" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                        {tr(locale, 'Confirm')}
                      </label>
                      <input
                        id="setup-confirm"
                        type="password"
                        required
                        minLength={6}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={tr(locale, 'Repeat')}
                        className="w-full h-11 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/[0.12] px-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-4 focus:ring-[var(--brand-primary)]/12 focus:outline-none transition-all duration-150"
                      />
                    </div>
                  </div>

                  {displayError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200/90 dark:border-rose-800/70 px-3.5 py-2.5 text-xs font-medium text-rose-800 dark:text-rose-200"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                      <span>{displayError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="mt-1 w-full h-11 group inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] border border-white/20 px-5 text-sm font-semibold text-white shadow-[0_12px_24px_-8px_rgba(15,76,129,0.52),inset_0_1px_0_rgba(255,255,255,0.28)] active:scale-[0.985] disabled:opacity-60 disabled:cursor-not-allowed transition-all duration-150 cursor-pointer"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4 opacity-90" />}
                    <span>{busy ? tr(locale, 'Creating...') : tr(locale, 'Create Account & Sign In')}</span>
                    {!busy && <ArrowRight className="h-4 w-4 rtl:rotate-180 group-hover:translate-x-0.5 transition-transform duration-150" />}
                  </button>
                </form>

                <div className="mt-5 pt-4 border-t border-slate-200/80 dark:border-white/[0.10]">
                  <button
                    type="button"
                    onClick={() => {
                      setSetupMode(false);
                      setError(null);
                    }}
                    className="w-full py-1 text-center text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors duration-150 cursor-pointer"
                  >
                    {tr(locale, 'Already have an account? Sign In')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="w-full max-w-[360px] mx-auto py-1">
                <div className="text-center">
                  <h1 className="font-display text-[35px] font-bold tracking-tight text-slate-950 dark:text-white leading-tight text-balance">
                    {translate(locale, 'sign_in')}
                  </h1>
                  <p className="mt-2 text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed max-w-[310px] mx-auto">
                    {tr(locale, 'Sign in with your username or work email to manage shipments and live fleet tracking.')}
                  </p>
                </div>

                <form onSubmit={handleLogin} className="mt-7 space-y-4">
                  <div>
                    <label htmlFor="login-identifier" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      {tr(locale, 'Username or email')}
                    </label>
                    <div className="relative group">
                      <User className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-[var(--brand-primary)] dark:group-focus-within:text-[var(--brand-dark-accent)] transition-colors duration-150" />
                      <input
                        id="login-identifier"
                        type="text"
                        autoComplete="username"
                        required
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder={tr(locale, 'Enter your username or email')}
                        className="w-full h-11 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/[0.12] ps-10 pe-3.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-slate-300 dark:hover:border-white/[0.20] focus:bg-white dark:focus:bg-slate-900/90 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-4 focus:ring-[var(--brand-primary)]/12 dark:focus:ring-[var(--brand-dark-accent)]/15 focus:outline-none transition-all duration-150"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      {tr(locale, 'Password')}
                    </label>
                    <div className="relative group">
                      <Lock className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 group-focus-within:text-[var(--brand-primary)] dark:group-focus-within:text-[var(--brand-dark-accent)] transition-colors duration-150" />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full h-11 rounded-xl bg-white dark:bg-white/[0.06] border border-slate-200/90 dark:border-white/[0.12] ps-10 pe-11 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-slate-300 dark:hover:border-white/[0.20] focus:bg-white dark:focus:bg-slate-900/90 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-4 focus:ring-[var(--brand-primary)]/12 dark:focus:ring-[var(--brand-dark-accent)]/15 focus:outline-none transition-all duration-150"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? tr(locale, 'Hide password') : tr(locale, 'Show password')}
                        className="absolute end-1.5 top-1/2 -translate-y-1/2 h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100/80 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/30 transition-colors duration-150 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {displayError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200/90 dark:border-rose-800/70 px-3.5 py-2.5 text-xs font-medium text-rose-800 dark:text-rose-200"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                      <span>{displayError}</span>
                    </div>
                  )}

                  <div className="pt-1">
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full h-11 group inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] border border-white/20 px-5 text-sm font-semibold text-white shadow-[0_12px_24px_-8px_rgba(15,76,129,0.52),inset_0_1px_0_rgba(255,255,255,0.28)] hover:shadow-[0_16px_28px_-8px_rgba(15,76,129,0.62),inset_0_1px_0_rgba(255,255,255,0.34)] active:scale-[0.985] disabled:opacity-60 disabled:cursor-not-allowed transition-all duration-150 cursor-pointer"
                    >
                      {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>{busy ? tr(locale, 'Verifying...') : translate(locale, 'sign_in')}</span>
                      {!busy && (
                        <ArrowRight className="h-4 w-4 rtl:rotate-180 group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5 transition-transform duration-150" />
                      )}
                    </button>
                  </div>
                </form>

                <div className="mt-6 pt-4 border-t border-slate-200/80 dark:border-white/[0.10]">
                  <button
                    type="button"
                    onClick={() => {
                      setSetupMode(true);
                      setError(null);
                    }}
                    className="w-full py-1 text-center text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] transition-colors duration-150 cursor-pointer"
                  >
                    {tr(locale, 'First time here? Create Admin account')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right Panel — Inset Rounded Container Port Frame */}
          <div className="relative min-h-[240px] md:min-h-[430px] md:h-full rounded-[20px] bg-[#08223D] flex flex-col justify-end overflow-hidden ring-1 ring-slate-900/5 dark:ring-white/10 shadow-[0_14px_34px_-12px_rgba(15,35,66,0.38)]">
            <img
              src="/src/assets/images/sahan_port_night_1797197500145.jpg"
              alt={tr(locale, 'Illuminated maritime container port and freight highway interchange at night')}
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-[#08223D]/25 to-[#08223D]/30" />

            <div className="relative z-10 p-5 sm:p-6">
              <div className="relative rounded-[22px] border border-transparent bg-white/[0.10] bg-gradient-to-br from-white/[0.22] via-white/[0.06] to-slate-950/35 backdrop-blur-2xl backdrop-saturate-[2.1] backdrop-brightness-[1.08] p-5 shadow-[0_24px_48px_-12px_rgba(2,6,23,0.70),0_10px_20px_-8px_rgba(2,6,23,0.45),inset_0_1.5px_2px_rgba(255,255,255,0.36),inset_1px_0_1.5px_rgba(255,255,255,0.16),inset_-1px_-3px_8px_rgba(2,6,23,0.40),inset_0_-1px_2px_rgba(125,211,252,0.16)] overflow-hidden transition-transform duration-200 ease-out hover:-translate-y-0.5">
                <div
                  className="pointer-events-none absolute -top-12 -start-10 h-28 w-52 rounded-full bg-white/20 blur-2xl"
                  aria-hidden="true"
                />
                <div
                  className="pointer-events-none absolute -bottom-10 -end-8 h-24 w-44 rounded-full bg-sky-300/15 blur-2xl"
                  aria-hidden="true"
                />
                <div className="relative z-10">
                  <h2 className="font-display text-2xl sm:text-[28px] font-extrabold uppercase tracking-[0.06em] text-white leading-none drop-shadow-[0_2px_8px_rgba(0,0,0,0.32)]">
                    {tr(locale, 'Welcome')}
                  </h2>
                  <p className="mt-1.5 font-display text-xs sm:text-[13px] font-bold uppercase tracking-[0.12em] text-sky-200 leading-snug drop-shadow-[0_1px_4px_rgba(0,0,0,0.28)]">
                    {tr(locale, 'Sahan Xamuul Freight Operations')}
                  </p>
                  <p className="mt-2 text-[11.5px] leading-relaxed text-slate-100/90">
                    {tr(locale, 'Manage daily dispatches, follow live GPS truck routes, and verify deliveries across all regional hubs.')}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
