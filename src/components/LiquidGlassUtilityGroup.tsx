import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronDown, Globe, Moon, Sun } from 'lucide-react';
import type { LocaleCode } from '../types/logistics.ts';
import { LOCALE_ENGLISH_NAMES, LOCALE_LABELS, tr } from '../lib/i18n.ts';

interface LiquidGlassUtilityGroupProps {
  locale: LocaleCode;
  darkMode: boolean;
  onChangeLocale: (locale: LocaleCode) => void;
  onToggleDark: () => void;
  langMenuOpen?: boolean;
  onLangMenuOpenChange?: (open: boolean) => void;
}

export const LiquidGlassUtilityGroup: React.FC<LiquidGlassUtilityGroupProps> = ({
  locale,
  darkMode,
  onChangeLocale,
  onToggleDark,
  langMenuOpen: controlledOpen,
  onLangMenuOpenChange,
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const isControlled = controlledOpen !== undefined;
  const langMenuOpen = isControlled ? controlledOpen : uncontrolledOpen;

  const setLangMenuOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(langMenuOpen) : next;
    if (!isControlled) {
      setUncontrolledOpen(resolved);
    }
    onLangMenuOpenChange?.(resolved);
  };

  useEffect(() => {
    if (!langMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (langMenuRef.current && !langMenuRef.current.contains(target)) {
        setLangMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [langMenuOpen]);

  return (
    <div className="relative z-40 inline-flex h-9 items-center rounded-full border border-white/80 dark:border-white/[0.14] bg-white/60 dark:bg-white/[0.06] bg-gradient-to-b from-white/75 to-white/40 dark:from-white/[0.09] dark:to-white/[0.03] backdrop-blur-xl backdrop-saturate-[1.8] shadow-[0_4px_14px_-4px_rgba(15,23,42,0.08),inset_0_1px_0_rgba(255,255,255,0.9)] dark:shadow-[0_6px_18px_-4px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)] divide-x rtl:divide-x-reverse divide-slate-200/70 dark:divide-white/[0.10] shrink-0">
      {/* Liquid Glass Language Selector */}
      <div className="relative h-full" ref={langMenuRef}>
        <button
          type="button"
          onClick={() => setLangMenuOpen((open) => !open)}
          aria-label={tr(locale, 'Language')}
          aria-expanded={langMenuOpen}
          aria-haspopup="listbox"
          className={`h-full inline-flex items-center gap-1.5 ps-3 pe-2.5 rounded-s-full text-xs font-semibold transition-all duration-150 cursor-pointer ${
            langMenuOpen
              ? 'bg-white/90 dark:bg-white/[0.14] text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]'
              : 'text-slate-700 dark:text-slate-200 hover:bg-white/75 dark:hover:bg-white/[0.10]'
          }`}
        >
          <Globe className="h-3.5 w-3.5 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shrink-0" />
          <span className="font-mono text-[11px] tracking-wide">{locale.toUpperCase()}</span>
          <ChevronDown
            className={`h-3 w-3 text-slate-400 transition-transform duration-200 ${
              langMenuOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        <AnimatePresence>
          {langMenuOpen && (
            <motion.div
              role="listbox"
              aria-label={tr(locale, 'Select interface language')}
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.96 }}
              animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.97 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0.12 }
                  : { type: 'spring', stiffness: 500, damping: 30, mass: 0.72 }
              }
              className="absolute end-0 mt-2.5 w-[212px] sm:w-[224px] max-w-[calc(100vw-1.5rem)] rounded-2xl border border-white/85 dark:border-white/[0.18] bg-white/65 dark:bg-slate-900/55 bg-gradient-to-br from-white/85 via-white/45 to-slate-100/55 dark:from-white/[0.14] dark:via-white/[0.05] dark:to-white/[0.08] backdrop-blur-2xl backdrop-saturate-[2] ring-1 ring-slate-900/[0.06] dark:ring-white/[0.08] shadow-[0_24px_60px_-14px_rgba(15,23,42,0.24),0_4px_16px_-4px_rgba(15,23,42,0.08),inset_0_1.5px_0_rgba(255,255,255,0.98),inset_0_-1px_0_rgba(255,255,255,0.45)] dark:shadow-[0_28px_64px_-12px_rgba(0,0,0,0.78),inset_0_1px_0_rgba(255,255,255,0.26),inset_0_-1px_0_rgba(255,255,255,0.06)] overflow-hidden z-[60]"
            >
              {/* Top Liquid Glass Specular Rim */}
              <div className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent dark:via-white/50" />

              <div className="px-2.5 py-1.5 border-b border-slate-200/55 dark:border-white/[0.09] bg-white/30 dark:bg-white/[0.03] flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 min-w-0">
                  <Globe className="h-3 w-3 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shrink-0" />
                  <span className="truncate">{tr(locale, 'Language')}</span>
                </span>
                <span className="font-mono text-[10px] font-semibold tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {locale.toUpperCase()} · {Object.keys(LOCALE_LABELS).length}
                </span>
              </div>

              <div className="p-1 max-h-[300px] overflow-y-auto grid grid-cols-1 gap-0.5 [scrollbar-width:thin]">
                {(Object.keys(LOCALE_LABELS) as LocaleCode[]).map((code) => {
                  const selected = locale === code;
                  const nativeLabel = LOCALE_LABELS[code];
                  const englishLabel = LOCALE_ENGLISH_NAMES[code];
                  return (
                    <button
                      key={code}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        onChangeLocale(code);
                        setLangMenuOpen(false);
                      }}
                      className={`group relative w-full h-8 flex items-center justify-between gap-1.5 rounded-xl px-2 text-start transition-all duration-150 cursor-pointer border ${
                        selected
                          ? 'bg-white/90 dark:bg-white/[0.16] border-white dark:border-white/[0.28] shadow-[0_4px_14px_-4px_rgba(15,76,129,0.22),inset_0_1px_0_rgba(255,255,255,0.95)] dark:shadow-[0_4px_16px_-4px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.28)]'
                          : 'border-transparent bg-transparent hover:bg-white/70 dark:hover:bg-white/[0.10] hover:border-white/75 dark:hover:border-white/[0.16] hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span
                          className={`font-mono text-[9.5px] font-bold tracking-wider px-1.5 py-0.5 rounded-md shrink-0 transition-colors ${
                            selected
                              ? 'bg-[var(--brand-primary)] text-white shadow-2xs'
                              : 'bg-slate-900/[0.06] dark:bg-white/[0.09] text-slate-600 dark:text-slate-300 group-hover:bg-slate-900/[0.09] dark:group-hover:bg-white/[0.14]'
                          }`}
                        >
                          {code.toUpperCase()}
                        </span>
                        <span className="text-[11.5px] font-semibold text-slate-900 dark:text-white truncate leading-none">
                          {nativeLabel}
                        </span>
                        {englishLabel !== nativeLabel && (
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate leading-none">
                            {englishLabel}
                          </span>
                        )}
                      </div>
                      {selected && (
                        <Check className="h-3 w-3 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Theme Toggle */}
      <button
        type="button"
        onClick={onToggleDark}
        className="h-full w-10 pe-0.5 rounded-e-full inline-flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-white/75 dark:hover:bg-white/[0.10] transition-colors cursor-pointer shrink-0"
        aria-label={tr(locale, 'Toggle theme')}
      >
        {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
};
