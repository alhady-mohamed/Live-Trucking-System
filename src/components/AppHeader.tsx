import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  ChevronDown,
  Eye,
  LogOut,
  Mail,
  MapPin,
  Menu,
  Phone,
  Radio,
  Search,
  Settings,
  X,
} from 'lucide-react';
import type {
  LocaleCode,
  PublicSystemUser,
  RbacPageId,
  RolePreset,
} from '../types/logistics.ts';
import {
  tr,
  translate,
  translateDomainValue,
} from '../lib/i18n.ts';
import { canAccessPage } from '../lib/rbac.ts';
import { LiquidGlassUtilityGroup } from './LiquidGlassUtilityGroup.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface AppHeaderProps {
  locale: LocaleCode;
  darkMode: boolean;
  activePage: RbacPageId;
  user: PublicSystemUser;
  actualRole: RolePreset | null;
  effectiveRole: RolePreset;
  roles: RolePreset[];
  previewRoleId: string;
  unreadAlerts: number;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onOpenMobileMenu: () => void;
  onSelectPage: (page: RbacPageId) => void;
  onChangePreviewRole: (roleId: string) => void;
  onChangeLocale: (locale: LocaleCode) => void;
  onToggleDark: () => void;
  onLogout: () => void;
  driverOnDuty?: boolean;
  driverGpsStatus?: 'idle' | 'tracking' | 'denied' | 'unavailable';
  onToggleDriverDuty?: () => void;
}

function getUserInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SX';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  locale,
  darkMode,
  activePage,
  user,
  actualRole,
  effectiveRole,
  roles,
  previewRoleId,
  unreadAlerts,
  searchQuery,
  onSearchChange,
  onOpenMobileMenu,
  onSelectPage,
  onChangePreviewRole,
  onChangeLocale,
  onToggleDark,
  onLogout,
  driverOnDuty = false,
  driverGpsStatus = 'idle',
  onToggleDriverDuty,
}) => {
  const isDriverRole =
    actualRole?.id === 'role-driver' || effectiveRole.id === 'role-driver';
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setAvatarError(false);
  }, [user.avatarUrl]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current && !menuRef.current.contains(target)) {
        setAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [accountMenuOpen]);

  const searchPlaceholderByPage: Record<RbacPageId, string> = {
    map: translate(locale, 'search_placeholder'),
    customers: tr(locale, 'Search load code, cargo, shipper, or company...'),
    fleet: tr(locale, 'Search load board, truck plate, driver, or hub...'),
    epod: tr(locale, 'Search tracking code, driver, signer, or city...'),
    inventory: tr(locale, 'Search SKU, item name, category, or zone...'),
    analytics: tr(locale, 'Search shipment code, carrier, plate, or city...'),
    notifications: tr(locale, 'Search alerts, details, or alert rules...'),
    management: tr(locale, 'Search users, roles, history, or audit logs...'),
    settings: tr(locale, 'Search workflow rules or backup snapshots...'),
  };

  const isSuperAdmin = actualRole?.id === 'role-super-admin';
  const canViewNotifications = canAccessPage(effectiveRole.permissions, 'notifications');
  const canViewSettings = canAccessPage(effectiveRole.permissions, 'settings');
  const initials = getUserInitials(user.fullName);
  const showAvatar = Boolean(user.avatarUrl && !avatarError);

  return (
    <>
      <header className="h-16 shrink-0 z-30 flex items-center justify-between gap-3 sm:gap-6 border-b border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] px-4 sm:px-6">
        {/* Left Zone: Mobile Drawer Trigger + Page-Synced Search Bar */}
        <div className="flex items-center gap-2.5 flex-1 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="lg:hidden h-9 w-9 -ms-1 inline-flex items-center justify-center rounded-lg border border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-200 dark:hover:border-slate-700 transition-colors cursor-pointer shrink-0"
            aria-label={tr(locale, 'Open menu')}
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="relative flex-1 min-w-0 max-w-md">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholderByPage[activePage]}
              aria-label={searchPlaceholderByPage[activePage]}
              className="w-full h-9 rounded-full border border-slate-200/90 dark:border-slate-800/90 bg-slate-50/80 dark:bg-slate-900/90 ps-9.5 pe-8 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 focus:bg-white dark:focus:bg-slate-950 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:outline-none transition-colors [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label={tr(locale, 'Clear search')}
                className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Right Zone: Uniform h-9 Utility & Account Rail */}
        <div className="flex items-center gap-2 shrink-0">

          {/* Unified Liquid Glass Utility Toolbar Group: Language · Theme */}
          <LiquidGlassUtilityGroup
            locale={locale}
            darkMode={darkMode}
            onChangeLocale={onChangeLocale}
            onToggleDark={onToggleDark}
            langMenuOpen={langMenuOpen}
            onLangMenuOpenChange={(open) => {
              setLangMenuOpen(open);
              if (open) setAccountMenuOpen(false);
            }}
          />

          {/* Standalone Alerts / Notifications Shortcut */}
          {canViewNotifications && (
            <button
              type="button"
              onClick={() => onSelectPage('notifications')}
              aria-label={translate(locale, 'nav_notifications')}
              className={`h-9 inline-flex items-center justify-center gap-1.5 rounded-full border text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                unreadAlerts > 0 ? 'px-3' : 'w-9'
              } ${
                activePage === 'notifications'
                  ? 'border-[var(--brand-primary)] dark:border-[var(--brand-dark-accent)] bg-[var(--brand-primary)]/10 dark:bg-white/10 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]'
                  : 'border-slate-200/90 dark:border-slate-800/90 bg-slate-50/80 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-white dark:hover:bg-slate-800/80'
              }`}
            >
              <Bell className="h-3.5 w-3.5 shrink-0" />
              {unreadAlerts > 0 && (
                <span className="font-mono text-[11px] font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                  {unreadAlerts}
                </span>
              )}
            </button>
          )}

          {/* Optional PWA Install CTA */}
          <PWAInstallButton label={translate(locale, 'install_app')} />

          {/* Operator Account Dropdown */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => {
                setAccountMenuOpen((open) => !open);
                setLangMenuOpen(false);
              }}
              aria-expanded={accountMenuOpen}
              aria-haspopup="menu"
              aria-label={tr(locale, 'Account menu')}
              className={`h-9 inline-flex items-center gap-2 rounded-full border ps-1 pe-2.5 transition-colors cursor-pointer shrink-0 ${
                accountMenuOpen
                  ? 'border-[var(--brand-primary)] dark:border-[var(--brand-dark-accent)] bg-slate-50 dark:bg-slate-900'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <span className="h-7 w-7 rounded-full bg-[var(--brand-primary)] text-white font-display text-[10px] font-bold flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-slate-200/80 dark:ring-slate-700/80">
                {showAvatar ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.fullName}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarError(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  initials
                )}
              </span>
              <span className="hidden xl:inline max-w-[130px] truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                {user.fullName}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-150 ${
                  accountMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {accountMenuOpen && (
              <div
                role="menu"
                className="absolute end-0 mt-2 w-72 sm:w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-xl ring-1 ring-black/5 dark:ring-white/5 overflow-hidden z-50"
              >
                {/* Operator Identity & Details Header */}
                <div className="px-3.5 py-3 border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/40 space-y-2.5">
                  <div className="flex items-center gap-3">
                    <span className="h-10 w-10 rounded-full bg-[#0F4C81]/10 dark:bg-sky-500/15 border border-[#0F4C81]/15 dark:border-sky-400/20 text-[#0F4C81] dark:text-sky-300 font-display text-xs font-bold flex items-center justify-center shrink-0 overflow-hidden">
                      {showAvatar ? (
                        <img
                          src={user.avatarUrl}
                          alt={user.fullName}
                          referrerPolicy="no-referrer"
                          onError={() => setAvatarError(true)}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        initials
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate leading-tight">
                        {user.fullName}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5 leading-tight">
                        @{user.username} · {translateDomainValue(locale, previewRoleId ? effectiveRole.name : user.roleName || effectiveRole.name)}
                      </p>
                      <div className="mt-1 flex items-center gap-1.5 text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                            user.status === 'Active'
                              ? 'bg-emerald-500'
                              : user.status === 'Locked'
                                ? 'bg-amber-500'
                                : 'bg-rose-500'
                          }`}
                        />
                        <span>{translateDomainValue(locale, user.status)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/70 space-y-1.5 text-[11.5px]">
                    <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 min-w-0">
                      <Mail className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      <span dir="ltr" className="truncate font-medium">
                        {user.email || '—'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 min-w-0">
                      <Phone className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      <span dir="ltr" className="truncate font-mono text-[11px]">
                        {user.phone || tr(locale, 'Not set')}
                      </span>
                    </div>
                    {(user.terminal || user.region) && (
                      <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300 min-w-0">
                        <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">
                          {[user.terminal, user.region].filter(Boolean).join(', ')}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Role Preview Switcher (Super Admin) */}
                {isSuperAdmin && (
                  <div className="px-3.5 py-2.5 border-b border-slate-200/80 dark:border-slate-800/80 space-y-1.5">
                    <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <Eye className="h-3.5 w-3.5 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shrink-0" />
                      <span>{translate(locale, 'preview_role')}</span>
                    </label>
                    <div className="relative">
                      <select
                        aria-label={tr(locale, 'Preview Role')}
                        value={previewRoleId}
                        onChange={(e) => {
                          onChangePreviewRole(e.target.value);
                          setAccountMenuOpen(false);
                        }}
                        className="w-full h-9 appearance-none rounded-lg border border-slate-200/90 dark:border-slate-800/90 bg-slate-50/80 dark:bg-slate-900/90 ps-2.5 pe-8 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 focus:bg-white dark:focus:bg-slate-950 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:outline-none transition-colors cursor-pointer"
                      >
                        <option value="" className="bg-white dark:bg-slate-900">
                          {tr(locale, 'Super Admin (Self)')}
                        </option>
                        {roles
                          .filter((r) => r.id !== 'role-super-admin')
                          .map((r) => (
                            <option key={r.id} value={r.id} className="bg-white dark:bg-slate-900">
                              {tr(locale, 'Preview: {0}', translateDomainValue(locale, r.name))}
                            </option>
                          ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                    </div>
                  </div>
                )}

                {/* Navigation Shortcuts */}
                {canViewSettings && (
                  <div className="p-1.5">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onSelectPage('settings');
                        setAccountMenuOpen(false);
                      }}
                      className="w-full h-9 flex items-center gap-2.5 rounded-lg px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/90 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
                    >
                      <Settings className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{translate(locale, 'nav_settings')}</span>
                    </button>
                  </div>
                )}

                {/* Driver On-Duty / Live Location Toggle (visible only to Driver role) */}
                {isDriverRole && onToggleDriverDuty && (
                  <div className="p-1.5 border-t border-slate-200/80 dark:border-slate-800/80">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => onToggleDriverDuty()}
                      className={`w-full flex items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer ${
                        driverOnDuty
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-200/80 dark:border-emerald-800/70'
                          : 'bg-slate-50 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Radio
                          className={`h-3.5 w-3.5 shrink-0 ${
                            driverOnDuty ? 'text-emerald-600 dark:text-emerald-400 animate-pulse' : 'text-slate-400'
                          }`}
                        />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold truncate">
                            {driverOnDuty ? tr(locale, 'Active · On Duty') : tr(locale, 'Off Duty')}
                          </span>
                          <span className="block text-[10.5px] opacity-80 truncate">
                            {driverOnDuty
                              ? driverGpsStatus === 'denied'
                                ? tr(locale, 'Location blocked by browser')
                                : driverGpsStatus === 'unavailable'
                                  ? tr(locale, 'Waiting for GPS signal')
                                  : tr(locale, 'Live location shared')
                              : tr(locale, 'Tap to go active for work')}
                          </span>
                        </span>
                      </span>
                      <span
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          driverOnDuty ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                            driverOnDuty ? 'translate-x-4.5 rtl:-translate-x-4.5' : 'translate-x-1 rtl:-translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                )}

                {/* Sign Out Action */}
                <div className="p-1.5 border-t border-slate-200/80 dark:border-slate-800/80">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onLogout();
                    }}
                    className="w-full h-9 flex items-center gap-2.5 rounded-lg px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{translate(locale, 'sign_out')}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Active Role Preview Banner */}
      {previewRoleId && (
        <div className="shrink-0 bg-amber-50/90 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900/80 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
          <span className="inline-flex items-center gap-2 min-w-0">
            <Eye className="h-3.5 w-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
            <span>
              <strong>{translate(locale, 'preview_role')}:</strong>{' '}
              {tr(
                locale,
                'Viewing workspace and API permissions as {0}.',
                translateDomainValue(locale, effectiveRole.name)
              )}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onChangePreviewRole('')}
            className="h-7 inline-flex items-center rounded-md border border-amber-300 dark:border-amber-800 bg-white/80 dark:bg-amber-950/60 px-2.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-white dark:hover:bg-amber-900/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {translate(locale, 'exit_preview')}
          </button>
        </div>
      )}
    </>
  );
};
