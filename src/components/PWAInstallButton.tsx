import React, { useState } from 'react';
import { Download, WifiOff, RefreshCw, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';
import { useTranslation } from '../context/LocaleContext.tsx';

interface PWAInstallButtonProps {
  label?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ label }) => {
  const { tr } = useTranslation();
  const resolvedLabel = label ?? tr('Install App');
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3.5 text-xs font-semibold text-white hover:bg-[#0C3D68] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5" />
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
          className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{resolvedLabel}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Install Sahan Xamuul on iOS')}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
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
                className="mt-5 w-full rounded-lg bg-[#0F4C81] py-2 text-sm font-medium text-white hover:bg-[#0C3D68]"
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
      className={`fixed bottom-4 end-4 z-40 flex items-center gap-2.5 rounded-lg border px-3.5 py-2 text-xs font-medium shadow-lg ${
        !isOnline
          ? 'bg-amber-600 border-amber-700 text-white'
          : 'bg-[#0F4C81] border-[#092E4F] text-white'
      }`}
    >
      {!isOnline ? <WifiOff className="h-3.5 w-3.5 shrink-0" /> : <RefreshCw className="h-3.5 w-3.5 shrink-0" />}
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
          className="ms-1 rounded bg-white/15 px-2 py-0.5 text-xs font-semibold hover:bg-white/25 transition-colors cursor-pointer"
        >
          {tr('Sync Now')}
        </button>
      )}
    </div>
  );
};
