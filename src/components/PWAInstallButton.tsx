import React, { useEffect, useState } from 'react';
import { Download, WifiOff, RefreshCw, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';
import { useTranslation } from '../context/LocaleContext.tsx';

interface PWAInstallButtonProps {
  label?: string;
  variant?: 'default' | 'glass';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  label,
  variant = 'default',
}) => {
  const { tr } = useTranslation();
  const resolvedLabel = label ?? tr('Install App');
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (!showIOSGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowIOSGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIOSGuide]);

  if (isInstalled) return null;

  const primaryClass =
    variant === 'glass'
      ? 'h-9 inline-flex items-center gap-1.5 rounded-full border border-white/80 dark:border-white/[0.16] bg-white/60 dark:bg-white/[0.07] bg-gradient-to-b from-white/80 to-white/45 dark:from-white/[0.11] dark:to-white/[0.03] backdrop-blur-xl backdrop-saturate-[1.8] px-3.5 text-xs font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shadow-[0_4px_14px_-4px_rgba(15,23,42,0.08),inset_0_1px_0_rgba(255,255,255,0.92)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-white/85 dark:hover:bg-white/[0.12] active:scale-[0.98] transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer'
      : 'h-9 inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-primary)] px-3.5 text-xs font-semibold text-white hover:bg-[var(--brand-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm';

  const secondaryClass =
    variant === 'glass'
      ? 'h-9 inline-flex items-center gap-1.5 rounded-full border border-white/80 dark:border-white/[0.16] bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white/80 dark:hover:bg-white/[0.12] transition-all whitespace-nowrap shrink-0 cursor-pointer'
      : 'h-9 inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer';

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={primaryClass}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{resolvedLabel}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={secondaryClass}
        >
          <Download className="h-3.5 w-3.5 shrink-0" />
          <span>{resolvedLabel}</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowIOSGuide(false);
            }}
          >
            <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Install Sahan Xamuul on iOS')}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label={tr('Close')}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300 list-decimal list-inside">
                <li>{tr('Tap the Share icon in your Safari toolbar.')}</li>
                <li>{tr('Scroll down and tap Add to Home Screen.')}</li>
                <li>{tr('Confirm to launch Sahan Xamuul in standalone mode.')}</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-[var(--brand-primary)] py-2.5 text-sm font-semibold text-white hover:bg-[var(--brand-hover)] transition-colors cursor-pointer"
              >
                {tr('Got it')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

interface OfflineIndicatorProps {
  pendingCount: number;
  onSyncNow?: () => void;
  bannerText?: string;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  pendingCount,
  onSyncNow,
  bannerText,
}) => {
  const isOnline = useOnlineStatus();
  const { tr } = useTranslation();
  const offlineText = bannerText ?? tr('Offline Mode — Cached shipments active.');

  if (isOnline && pendingCount === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-4 end-4 z-50 flex items-center gap-2.5 rounded-xl border px-3.5 py-2 text-xs font-medium shadow-lg backdrop-blur-md ${
        !isOnline
          ? 'bg-amber-600/95 border-amber-700 text-white'
          : 'bg-[#0F4C81]/95 border-[#092E4F] text-white'
      }`}
    >
      {!isOnline ? (
        <WifiOff className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
      )}
      <span>
        {!isOnline
          ? offlineText
          : tr('{0} queued ePOD record(s) ready to sync', pendingCount)}
        {!isOnline && pendingCount > 0 ? ` ${tr('({0} queued)', pendingCount)}` : ''}
      </span>
      {isOnline && pendingCount > 0 && onSyncNow && (
        <button
          type="button"
          onClick={onSyncNow}
          className="ms-1 rounded-md bg-white/15 px-2 py-0.5 text-xs font-semibold hover:bg-white/25 transition-colors cursor-pointer"
        >
          {tr('Sync Now')}
        </button>
      )}
    </div>
  );
};
