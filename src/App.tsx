import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AlertNotification,
  AlertRule,
  AuditLogEntry,
  BackupSnapshotMeta,
  CustomerCompany,
  EpodSubmission,
  FleetVehicle,
  HistoryActionEntry,
  InventoryItem,
  LoadRequest,
  LocaleCode,
  PublicSystemUser,
  RbacPageId,
  RolePreset,
  Shipment,
  SystemSettings,
} from './types/logistics.ts';
import {
  setAuthToken,
  setPreviewRoleHeader,
} from './lib/api.ts';
import {
  signOutFirebase,
  subscribeFirebaseAuth,
} from './firebase.ts';
import {
  getWorkspaceDb,
  startWorkspaceRealtimeSync,
  stopWorkspaceRealtimeSync,
  subscribeWorkspaceChanges,
  subscribeWorkspaceSyncError,
  toPublicUser,
} from './lib/firestoreWorkspace.ts';
import {
  setWorkspaceSession,
} from './lib/workspaceRouter.ts';
import { apiRequest } from './lib/api.ts';
import { isRtlLocale, LOCALE_LABELS, tr, translate } from './lib/i18n.ts';
import { setDocumentExportBranding } from './lib/exports.ts';
import { LocaleProvider } from './context/LocaleContext.tsx';
import {
  cacheOfflineSnapshot,
  cacheShipmentsOffline,
  clearOfflineWorkspaceSnapshots,
  getCachedShipmentsOffline,
  getOfflineSnapshot,
  listPendingEpods,
  syncPendingEpods,
  type QueuedEpodPayload,
} from './lib/offlineQueue.ts';
import {
  isValidSystemColor,
  isValidThemeMode,
  type SystemColorId,
  type ThemeMode,
} from './lib/appearance.ts';
import { canAccessPage } from './lib/rbac.ts';
import { resolveOperatingHubs } from './lib/somaliaCorridors.ts';
import { useOnlineStatus } from './hooks/usePWAInstall.ts';
import { AnalyticsDashboard } from './components/AnalyticsDashboard.tsx';
import { ALL_NAV_ITEMS, AppSidebar } from './components/AppSidebar.tsx';
import { AppHeader } from './components/AppHeader.tsx';
import { BrandLogo } from './components/BrandLogo.tsx';
import { CustomersPortal } from './components/CustomersPortal.tsx';
import { DriverEpodPortal } from './components/DriverEpodPortal.tsx';
import { FleetVehiclesPortal } from './components/FleetVehiclesPortal.tsx';
import { InventoryModule } from './components/InventoryModule.tsx';
import { LiveMapWorkspace } from './components/LiveMapWorkspace.tsx';
import { LoginPage } from './components/LoginPage.tsx';
import { NotificationsPage } from './components/NotificationsPage.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import { PublicTrackingPortal } from './components/PublicTrackingPortal.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';
import { SystemManagementConsole } from './components/SystemManagementConsole.tsx';

interface AnalyticsPayload {
  kpis: {
    totalShipments: number;
    onTimeDeliveryPct: number;
    avgTransitHours: number;
    totalTonnage: number;
    avgFleetSpeedKmh: number;
    epodCoveragePct: number;
  };
  carrierScorecard: Array<{
    carrierName: string;
    loads: number;
    delivered: number;
    delayed: number;
    onTimeRate: number;
    tonnage: number;
    revenueUsd: number;
  }>;
  shipments: Shipment[];
}

export default function App() {
  const isOnline = useOnlineStatus();

  // Check initial URL for ?track=SOM-2026-XXXX
  const initialTrack = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('track');
  }, []);

  const [publicTrackCode, setPublicTrackCode] = useState<string | null>(initialTrack);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('sahan_theme');
    return isValidThemeMode(saved) ? saved : 'light';
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });
  const [systemColor, setSystemColor] = useState<SystemColorId>(() => {
    const saved = localStorage.getItem('sahan_accent_color');
    return isValidSystemColor(saved) ? saved : 'ocean';
  });
  const [locale, setLocale] = useState<LocaleCode>(() => {
    const saved = localStorage.getItem('sahan_locale') as LocaleCode | null;
    return saved && saved in LOCALE_LABELS ? saved : 'en';
  });

  // Firebase Auth & Sync state
  const [authChecked, setAuthChecked] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [backupEncryptionEnabled] = useState(false);

  const [user, setUser] = useState<PublicSystemUser | null>(null);
  const [actualRole, setActualRole] = useState<RolePreset | null>(null);
  const [effectiveRole, setEffectiveRole] = useState<RolePreset | null>(null);
  const [previewRoleId, setPreviewRoleId] = useState<string>('');
  const [roles, setRoles] = useState<RolePreset[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);

  // Navigation & Layout
  const [activePage, setActivePage] = useState<RbacPageId>('map');
  const [pageSearch, setPageSearch] = useState<Partial<Record<RbacPageId, string>>>({});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string | null>(null);
  const [highlightedRequestId, setHighlightedRequestId] = useState<string | null>(null);

  const setSearchForPage = useCallback((page: RbacPageId, query: string) => {
    setPageSearch((prev) => ({ ...prev, [page]: query }));
  }, []);

  // Domain Data State
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [vehicles, setVehicles] = useState<FleetVehicle[]>([]);
  const [customers, setCustomers] = useState<CustomerCompany[]>([]);
  const [loadRequests, setLoadRequests] = useState<LoadRequest[]>([]);
  const [epods, setEpods] = useState<EpodSubmission[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [notifications, setNotifications] = useState<AlertNotification[]>([]);
  const [alertRules, setAlertRules] = useState<AlertRule[]>([]);
  const [systemUsers, setSystemUsers] = useState<PublicSystemUser[]>([]);
  const [historyActions, setHistoryActions] = useState<HistoryActionEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [backups, setBackups] = useState<BackupSnapshotMeta[]>([]);
  const [pendingEpods, setPendingEpods] = useState<QueuedEpodPayload[]>([]);

  const darkMode =
    themeMode === 'dark' || (themeMode === 'system' && systemPrefersDark);

  // Listen for OS prefers-color-scheme changes for System theme mode
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Sync dark mode class, theme-color meta tag, and theme preference on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('sahan_theme', themeMode);
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', darkMode ? '#0D1526' : '#0F4C81');
    }
  }, [darkMode, themeMode]);

  // Sync selected system accent palette on <html>
  useEffect(() => {
    document.documentElement.dataset.accent = systemColor;
    localStorage.setItem('sahan_accent_color', systemColor);
  }, [systemColor]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = isRtlLocale(locale) ? 'rtl' : 'ltr';
    localStorage.setItem('sahan_locale', locale);
  }, [locale]);

  useEffect(() => {
    if (!settings) return;
    setDocumentExportBranding({
      companyName: settings.companyName,
      hotlinePhone: settings.hotlinePhone,
      supportEmail: settings.supportEmail,
      headquartersCity: settings.headquartersCity,
      exportHeaderImage: settings.exportHeaderImage,
      exportFooterImage: settings.exportFooterImage,
    });
  }, [settings]);


  const applyDbStateToReact = useCallback((roleToUse: RolePreset) => {
    const dbState = getWorkspaceDb();
    const perms = roleToUse.permissions;
    setRoles(dbState.roles);
    setSettings(dbState.settings);
    if (canAccessPage(perms, 'map')) {
      setShipments([...dbState.shipments]);
      void cacheShipmentsOffline(dbState.shipments);
    }
    if (canAccessPage(perms, 'fleet') || canAccessPage(perms, 'map')) {
      setVehicles([...dbState.vehicles]);
    }
    if (canAccessPage(perms, 'customers') || canAccessPage(perms, 'fleet')) {
      setLoadRequests([...dbState.loadRequests]);
    }
    if (canAccessPage(perms, 'customers')) {
      setCustomers([...dbState.customers]);
    }
    if (canAccessPage(perms, 'epod')) {
      setEpods([...dbState.epods]);
    }
    if (canAccessPage(perms, 'inventory')) {
      setInventory([...dbState.inventory]);
    }
    if (canAccessPage(perms, 'notifications')) {
      setNotifications([...dbState.notifications]);
      setAlertRules([...dbState.alertRules]);
    }
    if (canAccessPage(perms, 'management')) {
      setSystemUsers(dbState.users.map(toPublicUser));
      setHistoryActions([...dbState.historyActions]);
      setAuditLogs([...dbState.auditLogs]);
    }
    if (canAccessPage(perms, 'settings')) {
      setBackups([...dbState.backups]);
    }
  }, []);

  // Subscribe to real-time Firebase Auth + Firestore workspace sync
  useEffect(() => {
    const unsubError = subscribeWorkspaceSyncError((msg) => {
      setSyncWarning(msg);
    });

    const unsubAuth = subscribeFirebaseAuth((fbUser, ready) => {
      if (!ready) return;
      if (!fbUser) {
        stopWorkspaceRealtimeSync();
        setWorkspaceSession(null);
        setAuthToken(null);
        setUser(null);
        setActualRole(null);
        setEffectiveRole(null);
        setAuthChecked(true);
        return;
      }

      const dbState = getWorkspaceDb();
      const emailLower = (fbUser.email || '').toLowerCase();
      const matched = dbState.users.find((u) => u.email.toLowerCase() === emailLower);
      if (matched && (matched.status === 'Locked' || matched.status === 'Disabled')) {
        setAuthError(`This account is ${matched.status}. Contact your administrator.`);
        setUser(null);
        setAuthChecked(true);
        void signOutFirebase();
        return;
      }
      setAuthError(null);
      const superRole =
        dbState.roles.find((r) => r.id === 'role-super-admin') || dbState.roles[0];
      const matchedRole = matched
        ? dbState.roles.find((r) => r.id === matched.roleId) || superRole
        : superRole;

      const nowIso = new Date().toISOString();
      const sessionUser: PublicSystemUser = matched
        ? {
            ...toPublicUser(matched),
            fullName: matched.fullName || fbUser.displayName || 'Administrator',
            avatarUrl: matched.avatarUrl || fbUser.photoURL || undefined,
          }
        : {
            id: fbUser.uid,
            username: emailLower.split('@')[0] || 'admin',
            email: fbUser.email || '',
            fullName: fbUser.displayName || 'System Administrator',
            phone: '',
            roleId: superRole.id,
            roleName: superRole.name,
            status: 'Active',
            avatarUrl: fbUser.photoURL || undefined,
            createdAt: nowIso,
            updatedAt: nowIso,
          };

      setWorkspaceSession({
        user: sessionUser,
        actualRole: matchedRole,
        effectiveRole: matchedRole,
      });
      setPreviewRoleHeader(null);
      setPreviewRoleId('');
      setUser(sessionUser);
      setActualRole(matchedRole);
      setEffectiveRole(matchedRole);
      setRoles(dbState.roles);
      setSettings(dbState.settings);
      applyDbStateToReact(matchedRole);
      setAuthChecked(true);

      startWorkspaceRealtimeSync(fbUser.uid);
    });

    return () => {
      unsubError();
      unsubAuth();
      stopWorkspaceRealtimeSync();
    };
  }, [applyDbStateToReact]);


  const refreshPendingQueue = useCallback(async () => {
    const queued = await listPendingEpods();
    setPendingEpods(queued);
  }, []);

  const loadWorkspaceData = useCallback(async (roleToUse: RolePreset) => {
    const perms = roleToUse.permissions;
    const tasks: Array<Promise<void>> = [];

    if (canAccessPage(perms, 'map')) {
      tasks.push(
        apiRequest<{ shipments: Shipment[] }>('/api/shipments')
          .then((res) => {
            setShipments(res.shipments);
            void cacheShipmentsOffline(res.shipments);
          })
          .catch(async () => {
            const cached = await getCachedShipmentsOffline();
            if (cached.length > 0) setShipments(cached);
          })
      );
    }

    if (canAccessPage(perms, 'fleet') || canAccessPage(perms, 'map')) {
      tasks.push(
        apiRequest<{ vehicles: FleetVehicle[] }>('/api/vehicles')
          .then((res) => {
            setVehicles(res.vehicles);
            void cacheOfflineSnapshot('vehicles', res.vehicles);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<FleetVehicle[]>('vehicles');
            if (Array.isArray(cached) && cached.length > 0) setVehicles(cached);
          })
      );
    }

    if (canAccessPage(perms, 'customers') || canAccessPage(perms, 'fleet')) {
      tasks.push(
        apiRequest<{ loadRequests: LoadRequest[] }>('/api/load-requests')
          .then((res) => {
            setLoadRequests(res.loadRequests);
            void cacheOfflineSnapshot('loadRequests', res.loadRequests);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<LoadRequest[]>('loadRequests');
            if (Array.isArray(cached) && cached.length > 0) setLoadRequests(cached);
          })
      );
    }

    if (canAccessPage(perms, 'customers')) {
      tasks.push(
        apiRequest<{ customers: CustomerCompany[] }>('/api/customers')
          .then((res) => {
            setCustomers(res.customers);
            void cacheOfflineSnapshot('customers', res.customers);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<CustomerCompany[]>('customers');
            if (Array.isArray(cached) && cached.length > 0) setCustomers(cached);
          })
      );
    }

    if (canAccessPage(perms, 'epod')) {
      tasks.push(
        apiRequest<{ epods: EpodSubmission[] }>('/api/epods')
          .then((res) => {
            setEpods(res.epods);
            void cacheOfflineSnapshot('epods', res.epods);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<EpodSubmission[]>('epods');
            if (Array.isArray(cached) && cached.length > 0) setEpods(cached);
          })
      );
    }

    if (canAccessPage(perms, 'inventory')) {
      tasks.push(
        apiRequest<{ inventory: InventoryItem[] }>('/api/inventory')
          .then((res) => {
            setInventory(res.inventory);
            void cacheOfflineSnapshot('inventory', res);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<{
              inventory: InventoryItem[];
            }>('inventory');
            if (cached?.inventory) {
              setInventory(cached.inventory);
            }
          })
      );
    }

    if (canAccessPage(perms, 'analytics')) {
      tasks.push(
        apiRequest<AnalyticsPayload>('/api/analytics/summary')
          .then((res) => {
            setAnalytics(res);
            void cacheOfflineSnapshot('analytics', res);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<AnalyticsPayload>('analytics');
            if (cached) setAnalytics(cached);
          })
      );
    }

    if (canAccessPage(perms, 'notifications')) {
      tasks.push(
        apiRequest<{ notifications: AlertNotification[]; alertRules: AlertRule[] }>('/api/notifications')
          .then((res) => {
            setNotifications(res.notifications);
            setAlertRules(res.alertRules);
            void cacheOfflineSnapshot('notifications', res);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<{
              notifications: AlertNotification[];
              alertRules: AlertRule[];
            }>('notifications');
            if (cached) {
              setNotifications(cached.notifications);
              setAlertRules(cached.alertRules);
            }
          })
      );
    }

    if (canAccessPage(perms, 'management')) {
      tasks.push(
        apiRequest<{ users: PublicSystemUser[]; roles: RolePreset[] }>('/api/management/users')
          .then((res) => {
            setSystemUsers(res.users);
            setRoles(res.roles);
            setUser((prev) => (prev ? res.users.find((u) => u.id === prev.id) ?? prev : prev));
            void cacheOfflineSnapshot('management_users', res);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<{
              users: PublicSystemUser[];
              roles: RolePreset[];
            }>('management_users');
            if (cached) {
              setSystemUsers(cached.users);
              setRoles(cached.roles);
            }
          }),
        apiRequest<{ history: HistoryActionEntry[] }>('/api/management/history')
          .then((res) => {
            setHistoryActions(res.history);
            void cacheOfflineSnapshot('management_history', res.history);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<HistoryActionEntry[]>('management_history');
            if (Array.isArray(cached)) setHistoryActions(cached);
          }),
        apiRequest<{ auditLogs: AuditLogEntry[] }>('/api/management/audit')
          .then((res) => {
            setAuditLogs(res.auditLogs);
            void cacheOfflineSnapshot('management_audit', res.auditLogs);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<AuditLogEntry[]>('management_audit');
            if (Array.isArray(cached)) setAuditLogs(cached);
          })
      );
    }

    if (canAccessPage(perms, 'settings')) {
      tasks.push(
        apiRequest<{ backups: BackupSnapshotMeta[]; encryptionEnabled: boolean }>('/api/backups')
          .then((res) => {
            setBackups(res.backups);
            void cacheOfflineSnapshot('backups', res);
          })
          .catch(async () => {
            const cached = await getOfflineSnapshot<{
              backups: BackupSnapshotMeta[];
              encryptionEnabled: boolean;
            }>('backups');
            if (cached) {
              setBackups(cached.backups);
            }
          })
      );
    }

    await Promise.all(tasks);
    await refreshPendingQueue();
  }, [refreshPendingQueue]);

  // Keep React UI live-synced with optimistic local writes and Firestore onSnapshot pushes
  useEffect(() => {
    if (!user || !effectiveRole) return;
    void loadWorkspaceData(effectiveRole);
    const unsub = subscribeWorkspaceChanges(() => {
      applyDbStateToReact(effectiveRole);
      if (canAccessPage(effectiveRole.permissions, 'analytics')) {
        void apiRequest<AnalyticsPayload>('/api/analytics/summary')
          .then((res) => setAnalytics(res))
          .catch(() => {});
      }
    });
    return unsub;
  }, [user?.id, effectiveRole?.id, applyDbStateToReact, loadWorkspaceData]);

  // Auto-sync offline ePOD queue when coming back online
  const handleSyncOfflineQueue = useCallback(async () => {
    if (!user || !effectiveRole) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await refreshPendingQueue();
      return;
    }
    const result = await syncPendingEpods();
    await refreshPendingQueue();
    if (result.synced > 0) {
      await loadWorkspaceData(effectiveRole);
    }
  }, [user, effectiveRole, refreshPendingQueue, loadWorkspaceData]);

  useEffect(() => {
    if (isOnline && user && effectiveRole && pendingEpods.length > 0) {
      void handleSyncOfflineQueue();
    }
  }, [isOnline, user, effectiveRole, pendingEpods.length, handleSyncOfflineQueue]);

  // Handle Super Admin Role Preview switch
  const handleChangePreviewRole = async (newRoleId: string) => {
    setPreviewRoleId(newRoleId);
    setPreviewRoleHeader(newRoleId || null);
    try {
      const me = await apiRequest<{
        user: PublicSystemUser;
        actualRole: RolePreset;
        role: RolePreset;
        roles: RolePreset[];
        settings: SystemSettings;
      }>('/api/auth/me');
      setEffectiveRole(me.role);
      setRoles(me.roles);
      setSettings(me.settings);
      // Ensure active page is permitted under previewed role
      if (!canAccessPage(me.role.permissions, activePage)) {
        const firstAllowed = ALL_NAV_ITEMS.find((item) => canAccessPage(me.role.permissions, item.id));
        if (firstAllowed) setActivePage(firstAllowed.id);
      }
      await loadWorkspaceData(me.role);
    } catch {
      // ignore preview error
    }
  };


  const handleLogout = () => {
    stopWorkspaceRealtimeSync();
    setWorkspaceSession(null);
    setAuthToken(null);
    setPreviewRoleHeader(null);
    setPreviewRoleId('');
    setUser(null);
    setActualRole(null);
    setEffectiveRole(null);
    void clearOfflineWorkspaceSnapshots();
    void signOutFirebase();
  };

  const handleWorkspaceMutation = useCallback(
    async (roleToUse: RolePreset) => {
      await loadWorkspaceData(roleToUse);
    },
    [loadWorkspaceData]
  );

  // Public Tracking Portal View (no login required)
  if (publicTrackCode !== null) {
    return (
      <LocaleProvider locale={locale}>
        <PublicTrackingPortal
          initialCode={publicTrackCode}
          onExit={() => {
            setPublicTrackCode(null);
            if (window.location.search.includes('track=')) {
              window.history.replaceState({}, '', window.location.pathname);
            }
          }}
        />
        <OfflineIndicator
          pendingCount={pendingEpods.length}
          bannerText={translate(locale, 'offline_banner')}
        />
      </LocaleProvider>
    );
  }

  if (!authChecked) {
    return (
      <LocaleProvider locale={locale}>
        <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 text-xs">
          <BrandLogo variant="vertical" size="lg" subtitle={tr(locale, 'Horn of Africa Freight')} />
          <span>{tr(locale, 'Initializing workspace...')}</span>
        </div>
      </LocaleProvider>
    );
  }

  if (!user || !effectiveRole || !settings) {
    return (
      <LocaleProvider locale={locale}>
        <LoginPage
          locale={locale}
          onChangeLocale={setLocale}
          darkMode={darkMode}
          onToggleDark={() => setThemeMode(darkMode ? 'light' : 'dark')}
          onOpenPublicTracking={(code) => setPublicTrackCode(code || 'SOM-2026-4810')}
          externalError={authError}
        />
        <OfflineIndicator
          pendingCount={pendingEpods.length}
          bannerText={translate(locale, 'offline_banner')}
        />
      </LocaleProvider>
    );
  }

  const unreadAlerts = notifications.filter((n) => !n.read).length;
  const activeOperatingHubs = resolveOperatingHubs(settings.operatingHubs, true);

  return (
    <LocaleProvider locale={locale}>
      <div className="h-dvh overflow-hidden flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <AppSidebar
        brandName={settings.companyName}
        locale={locale}
        activePage={activePage}
        effectiveRole={effectiveRole}
        user={user}
        unreadAlerts={unreadAlerts}
        mobileMenuOpen={mobileMenuOpen}
        onSelectPage={setActivePage}
        onCloseMobileMenu={() => setMobileMenuOpen(false)}
      />

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <AppHeader
          locale={locale}
          darkMode={darkMode}
          activePage={activePage}
          user={user}
          actualRole={actualRole}
          effectiveRole={effectiveRole}
          roles={roles}
          previewRoleId={previewRoleId}
          unreadAlerts={unreadAlerts}
          searchQuery={pageSearch[activePage] ?? ''}
          onSearchChange={(q) => setSearchForPage(activePage, q)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onSelectPage={setActivePage}
          onChangePreviewRole={(roleId) => void handleChangePreviewRole(roleId)}
          onChangeLocale={setLocale}
          onToggleDark={() => setThemeMode(darkMode ? 'light' : 'dark')}
          onLogout={handleLogout}
        />

        {/* Active Page Canvas — Independently scrollable with stable gutter */}
        <main className="flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
          <div className="p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {syncWarning && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 px-4 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3"
            >
              <span>{syncWarning}</span>
              <button
                type="button"
                onClick={() => setSyncWarning(null)}
                className="text-xs font-semibold underline shrink-0 cursor-pointer"
              >
                {tr(locale, 'Dismiss')}
              </button>
            </div>
          )}
          {activePage === 'map' && (
            <LiveMapWorkspace
              shipments={shipments}
              vehicles={vehicles}
              customers={customers}
              hubs={activeOperatingHubs}
              selectedShipmentId={selectedShipmentId}
              onSelectShipment={setSelectedShipmentId}
              onShipmentsChanged={() => void handleWorkspaceMutation(effectiveRole)}
              onOpenPublicTracking={(code) => setPublicTrackCode(code)}
              permissions={effectiveRole.permissions}
              locale={locale}
              currency={settings.currency}
              searchQuery={pageSearch.map ?? ''}
              onSearchChange={(q) => setSearchForPage('map', q)}
            />
          )}

          {activePage === 'customers' && (
            <CustomersPortal
              loadRequests={loadRequests}
              customers={customers}
              settings={settings}
              permissions={effectiveRole.permissions}
              currency={settings.currency}
              highlightedRequestId={highlightedRequestId}
              onDataChanged={() => void handleWorkspaceMutation(effectiveRole)}
              onJumpToShipment={(id) => {
                setSelectedShipmentId(id);
                setActivePage('map');
              }}
              searchQuery={pageSearch.customers ?? ''}
              onSearchChange={(q) => setSearchForPage('customers', q)}
            />
          )}

          {activePage === 'fleet' && (
            <FleetVehiclesPortal
              loadRequests={loadRequests}
              vehicles={vehicles}
              settings={settings}
              permissions={effectiveRole.permissions}
              currency={settings.currency}
              onDataChanged={() => void handleWorkspaceMutation(effectiveRole)}
              onJumpToShipment={(id) => {
                setSelectedShipmentId(id);
                setActivePage('map');
              }}
              searchQuery={pageSearch.fleet ?? ''}
              onSearchChange={(q) => setSearchForPage('fleet', q)}
            />
          )}

          {activePage === 'epod' && (
            <DriverEpodPortal
              shipments={shipments}
              epods={epods}
              pendingQueue={pendingEpods}
              companyName={settings.companyName}
              permissions={effectiveRole.permissions}
              onDataChanged={() => void handleWorkspaceMutation(effectiveRole)}
              onSyncQueue={() => void handleSyncOfflineQueue()}
              searchQuery={pageSearch.epod ?? ''}
              onSearchChange={(q) => setSearchForPage('epod', q)}
            />
          )}

          {activePage === 'inventory' && (
            <InventoryModule
              items={inventory}
              hubs={activeOperatingHubs}
              permissions={effectiveRole.permissions}
              onDataChanged={() => void handleWorkspaceMutation(effectiveRole)}
              searchQuery={pageSearch.inventory ?? ''}
              onSearchChange={(q) => setSearchForPage('inventory', q)}
            />
          )}

          {activePage === 'analytics' && (
            <AnalyticsDashboard
              analytics={analytics}
              companyName={settings.companyName}
              currency={settings.currency}
              permissions={effectiveRole.permissions}
              searchQuery={pageSearch.analytics ?? ''}
              onSearchChange={(q) => setSearchForPage('analytics', q)}
            />
          )}

          {activePage === 'notifications' && (
            <NotificationsPage
              notifications={notifications}
              alertRules={alertRules}
              permissions={effectiveRole.permissions}
              onDataChanged={() => void handleWorkspaceMutation(effectiveRole)}
              onJumpToShipment={(id) => {
                setSelectedShipmentId(id);
                setActivePage('map');
              }}
              onJumpToLoadRequest={(reqId) => {
                setHighlightedRequestId(reqId);
                setActivePage('customers');
              }}
              searchQuery={pageSearch.notifications ?? ''}
              onSearchChange={(q) => setSearchForPage('notifications', q)}
            />
          )}

          {activePage === 'management' && (
            <SystemManagementConsole
              users={systemUsers}
              roles={roles}
              vehicles={vehicles}
              historyActions={historyActions}
              auditLogs={auditLogs}
              permissions={effectiveRole.permissions}
              onDataChanged={() => void handleWorkspaceMutation(effectiveRole)}
              searchQuery={pageSearch.management ?? ''}
              onSearchChange={(q) => setSearchForPage('management', q)}
            />
          )}

          {activePage === 'settings' && (
            <SettingsPage
              settings={settings}
              user={user}
              backups={backups}
              backupEncryptionEnabled={backupEncryptionEnabled}
              permissions={effectiveRole.permissions}
              locale={locale}
              themeMode={themeMode}
              systemPrefersDark={systemPrefersDark}
              systemColor={systemColor}
              onChangeLocale={setLocale}
              onChangeThemeMode={setThemeMode}
              onChangeSystemColor={setSystemColor}
              onSettingsUpdated={(nextSettings) => setSettings(nextSettings)}
              onUserUpdated={(nextUser) => setUser(nextUser)}
              onDataChanged={() => void handleWorkspaceMutation(effectiveRole)}
              searchQuery={pageSearch.settings ?? ''}
              onSearchChange={(q) => setSearchForPage('settings', q)}
            />
          )}
          </div>
        </main>
      </div>

      <OfflineIndicator
        pendingCount={pendingEpods.length}
        onSyncNow={() => void handleSyncOfflineQueue()}
        bannerText={translate(locale, 'offline_banner')}
      />
      </div>
    </LocaleProvider>
  );
}
