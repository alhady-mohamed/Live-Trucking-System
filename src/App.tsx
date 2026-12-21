import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type {
  AlertNotification,
  AlertRule,
  AuditLogEntry,
  BackupSnapshotMeta,
  CustomerCompany,
  DriverLiveLocation,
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
  SystemUser,
} from './types/logistics.ts';
import {
  setAuthToken,
  setPreviewRoleHeader,
} from './lib/api.ts';
import {
  auth,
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
  type WorkspaceSection,
} from './lib/firestoreWorkspace.ts';
import {
  setWorkspaceSession,
} from './lib/workspaceRouter.ts';
import {
  getSavedDriverDuty,
  publishDriverLocation,
  saveDriverDuty,
  startDriverGpsWatch,
  stopDriverGpsWatch,
  subscribeActiveDriversForAdmin,
  type DriverGpsStatus,
} from './lib/driverTracking.ts';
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
import {
  canAccessPage,
  hasPermission,
  normalizePermissionMatrix,
} from './lib/rbac.ts';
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

const ANALYTICS_SECTIONS = new Set<WorkspaceSection>([
  'shipments',
  'loadRequests',
  'vehicles',
  'epods',
  'customers',
  'roles',
  'settings',
]);

function findMatchingSystemUser(
  users: SystemUser[],
  target: { id?: string; email?: string; username?: string }
): SystemUser | undefined {
  const emailLower = (target.email || '').trim().toLowerCase();
  const usernameLower = (target.username || '').trim().toLowerCase();
  const fbEmailLower = (auth.currentUser?.email || '').trim().toLowerCase();
  return (
    (target.id ? users.find((u) => u.id === target.id) : undefined) ||
    (emailLower ? users.find((u) => u.email.toLowerCase() === emailLower) : undefined) ||
    (fbEmailLower ? users.find((u) => u.email.toLowerCase() === fbEmailLower) : undefined) ||
    (usernameLower && usernameLower !== 'admin'
      ? users.find((u) => u.username.toLowerCase() === usernameLower)
      : undefined)
  );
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

  const userRef = useRef<PublicSystemUser | null>(null);
  const actualRoleRef = useRef<RolePreset | null>(null);
  const effectiveRoleRef = useRef<RolePreset | null>(null);
  const previewRoleIdRef = useRef<string>('');
  const activePageRef = useRef<RbacPageId>('map');
  const analyticsRefreshScheduledRef = useRef(false);

  userRef.current = user;
  actualRoleRef.current = actualRole;
  effectiveRoleRef.current = effectiveRole;
  previewRoleIdRef.current = previewRoleId;
  activePageRef.current = activePage;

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
  const [driverOnDuty, setDriverOnDuty] = useState<boolean>(true);
  const [driverGpsStatus, setDriverGpsStatus] = useState<DriverGpsStatus>('idle');
  const [activeDrivers, setActiveDrivers] = useState<DriverLiveLocation[]>([]);
  const [selfDriverFix, setSelfDriverFix] = useState<DriverLiveLocation | null>(null);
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

  // Sync appearance and language preferences immediately across open browser tabs
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key === 'sahan_theme' && isValidThemeMode(event.newValue)) {
        setThemeMode(event.newValue);
      } else if (event.key === 'sahan_accent_color' && isValidSystemColor(event.newValue)) {
        setSystemColor(event.newValue);
      } else if (
        event.key === 'sahan_locale' &&
        event.newValue &&
        event.newValue in LOCALE_LABELS
      ) {
        setLocale(event.newValue as LocaleCode);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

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
    const perms = normalizePermissionMatrix(roleToUse.permissions, roleToUse.id);
    setRoles(
      dbState.roles.map((r) => ({
        ...r,
        locked: r.id === 'role-super-admin',
        permissions: normalizePermissionMatrix(r.permissions, r.id),
      }))
    );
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
      const matched = findMatchingSystemUser(dbState.users, {
        id: fbUser.uid,
        email: emailLower,
      });
      if (matched && (matched.status === 'Locked' || matched.status === 'Disabled')) {
        setAuthError(`This account is ${matched.status}. Contact your administrator.`);
        setUser(null);
        setAuthChecked(true);
        void signOutFirebase();
        return;
      }
      setAuthError(null);
      const normalizedRoles: RolePreset[] = dbState.roles.map((r) => ({
        ...r,
        locked: r.id === 'role-super-admin',
        permissions: normalizePermissionMatrix(r.permissions, r.id),
      }));
      const superRole =
        normalizedRoles.find((r) => r.id === 'role-super-admin') || normalizedRoles[0];
      const matchedRole = matched
        ? normalizedRoles.find((r) => r.id === matched.roleId) || superRole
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
            setUser((prev) => {
              if (!prev) return prev;
              const match =
                res.users.find((u) => u.id === prev.id) ||
                res.users.find((u) => u.email.toLowerCase() === prev.email.toLowerCase()) ||
                (prev.username && prev.username.toLowerCase() !== 'admin'
                  ? res.users.find((u) => u.username.toLowerCase() === prev.username.toLowerCase())
                  : undefined);
              return match ?? prev;
            });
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

  const scheduleAnalyticsRefresh = useCallback((roleToUse: RolePreset) => {
    if (!canAccessPage(roleToUse.permissions, 'analytics')) return;
    if (analyticsRefreshScheduledRef.current) return;
    analyticsRefreshScheduledRef.current = true;
    queueMicrotask(() => {
      analyticsRefreshScheduledRef.current = false;
      const latestRole = effectiveRoleRef.current || roleToUse;
      if (!canAccessPage(latestRole.permissions, 'analytics')) return;
      void apiRequest<AnalyticsPayload>('/api/analytics/summary')
        .then((res) => setAnalytics(res))
        .catch(() => {});
    });
  }, []);

  const syncIdentityFromDb = useCallback((): RolePreset | null => {
    const currentUser = userRef.current;
    const currentActual = actualRoleRef.current;
    const currentEffective = effectiveRoleRef.current;
    if (!currentUser || !currentActual || !currentEffective) return null;

    const dbState = getWorkspaceDb();
    const matchedUser = findMatchingSystemUser(dbState.users, currentUser);

    // Immediately terminate active session if account is locked or disabled
    if (matchedUser && (matchedUser.status === 'Locked' || matchedUser.status === 'Disabled')) {
      stopWorkspaceRealtimeSync();
      setWorkspaceSession(null);
      setAuthToken(null);
      setPreviewRoleHeader(null);
      setPreviewRoleId('');
      setAuthError(`This account is ${matchedUser.status}. Contact your administrator.`);
      setUser(null);
      setActualRole(null);
      setEffectiveRole(null);
      void clearOfflineWorkspaceSnapshots();
      void signOutFirebase();
      return null;
    }

    const fbPhotoFallback =
      matchedUser &&
      auth.currentUser &&
      (auth.currentUser.uid === matchedUser.id ||
        (auth.currentUser.email || '').toLowerCase() === matchedUser.email.toLowerCase())
        ? auth.currentUser.photoURL || undefined
        : undefined;
    const freshUser: PublicSystemUser = matchedUser
      ? {
          ...currentUser,
          ...toPublicUser(matchedUser),
          fullName: matchedUser.fullName || currentUser.fullName,
          avatarUrl: matchedUser.avatarUrl || fbPhotoFallback,
        }
      : currentUser;

    const normalizedRoles: RolePreset[] = dbState.roles.map((r) => ({
      ...r,
      locked: r.id === 'role-super-admin',
      permissions: normalizePermissionMatrix(r.permissions, r.id),
    }));
    const targetRoleId = matchedUser?.roleId || currentActual.id;
    const freshActualRole =
      normalizedRoles.find((r) => r.id === targetRoleId) || normalizedRoles[0] || currentActual;

    let activePreviewId = previewRoleIdRef.current;
    if (freshActualRole.id !== 'role-super-admin' && activePreviewId) {
      activePreviewId = '';
      setPreviewRoleId('');
      setPreviewRoleHeader(null);
    }

    const previewRole =
      freshActualRole.id === 'role-super-admin' && activePreviewId
        ? normalizedRoles.find((r) => r.id === activePreviewId)
        : undefined;
    const freshEffectiveRole = previewRole || freshActualRole;

    const userChanged =
      freshUser.roleId !== currentUser.roleId ||
      freshUser.roleName !== currentUser.roleName ||
      freshUser.fullName !== currentUser.fullName ||
      freshUser.username !== currentUser.username ||
      freshUser.email !== currentUser.email ||
      freshUser.phone !== currentUser.phone ||
      freshUser.terminal !== currentUser.terminal ||
      freshUser.region !== currentUser.region ||
      freshUser.status !== currentUser.status ||
      freshUser.avatarUrl !== currentUser.avatarUrl ||
      freshUser.linkedDriverId !== currentUser.linkedDriverId ||
      freshUser.updatedAt !== currentUser.updatedAt;

    const actualChanged =
      freshActualRole.id !== currentActual.id ||
      freshActualRole.name !== currentActual.name ||
      JSON.stringify(freshActualRole.permissions) !== JSON.stringify(currentActual.permissions);

    const effectiveChanged =
      freshEffectiveRole.id !== currentEffective.id ||
      freshEffectiveRole.name !== currentEffective.name ||
      JSON.stringify(freshEffectiveRole.permissions) !==
        JSON.stringify(currentEffective.permissions);

    userRef.current = freshUser;
    actualRoleRef.current = freshActualRole;
    effectiveRoleRef.current = freshEffectiveRole;

    setWorkspaceSession({
      user: freshUser,
      actualRole: freshActualRole,
      effectiveRole: freshEffectiveRole,
    });

    if (userChanged) setUser(freshUser);
    if (actualChanged) setActualRole(freshActualRole);
    if (effectiveChanged) {
      setEffectiveRole(freshEffectiveRole);
      void loadWorkspaceData(freshEffectiveRole);
    }

    // Immediately move the user off any page whose access was revoked
    if (!canAccessPage(freshEffectiveRole.permissions, activePageRef.current)) {
      const firstAllowed = ALL_NAV_ITEMS.find((item) =>
        canAccessPage(freshEffectiveRole.permissions, item.id)
      );
      if (firstAllowed) {
        setActivePage(firstAllowed.id);
      }
    }

    return freshEffectiveRole;
  }, [loadWorkspaceData]);

  // Keep React UI, user role, and RBAC permissions live-synced with local writes and Firestore onSnapshot pushes
  useEffect(() => {
    if (!user || !effectiveRole) return;
    void loadWorkspaceData(effectiveRole);
    const unsub = subscribeWorkspaceChanges((changedSections) => {
      const currentEffective = effectiveRoleRef.current;
      if (!userRef.current || !actualRoleRef.current || !currentEffective) return;

      const shouldCheckIdentity =
        !changedSections ||
        changedSections.includes('users') ||
        changedSections.includes('roles');

      let freshEffectiveRole = currentEffective;

      if (shouldCheckIdentity) {
        const synced = syncIdentityFromDb();
        if (!synced) return;
        freshEffectiveRole = synced;
      }

      applyDbStateToReact(freshEffectiveRole);

      const shouldRefreshAnalytics =
        !changedSections || changedSections.some((s) => ANALYTICS_SECTIONS.has(s));
      if (shouldRefreshAnalytics) {
        scheduleAnalyticsRefresh(freshEffectiveRole);
      }
    });
    return unsub;
  }, [user?.id, applyDbStateToReact, loadWorkspaceData, scheduleAnalyticsRefresh, syncIdentityFromDb]);

  const isDriverAccount =
    actualRole?.id === 'role-driver' || effectiveRole?.id === 'role-driver';
  const canSeeExactDriverLocations = hasPermission(
    effectiveRole?.permissions,
    'map',
    'active_drivers',
    'read'
  );

  // Sync saved duty flag whenever a driver signs in
  useEffect(() => {
    if (!user || !isDriverAccount) return;
    setDriverOnDuty(getSavedDriverDuty(user.id));
  }, [user?.id, isDriverAccount]);

  // Automatically start/stop live GPS watch for Driver role (zero extra in-app prompts)
  useEffect(() => {
    if (!user || !isDriverAccount) {
      stopDriverGpsWatch();
      setDriverGpsStatus('idle');
      return;
    }
    const linkedVehicle = vehicles.find(
      (v) =>
        v.id === user.linkedDriverId ||
        v.driverName.toLowerCase() === user.fullName.toLowerCase()
    );
    if (!driverOnDuty) {
      stopDriverGpsWatch();
      setDriverGpsStatus('idle');
      if (selfDriverFix) {
        void publishDriverLocation({
          user,
          linkedVehicle,
          isOnDuty: false,
          lat: selfDriverFix.lat,
          lng: selfDriverFix.lng,
          speedKmh: 0,
          heading: selfDriverFix.heading,
          force: true,
        });
      }
      return;
    }
    startDriverGpsWatch({
      user,
      linkedVehicle,
      onStatus: setDriverGpsStatus,
      onFix: (fix) => {
        setSelfDriverFix(fix);
      },
    });
    return () => {
      stopDriverGpsWatch();
    };
  }, [user?.id, isDriverAccount, driverOnDuty, vehicles.length]);

  // Live subscription to active driver locations for Super Admin & Operations Director
  useEffect(() => {
    if (!user || !canSeeExactDriverLocations) {
      setActiveDrivers([]);
      return;
    }
    const unsub = subscribeActiveDriversForAdmin((list) => {
      setActiveDrivers(list);
    });
    return () => unsub();
  }, [user?.id, canSeeExactDriverLocations]);

  const handleToggleDriverDuty = useCallback(() => {
    if (!user) return;
    setDriverOnDuty((prev) => {
      const next = !prev;
      saveDriverDuty(user.id, next);
      return next;
    });
  }, [user?.id]);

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
      const syncedRole = syncIdentityFromDb() || roleToUse;
      applyDbStateToReact(syncedRole);
      scheduleAnalyticsRefresh(syncedRole);
      await refreshPendingQueue();
    },
    [syncIdentityFromDb, applyDbStateToReact, scheduleAnalyticsRefresh, refreshPendingQueue]
  );

  const handleSelectPage = useCallback(
    (page: RbacPageId) => {
      if (effectiveRole && !canAccessPage(effectiveRole.permissions, page)) {
        return;
      }
      setActivePage(page);
    },
    [effectiveRole]
  );

  // Continuously redirect away from any page whose access is revoked
  useEffect(() => {
    if (!effectiveRole) return;
    if (!canAccessPage(effectiveRole.permissions, activePage)) {
      const firstAllowed = ALL_NAV_ITEMS.find((item) =>
        canAccessPage(effectiveRole.permissions, item.id)
      );
      if (firstAllowed && firstAllowed.id !== activePage) {
        setActivePage(firstAllowed.id);
      }
    }
  }, [effectiveRole, activePage]);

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
        onSelectPage={handleSelectPage}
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
          onSelectPage={handleSelectPage}
          onChangePreviewRole={(roleId) => void handleChangePreviewRole(roleId)}
          onChangeLocale={setLocale}
          onToggleDark={() => setThemeMode(darkMode ? 'light' : 'dark')}
          onLogout={handleLogout}
          driverOnDuty={driverOnDuty}
          driverGpsStatus={driverGpsStatus}
          onToggleDriverDuty={handleToggleDriverDuty}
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
          {!canAccessPage(effectiveRole.permissions, activePage) ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1526] px-6 py-16 text-center shadow-sm">
              <div className="h-12 w-12 rounded-full bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-600 dark:text-amber-400 mb-4">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                {tr(locale, 'Access Restricted')}
              </h2>
              <p className="mt-1.5 max-w-md text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {tr(locale, 'Your role permissions have been updated. You no longer have access to this module.')}
              </p>
            </div>
          ) : (
            <>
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
              activeDrivers={
                selfDriverFix && isDriverAccount && driverOnDuty
                  ? [
                      selfDriverFix,
                      ...activeDrivers.filter((d) => d.uid !== selfDriverFix.uid),
                    ]
                  : activeDrivers
              }
              showExactDriverLocation={canSeeExactDriverLocations}
              driverGpsStatus={isDriverAccount ? driverGpsStatus : 'idle'}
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
              onJumpToShipment={
                canAccessPage(effectiveRole.permissions, 'map')
                  ? (id) => {
                      setSelectedShipmentId(id);
                      handleSelectPage('map');
                    }
                  : undefined
              }
              searchQuery={pageSearch.customers ?? ''}
              onSearchChange={(q) => setSearchForPage('customers', q)}
            />
          )}

          {activePage === 'fleet' && (
            <FleetVehiclesPortal
              loadRequests={loadRequests}
              vehicles={vehicles}
              shipments={shipments}
              user={user ?? undefined}
              effectiveRoleId={effectiveRole.id}
              actualRoleId={actualRole?.id}
              settings={settings}
              permissions={effectiveRole.permissions}
              currency={settings.currency}
              onDataChanged={() => void handleWorkspaceMutation(effectiveRole)}
              onJumpToShipment={
                canAccessPage(effectiveRole.permissions, 'map')
                  ? (id) => {
                      setSelectedShipmentId(id);
                      handleSelectPage('map');
                    }
                  : undefined
              }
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
              onJumpToShipment={
                canAccessPage(effectiveRole.permissions, 'map')
                  ? (id) => {
                      setSelectedShipmentId(id);
                      handleSelectPage('map');
                    }
                  : undefined
              }
              onJumpToLoadRequest={
                canAccessPage(effectiveRole.permissions, 'customers')
                  ? (reqId) => {
                      setHighlightedRequestId(reqId);
                      handleSelectPage('customers');
                    }
                  : undefined
              }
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
              onUserUpdated={(nextUser) => {
                userRef.current = nextUser;
                setUser(nextUser);
                if (actualRoleRef.current && effectiveRoleRef.current) {
                  setWorkspaceSession({
                    user: nextUser,
                    actualRole: actualRoleRef.current,
                    effectiveRole: effectiveRoleRef.current,
                  });
                }
              }}
              onDataChanged={() => void handleWorkspaceMutation(effectiveRole)}
              searchQuery={pageSearch.settings ?? ''}
              onSearchChange={(q) => setSearchForPage('settings', q)}
            />
          )}
            </>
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
