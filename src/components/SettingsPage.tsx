import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Copy,
  DatabaseBackup,
  Download,
  Eye,
  EyeOff,
  Fingerprint,
  Globe,
  KeyRound,
  Layers,
  Mail,
  MapPin,
  Monitor,
  Moon,
  Palette,
  Pencil,
  Phone,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Sun,
  UserCheck,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BackupSnapshotMeta,
  CurrencyCode,
  LocaleCode,
  PublicSystemUser,
  RolePermissionMatrix,
  SystemSettings,
} from '../types/logistics.ts';
import { apiDownloadBlob, apiRequest } from '../lib/api.ts';
import {
  getSystemColorPreset,
  SYSTEM_COLOR_PRESETS,
  type SystemColorId,
  type ThemeMode,
} from '../lib/appearance.ts';
import { LOCALE_ENGLISH_NAMES, LOCALE_LABELS, translate } from '../lib/i18n.ts';
import { hasPermission } from '../lib/rbac.ts';
import { SOMALI_HUBS } from '../lib/somaliaCorridors.ts';
import {
  BrandLogo,
  buildBrandLogoSvg,
  type BrandLogoVariant,
} from './BrandLogo.tsx';
import { FormModal } from './FormModal.tsx';
import {
  BANNER_GLASS_PRIMARY_BTN,
  BANNER_GLASS_SECONDARY_BTN,
  PageTabBar,
} from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch, ToolbarSelect } from './PageToolbar.tsx';
import { useTranslation } from '../context/LocaleContext.tsx';

interface CloudCollectionCounts {
  shipments: number;
  customers: number;
  loadRequests: number;
  vehicles: number;
  epods: number;
  inventory: number;
  analyticsSnapshots: number;
  notifications: number;
  alertRules: number;
  users: number;
  roles: number;
  historyActions: number;
  auditLogs: number;
  organizations: number;
  backups: number;
}

interface CloudStatusResponse {
  configured: boolean;
  projectId: string;
  databaseId: string;
  connected: boolean;
  permissionDenied: boolean;
  error: string | null;
  lastSyncedAt: string | null;
  lastWrittenDocs: number;
  counts: CloudCollectionCounts;
  localCounts: CloudCollectionCounts;
}

interface CloudSyncResponse {
  syncedAt: string;
  writtenDocs: number;
  deletedDocs: number;
  collectionsSynced: number;
  status: CloudStatusResponse;
}

interface SettingsPageProps {
  settings: SystemSettings;
  user: PublicSystemUser;
  backups: BackupSnapshotMeta[];
  backupEncryptionEnabled: boolean;
  permissions: RolePermissionMatrix;
  locale: LocaleCode;
  themeMode: ThemeMode;
  systemPrefersDark: boolean;
  systemColor: SystemColorId;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onChangeLocale: (loc: LocaleCode) => void;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onChangeSystemColor: (color: SystemColorId) => void;
  onSettingsUpdated: (settings: SystemSettings) => void;
  onUserUpdated: (user: PublicSystemUser) => void;
  onDataChanged: () => void;
}

type FeedbackState = {
  tone: 'success' | 'error';
  text: string;
} | null;

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'OP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const COLOR_SWATCH_CLASSES: Record<
  SystemColorId,
  { primary: string; hover: string; darkAccent: string }
> = {
  ocean: {
    primary: 'bg-[#0F4C81]',
    hover: 'bg-[#0C3D68]',
    darkAccent: 'bg-[#38BDF8]',
  },
  indigo: {
    primary: 'bg-[#3730A3]',
    hover: 'bg-[#312E81]',
    darkAccent: 'bg-[#818CF8]',
  },
  emerald: {
    primary: 'bg-[#047857]',
    hover: 'bg-[#065F46]',
    darkAccent: 'bg-[#34D399]',
  },
  amber: {
    primary: 'bg-[#B45309]',
    hover: 'bg-[#92400E]',
    darkAccent: 'bg-[#FBBF24]',
  },
  crimson: {
    primary: 'bg-[#BE123C]',
    hover: 'bg-[#9F1239]',
    darkAccent: 'bg-[#FB7185]',
  },
  slate: {
    primary: 'bg-[#1E293B]',
    hover: 'bg-[#0F172A]',
    darkAccent: 'bg-[#94A3B8]',
  },
};

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  user,
  backups,
  backupEncryptionEnabled,
  permissions,
  locale,
  themeMode,
  systemPrefersDark,
  systemColor,
  searchQuery: controlledSearch,
  onSearchChange,
  onChangeLocale,
  onChangeThemeMode,
  onChangeSystemColor,
  onSettingsUpdated,
  onUserUpdated,
  onDataChanged,
}) => {
  const { tr, tVal } = useTranslation();
  const canEditGeneral = hasPermission(permissions, 'settings', 'general', 'update');
  const canBackupsRead = hasPermission(permissions, 'settings', 'backups', 'read');
  const canBackupsWrite = hasPermission(permissions, 'settings', 'backups', 'write');
  const canBackupsRestore = hasPermission(permissions, 'settings', 'backups', 'update');

  const [activeTab, setActiveTab] = useState<
    'company' | 'appearance' | 'profile' | 'cloud_backups'
  >('company');
  const [cloudStatus, setCloudStatus] = useState<CloudStatusResponse | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);

  const loadCloudStatus = useCallback(async () => {
    setCloudLoading(true);
    try {
      const res = await apiRequest<CloudStatusResponse>('/api/cloud/status');
      setCloudStatus(res);
    } catch (err) {
      setCloudStatus((prev) =>
        prev
          ? {
              ...prev,
              connected: false,
              error: err instanceof Error ? err.message : 'Unable to check Cloud Firestore status.',
            }
          : null
      );
    } finally {
      setCloudLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'cloud_backups') {
      void loadCloudStatus();
    }
  }, [activeTab, loadCloudStatus]);

  const [logoSurfaceTone, setLogoSurfaceTone] = useState<'light' | 'dark' | 'mono'>('light');
  const [localSearch, setLocalSearch] = useState('');
  const backupQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setBackupQuery = onSearchChange ?? setLocalSearch;
  const [backupTriggerFilter, setBackupTriggerFilter] = useState<'all' | 'manual' | 'auto'>('all');

  // Company & Workflow state
  const [companyName, setCompanyName] = useState(settings.companyName);
  const [hotlinePhone, setHotlinePhone] = useState(settings.hotlinePhone);
  const [supportEmail, setSupportEmail] = useState(settings.supportEmail);
  const [headquartersCity, setHeadquartersCity] = useState(settings.headquartersCity);
  const [defaultLocale, setDefaultLocale] = useState<LocaleCode>(settings.defaultLocale);
  const [currency, setCurrency] = useState<CurrencyCode>(settings.currency);
  const [requireAdminApprovalForLoads, setRequireAdminApprovalForLoads] = useState(
    settings.requireAdminApprovalForLoads
  );
  const [onlyIdleVehiclesCanApply, setOnlyIdleVehiclesCanApply] = useState(
    settings.onlyIdleVehiclesCanApply
  );
  const [autoDispatchShipmentOnAccept, setAutoDispatchShipmentOnAccept] = useState(
    settings.autoDispatchShipmentOnAccept
  );
  const [autoDailyBackups, setAutoDailyBackups] = useState(settings.autoDailyBackups);

  // Personal Profile & Passkey state
  const [fullName, setFullName] = useState(user.fullName);
  const [phone, setPhone] = useState(user.phone);
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [copiedNewPassword, setCopiedNewPassword] = useState(false);
  const [passkeyLabel, setPasskeyLabel] = useState('Workstation Touch ID / Security Key');

  const [showCompanyModal, setShowCompanyModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showPasskeyModal, setShowPasskeyModal] = useState(false);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  const filteredBackups = useMemo(() => {
    const q = backupQuery.trim().toLowerCase();
    return backups.filter((b) => {
      if (backupTriggerFilter !== 'all' && b.trigger !== backupTriggerFilter) return false;
      return !q || b.id.toLowerCase().includes(q) || b.sha256.toLowerCase().includes(q);
    });
  }, [backups, backupQuery, backupTriggerFilter]);

  const openCompanyModal = () => {
    setCompanyName(settings.companyName);
    setHotlinePhone(settings.hotlinePhone);
    setSupportEmail(settings.supportEmail);
    setHeadquartersCity(settings.headquartersCity);
    setDefaultLocale(settings.defaultLocale);
    setCurrency(settings.currency);
    setRequireAdminApprovalForLoads(settings.requireAdminApprovalForLoads);
    setOnlyIdleVehiclesCanApply(settings.onlyIdleVehiclesCanApply);
    setAutoDispatchShipmentOnAccept(settings.autoDispatchShipmentOnAccept);
    setAutoDailyBackups(settings.autoDailyBackups);
    setShowCompanyModal(true);
  };

  const openProfileModal = () => {
    setFullName(user.fullName);
    setPhone(user.phone);
    setNewPassword('');
    setShowNewPassword(false);
    setCopiedNewPassword(false);
    setShowProfileModal(true);
  };

  const handleGeneratePassword = () => {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const symbols = '!@#$%&*?';
    const all = upper + lower + digits + symbols;
    const randomIndex = (max: number): number => {
      const buf = new Uint32Array(1);
      window.crypto.getRandomValues(buf);
      return buf[0] % max;
    };
    const chars = [
      upper[randomIndex(upper.length)],
      upper[randomIndex(upper.length)],
      lower[randomIndex(lower.length)],
      lower[randomIndex(lower.length)],
      digits[randomIndex(digits.length)],
      digits[randomIndex(digits.length)],
      symbols[randomIndex(symbols.length)],
    ];
    while (chars.length < 14) {
      chars.push(all[randomIndex(all.length)]);
    }
    for (let i = chars.length - 1; i > 0; i--) {
      const j = randomIndex(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    setNewPassword(chars.join(''));
    setShowNewPassword(true);
    setCopiedNewPassword(false);
  };

  const handleCopyNewPassword = async () => {
    if (!newPassword) return;
    try {
      await navigator.clipboard.writeText(newPassword);
      setCopiedNewPassword(true);
      window.setTimeout(() => setCopiedNewPassword(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const passwordStrength = useMemo(() => {
    if (!newPassword) return null;
    let score = 0;
    if (newPassword.length >= 8) score += 1;
    if (newPassword.length >= 12) score += 1;
    if (/[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword)) score += 1;
    if (/[0-9]/.test(newPassword) && /[^A-Za-z0-9]/.test(newPassword)) score += 1;
    if (score <= 1) return { level: 1, label: 'Weak', barClass: 'bg-rose-500', textClass: 'text-rose-600 dark:text-rose-400' };
    if (score === 2) return { level: 2, label: 'Fair', barClass: 'bg-amber-500', textClass: 'text-amber-600 dark:text-amber-400' };
    if (score === 3) return { level: 3, label: 'Good', barClass: 'bg-sky-500', textClass: 'text-sky-600 dark:text-sky-400' };
    return { level: 4, label: 'Strong', barClass: 'bg-emerald-500', textClass: 'text-emerald-600 dark:text-emerald-400' };
  }, [newPassword]);

  const handleSaveCompanySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ settings: SystemSettings }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          companyName,
          hotlinePhone,
          supportEmail,
          headquartersCity,
          defaultLocale,
          currency,
          requireAdminApprovalForLoads,
          onlyIdleVehiclesCanApply,
          autoDispatchShipmentOnAccept,
          autoDailyBackups,
        }),
      });
      onSettingsUpdated(res.settings);
      onChangeLocale(res.settings.defaultLocale);
      setShowCompanyModal(false);
      setFeedback({ tone: 'success', text: tr('Company profile and workflow rules saved.') });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to save settings.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ user: PublicSystemUser }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName,
          phone,
          terminal: user.terminal || '',
          newPassword: newPassword || undefined,
        }),
      });
      setNewPassword('');
      onUserUpdated(res.user);
      setShowProfileModal(false);
      setFeedback({ tone: 'success', text: tr('Personal profile updated.') });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to update profile.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleEnrollPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const options = await apiRequest<Parameters<typeof startRegistration>[0]['optionsJSON']>(
        '/api/auth/passkey/register-options',
        { method: 'POST' }
      );
      const attResp = await startRegistration({ optionsJSON: options });
      const res = await apiRequest<{ verified: boolean; user: PublicSystemUser }>(
        '/api/auth/passkey/register-verify',
        {
          method: 'POST',
          body: JSON.stringify({ response: attResp, label: passkeyLabel }),
        }
      );
      onUserUpdated(res.user);
      setShowPasskeyModal(false);
      setFeedback({ tone: 'success', text: tr('Biometric WebAuthn Passkey enrolled and verified.') });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : tr('Passkey enrollment cancelled or unsupported on this browser.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ backup: BackupSnapshotMeta }>('/api/backups/create', {
        method: 'POST',
      });
      setFeedback({
        tone: 'success',
        text: tr('Created backup snapshot {0} (SHA-256 verified).', res.backup.id),
      });
      onDataChanged();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Backup creation failed.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadBackup = async (meta: BackupSnapshotMeta) => {
    try {
      await apiDownloadBlob(`/api/backups/${meta.id}/download`, meta.fileName);
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Backup download failed.'),
      });
    }
  };

  const handleRestoreBackup = async (meta: BackupSnapshotMeta) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ restored: boolean; settings: SystemSettings }>(
        `/api/backups/${meta.id}/restore`,
        { method: 'POST' }
      );
      onSettingsUpdated(res.settings);
      onDataChanged();
      setFeedback({
        tone: 'success',
        text: tr('Restored datastore from verified snapshot {0}.', meta.id),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Restore failed.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadLogoSvg = (
    variant: BrandLogoVariant,
    tone: 'light' | 'dark' | 'mono'
  ) => {
    const svg = buildBrandLogoSvg({
      variant,
      tone,
      name: settings.companyName.split(' ').slice(0, 2).join(' ') || 'Sahan Xamuul',
      subtitle: 'Horn of Africa Freight',
    });
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sahan-xamuul-${variant}-${tone}.svg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setFeedback({
      tone: 'success',
      text: tr('Downloaded {0} logo SVG ({1} surface).', tVal(variant), tVal(tone)),
    });
  };

  const workflowRules = [
    {
      title: tr('Load Publishing Gate'),
      description: tr('Require Admin/Dispatcher approval before publishing customer load requests'),
      enabled: settings.requireAdminApprovalForLoads,
    },
    {
      title: tr('Idle Fleet Eligibility'),
      description: tr('Only idle (Available) trucks can apply or bid on published loads'),
      enabled: settings.onlyIdleVehiclesCanApply,
    },
    {
      title: tr('Automated Bid Dispatch'),
      description: tr('Automatically dispatch linked SOM-2026 shipment when a carrier bid is accepted'),
      enabled: settings.autoDispatchShipmentOnAccept,
    },
    {
      title: tr('Scheduled Daily Snapshots'),
      description: tr('Enable automated daily JSON backup snapshots with SHA-256 verification'),
      enabled: settings.autoDailyBackups,
    },
  ];

  const cloudMetrics = [
    { label: tr('Cloud Shipments'), path: '/shipments', value: cloudStatus?.counts.shipments ?? 0, local: cloudStatus?.localCounts.shipments ?? 0 },
    { label: tr('Cloud Customers'), path: '/customers', value: cloudStatus?.counts.customers ?? 0, local: cloudStatus?.localCounts.customers ?? 0 },
    { label: tr('Load Requests'), path: '/loadRequests', value: cloudStatus?.counts.loadRequests ?? 0, local: cloudStatus?.localCounts.loadRequests ?? 0 },
    { label: tr('Cloud Vehicles'), path: '/vehicles', value: cloudStatus?.counts.vehicles ?? 0, local: cloudStatus?.localCounts.vehicles ?? 0 },
    { label: tr('Verified ePODs'), path: '/epods', value: cloudStatus?.counts.epods ?? 0, local: cloudStatus?.localCounts.epods ?? 0 },
    { label: tr('Warehouse SKUs'), path: '/inventory', value: cloudStatus?.counts.inventory ?? 0, local: cloudStatus?.localCounts.inventory ?? 0 },
    { label: tr('Analytics KPIs'), path: '/analyticsSnapshots', value: cloudStatus?.counts.analyticsSnapshots ?? 0, local: cloudStatus?.localCounts.analyticsSnapshots ?? 0 },
    { label: tr('Notifications'), path: '/notifications', value: cloudStatus?.counts.notifications ?? 0, local: cloudStatus?.localCounts.notifications ?? 0 },
    { label: tr('Alert Rules'), path: '/alertRules', value: cloudStatus?.counts.alertRules ?? 0, local: cloudStatus?.localCounts.alertRules ?? 0 },
    { label: tr('System Users'), path: '/users', value: cloudStatus?.counts.users ?? 0, local: cloudStatus?.localCounts.users ?? 0 },
    { label: tr('RBAC Roles'), path: '/roles', value: cloudStatus?.counts.roles ?? 0, local: cloudStatus?.localCounts.roles ?? 0 },
    { label: tr('Action History'), path: '/historyActions', value: cloudStatus?.counts.historyActions ?? 0, local: cloudStatus?.localCounts.historyActions ?? 0 },
    { label: tr('Audit Logs'), path: '/auditLogs', value: cloudStatus?.counts.auditLogs ?? 0, local: cloudStatus?.localCounts.auditLogs ?? 0 },
    { label: tr('Org Settings'), path: '/organizations', value: cloudStatus?.counts.organizations ?? 0, local: cloudStatus?.localCounts.organizations ?? 0 },
    { label: tr('Cloud Backups'), path: '/backups', value: cloudStatus?.counts.backups ?? 0, local: cloudStatus?.localCounts.backups ?? 0 },
  ];

  const handleServerCloudSync = async () => {
    setCloudSyncing(true);
    setFeedback(null);
    try {
      const res = await apiRequest<CloudSyncResponse>('/api/cloud/sync', {
        method: 'POST',
      });
      setCloudStatus(res.status);
      if (res.status.connected) {
        setFeedback({
          tone: 'success',
          text: tr(
            'Synced {0} Firestore collections across all pages ({1} documents written).',
            res.collectionsSynced,
            res.writtenDocs
          ),
        });
      } else {
        setFeedback({
          tone: 'error',
          text: res.status.error || tr('Firestore sync failed.'),
        });
      }
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Firestore sync failed.'),
      });
    } finally {
      setCloudSyncing(false);
    }
  };

  const activePreset = getSystemColorPreset(systemColor);

  const handleSetOrgDefaultLocale = async (targetLocale: LocaleCode) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ settings: SystemSettings }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          defaultLocale: targetLocale,
        }),
      });
      onSettingsUpdated(res.settings);
      setDefaultLocale(res.settings.defaultLocale);
      setFeedback({
        tone: 'success',
        text: tr('Organization default language updated to {0}.', LOCALE_LABELS[targetLocale]),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to update default language.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleResetAppearance = () => {
    onChangeThemeMode('light');
    onChangeSystemColor('ocean');
    onChangeLocale(settings.defaultLocale);
    setFeedback({
      tone: 'success',
      text: tr(
        'Appearance reset to Light theme, Ocean Navy, and {0}.',
        LOCALE_LABELS[settings.defaultLocale]
      ),
    });
  };

  return (
    <div className="space-y-6">
      <PageTabBar
        icon={Settings}
        title={tr('Platform Settings & Cloud Backups')}
        subtitle={tr('Configure organization identity, appearance, corridor workflow rules, WebAuthn passkeys, and encrypted backups.')}
        tabs={[
          { id: 'company', label: tr('Company & Workflow'), icon: Building2 },
          { id: 'appearance', label: tr('Appearance'), icon: Palette },
          {
            id: 'profile',
            label: tr('Profile & Passkeys'),
            icon: UserCheck,
            count: user.passkeyCount,
          },
          {
            id: 'cloud_backups',
            label: tr('Cloud & Backups'),
            icon: Cloud,
            count: canBackupsRead ? backups.length : undefined,
          },
        ]}
        activeTab={activeTab}
        onChange={setActiveTab}
        actions={
          <>
            {activeTab === 'company' && canEditGeneral && (
              <button
                type="button"
                onClick={openCompanyModal}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>{tr('Edit Company Settings')}</span>
              </button>
            )}
            {activeTab === 'appearance' && (
              <button
                type="button"
                onClick={handleResetAppearance}
                className={BANNER_GLASS_SECONDARY_BTN}
              >
                <RotateCcw className="h-3.5 w-3.5 text-sky-200" />
                <span>{tr('Reset Defaults')}</span>
              </button>
            )}
            {activeTab === 'profile' && (
              <button
                type="button"
                onClick={openProfileModal}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>{tr('Edit Profile')}</span>
              </button>
            )}
            {activeTab === 'cloud_backups' && canBackupsWrite && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCreateBackup()}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <DatabaseBackup className="h-3.5 w-3.5" />
                <span>{busy ? tr('Creating...') : tr('Create Backup Snapshot')}</span>
              </button>
            )}
          </>
        }
      />

      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            feedback.tone === 'success'
              ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
              : 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {feedback.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            )}
            <span className="font-medium leading-relaxed">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label={tr('Dismiss notification')}
            className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/5 shrink-0 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: COMPANY PROFILE & WORKFLOW RULES */}
      {activeTab === 'company' && (
        <div className="space-y-6">
          {/* Section A: Organization Identity */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Organization Identity')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr(
                  'Branding, hotline dispatch contact, headquarters hub, default interface language, and primary currency ({0}) shown across corridors.',
                  settings.currency
                )}
              </p>
              {!canEditGeneral && (
                <p className="text-[11px] font-medium text-slate-400 dark:text-slate-500 pt-1">
                  {tr('Read-only access for your current role.')}
                </p>
              )}
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {settings.companyName}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {tr('Active locale: {0} ({1})', LOCALE_LABELS[locale], locale.toUpperCase())}
                  </p>
                </div>
                <div className="text-end font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  <span dir="ltr">{settings.currency}</span> · {settings.headquartersCity}
                </div>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-5 p-5 text-xs">
                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <Building2 className="h-3.5 w-3.5 text-slate-400" />
                    <span>{tr('Company Name')}</span>
                  </dt>
                  <dd className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                    {settings.companyName}
                  </dd>
                </div>

                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    <span>{tr('Dispatch Hotline')}</span>
                  </dt>
                  <dd dir="ltr" className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums text-start">
                    {settings.hotlinePhone || '—'}
                  </dd>
                </div>

                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <Mail className="h-3.5 w-3.5 text-slate-400" />
                    <span>{tr('Support Email')}</span>
                  </dt>
                  <dd dir="ltr" className="mt-1 font-medium text-slate-900 dark:text-slate-100 truncate text-start">
                    {settings.supportEmail || '—'}
                  </dd>
                </div>

                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>{tr('Headquarters Hub')}</span>
                  </dt>
                  <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {settings.headquartersCity}
                  </dd>
                </div>

                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <Globe className="h-3.5 w-3.5 text-slate-400" />
                    <span>{tr('Default Language')}</span>
                  </dt>
                  <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {LOCALE_LABELS[settings.defaultLocale]} ({settings.defaultLocale.toUpperCase()})
                  </dd>
                </div>

                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                    <span>{tr('Display Currency')}</span>
                  </dt>
                  <dd dir="ltr" className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 text-start">
                    {settings.currency}
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          <div className="border-t border-slate-200/80 dark:border-slate-800/80" />

          {/* Section B: Brand Identity & Logo Variations */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Brand Logo System')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr('Complete vector logo kit featuring the freight truck emblem across horizontal, vertical stacked, icon-only, wordmark, compact, and monochrome formats.')}
              </p>
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {tr('Surface Preview & Export')}
                </p>
                <div className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-slate-200/90 dark:border-slate-800/90 bg-slate-100/80 dark:bg-slate-900 p-0.5 shrink-0">
                  {(
                    [
                      { id: 'light', label: tr('Light') },
                      { id: 'dark', label: tr('Dark') },
                      { id: 'mono', label: tr('Monochrome') },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLogoSurfaceTone(opt.id)}
                      className={`h-[26px] rounded-md px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                        logoSurfaceTone === opt.id
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs border border-slate-200/70 dark:border-slate-700/70'
                          : 'border border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2">
                {(
                  [
                    {
                      id: 'horizontal',
                      title: tr('Horizontal Lockup'),
                      usage: tr('Headers · Sidebars · Portals'),
                      variant: 'horizontal' as BrandLogoVariant,
                      tone: logoSurfaceTone,
                      subtitle: tr('Horn of Africa Freight'),
                    },
                    {
                      id: 'vertical',
                      title: tr('Vertical Stacked'),
                      usage: tr('Splash Screens · Invoices · Banners'),
                      variant: 'vertical' as BrandLogoVariant,
                      tone: logoSurfaceTone,
                      subtitle: tr('Horn of Africa Freight'),
                    },
                    {
                      id: 'icon',
                      title: tr('Icon Emblem Only'),
                      usage: tr('Collapsed Rail · App Badge · Favicon'),
                      variant: 'icon' as BrandLogoVariant,
                      tone: logoSurfaceTone,
                    },
                    {
                      id: 'wordmark',
                      title: tr('Wordmark Only'),
                      usage: tr('Editorial Headers · Official Forms'),
                      variant: 'wordmark' as BrandLogoVariant,
                      tone: logoSurfaceTone,
                      subtitle: tr('Freight & Fleet Network'),
                    },
                    {
                      id: 'compact',
                      title: tr('Compact Monogram'),
                      usage: tr('Tight Toolbars · Dispatch Badges'),
                      variant: 'compact' as BrandLogoVariant,
                      tone: logoSurfaceTone,
                    },
                    {
                      id: 'mono_print',
                      title: tr('Print & ePOD Stamp'),
                      usage: tr('Thermal Receipts · Waybills · Stamps'),
                      variant: 'vertical' as BrandLogoVariant,
                      tone: 'mono' as const,
                      subtitle: tr('Verified Freight Carrier'),
                    },
                  ] as const
                ).map((item, idx) => {
                  const isDarkStage = item.tone === 'dark';
                  const stageBg =
                    item.tone === 'mono'
                      ? 'bg-white'
                      : isDarkStage
                        ? 'bg-[#091224]'
                        : 'bg-slate-50/90';

                  return (
                    <div
                      key={item.id}
                      className={`p-4 flex flex-col justify-between gap-3 border-slate-200/80 dark:border-slate-800/80 ${
                        idx < 5 ? 'border-b' : ''
                      } ${idx < 4 ? 'sm:border-b' : 'sm:border-b-0'} ${
                        idx % 2 === 0 ? 'sm:border-e' : ''
                      }`}
                    >
                      <div
                        className={`h-28 rounded-lg border ${
                          isDarkStage
                            ? 'border-slate-800'
                            : 'border-slate-200/80 dark:border-slate-800/60'
                        } ${stageBg} flex items-center justify-center px-4`}
                      >
                        <BrandLogo
                          name={settings.companyName.split(' ').slice(0, 2).join(' ') || 'Sahan Xamuul'}
                          subtitle={'subtitle' in item ? item.subtitle : undefined}
                          variant={item.variant}
                          tone={item.tone}
                          size="md"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {item.title}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.usage}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownloadLogoSvg(item.variant, item.tone)}
                          className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-slate-900 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Download className="h-3 w-3" />
                          <span>SVG</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          <div className="border-t border-slate-200/80 dark:border-slate-800/80" />

          {/* Section C: Corridor Workflow & Automation Policies */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Corridor Workflow Rules')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr('Operational guardrails governing load approvals, carrier bidding eligibility, automated shipment dispatch, and daily backup scheduling.')}
              </p>
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] divide-y divide-slate-200/80 dark:divide-slate-800/80 shadow-2xs overflow-hidden">
              {(() => {
                const q = backupQuery.trim().toLowerCase();
                const visibleRules = q
                  ? workflowRules.filter(
                      (r) =>
                        r.title.toLowerCase().includes(q) ||
                        r.description.toLowerCase().includes(q)
                    )
                  : workflowRules;
                if (visibleRules.length === 0) {
                  return (
                    <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      {tr('No workflow rules match "{0}".', backupQuery.trim())}
                    </div>
                  );
                }
                return visibleRules.map((rule) => (
                  <div
                    key={rule.title}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                        {rule.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                        {rule.description}
                      </p>
                    </div>
                    <div
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 ${
                        rule.enabled
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {rule.enabled ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <XCircle className="h-4 w-4" />
                      )}
                      <span>{rule.enabled ? tr('Enabled') : tr('Disabled')}</span>
                    </div>
                  </div>
                ));
              })()}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: APPEARANCE (THEME, SYSTEM COLORS, LANGUAGES) */}
      {activeTab === 'appearance' && (
        <div className="space-y-6">
          {/* Section A: Theme Mode (Light / Dark / System) */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <Monitor className="h-4 w-4 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Theme Mode')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr('Choose a crisp white Light canvas, low-glare Dark slate for night dispatch, or automatically follow your device operating system.')}
              </p>
              <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-1">
                {tr(
                  'Active: {0}',
                  themeMode === 'system'
                    ? tr('System ({0})', systemPrefersDark ? tr('Dark') : tr('Light'))
                    : themeMode === 'dark'
                    ? tr('Dark')
                    : tr('Light')
                )}
              </p>
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-5 shadow-2xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {(
                  [
                    {
                      id: 'light' as const,
                      label: tr('Light (White)'),
                      description: tr('Bright white workspace'),
                      icon: Sun,
                    },
                    {
                      id: 'dark' as const,
                      label: tr('Dark'),
                      description: tr('Deep night-ops slate'),
                      icon: Moon,
                    },
                    {
                      id: 'system' as const,
                      label: tr('System'),
                      description: tr('Auto ({0} now)', systemPrefersDark ? tr('Dark') : tr('Light')),
                      icon: Monitor,
                    },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const selected = themeMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeThemeMode(opt.id)}
                      aria-pressed={selected}
                      className={`group text-start rounded-xl border p-3.5 transition-all duration-150 cursor-pointer ${
                        selected
                          ? 'border-[var(--brand-primary)] dark:border-[var(--brand-dark-accent)] ring-2 ring-[var(--brand-primary)]/15 dark:ring-sky-400/20 bg-[var(--brand-soft)]/50 dark:bg-white/[0.04]'
                          : 'border-slate-200/90 dark:border-slate-800/90 bg-slate-50/50 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      {/* Miniature Surface Preview */}
                      <div className="mb-3 h-20 rounded-lg border border-slate-200/80 dark:border-slate-700/80 overflow-hidden relative">
                        {opt.id === 'light' && (
                          <div className="h-full w-full bg-slate-50 p-2 flex gap-1.5">
                            <div className="w-6 h-full rounded bg-white border border-slate-200/90 flex flex-col gap-1 p-1">
                              <span className="h-2 w-full rounded-xs bg-[var(--brand-primary)]" />
                              <span className="h-1.5 w-3/4 rounded-xs bg-slate-200" />
                              <span className="h-1.5 w-full rounded-xs bg-slate-200" />
                            </div>
                            <div className="flex-1 flex flex-col gap-1.5">
                              <div className="h-3.5 rounded bg-white border border-slate-200/90" />
                              <div className="flex-1 rounded bg-white border border-slate-200/90 p-1.5 space-y-1">
                                <span className="block h-1.5 w-2/3 rounded-xs bg-slate-200" />
                                <span className="block h-1.5 w-1/2 rounded-xs bg-slate-100" />
                              </div>
                            </div>
                          </div>
                        )}
                        {opt.id === 'dark' && (
                          <div className="h-full w-full bg-[#090F1D] p-2 flex gap-1.5">
                            <div className="w-6 h-full rounded bg-[#0D1526] border border-slate-800 flex flex-col gap-1 p-1">
                              <span className="h-2 w-full rounded-xs bg-[var(--brand-primary)]" />
                              <span className="h-1.5 w-3/4 rounded-xs bg-slate-700" />
                              <span className="h-1.5 w-full rounded-xs bg-slate-700" />
                            </div>
                            <div className="flex-1 flex flex-col gap-1.5">
                              <div className="h-3.5 rounded bg-[#0D1526] border border-slate-800" />
                              <div className="flex-1 rounded bg-[#0D1526] border border-slate-800 p-1.5 space-y-1">
                                <span className="block h-1.5 w-2/3 rounded-xs bg-slate-700" />
                                <span className="block h-1.5 w-1/2 rounded-xs bg-slate-800" />
                              </div>
                            </div>
                          </div>
                        )}
                        {opt.id === 'system' && (
                          <div className="h-full w-full grid grid-cols-2">
                            <div className="bg-slate-50 p-2 flex flex-col gap-1.5 border-e border-slate-200">
                              <span className="h-2.5 w-full rounded bg-white border border-slate-200" />
                              <span className="h-2 w-4/5 rounded-xs bg-[var(--brand-primary)]" />
                              <span className="flex-1 rounded bg-white border border-slate-200" />
                            </div>
                            <div className="bg-[#090F1D] p-2 flex flex-col gap-1.5">
                              <span className="h-2.5 w-full rounded bg-[#0D1526] border border-slate-800" />
                              <span className="h-2 w-4/5 rounded-xs bg-[var(--brand-dark-accent)]" />
                              <span className="flex-1 rounded bg-[#0D1526] border border-slate-800" />
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              selected
                                ? 'text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]'
                                : 'text-slate-400'
                            }`}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {opt.label}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {opt.description}
                            </p>
                          </div>
                        </div>
                        {selected && (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          <div className="border-t border-slate-200/80 dark:border-slate-800/80" />

          {/* Section B: System Colors */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <Palette className="h-4 w-4 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('System Colors')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr('Select the primary brand and accent color palette applied to sidebar highlights, brand emblem, focus rings, and interactive actions.')}
              </p>
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`h-7 w-7 rounded-lg shrink-0 shadow-xs ${COLOR_SWATCH_CLASSES[systemColor].primary}`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {tVal(activePreset.name)}
                    </p>
                    <p dir="ltr" className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums text-start">
                      {activePreset.primary} · {activePreset.darkAccent}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="h-7 inline-flex items-center rounded-md bg-[var(--brand-soft)] dark:bg-white/10 px-2.5 text-[11px] font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]">
                    {tr('Active Accent')}
                  </span>
                  <span className="h-7 inline-flex items-center rounded-md bg-[var(--brand-primary)] px-2.5 text-[11px] font-semibold text-white">
                    {tr('Primary Control')}
                  </span>
                </div>
              </div>

              <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {SYSTEM_COLOR_PRESETS.map((preset) => {
                  const selected = systemColor === preset.id;
                  const swatches = COLOR_SWATCH_CLASSES[preset.id];
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onChangeSystemColor(preset.id)}
                      aria-pressed={selected}
                      className={`text-start rounded-xl border p-3.5 transition-all duration-150 cursor-pointer ${
                        selected
                          ? 'border-[var(--brand-primary)] dark:border-[var(--brand-dark-accent)] ring-2 ring-[var(--brand-primary)]/15 dark:ring-sky-400/20 bg-[var(--brand-soft)]/45 dark:bg-white/[0.04]'
                          : 'border-slate-200/90 dark:border-slate-800/90 bg-slate-50/50 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className={`h-5 w-5 rounded-md shadow-2xs ${swatches.primary}`} />
                          <span className={`h-5 w-5 rounded-md shadow-2xs ${swatches.hover}`} />
                          <span className={`h-5 w-5 rounded-md shadow-2xs ${swatches.darkAccent}`} />
                        </div>
                        {selected && (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]" />
                        )}
                      </div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {tVal(preset.name)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {tVal(preset.description)}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          <div className="border-t border-slate-200/80 dark:border-slate-800/80" />

          {/* Section C: Interface Languages */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Interface Languages')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr('Switch workspace navigation, freight statuses, and dispatch labels instantly across all supported regional languages.')}
              </p>
              <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-1">
                {tr(
                  'Org Default: {0} ({1})',
                  LOCALE_LABELS[settings.defaultLocale],
                  settings.defaultLocale.toUpperCase()
                )}
              </p>
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
              <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {(Object.keys(LOCALE_LABELS) as LocaleCode[]).map((code) => {
                  const selected = locale === code;
                  const isOrgDefault = settings.defaultLocale === code;
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => onChangeLocale(code)}
                      aria-pressed={selected}
                      className={`text-start rounded-xl border p-3.5 transition-all duration-150 cursor-pointer ${
                        selected
                          ? 'border-[var(--brand-primary)] dark:border-[var(--brand-dark-accent)] ring-2 ring-[var(--brand-primary)]/15 dark:ring-sky-400/20 bg-[var(--brand-soft)]/45 dark:bg-white/[0.04]'
                          : 'border-slate-200/90 dark:border-slate-800/90 bg-slate-50/50 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span
                          dir="ltr"
                          className={`font-mono text-[11px] font-bold tracking-wider truncate ${
                            selected
                              ? 'text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {code.toUpperCase()} · {LOCALE_ENGLISH_NAMES[code]}
                        </span>
                        {selected && (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]" />
                        )}
                      </div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {LOCALE_LABELS[code]}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {translate(code, 'nav_map')}
                        {isOrgDefault ? tr(' · Org Default') : ''}
                      </p>
                    </button>
                  );
                })}
              </div>

              {canEditGeneral && locale !== settings.defaultLocale && (
                <div className="px-5 py-3 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {tr('Set {0} as the organization-wide default language?', LOCALE_LABELS[locale])}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSetOrgDefaultLocale(locale)}
                    className="h-8 inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand-primary)] px-3 text-xs font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{tr('Save as Org Default')}</span>
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: PERSONAL PROFILE & BIOMETRIC PASSKEYS */}
      {activeTab === 'profile' && (
        <div className="space-y-6">
          {/* Section A: Operator Profile & Credentials */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Operator Profile & Credentials')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr('Your personal contact details, assigned corridor terminal, role authorization, and sign-in password.')}
              </p>
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center gap-3.5">
                <div className="h-11 w-11 rounded-xl bg-[#0F4C81]/10 dark:bg-sky-500/15 text-[#0F4C81] dark:text-sky-300 flex items-center justify-center font-display font-bold text-sm shrink-0">
                  {getInitials(user.fullName)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {user.fullName}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400 truncate">
                    <span dir="ltr">@{user.username}</span> · {user.roleName}
                  </p>
                </div>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-5 p-5 text-xs">
                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    <span>{tr('Contact Phone')}</span>
                  </dt>
                  <dd dir="ltr" className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums text-start">
                    {user.phone || '—'}
                  </dd>
                </div>

                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>{tr('Assigned Terminal')}</span>
                  </dt>
                  <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {user.terminal || '—'}
                  </dd>
                </div>

                <div>
                  <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />
                    <span>{tr('Access Role')}</span>
                  </dt>
                  <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {user.roleName}
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          <div className="border-t border-slate-200/80 dark:border-slate-800/80" />

          {/* Section B: Biometric Passkeys (WebAuthn) */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <Fingerprint className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Biometric Passkeys (WebAuthn)')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr('Hardware-backed passwordless sign-in using Touch ID, Face ID, Windows Hello, or FIDO2 USB security keys.')}
              </p>
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-5 shadow-2xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                      {tr('Registered Security Keys')}
                    </span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-[#0F4C81] dark:text-sky-400">
                      {tr('{0} enrolled', user.passkeyCount)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {tr('Enroll a biometric authenticator on this device for instant one-tap sign-in as')}{' '}
                    <span dir="ltr" className="font-mono text-slate-700 dark:text-slate-300">
                      @{user.username}
                    </span>
                    .
                  </p>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowPasskeyModal(true)}
                  className="h-9 inline-flex items-center justify-center gap-2 rounded-lg border border-[#0F4C81] dark:border-sky-500 px-4 text-xs font-semibold text-[#0F4C81] dark:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Fingerprint className="h-3.5 w-3.5" />
                  <span>{tr('Enroll Biometric Passkey')}</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: FIREBASE CLOUD SYNC & DISASTER RECOVERY BACKUPS */}
      {activeTab === 'cloud_backups' && (
        <div className="space-y-6">
          {/* Section A: Direct Server-Side Cloud Firestore Sync (No Google Auth Required) */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <Cloud className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Direct Cloud Firestore Database')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr('Automatically mirrors all 9 platform pages into 15 dedicated Cloud Firestore collections directly from the backend—no Google sign-in required.')}
              </p>
              <div dir="ltr" className="pt-1 font-mono text-[11px] text-slate-400 dark:text-slate-500 space-y-0.5 break-all text-start">
                <div>{tr('Project:')} {cloudStatus?.projectId || 'truck-dispatch-system-c0f8e'}</div>
                <div>{tr('Database:')} {cloudStatus?.databaseId || 'sahan-xamuul-trucking-system'}</div>
              </div>
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
              <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                      {cloudStatus?.connected
                        ? tr('Server-Side Firestore Sync Connected')
                        : cloudStatus?.permissionDenied
                          ? tr('Firestore IAM Access Required')
                          : cloudLoading
                            ? tr('Checking Cloud Firestore...')
                            : tr('Cloud Firestore Standby')}
                    </span>
                    {cloudStatus?.connected ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{tr('Active')}</span>
                      </span>
                    ) : cloudStatus?.permissionDenied ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                        <AlertCircle className="h-3.5 w-3.5" />
                        <span>{tr('IAM Setup Needed')}</span>
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                        {tr('Standby')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {cloudStatus?.connected ? (
                      cloudStatus.lastSyncedAt
                        ? tr('Automatic server mirroring active · Last synced {0}', new Date(cloudStatus.lastSyncedAt).toLocaleTimeString(locale))
                        : tr('Automatic server mirroring active across all 15 collections.')
                    ) : cloudStatus?.permissionDenied ? (
                      tr('Grant the roles/datastore.user IAM role on project {0} to enable direct server writes.', cloudStatus.projectId)
                    ) : (
                      tr('Backend saves every page directly to its own Firestore collection without Google Auth.')
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={cloudLoading || cloudSyncing}
                    onClick={() => void loadCloudStatus()}
                    className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${cloudLoading ? 'animate-spin' : ''}`} />
                    <span>{tr('Refresh')}</span>
                  </button>
                  {canBackupsWrite && (
                    <button
                      type="button"
                      disabled={cloudSyncing}
                      onClick={() => void handleServerCloudSync()}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3.5 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <CloudUpload className="h-3.5 w-3.5" />
                      <span>{cloudSyncing ? tr('Syncing...') : tr('Sync All Collections')}</span>
                    </button>
                  )}
                </div>
              </div>

              {cloudStatus?.error && !cloudStatus.connected && (
                <div className="mx-5 mb-4 rounded-lg border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>{cloudStatus.error}</span>
                </div>
              )}

              <div className="border-t border-slate-200/80 dark:border-slate-800/80 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 bg-slate-50/60 dark:bg-slate-950/40">
                {cloudMetrics.map((metric) => (
                  <div
                    key={metric.path}
                    className="px-3.5 py-3 border-b border-e border-slate-200/70 dark:border-slate-800/70"
                  >
                    <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate">
                      {metric.label}
                    </p>
                    <div className="mt-1 flex items-baseline justify-between gap-1.5">
                      <p dir="ltr" className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100 text-start">
                        {cloudStatus?.connected ? metric.value : metric.local}
                      </p>
                      <span dir="ltr" className="font-mono text-[10px] text-slate-400 dark:text-slate-500 truncate">
                        {metric.path}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Section B: Disaster Recovery & Encrypted JSON Backups */}
          {canBackupsRead && (
            <>
              <div className="border-t border-slate-200/80 dark:border-slate-800/80" />

              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <DatabaseBackup className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                      <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {tr('Disaster Recovery & JSON Backup Snapshots')}
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <ShieldCheck
                        className={`h-3.5 w-3.5 shrink-0 ${
                          backupEncryptionEnabled
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400'
                        }`}
                      />
                      <span>
                        {tr('AES-256-GCM Encryption:')}{' '}
                        <strong className="font-semibold text-slate-700 dark:text-slate-200">
                          {backupEncryptionEnabled
                            ? tr('Active (DATA_ENCRYPTION_KEY configured)')
                            : tr('Optional (set DATA_ENCRYPTION_KEY to encrypt snapshots)')}
                        </strong>
                      </span>
                    </p>
                  </div>
                </div>

                <PageToolbar
                  meta={tr('{0} of {1} snapshot(s)', filteredBackups.length, backups.length)}
                >
                  <ToolbarSearch
                    value={backupQuery}
                    onChange={setBackupQuery}
                    placeholder={tr('Search snapshot ID or SHA-256...')}
                  />
                  <ToolbarSelect
                    ariaLabel={tr('Filter by backup trigger')}
                    value={backupTriggerFilter}
                    onChange={(v) => setBackupTriggerFilter(v as 'all' | 'manual' | 'auto')}
                  >
                    <option value="all">{tr('All Triggers')}</option>
                    <option value="manual">{tr('Manual Snapshots')}</option>
                    <option value="auto">{tr('Automated Daily')}</option>
                  </ToolbarSelect>
                </PageToolbar>

                <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
                  {/* Desktop & Tablet Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-start text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-3 font-semibold">{tr('Snapshot ID')}</th>
                          <th className="px-4 py-3 font-semibold">{tr('Created')}</th>
                          <th className="px-4 py-3 font-semibold">{tr('Trigger & Size')}</th>
                          <th className="px-4 py-3 font-semibold">{tr('SHA-256 Checksum')}</th>
                          <th className="px-4 py-3 font-semibold text-end">{tr('Actions')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                        {filteredBackups.length === 0 ? (
                          <tr>
                            <td
                              colSpan={5}
                              className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                            >
                              {tr('No matching backup snapshots found.')}
                            </td>
                          </tr>
                        ) : (
                          filteredBackups.map((b) => (
                            <tr
                              key={b.id}
                              className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
                            >
                              <td dir="ltr" className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap text-start">
                                {b.id}
                              </td>
                              <td dir="ltr" className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap text-start">
                                {new Date(b.createdAt).toLocaleString(locale)}
                              </td>
                              <td className="px-4 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                <span className="capitalize font-medium">{tVal(b.trigger)}</span> ·{' '}
                                <span dir="ltr" className="font-mono tabular-nums">
                                  {(b.sizeBytes / 1024).toFixed(1)} KB
                                </span>{' '}
                                ·{' '}
                                <span dir="ltr" className="font-mono text-[11px] text-slate-500">
                                  {b.encrypted ? 'AES-256-GCM' : 'JSON'}
                                </span>
                              </td>
                              <td dir="ltr" className="px-4 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap text-start">
                                {b.sha256.slice(0, 16)}…
                              </td>
                              <td className="px-4 py-3 text-end whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void handleDownloadBackup(b)}
                                    className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                  >
                                    <Download className="h-3 w-3" />
                                    <span>{tr('Download')}</span>
                                  </button>
                                  {canBackupsRestore && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleRestoreBackup(b)}
                                      className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-800 px-2.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-50 transition-colors cursor-pointer"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      <span>{tr('Restore')}</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Compact Snapshot List */}
                  <div className="md:hidden divide-y divide-slate-200/80 dark:divide-slate-800/80">
                    {filteredBackups.length === 0 ? (
                      <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                        {tr('No matching backup snapshots found.')}
                      </div>
                    ) : (
                      filteredBackups.map((b) => (
                        <div key={b.id} className="p-4 space-y-2.5 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate text-start">
                                {b.id}
                              </p>
                              <p dir="ltr" className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 text-start">
                                {new Date(b.createdAt).toLocaleString(locale)}
                              </p>
                            </div>
                            <span dir="ltr" className="font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                              {(b.sizeBytes / 1024).toFixed(1)} KB
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>
                              <span className="capitalize font-medium text-slate-700 dark:text-slate-300">
                                {tVal(b.trigger)}
                              </span>{' '}
                              · <span dir="ltr">{b.encrypted ? 'AES-256-GCM' : 'JSON'}</span> ·{' '}
                              <span dir="ltr" className="font-mono">{b.sha256.slice(0, 10)}…</span>
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleDownloadBackup(b)}
                                className="h-8 inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Download className="h-3 w-3" />
                                <span>{tr('Download')}</span>
                              </button>
                              {canBackupsRestore && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleRestoreBackup(b)}
                                  className="h-8 inline-flex items-center gap-1 rounded-lg border border-amber-300 dark:border-amber-800 px-2.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-50 cursor-pointer"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  <span>{tr('Restore')}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {/* POPUP MODAL 1: EDIT COMPANY PROFILE & WORKFLOW RULES */}
      <FormModal
        open={showCompanyModal && canEditGeneral}
        onClose={() => setShowCompanyModal(false)}
        title={tr('Edit Company Profile & Workflow Rules')}
        subtitle={tr('Update organization identity, currency, default locale, and corridor automation policies.')}
        icon={<Building2 className="h-4 w-4" />}
        size="lg"
      >
        <form onSubmit={handleSaveCompanySettings} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Company Name')}
              </label>
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Dispatch Hotline Phone')}
              </label>
              <input
                dir="ltr"
                type="text"
                value={hotlinePhone}
                onChange={(e) => setHotlinePhone(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Support Email')}
              </label>
              <input
                dir="ltr"
                type="email"
                value={supportEmail}
                onChange={(e) => setSupportEmail(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Headquarters Hub')}
              </label>
              <select
                value={headquartersCity}
                onChange={(e) => setHeadquartersCity(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              >
                {SOMALI_HUBS.map((h) => (
                  <option key={h.id} value={h.name}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Default Interface Language')}
              </label>
              <select
                value={defaultLocale}
                onChange={(e) => setDefaultLocale(e.target.value as LocaleCode)}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              >
                {(Object.keys(LOCALE_LABELS) as LocaleCode[]).map((code) => (
                  <option key={code} value={code}>
                    {LOCALE_LABELS[code]} ({code.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Display Currency')}
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              >
                <option value="USD">{tr('US Dollar (USD)')}</option>
                <option value="SOS">{tr('Somali Shilling (SOS)')}</option>
              </select>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <p className="font-semibold text-slate-800 dark:text-slate-200">
              {tr('Workflow Automation Toggles')}
            </p>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-200/80 dark:divide-slate-800/80">
              {(
                [
                  [
                    'requireAdminApprovalForLoads',
                    tr('Require Admin/Dispatcher approval before publishing customer load requests'),
                    requireAdminApprovalForLoads,
                    setRequireAdminApprovalForLoads,
                  ],
                  [
                    'onlyIdleVehiclesCanApply',
                    tr('Only idle (Available) trucks can apply or bid on published loads'),
                    onlyIdleVehiclesCanApply,
                    setOnlyIdleVehiclesCanApply,
                  ],
                  [
                    'autoDispatchShipmentOnAccept',
                    tr('Automatically dispatch linked SOM-2026 shipment when a carrier bid is accepted'),
                    autoDispatchShipmentOnAccept,
                    setAutoDispatchShipmentOnAccept,
                  ],
                  [
                    'autoDailyBackups',
                    tr('Enable automated daily JSON backup snapshots with SHA-256 verification'),
                    autoDailyBackups,
                    setAutoDailyBackups,
                  ],
                ] as const
              ).map(([key, label, val, setter]) => (
                <label
                  key={key}
                  className="flex items-center justify-between gap-4 px-3.5 py-3 hover:bg-slate-50/70 dark:hover:bg-slate-900/50 cursor-pointer"
                >
                  <span className="text-slate-700 dark:text-slate-300 leading-snug">{label}</span>
                  <input
                    type="checkbox"
                    checked={val}
                    onChange={(e) => setter(e.target.checked)}
                    className="h-4 w-4 accent-[#0F4C81] shrink-0"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowCompanyModal(false)}
              className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-5 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{busy ? tr('Saving...') : tr('Save Organization Settings')}</span>
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 2: EDIT MY PROFILE & CREDENTIALS */}
      <FormModal
        open={showProfileModal}
        onClose={() => setShowProfileModal(false)}
        title={tr('Edit My Profile & Credentials')}
        subtitle={tr('Account @{0} · {1}', user.username, user.roleName)}
        icon={<UserCheck className="h-4 w-4" />}
        size="sm"
      >
        <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
          <div className="space-y-3">
            <div>
              <label
                htmlFor="profile-fullname"
                className="block font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
              >
                {tr('Full Name')}
              </label>
              <input
                id="profile-fullname"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full h-10 rounded-xl border border-slate-300/90 dark:border-slate-700/90 bg-slate-50/50 dark:bg-slate-950 px-3.5 text-sm text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/15 focus:outline-none transition-all"
              />
            </div>

            <div>
              <label
                htmlFor="profile-phone"
                className="block font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
              >
                {tr('Phone')}
              </label>
              <div className="relative">
                <Phone className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  id="profile-phone"
                  dir="ltr"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300/90 dark:border-slate-700/90 bg-slate-50/50 dark:bg-slate-950 ps-9 pe-3.5 font-mono text-sm text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/15 focus:outline-none transition-all"
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label
                htmlFor="profile-new-password"
                className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"
              >
                <KeyRound className="h-3.5 w-3.5 text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)]" />
                <span>{tr('New Password')}</span>
                <span className="font-normal text-[11px] text-slate-400 dark:text-slate-500">
                  ({tr('Optional · min 8 chars')})
                </span>
              </label>
              <button
                type="button"
                onClick={handleGeneratePassword}
                className="h-7 inline-flex items-center gap-1.5 rounded-lg border border-[var(--brand-primary)]/25 dark:border-[var(--brand-dark-accent)]/30 bg-white dark:bg-slate-900 px-2.5 text-[11px] font-semibold text-[var(--brand-primary)] dark:text-[var(--brand-dark-accent)] hover:bg-[var(--brand-soft)] dark:hover:bg-sky-500/10 active:scale-[0.98] transition-all cursor-pointer"
              >
                <Wand2 className="h-3 w-3" />
                <span>{tr('Generate Password')}</span>
              </button>
            </div>

            <div className="relative">
              <input
                id="profile-new-password"
                dir="ltr"
                type={showNewPassword ? 'text' : 'password'}
                minLength={8}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setCopiedNewPassword(false);
                }}
                placeholder={tr('Leave blank to keep existing password')}
                className={`w-full h-10 rounded-xl border border-slate-300/90 dark:border-slate-700/90 bg-white dark:bg-slate-950 ps-3.5 ${
                  newPassword ? 'pe-20' : 'pe-10'
                } font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:font-sans placeholder:text-xs placeholder:text-slate-400 focus:border-[var(--brand-primary)] dark:focus:border-[var(--brand-dark-accent)] focus:ring-2 focus:ring-[var(--brand-primary)]/15 focus:outline-none transition-all`}
              />
              <div className="absolute end-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                {newPassword && (
                  <button
                    type="button"
                    onClick={() => void handleCopyNewPassword()}
                    title={copiedNewPassword ? tr('Copied') : tr('Copy password')}
                    aria-label={copiedNewPassword ? tr('Copied') : tr('Copy password')}
                    className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors cursor-pointer"
                  >
                    {copiedNewPassword ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  title={showNewPassword ? tr('Hide password') : tr('Show password')}
                  aria-label={showNewPassword ? tr('Hide password') : tr('Show password')}
                  className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors cursor-pointer"
                >
                  {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {passwordStrength && (
              <div className="flex items-center justify-between gap-3 pt-0.5">
                <div className="flex-1 grid grid-cols-4 gap-1">
                  {[1, 2, 3, 4].map((step) => (
                    <div
                      key={step}
                      className={`h-1 rounded-full transition-colors ${
                        step <= passwordStrength.level
                          ? passwordStrength.barClass
                          : 'bg-slate-200 dark:bg-slate-800'
                      }`}
                    />
                  ))}
                </div>
                <span className={`text-[11px] font-semibold ${passwordStrength.textClass}`}>
                  {tr(passwordStrength.label)}
                </span>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowProfileModal(false)}
              className="h-9.5 rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9.5 inline-flex items-center gap-1.5 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] px-5 text-xs font-semibold text-white disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{busy ? tr('Updating...') : tr('Update My Profile')}</span>
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 3: ENROLL BIOMETRIC PASSKEY */}
      <FormModal
        open={showPasskeyModal}
        onClose={() => setShowPasskeyModal(false)}
        title={tr('Enroll Biometric Passkey (WebAuthn)')}
        subtitle={tr(
          'Register Touch ID, Face ID, Windows Hello, or FIDO2 security key for @{0}.',
          user.username
        )}
        icon={<Fingerprint className="h-4 w-4" />}
        size="sm"
      >
        <form onSubmit={handleEnrollPasskey} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {tr('Passkey Device Label')}
            </label>
            <input
              type="text"
              required
              value={passkeyLabel}
              onChange={(e) => setPasskeyLabel(e.target.value)}
              placeholder={tr('e.g. MacBook Touch ID / YubiKey')}
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowPasskeyModal(false)}
              className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-4 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              <Fingerprint className="h-3.5 w-3.5" />
              <span>{busy ? tr('Waiting for Biometric...') : tr('Start Passkey Registration')}</span>
            </button>
          </div>
        </form>
      </FormModal>
    </div>
  );
};
