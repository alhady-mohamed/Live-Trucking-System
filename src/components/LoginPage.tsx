import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Package,
  ShieldCheck,
} from 'lucide-react';
import type { LocaleCode } from '../types/logistics.ts';
import { signInWithGoogle } from '../firebase.ts';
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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleGoogleSignIn = async () => {
    setError(null);
    if (!isOnline) {
      setError(tr(locale, 'You are currently offline. Connect to the internet to sign in.'));
      return;
    }
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr(locale, 'Google sign-in failed.'));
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

          {/* Left Panel — Direct Firebase Google Sign-In */}
          <div className="relative px-5 py-8 sm:px-9 sm:py-12 flex flex-col justify-center">
            <div className="w-full max-w-[360px] mx-auto">
              <div className="text-center">
                <div className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] mb-2">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>{tr(locale, 'Direct Cloud Access')}</span>
                </div>
                <h1 className="font-display text-[34px] font-bold tracking-tight text-slate-950 dark:text-white leading-tight text-balance">
                  {translate(locale, 'sign_in')}
                </h1>
                <p className="mt-2.5 text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed max-w-[310px] mx-auto">
                  {tr(locale, 'Sign in with your Google account to access real-time fleet tracking, shipments, and dispatch operations.')}
                </p>
              </div>

              <div className="mt-8 space-y-4">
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
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  disabled={busy}
                  className="w-full h-12 group inline-flex items-center justify-center gap-3 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] border border-white/20 px-5 text-sm font-semibold text-white shadow-[0_12px_24px_-8px_rgba(15,76,129,0.52),inset_0_1px_0_rgba(255,255,255,0.28)] hover:shadow-[0_16px_28px_-8px_rgba(15,76,129,0.62),inset_0_1px_0_rgba(255,255,255,0.34)] active:scale-[0.985] disabled:opacity-60 disabled:cursor-not-allowed transition-all duration-150 cursor-pointer"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#FFFFFF"
                        d="M21.35 11.1h-9.18v2.73h5.51c-.24 1.26-.96 2.33-2.04 3.04v2.52h3.3c1.93-1.78 3.04-4.4 3.04-7.5 0-.6-.05-1.18-.15-1.79z"
                      />
                      <path
                        fill="#E2E8F0"
                        d="M12.17 22c2.75 0 5.06-.91 6.75-2.46l-3.3-2.52c-.91.61-2.08.97-3.45.97-2.65 0-4.9-1.79-5.7-4.2H3.06v2.64A9.99 9.99 0 0 0 12.17 22z"
                      />
                      <path
                        fill="#CBD5E1"
                        d="M6.47 13.79a5.97 5.97 0 0 1 0-3.58V7.57H3.06a9.99 9.99 0 0 0 0 8.86l3.41-2.64z"
                      />
                      <path
                        fill="#F8FAFC"
                        d="M12.17 6.01c1.5 0 2.84.51 3.9 1.52l2.92-2.92C17.22 2.95 14.92 2 12.17 2A9.99 9.99 0 0 0 3.06 7.57l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2z"
                      />
                    </svg>
                  )}
                  <span>{busy ? tr(locale, 'Signing in...') : tr(locale, 'Continue with Google')}</span>
                  {!busy && (
                    <ArrowRight className="h-4 w-4 rtl:rotate-180 group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5 transition-transform duration-150" />
                  )}
                </button>

                <div className="pt-4 border-t border-slate-200/80 dark:border-white/[0.10] space-y-2 text-[12px] text-slate-500 dark:text-slate-400">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{tr(locale, 'Instant local cache + real-time Cloud Firestore sync')}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{tr(locale, 'Protected by Firebase Authentication & Security Rules')}</span>
                  </div>
                </div>
              </div>
            </div>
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
