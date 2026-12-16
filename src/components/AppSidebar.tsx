import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  BarChart3,
  Bell,
  Boxes,
  ClipboardCheck,
  MapPin,
  Package,
  Search,
  Settings,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import type {
  LocaleCode,
  PublicSystemUser,
  RbacPageId,
  RolePreset,
} from '../types/logistics.ts';
import { tr, translate } from '../lib/i18n.ts';
import { canAccessPage } from '../lib/rbac.ts';
import { BrandLogo } from './BrandLogo.tsx';

export interface NavItemConfig {
  id: RbacPageId;
  i18nKey: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

interface NavGroupConfig {
  id: string;
  i18nKey: string;
  items: NavItemConfig[];
}

export const SIDEBAR_NAV_GROUPS: NavGroupConfig[] = [
  {
    id: 'operations',
    i18nKey: 'nav_group_operations',
    items: [
      { id: 'map', i18nKey: 'nav_map', icon: MapPin },
      { id: 'customers', i18nKey: 'nav_customers', icon: Package },
      { id: 'fleet', i18nKey: 'nav_fleet', icon: Truck },
      { id: 'epod', i18nKey: 'nav_epod', icon: ClipboardCheck },
    ],
  },
  {
    id: 'network',
    i18nKey: 'nav_group_network',
    items: [
      { id: 'inventory', i18nKey: 'nav_inventory', icon: Boxes },
      { id: 'analytics', i18nKey: 'nav_analytics', icon: BarChart3 },
      { id: 'notifications', i18nKey: 'nav_notifications', icon: Bell },
    ],
  },
  {
    id: 'admin',
    i18nKey: 'nav_group_admin',
    items: [
      { id: 'management', i18nKey: 'nav_management', icon: ShieldCheck },
      { id: 'settings', i18nKey: 'nav_settings', icon: Settings },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItemConfig[] = SIDEBAR_NAV_GROUPS.flatMap((group) => group.items);

const COLLAPSED_BOTTOM_IDS = new Set<RbacPageId>(['notifications', 'settings']);

interface AppSidebarProps {
  brandName: string;
  locale: LocaleCode;
  activePage: RbacPageId;
  effectiveRole: RolePreset;
  user?: PublicSystemUser;
  unreadAlerts: number;
  mobileMenuOpen: boolean;
  onSelectPage: (page: RbacPageId) => void;
  onCloseMobileMenu: () => void;
}

export function AppSidebar({
  brandName,
  locale,
  activePage,
  effectiveRole,
  unreadAlerts,
  mobileMenuOpen,
  onSelectPage,
  onCloseMobileMenu,
}: AppSidebarProps) {
  const prefersReducedMotion = useReducedMotion();
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sahan_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const [navSearch, setNavSearch] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('sahan_sidebar_collapsed', collapsed ? 'true' : 'false');
    } catch {
      // ignore storage quota errors
    }
  }, [collapsed]);

  const shortBrand = brandName.split(' ').slice(0, 2).join(' ') || 'Sahan Xamuul';
  const normalizedNavQuery = navSearch.trim().toLowerCase();

  const visibleGroups = SIDEBAR_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => canAccessPage(effectiveRole.permissions, item.id)),
  })).filter((group) => group.items.length > 0);

  const filteredGroups = visibleGroups
    .map((group) => {
      if (!normalizedNavQuery) return group;
      const groupTitle = translate(locale, group.i18nKey).toLowerCase();
      if (groupTitle.includes(normalizedNavQuery)) return group;
      return {
        ...group,
        items: group.items.filter((item) => {
          const localizedLabel = translate(locale, item.i18nKey).toLowerCase();
          const englishFallback = translate('en', item.i18nKey).toLowerCase();
          return (
            localizedLabel.includes(normalizedNavQuery) ||
            englishFallback.includes(normalizedNavQuery) ||
            item.id.toLowerCase().includes(normalizedNavQuery)
          );
        }),
      };
    })
    .filter((group) => group.items.length > 0);

  const filteredFlatItems = filteredGroups.flatMap((group) => group.items);

  const visibleFlatItems = visibleGroups.flatMap((group) => group.items);
  const collapsedPrimaryItems = visibleFlatItems.filter(
    (item) => !COLLAPSED_BOTTOM_IDS.has(item.id)
  );
  const collapsedUtilityItems = visibleFlatItems.filter((item) =>
    COLLAPSED_BOTTOM_IDS.has(item.id)
  );

  const handleOpenCollapsedSearch = () => {
    setCollapsed(false);
    window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);
  };

  const renderCollapsedRailContent = () => (
    <div className="flex flex-col items-center h-full w-full select-none py-4 px-2">
      {/* Minimal Top Brand Emblem — Click to Expand Sidebar */}
      <div className="shrink-0 pt-1 pb-4 flex items-center justify-center">
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          title={tr(locale, 'Expand sidebar')}
          aria-label={tr(locale, 'Expand sidebar')}
          aria-expanded={false}
          className="rounded-xl p-0.5 transition-transform duration-150 hover:scale-[1.06] active:scale-[0.96] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] dark:focus-visible:ring-[var(--brand-dark-accent)]"
        >
          <BrandLogo
            name={shortBrand}
            subtitle={translate(locale, 'brand_subtitle')}
            variant="icon"
            size="md"
          />
        </button>
      </div>

      {/* Quick Search Trigger */}
      <button
        type="button"
        onClick={handleOpenCollapsedSearch}
        title={tr(locale, 'Search navigation...')}
        aria-label={tr(locale, 'Search navigation...')}
        className="mb-2 h-10 w-10 shrink-0 rounded-xl border border-slate-200/80 dark:border-slate-800/90 bg-slate-50/80 dark:bg-slate-900/80 text-slate-500 dark:text-slate-400 hover:text-[var(--brand-primary)] dark:hover:text-[var(--brand-dark-accent)] hover:border-[var(--brand-primary)]/35 flex items-center justify-center transition-colors cursor-pointer"
      >
        <Search className="h-4 w-4" />
      </button>

      {/* Primary Vertical Icon Stack */}
      <nav
        aria-label={tr(locale, 'Primary navigation')}
        className="ml-0 mt-[35px] flex-1 w-full overflow-y-auto overscroll-contain flex flex-col items-center gap-2 pt-3 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {collapsedPrimaryItems.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          const label = translate(locale, item.i18nKey);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectPage(item.id)}
              title={label}
              aria-label={label}
              aria-current={active ? 'page' : undefined}
              className={`group relative h-10 w-10 shrink-0 rounded-xl flex items-center justify-center transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] dark:focus-visible:ring-[var(--brand-dark-accent)] ${
                active
                  ? 'text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100/90 dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {active && (
                <motion.span
                  layoutId={prefersReducedMotion ? undefined : 'collapsed-nav-active-tile'}
                  transition={
                    prefersReducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 460, damping: 34, mass: 0.7 }
                  }
                  className="absolute inset-0 rounded-xl bg-[var(--brand-primary)] shadow-[0_8px_18px_-6px_var(--brand-primary)]"
                  aria-hidden="true"
                />
              )}
              <Icon
                strokeWidth={active ? 2 : 1.7}
                className="relative z-10 h-[18px] w-[18px] transition-transform duration-150 group-hover:scale-[1.06]"
              />
            </button>
          );
        })}
      </nav>

      {/* Bottom Utility Rail: Notifications, Settings & User Avatar */}
      <div className="shrink-0 w-full pt-3 mt-auto flex flex-col items-center gap-2">
        {collapsedUtilityItems.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          const label = translate(locale, item.i18nKey);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectPage(item.id)}
              title={label}
              aria-label={label}
              aria-current={active ? 'page' : undefined}
              className={`group relative h-10 w-10 shrink-0 rounded-xl flex items-center justify-center transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] dark:focus-visible:ring-[var(--brand-dark-accent)] ${
                active
                  ? 'text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100/90 dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {active && (
                <motion.span
                  layoutId={prefersReducedMotion ? undefined : 'collapsed-nav-active-tile'}
                  transition={
                    prefersReducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 460, damping: 34, mass: 0.7 }
                  }
                  className="absolute inset-0 rounded-xl bg-[var(--brand-primary)] shadow-[0_8px_18px_-6px_var(--brand-primary)]"
                  aria-hidden="true"
                />
              )}
              <Icon
                strokeWidth={active ? 2 : 1.7}
                className="relative z-10 h-[18px] w-[18px] transition-transform duration-150 group-hover:scale-[1.06]"
              />
              {item.id === 'notifications' && unreadAlerts > 0 && (
                <span
                  className={`absolute top-1 end-1 z-20 min-w-[16px] h-4 px-1 rounded-full font-mono text-[10px] font-semibold tabular-nums flex items-center justify-center ring-2 ${
                    active
                      ? 'bg-white text-[var(--brand-primary)] ring-[var(--brand-primary)]'
                      : 'bg-rose-600 text-white ring-white dark:ring-[#0D1526]'
                  }`}
                >
                  {unreadAlerts > 99 ? '99+' : unreadAlerts}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderExpandedContent = (isMobile: boolean) => (
    <div className="flex flex-col h-full w-full select-none">
      {/* Brand Lockup Header */}
      <div
        className={`shrink-0 h-16 flex items-center border-b border-slate-200/90 dark:border-slate-800/90 ${
          isMobile ? 'justify-between gap-3 px-5' : 'px-3.5'
        }`}
      >
        {isMobile ? (
          <BrandLogo
            name={shortBrand}
            subtitle={translate(locale, 'brand_subtitle')}
            variant="horizontal"
            size="md"
            className="flex-1 min-w-0"
          />
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            title={tr(locale, 'Collapse sidebar')}
            aria-label={tr(locale, 'Collapse sidebar')}
            aria-expanded={true}
            className="w-full flex items-center text-start rounded-xl px-1.5 py-1.5 transition-transform duration-150 hover:scale-[1.02] active:scale-[0.98] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] dark:focus-visible:ring-[var(--brand-dark-accent)]"
          >
            <BrandLogo
              name={shortBrand}
              subtitle={translate(locale, 'brand_subtitle')}
              variant="horizontal"
              size="md"
              className="w-full min-w-0"
            />
          </button>
        )}

        {isMobile && (
          <button
            type="button"
            onClick={onCloseMobileMenu}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            aria-label={tr(locale, 'Close navigation')}
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Grouped Navigation — Independently scrollable when viewport is short */}
      <nav
        aria-label={tr(locale, 'Primary navigation')}
        className="flex-1 overflow-y-auto overscroll-contain pt-3.5 pb-5 px-3.5 space-y-5"
      >
        {/* Sidebar Navigation Search Bar */}
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <input
            ref={isMobile ? undefined : searchInputRef}
            type="search"
            value={navSearch}
            onChange={(e) => setNavSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filteredFlatItems.length > 0) {
                e.preventDefault();
                onSelectPage(filteredFlatItems[0].id);
                if (isMobile) onCloseMobileMenu();
              } else if (e.key === 'Escape' && navSearch) {
                e.preventDefault();
                setNavSearch('');
              }
            }}
            placeholder={tr(locale, 'Search navigation...')}
            aria-label={tr(locale, 'Search navigation...')}
            className="w-full h-9 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-slate-50/85 dark:bg-slate-900/80 ps-8.5 pe-8 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 focus:bg-white dark:focus:bg-slate-950 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:outline-none transition-colors [&::-webkit-search-cancel-button]:hidden"
          />
          {navSearch && (
            <button
              type="button"
              onClick={() => setNavSearch('')}
              aria-label={tr(locale, 'Clear search')}
              className="absolute end-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {filteredGroups.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-3 py-5 text-center">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {tr(locale, 'No pages match "{0}".', navSearch)}
            </p>
            <button
              type="button"
              onClick={() => setNavSearch('')}
              className="mt-2 text-[11px] font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] hover:underline cursor-pointer"
            >
              {tr(locale, 'Clear search')}
            </button>
          </div>
        ) : (
          filteredGroups.map((group) => (
            <div key={group.id}>
              <p className="px-3 mb-2 text-[11px] font-semibold text-slate-400 dark:text-slate-500 leading-none">
                {translate(locale, group.i18nKey)}
              </p>
              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activePage === item.id;
                  const label = translate(locale, item.i18nKey);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectPage(item.id);
                        if (isMobile) onCloseMobileMenu();
                      }}
                      aria-label={label}
                      aria-current={active ? 'page' : undefined}
                      className={`group relative w-full h-10 flex items-center gap-3 px-3 rounded-lg text-[13px] transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[var(--brand-primary)] text-white font-semibold shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 font-medium hover:bg-slate-100 dark:hover:bg-slate-800/75 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon
                        className={`h-[17px] w-[17px] shrink-0 transition-colors duration-150 ${
                          active
                            ? 'text-white'
                            : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                        }`}
                      />
                      <span className="truncate flex-1 text-start">{label}</span>
                      {item.id === 'notifications' && unreadAlerts > 0 && (
                        <span
                          className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                            active ? 'text-white/90' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {unreadAlerts}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop Collapsible Sidebar Rail (Brand Logo toggles collapse/expand) */}
      <aside
        className={`relative hidden lg:flex lg:flex-col shrink-0 h-full border-e border-slate-200/80 dark:border-slate-800/85 bg-white/95 dark:bg-[#0D1526]/95 backdrop-blur-xl transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          collapsed ? 'w-[72px]' : 'w-[264px]'
        }`}
      >
        {collapsed ? renderCollapsedRailContent() : renderExpandedContent(false)}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={onCloseMobileMenu}
          />
          <aside className="relative z-10 w-[272px] max-w-[82vw] h-full flex flex-col bg-white dark:bg-[#0D1526] border-e border-slate-200 dark:border-slate-800 shadow-2xl">
            {renderExpandedContent(true)}
          </aside>
        </div>
      )}
    </>
  );
}
