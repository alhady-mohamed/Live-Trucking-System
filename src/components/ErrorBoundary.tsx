import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import type { LocaleCode } from '../types/logistics.ts';
import { LOCALE_LABELS, tr } from '../lib/i18n.ts';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  isQuotaError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', isQuotaError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const raw = error?.message || 'An unexpected application error occurred.';
    const isQuotaError = raw.toLowerCase().includes('quota exceeded');
    return {
      hasError: true,
      message: raw,
      isQuotaError,
    };
  }

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let locale: LocaleCode = 'en';
    try {
      const saved = localStorage.getItem('sahan_locale') as LocaleCode | null;
      if (saved && saved in LOCALE_LABELS) locale = saved;
    } catch {
      // ignore
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-lg w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
          <div className="flex items-center gap-3 text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-6 w-6 shrink-0" />
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              {this.state.isQuotaError
                ? tr(locale, 'Firestore Daily Quota Reached')
                : tr(locale, 'Application Error')}
            </h2>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {this.state.isQuotaError
              ? tr(locale, 'Your Firestore free-tier daily quota has been reached. Quotas reset daily at midnight Pacific Time.')
              : tr(locale, 'An error occurred while communicating with the backend or Firestore database.')}
          </p>
          <pre className="rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-40 whitespace-pre-wrap break-all">
            {this.state.message}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F4C81] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B3D69] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{tr(locale, 'Reload Sahan Xamuul')}</span>
          </button>
        </div>
      </div>
    );
  }
}
