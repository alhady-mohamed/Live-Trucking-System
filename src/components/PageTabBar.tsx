import React, { useId } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useTranslation } from '../context/LocaleContext.tsx';

export interface PageTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  count?: number;
  highlight?: 'alert' | 'warning';
}

interface PageTabBarProps<T extends string = string> {
  title?: string;
  subtitle?: string;
  icon?: React.ComponentType<{ className?: string }>;
  tabs: PageTabItem<T>[];
  activeTab: T;
  onChange: (id: T) => void;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  toolbarActions?: React.ReactNode;
}

export const BANNER_GLASS_PRIMARY_BTN =
  'h-9 inline-flex items-center gap-1.5 rounded-xl border border-white/50 bg-gradient-to-b from-white/30 via-white/18 to-white/10 backdrop-blur-xl backdrop-saturate-[1.6] px-3.5 text-xs font-semibold text-white shadow-[0_6px_20px_-4px_rgba(2,10,24,0.48),inset_0_1px_1.5px_rgba(255,255,255,0.68),inset_0_-1px_1px_rgba(255,255,255,0.18)] hover:from-white/40 hover:via-white/24 hover:to-white/14 hover:border-white/70 active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer';

export const BANNER_GLASS_SECONDARY_BTN =
  'h-9 inline-flex items-center gap-1.5 rounded-xl border border-white/32 bg-gradient-to-b from-white/16 via-white/8 to-white/4 backdrop-blur-xl backdrop-saturate-[1.5] px-3.5 text-xs font-semibold text-white/95 shadow-[0_6px_18px_-4px_rgba(2,10,24,0.4),inset_0_1px_1px_rgba(255,255,255,0.45),inset_0_-1px_1px_rgba(255,255,255,0.12)] hover:from-white/26 hover:via-white/15 hover:to-white/8 hover:border-white/50 hover:text-white active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer';

/**
 * Unified enterprise page header banner with integrated iOS-inspired liquid-glass tab bar
 * featuring fluid spring-physics active indicator transitions.
 */
export function PageTabBar<T extends string = string>({
  title,
  subtitle,
  icon: BannerIcon,
  tabs,
  activeTab,
  onChange,
  meta,
  actions,
  toolbarActions,
}: PageTabBarProps<T>) {
  const hasHeaderBanner = Boolean(title || subtitle || BannerIcon);
  const hasUtilitySlot = Boolean(meta || actions || toolbarActions);
  const pillGroupId = useId();
  const shouldReduceMotion = useReducedMotion();
  const { tr } = useTranslation();

  const springTransition = shouldReduceMotion
    ? { duration: 0.01 }
    : { type: 'spring' as const, stiffness: 430, damping: 32, mass: 0.82 };

  return (
    <div
      className={`relative rounded-2xl border border-slate-200/90 dark:border-slate-800/90 shadow-2xs ${
        hasHeaderBanner ? 'bg-[#0B2239]' : 'bg-white/80 dark:bg-[#0D1526]/80 backdrop-blur-md'
      }`}
    >
      {hasHeaderBanner && (
        <>
          <img
            src="/Live%20Logistics%20Tracking%20Hub.webp"
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="pointer-events-none absolute inset-0 h-full w-full rounded-2xl object-cover object-[center_42%] select-none"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-2xl bg-gradient-to-r rtl:bg-gradient-to-l from-[#07182B]/92 via-[#0B2642]/76 to-[#0D2F52]/45 dark:from-[#06111F]/94 dark:via-[#091C32]/84 dark:to-[#0C2644]/55"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-2xl bg-gradient-to-t from-[#07182B]/50 via-[#07182B]/12 to-transparent"
          />

          <div className="relative z-10 min-h-[120px] sm:min-h-[140px] lg:min-h-[156px] px-5 sm:px-7 pt-5 sm:pt-6 pb-4 sm:pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4 sm:gap-6">
            <div className="flex items-start sm:items-center gap-4 min-w-0">
              {BannerIcon && (
                <div className="h-11 w-11 sm:h-12 sm:w-12 rounded-xl border border-white/25 bg-white/12 backdrop-blur-md shadow-sm flex items-center justify-center text-white shrink-0">
                  <BannerIcon className="h-5 w-5 sm:h-6 sm:w-6" />
                </div>
              )}
              <div className="min-w-0">
                {title && (
                  <h1 className="font-display text-lg sm:text-2xl font-bold tracking-tight text-white leading-snug drop-shadow-xs">
                    {title}
                  </h1>
                )}
                {subtitle && (
                  <p className="mt-1 text-xs sm:text-[13px] text-slate-200/95 leading-relaxed max-w-2xl">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>

            {actions && (
              <div className="flex flex-wrap items-center sm:justify-end gap-2 shrink-0">
                {actions}
              </div>
            )}
          </div>
        </>
      )}

      <div
        className={`relative z-10 ${
          hasHeaderBanner
            ? 'mx-3 sm:mx-5 mb-3 sm:mb-4 px-2 sm:px-2.5 py-1.5 rounded-2xl border border-white/30 bg-transparent bg-gradient-to-b from-white/[0.08] via-white/[0.02] to-white/[0.04] backdrop-blur-[7px] backdrop-saturate-[1.5] shadow-[0_8px_28px_-6px_rgba(2,10,24,0.45),inset_0_1px_1px_rgba(255,255,255,0.52),inset_0_-1px_1px_rgba(255,255,255,0.16)]'
            : 'px-3 sm:px-5 py-2 backdrop-blur-xl bg-white/75 dark:bg-[#0D1526]/75'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-x-4">
          <motion.div
            layoutScroll
            role="tablist"
            aria-label={tr('Page sections')}
            className={`relative flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden min-w-0 ${
              (!hasHeaderBanner && hasUtilitySlot) || (hasHeaderBanner && (meta || toolbarActions))
                ? hasHeaderBanner
                  ? 'pb-2 lg:pb-0 border-b lg:border-b-0 border-white/20'
                  : 'pb-2 lg:pb-0 border-b lg:border-b-0 border-slate-200/75 dark:border-slate-800/75'
                : ''
            }`}
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              const countColor = hasHeaderBanner
                ? isActive
                  ? 'text-white/95'
                  : tab.highlight === 'alert'
                    ? 'text-rose-300'
                    : tab.highlight === 'warning'
                      ? 'text-amber-300'
                      : 'text-white/75'
                : isActive
                  ? 'text-slate-700 dark:text-white/90'
                  : tab.highlight === 'alert'
                    ? 'text-rose-600 dark:text-rose-400'
                    : tab.highlight === 'warning'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-400 dark:text-slate-500';

              return (
                <motion.button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  whileTap={shouldReduceMotion ? undefined : { scale: 0.96 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 32 }}
                  onClick={(e) => {
                    e.currentTarget.scrollIntoView({
                      behavior: shouldReduceMotion ? 'auto' : 'smooth',
                      block: 'nearest',
                      inline: 'center',
                    });
                    onChange(tab.id);
                  }}
                  className={`group relative h-9 inline-flex items-center gap-2 px-3.5 text-[13px] rounded-xl whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                    isActive
                      ? hasHeaderBanner
                        ? 'text-white font-semibold'
                        : 'text-slate-900 dark:text-white font-semibold'
                      : hasHeaderBanner
                        ? 'text-white/85 font-medium hover:text-white hover:bg-white/10'
                        : 'text-slate-600 dark:text-slate-300 font-medium hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId={`page-tab-glass-${pillGroupId}`}
                      transition={springTransition}
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-0 rounded-xl overflow-hidden ${
                        hasHeaderBanner
                          ? 'bg-gradient-to-b from-white/32 via-white/16 to-white/10 backdrop-blur-xl backdrop-saturate-[1.6] border border-white/55 shadow-[0_6px_18px_-4px_rgba(2,10,24,0.42),inset_0_1px_1.5px_rgba(255,255,255,0.75),inset_0_-1px_1px_rgba(255,255,255,0.22)]'
                          : 'bg-gradient-to-b from-white/95 via-white/85 to-white/70 dark:from-white/24 dark:via-white/14 dark:to-white/8 backdrop-blur-md border border-white/90 dark:border-white/35 shadow-[0_3px_12px_-2px_rgba(15,23,42,0.16),inset_0_1px_1px_rgba(255,255,255,0.95)] dark:shadow-[0_4px_14px_-2px_rgba(0,0,0,0.45),inset_0_1px_1px_rgba(255,255,255,0.45)]'
                      }`}
                    >
                      <span className="absolute inset-x-2 top-0.5 h-1/2 rounded-full bg-gradient-to-b from-white/35 to-transparent" />
                    </motion.span>
                  )}

                  {Icon && (
                    <Icon
                      className={`relative z-10 h-4 w-4 shrink-0 transition-transform duration-150 ${
                        isActive
                          ? hasHeaderBanner
                            ? 'text-white scale-105'
                            : 'text-slate-900 dark:text-white scale-105'
                          : hasHeaderBanner
                            ? 'text-white/80 group-hover:text-white'
                            : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                      }`}
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span
                      className={`relative z-10 font-mono text-[11px] font-semibold tabular-nums transition-colors duration-150 ${countColor}`}
                    >
                      {tab.count}
                    </span>
                  )}
                </motion.button>
              );
            })}
          </motion.div>

          {(meta || toolbarActions || (!hasHeaderBanner && actions)) && (
            <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2.5 pt-2 lg:pt-0 shrink-0">
              {meta && (
                <div
                  className={`text-[11px] font-mono tabular-nums whitespace-nowrap pe-1 ${
                    hasHeaderBanner
                      ? 'text-white/85'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {meta}
                </div>
              )}
              {meta && (toolbarActions || (!hasHeaderBanner && actions)) && (
                <span
                  aria-hidden="true"
                  className={`hidden sm:block h-4 w-px ${
                    hasHeaderBanner ? 'bg-white/25' : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              )}
              {toolbarActions && (
                <div className="flex flex-wrap items-center gap-2">{toolbarActions}</div>
              )}
              {!hasHeaderBanner && actions && (
                <div className="flex flex-wrap items-center justify-end gap-2 ms-auto lg:ms-0">
                  {actions}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface FilterOption<T extends string = string> {
  id: T;
  label: string;
}

interface FilterTabGroupProps<T extends string = string> {
  options: FilterOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

/**
 * Liquid-glass segmented filter switcher with smooth iOS-style spring capsule glide.
 */
export function FilterTabGroup<T extends string = string>({
  options,
  value,
  onChange,
}: FilterTabGroupProps<T>) {
  const filterGroupId = useId();
  const shouldReduceMotion = useReducedMotion();

  const springTransition = shouldReduceMotion
    ? { duration: 0.01 }
    : { type: 'spring' as const, stiffness: 450, damping: 33, mass: 0.8 };

  return (
    <motion.div
      layoutScroll
      className="relative inline-flex h-10 items-center gap-1 rounded-xl border border-slate-300/65 dark:border-white/20 bg-gradient-to-b from-white/75 via-white/55 to-slate-100/45 dark:from-white/14 dark:via-white/8 dark:to-white/4 backdrop-blur-xl backdrop-saturate-[1.6] p-1 shadow-[0_6px_18px_-6px_rgba(15,23,42,0.14),inset_0_1px_1px_rgba(255,255,255,0.85)] dark:shadow-[0_8px_22px_-6px_rgba(0,0,0,0.5),inset_0_1px_1px_rgba(255,255,255,0.22)] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-w-full shrink-0"
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <motion.button
            key={opt.id}
            type="button"
            whileTap={shouldReduceMotion ? undefined : { scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 520, damping: 32 }}
            onClick={(e) => {
              e.currentTarget.scrollIntoView({
                behavior: shouldReduceMotion ? 'auto' : 'smooth',
                block: 'nearest',
                inline: 'center',
              });
              onChange(opt.id);
            }}
            className={`relative h-8 rounded-lg px-3.5 text-xs whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
              active
                ? 'text-slate-900 dark:text-white font-semibold'
                : 'text-slate-600 dark:text-slate-300 font-medium hover:text-slate-900 dark:hover:text-white hover:bg-white/55 dark:hover:bg-white/10'
            }`}
          >
            {active && (
              <motion.span
                layoutId={`filter-tab-glass-${filterGroupId}`}
                transition={springTransition}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-lg bg-gradient-to-b from-white/95 via-white/85 to-white/70 dark:from-white/24 dark:via-white/14 dark:to-white/8 backdrop-blur-md border border-white/90 dark:border-white/35 shadow-[0_3px_12px_-2px_rgba(15,23,42,0.16),inset_0_1px_1px_rgba(255,255,255,0.95)] dark:shadow-[0_4px_14px_-2px_rgba(0,0,0,0.45),inset_0_1px_1px_rgba(255,255,255,0.45)] overflow-hidden"
              >
                <span className="absolute inset-x-1.5 top-0.5 h-1/2 rounded-full bg-gradient-to-b from-white/40 to-transparent" />
              </motion.span>
            )}
            <span className="relative z-10">{opt.label}</span>
          </motion.button>
        );
      })}
    </motion.div>
  );
}
