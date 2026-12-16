import React from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { useTranslation } from '../context/LocaleContext.tsx';

interface PageToolbarProps {
  children?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Unified responsive liquid-glass toolbar container shared across every Sahan Xamuul workspace.
 * Aligns search inputs, custom-chevron selects, filter switchers, tabular counters,
 * and actions along a strict 36px (h-9) baseline across mobile, tablet, and desktop.
 */
export function PageToolbar({
  children,
  meta,
  actions,
  className = '',
}: PageToolbarProps) {
  return (
    <div
      className={`flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl border border-white/80 dark:border-white/20 ring-1 ring-slate-200/70 dark:ring-0 bg-gradient-to-b from-white/75 via-white/55 to-slate-100/45 dark:from-white/[0.11] dark:via-white/[0.06] dark:to-white/[0.03] backdrop-blur-xl backdrop-saturate-[1.6] px-3.5 py-2.5 shadow-[0_8px_24px_-8px_rgba(15,23,42,0.12),inset_0_1px_1px_rgba(255,255,255,0.95)] dark:shadow-[0_10px_28px_-8px_rgba(0,0,0,0.5),inset_0_1px_1px_rgba(255,255,255,0.22)] ${className}`}
    >
      {children ? (
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 min-w-0 flex-1">
          {children}
        </div>
      ) : (
        <div className="flex-1" />
      )}

      {(meta || actions) && (
        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2.5 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-200/65 dark:border-white/15">
          {meta && (
            <div className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums whitespace-nowrap">
              {meta}
            </div>
          )}
          {meta && actions && (
            <span
              aria-hidden="true"
              className="hidden sm:block h-4 w-px bg-slate-300/70 dark:bg-white/20"
            />
          )}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
    </div>
  );
}

interface ToolbarSearchProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
  className?: string;
}

export function ToolbarSearch({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className = 'w-full sm:w-72 md:w-80',
}: ToolbarSearchProps) {
  const { tr } = useTranslation();
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 dark:text-slate-300" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder}
        className="w-full h-9 rounded-xl border border-slate-200/85 dark:border-white/20 bg-white/60 dark:bg-white/[0.08] backdrop-blur-md ps-9 pe-8 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-400 shadow-[inset_0_1px_2px_rgba(15,23,42,0.04),inset_0_-1px_0_rgba(255,255,255,0.7)] dark:shadow-[inset_0_1px_2px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.14)] focus:bg-white/90 dark:focus:bg-white/[0.14] focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[#0F4C81]/15 dark:focus:ring-sky-400/20 focus:outline-none transition-all duration-150"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={tr('Clear search')}
          className="absolute end-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/15 transition-colors cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

interface ToolbarSelectProps {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  children: React.ReactNode;
  className?: string;
}

export function ToolbarSelect({
  value,
  onChange,
  ariaLabel,
  children,
  className = 'w-full sm:w-auto',
}: ToolbarSelectProps) {
  return (
    <div className={`relative inline-flex items-center ${className}`}>
      <select
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full h-9 appearance-none rounded-xl border border-slate-200/85 dark:border-white/20 bg-white/60 dark:bg-white/[0.08] dark:[color-scheme:dark] backdrop-blur-md ps-3 pe-8 text-xs font-medium text-slate-700 dark:text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.75),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] hover:bg-white/80 dark:hover:bg-white/[0.13] hover:border-slate-300/80 dark:hover:border-white/30 focus:bg-white/95 dark:focus:bg-[#0D1526] focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[#0F4C81]/15 dark:focus:ring-sky-400/20 focus:outline-none transition-all duration-150 cursor-pointer"
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 dark:text-slate-300" />
    </div>
  );
}
