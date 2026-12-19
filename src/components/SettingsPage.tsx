import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Anchor,
  Building2,
  CheckCircle2,
  Cloud,
  CloudUpload,
  DatabaseBackup,
  Download,
  FileText,
  Flag,
  Globe,
  ImagePlus,
  KeyRound,
  Layers,
  Mail,
  MapPin,
  Monitor,
  Moon,
  Palette,
  PauseCircle,
  Pencil,
  Phone,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BackupSnapshotMeta,
  CurrencyCode,
  LocaleCode,
  PublicSystemUser,
  RolePermissionMatrix,
  SomaliHub,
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
import {
  resolveOperatingHubs,
  SOMALI_REGION_PRESETS,
} from '../lib/somaliaCorridors.ts';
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
import { ToolbarDataMenu } from './ToolbarDataMenu.tsx';
import {
  downloadTablePdf,
  normalizeImageFileForPdf,
} from '../lib/exports.ts';
import type { WorkspaceSectionId } from '../lib/cloudBridge.ts';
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
  user?: PublicSystemUser;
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
  onUserUpdated?: (user: PublicSystemUser) => void;
  onDataChanged: () => void;
  cloudUserEmail?: string | null;
  cloudSyncing?: boolean;
  cloudLastSyncedAt?: string | null;
  cloudError?: string | null;
  cloudBucketCounts?: Partial<Record<WorkspaceSectionId, number>>;
  onConnectCloudGoogle?: () => Promise<void>;
  onDisconnectCloudGoogle?: () => Promise<void>;
  onSyncCloudNow?: () => Promise<void>;
  onPullCloudNow?: () => Promise<void>;
}

type FeedbackState = {
  tone: 'success' | 'error';
  text: string;
} | null;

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
  onDataChanged,
  cloudUserEmail,
  cloudSyncing: externalCloudSyncing,
  cloudLastSyncedAt,
  cloudError,
  cloudBucketCounts,
  onConnectCloudGoogle,
  onDisconnectCloudGoogle,
  onSyncCloudNow,
  onPullCloudNow,
}) => {
  const { tr, tVal } = useTranslation();
  const canEditGeneral = hasPermission(permissions, 'settings', 'general', 'update');
  const canBackupsRead = hasPermission(permissions, 'settings', 'backups', 'read');
  const canBackupsWrite = hasPermission(permissions, 'settings', 'backups', 'write');
  const canBackupsRestore = hasPermission(permissions, 'settings', 'backups', 'update');

  const [activeTab, setActiveTab] = useState<
    'company' | 'regions_cities' | 'appearance' | 'cloud_backups'
  >('company');
  const [cloudStatus, setCloudStatus] = useState<CloudStatusResponse | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [clientCloudBusy, setClientCloudBusy] = useState(false);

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

  const [showCompanyModal, setShowCompanyModal] = useState(false);

  // Regions & Cities (Operating Hubs) state
  const [hubSearch, setHubSearch] = useState('');
  const [hubRegionFilter, setHubRegionFilter] = useState('All');
  const [hubTypeFilter, setHubTypeFilter] = useState<'all' | 'hub' | 'port' | 'border'>('all');
  const [showHubModal, setShowHubModal] = useState(false);
  const [editingHub, setEditingHub] = useState<SomaliHub | null>(null);
  const [deletingHub, setDeletingHub] = useState<SomaliHub | null>(null);
  const [hubName, setHubName] = useState('');
  const [hubRegion, setHubRegion] = useState('');
  const [hubCode, setHubCode] = useState('');
  const [hubCodeTouched, setHubCodeTouched] = useState(false);
  const [hubType, setHubType] = useState<SomaliHub['type']>('hub');
  const [hubLat, setHubLat] = useState('');
  const [hubLng, setHubLng] = useState('');
  const [hubCoordsTouched, setHubCoordsTouched] = useState(false);
  const [hubActive, setHubActive] = useState(true);

  const [busy, setBusy] = useState(false);
  const [brandingBusy, setBrandingBusy] = useState<'header' | 'footer' | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  const operatingHubs = useMemo(
    () => resolveOperatingHubs(settings.operatingHubs),
    [settings.operatingHubs]
  );

  const hubRegions = useMemo(() => {
    const set = new Set<string>();
    for (const h of operatingHubs) {
      if (h.region.trim()) set.add(h.region.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [operatingHubs]);

  const hubKpis = useMemo(() => {
    let activeCount = 0;
    let portsAndBorders = 0;
    for (const h of operatingHubs) {
      if (h.active !== false) activeCount += 1;
      if (h.type === 'port' || h.type === 'border') portsAndBorders += 1;
    }
    return {
      totalCities: operatingHubs.length,
      totalRegions: hubRegions.length,
      portsAndBorders,
      activeCount,
      pausedCount: operatingHubs.length - activeCount,
    };
  }, [operatingHubs, hubRegions]);

  const filteredHubs = useMemo(() => {
    const q = (hubSearch || backupQuery).trim().toLowerCase();
    return operatingHubs.filter((h) => {
      if (hubRegionFilter !== 'All' && h.region !== hubRegionFilter) return false;
      if (hubTypeFilter !== 'all' && h.type !== hubTypeFilter) return false;
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.region.toLowerCase().includes(q) ||
        h.code.toLowerCase().includes(q) ||
        h.type.toLowerCase().includes(q)
      );
    });
  }, [operatingHubs, hubSearch, backupQuery, hubRegionFilter, hubTypeFilter]);

  const suggestHubCode = (city: string) =>
    city
      .replace(/[^A-Za-z]/g, '')
      .slice(0, 3)
      .toUpperCase();

  const openAddHubModal = () => {
    const defaultPreset = SOMALI_REGION_PRESETS[0];
    setEditingHub(null);
    setHubName('');
    setHubRegion(defaultPreset?.region || 'Banaadir');
    setHubCode('');
    setHubCodeTouched(false);
    setHubType('hub');
    setHubLat(defaultPreset ? String(defaultPreset.lat) : '2.0469');
    setHubLng(defaultPreset ? String(defaultPreset.lng) : '45.3182');
    setHubCoordsTouched(false);
    setHubActive(true);
    setShowHubModal(true);
  };

  const openEditHubModal = (hub: SomaliHub) => {
    setEditingHub(hub);
    setHubName(hub.name);
    setHubRegion(hub.region);
    setHubCode(hub.code);
    setHubCodeTouched(true);
    setHubType(hub.type);
    setHubLat(String(hub.lat));
    setHubLng(String(hub.lng));
    setHubCoordsTouched(true);
    setHubActive(hub.active !== false);
    setShowHubModal(true);
  };

  const handleHubNameChange = (value: string) => {
    setHubName(value);
    if (!editingHub && !hubCodeTouched) {
      setHubCode(suggestHubCode(value));
    }
  };

  const handleHubRegionChange = (value: string) => {
    setHubRegion(value);
    const preset = SOMALI_REGION_PRESETS.find(
      (p) => p.region.toLowerCase() === value.trim().toLowerCase()
    );
    if (preset && (!editingHub || !hubCoordsTouched)) {
      setHubLat(String(preset.lat));
      setHubLng(String(preset.lng));
    }
  };

  const handleSaveHub = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = hubName.trim();
    const trimmedRegion = hubRegion.trim();
    if (!trimmedName || !trimmedRegion) {
      setFeedback({
        tone: 'error',
        text: tr('Please enter both a city name and region.'),
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const payload = {
        name: trimmedName,
        region: trimmedRegion,
        code: hubCode.trim().toUpperCase(),
        type: hubType,
        lat: hubLat.trim() !== '' ? Number(hubLat) : undefined,
        lng: hubLng.trim() !== '' ? Number(hubLng) : undefined,
        active: hubActive,
      };

      const res = editingHub
        ? await apiRequest<{ hub: SomaliHub; settings: SystemSettings }>(
            `/api/settings/hubs/${encodeURIComponent(editingHub.id)}`,
            {
              method: 'PATCH',
              body: JSON.stringify(payload),
            }
          )
        : await apiRequest<{ hub: SomaliHub; settings: SystemSettings }>('/api/settings/hubs', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      onSettingsUpdated(res.settings);
      setShowHubModal(false);
      setEditingHub(null);
      setFeedback({
        tone: 'success',
        text: editingHub
          ? tr('Updated operating city {0} ({1}).', res.hub.name, res.hub.region)
          : tr('Added operating city {0} ({1}) to shipping corridors.', res.hub.name, res.hub.region),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to save operating city.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleHubActive = async (hub: SomaliHub) => {
    const nextActive = !(hub.active !== false);
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ hub: SomaliHub; settings: SystemSettings }>(
        `/api/settings/hubs/${encodeURIComponent(hub.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ active: nextActive }),
        }
      );
      onSettingsUpdated(res.settings);
      setFeedback({
        tone: 'success',
        text: nextActive
          ? tr('{0} is now active for shipping dispatches.', res.hub.name)
          : tr('{0} has been paused for new shipping dispatches.', res.hub.name),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to update city status.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteHub = async () => {
    if (!deletingHub) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ deletedId: string; settings: SystemSettings }>(
        `/api/settings/hubs/${encodeURIComponent(deletingHub.id)}`,
        { method: 'DELETE' }
      );
      onSettingsUpdated(res.settings);
      const removedName = deletingHub.name;
      setDeletingHub(null);
      setFeedback({
        tone: 'success',
        text: tr('Removed {0} from operating shipping cities.', removedName),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to delete operating city.'),
      });
    } finally {
      setBusy(false);
    }
  };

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

  const handleUploadDocumentAsset = async (
    slot: 'header' | 'footer',
    file: File | undefined
  ) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setFeedback({
        tone: 'error',
        text: tr('Image file is too large. Please choose an image under 8 MB.'),
      });
      return;
    }
    setBrandingBusy(slot);
    setFeedback(null);
    try {
      const normalizedDataUrl = await normalizeImageFileForPdf(file, {
        maxWidth: 1600,
        maxHeight: 450,
      });
      const payload =
        slot === 'header'
          ? { exportHeaderImage: normalizedDataUrl }
          : { exportFooterImage: normalizedDataUrl };
      const res = await apiRequest<{ settings: SystemSettings }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      onSettingsUpdated(res.settings);
      setFeedback({
        tone: 'success',
        text:
          slot === 'header'
            ? tr('Document export header uploaded and applied to all reports.')
            : tr('Document export footer uploaded and applied to all reports.'),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to upload image.'),
      });
    } finally {
      setBrandingBusy(null);
    }
  };

  const handleRemoveDocumentAsset = async (slot: 'header' | 'footer') => {
    setBrandingBusy(slot);
    setFeedback(null);
    try {
      const payload =
        slot === 'header'
          ? { exportHeaderImage: null }
          : { exportFooterImage: null };
      const res = await apiRequest<{ settings: SystemSettings }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      onSettingsUpdated(res.settings);
      setFeedback({
        tone: 'success',
        text:
          slot === 'header'
            ? tr('Custom document header removed. Default corporate letterhead restored.')
            : tr('Custom document footer removed.'),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to remove image.'),
      });
    } finally {
      setBrandingBusy(null);
    }
  };

  const handleDownloadSampleTemplatePdf = () => {
    downloadTablePdf({
      fileName: `sahan-xamuul-sample-template-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: 'Official Document Template Sample',
      subtitle: `${settings.companyName} Corridor Operations`,
      companyName: settings.companyName,
      headers: ['Code', 'City', 'Region', 'Hub Type', 'Status'],
      rows: operatingHubs.slice(0, 8).map((h) => [
        h.code,
        h.name,
        h.region,
        h.type,
        h.active !== false ? 'Active' : 'Paused',
      ]),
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

  const isClientCloudConnected = Boolean(cloudUserEmail);
  const isAnyCloudConnected = isClientCloudConnected || Boolean(cloudStatus?.connected);
  const isCloudBusy = cloudSyncing || Boolean(externalCloudSyncing) || clientCloudBusy;

  const cloudMetrics = [
    { label: tr('Cloud Shipments'), path: '/shipments', value: isClientCloudConnected ? (cloudBucketCounts?.shipments ?? cloudStatus?.localCounts.shipments ?? 0) : (cloudStatus?.counts.shipments ?? 0), local: cloudStatus?.localCounts.shipments ?? 0 },
    { label: tr('Cloud Customers'), path: '/customers', value: isClientCloudConnected ? (cloudBucketCounts?.customers ?? cloudStatus?.localCounts.customers ?? 0) : (cloudStatus?.counts.customers ?? 0), local: cloudStatus?.localCounts.customers ?? 0 },
    { label: tr('Load Requests'), path: '/loadRequests', value: isClientCloudConnected ? (cloudBucketCounts?.loadRequests ?? cloudStatus?.localCounts.loadRequests ?? 0) : (cloudStatus?.counts.loadRequests ?? 0), local: cloudStatus?.localCounts.loadRequests ?? 0 },
    { label: tr('Cloud Vehicles'), path: '/vehicles', value: isClientCloudConnected ? (cloudBucketCounts?.vehicles ?? cloudStatus?.localCounts.vehicles ?? 0) : (cloudStatus?.counts.vehicles ?? 0), local: cloudStatus?.localCounts.vehicles ?? 0 },
    { label: tr('Verified ePODs'), path: '/epods', value: isClientCloudConnected ? (cloudBucketCounts?.epods ?? cloudStatus?.localCounts.epods ?? 0) : (cloudStatus?.counts.epods ?? 0), local: cloudStatus?.localCounts.epods ?? 0 },
    { label: tr('Warehouse SKUs'), path: '/inventory', value: isClientCloudConnected ? (cloudBucketCounts?.inventory ?? cloudStatus?.localCounts.inventory ?? 0) : (cloudStatus?.counts.inventory ?? 0), local: cloudStatus?.localCounts.inventory ?? 0 },
    { label: tr('Analytics KPIs'), path: '/analyticsSnapshots', value: isClientCloudConnected ? 1 : (cloudStatus?.counts.analyticsSnapshots ?? 0), local: cloudStatus?.localCounts.analyticsSnapshots ?? 0 },
    { label: tr('Notifications'), path: '/notifications', value: isClientCloudConnected ? (cloudBucketCounts?.notifications ?? cloudStatus?.localCounts.notifications ?? 0) : (cloudStatus?.counts.notifications ?? 0), local: cloudStatus?.localCounts.notifications ?? 0 },
    { label: tr('Alert Rules'), path: '/alertRules', value: isClientCloudConnected ? (cloudBucketCounts?.alertRules ?? cloudStatus?.localCounts.alertRules ?? 0) : (cloudStatus?.counts.alertRules ?? 0), local: cloudStatus?.localCounts.alertRules ?? 0 },
    { label: tr('System Users'), path: '/users', value: isClientCloudConnected ? (cloudBucketCounts?.users ?? cloudStatus?.localCounts.users ?? 0) : (cloudStatus?.counts.users ?? 0), local: cloudStatus?.localCounts.users ?? 0 },
    { label: tr('RBAC Roles'), path: '/roles', value: isClientCloudConnected ? (cloudBucketCounts?.roles ?? cloudStatus?.localCounts.roles ?? 0) : (cloudStatus?.counts.roles ?? 0), local: cloudStatus?.localCounts.roles ?? 0 },
    { label: tr('Action History'), path: '/historyActions', value: isClientCloudConnected ? (cloudBucketCounts?.historyActions ?? cloudStatus?.localCounts.historyActions ?? 0) : (cloudStatus?.counts.historyActions ?? 0), local: cloudStatus?.localCounts.historyActions ?? 0 },
    { label: tr('Audit Logs'), path: '/auditLogs', value: isClientCloudConnected ? (cloudBucketCounts?.auditLogs ?? cloudStatus?.localCounts.auditLogs ?? 0) : (cloudStatus?.counts.auditLogs ?? 0), local: cloudStatus?.localCounts.auditLogs ?? 0 },
    { label: tr('Org Settings'), path: '/organizations', value: isClientCloudConnected ? (cloudBucketCounts?.settings ?? 1) : (cloudStatus?.counts.organizations ?? 0), local: cloudStatus?.localCounts.organizations ?? 0 },
    { label: tr('Cloud Backups'), path: '/backups', value: isClientCloudConnected ? (cloudBucketCounts?.backups ?? cloudStatus?.localCounts.backups ?? 0) : (cloudStatus?.counts.backups ?? 0), local: cloudStatus?.localCounts.backups ?? 0 },
  ];

  const handleServerCloudSync = async () => {
    setCloudSyncing(true);
    setFeedback(null);
    try {
      if (isClientCloudConnected && onSyncCloudNow) {
        await onSyncCloudNow();
        setFeedback({
          tone: 'success',
          text: tr(
            'Synced all workspace collections to Cloud Firestore ({0}).',
            cloudStatus?.databaseId || 'sahan-xamuul-tracking-system'
          ),
        });
        return;
      }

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

  const handleConnectGoogleClick = async () => {
    if (!onConnectCloudGoogle) return;
    setClientCloudBusy(true);
    setFeedback(null);
    try {
      await onConnectCloudGoogle();
      setFeedback({
        tone: 'success',
        text: tr('Connected Google account to Cloud Firestore database.'),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Google sign-in failed.'),
      });
    } finally {
      setClientCloudBusy(false);
    }
  };

  const handleDisconnectGoogleClick = async () => {
    if (!onDisconnectCloudGoogle) return;
    setClientCloudBusy(true);
    setFeedback(null);
    try {
      await onDisconnectCloudGoogle();
      setFeedback({
        tone: 'success',
        text: tr('Disconnected Google / Firebase Auth session.'),
      });
    } finally {
      setClientCloudBusy(false);
    }
  };

  const handlePullCloudClick = async () => {
    if (!onPullCloudNow) return;
    setClientCloudBusy(true);
    setFeedback(null);
    try {
      await onPullCloudNow();
      setFeedback({
        tone: 'success',
        text: tr('Restored latest workspace state from Cloud Firestore.'),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Restore failed.'),
      });
    } finally {
      setClientCloudBusy(false);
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
        subtitle={tr('Configure organization identity, document header & footer, appearance, corridor workflow rules, and encrypted backups.')}
        tabs={[
          { id: 'company', label: tr('Company & Workflow'), icon: Building2 },
          {
            id: 'regions_cities',
            label: tr('Regions & Cities'),
            icon: MapPin,
            count: operatingHubs.length,
          },
          { id: 'appearance', label: tr('Appearance'), icon: Palette },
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
            {activeTab === 'regions_cities' && canEditGeneral && (
              <button
                type="button"
                onClick={openAddHubModal}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{tr('Add City / Hub')}</span>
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
        toolbarActions={
          <ToolbarDataMenu
            exportConfig={
              activeTab === 'regions_cities'
                ? {
                    fileNameBase: 'sahan-xamuul-regions-cities',
                    pdfTitle: 'Operating Regions & Shipping Cities',
                    companyName: settings.companyName,
                    headers: ['Code', 'City Name', 'Region (Gobol)', 'Type', 'Latitude', 'Longitude', 'Status'],
                    rows: filteredHubs.map((h) => [
                      h.code,
                      h.name,
                      h.region,
                      h.type,
                      h.lat,
                      h.lng,
                      h.active !== false ? 'Active' : 'Paused',
                    ]),
                  }
                : activeTab === 'cloud_backups'
                ? {
                    fileNameBase: 'sahan-xamuul-backups',
                    pdfTitle: 'Encrypted Database Backups Ledger',
                    companyName: settings.companyName,
                    headers: ['Backup ID', 'File Name', 'Trigger', 'Created By', 'Created At', 'Size (KB)', 'Encrypted'],
                    rows: filteredBackups.map((b) => [
                      b.id,
                      b.fileName,
                      b.trigger,
                      b.createdBy,
                      new Date(b.createdAt).toLocaleString(locale),
                      Math.round(b.sizeBytes / 1024),
                      b.encrypted ? 'Yes' : 'No',
                    ]),
                  }
                : {
                    fileNameBase: 'sahan-xamuul-system-settings',
                    pdfTitle: 'Platform Company & Workflow Configuration',
                    companyName: settings.companyName,
                    headers: ['Setting', 'Value'],
                    rows: [
                      ['Company Name', settings.companyName],
                      ['Hotline Phone', settings.hotlinePhone],
                      ['Support Email', settings.supportEmail],
                      ['Headquarters City', settings.headquartersCity],
                      ['Default Language', settings.defaultLocale],
                      ['Currency', settings.currency],
                      ['Require Admin Load Approval', settings.requireAdminApprovalForLoads ? 'Enabled' : 'Disabled'],
                      ['Only Idle Vehicles Bid', settings.onlyIdleVehiclesCanApply ? 'Enabled' : 'Disabled'],
                      ['Auto-Dispatch on Bid Accept', settings.autoDispatchShipmentOnAccept ? 'Enabled' : 'Disabled'],
                      ['Operating Cities Count', operatingHubs.length],
                    ],
                  }
            }
            importConfig={
              activeTab === 'regions_cities' &&
              (canEditGeneral || hasPermission(permissions, 'settings', 'general', 'import'))
                ? {
                    entityLabel: tr('Operating Cities & Hubs'),
                    templateFileName: 'sahan-regions-cities-template.csv',
                    templateHeaders: ['name', 'region', 'code', 'type', 'lat', 'lng', 'active'],
                    templateSampleRows: [
                      ['Afgooye', 'Shabeellaha Hoose', 'AFG', 'hub', 2.1419, 45.1211, 'true'],
                    ],
                    onImportRows: async (records) => {
                      const res = await apiRequest<{ imported: number; skipped: number; ok?: boolean }>(
                        '/api/bulk-import/hubs',
                        { method: 'POST', body: JSON.stringify({ rows: records }) }
                      );
                      onDataChanged();
                      return res;
                    },
                  }
                : undefined
            }
          />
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

          {/* Section C: Document Export Header & Footer (Institution Letterhead) */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-2">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Document Export Header & Footer')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr(
                  'Upload your institution letterhead header and footer images. Every PDF report and document preview exported across all pages will automatically apply this template.'
                )}
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleDownloadSampleTemplatePdf}
                  className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[#0F4C81]/30 dark:border-sky-500/35 bg-white dark:bg-slate-900 px-3 text-[11px] font-semibold text-[#0F4C81] dark:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 transition-colors cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{tr('Test Export Template (.pdf)')}</span>
                </button>
              </div>
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden divide-y divide-slate-200/80 dark:divide-slate-800/80">
              {/* Upload Header & Footer Slots */}
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x rtl:md:divide-x-reverse divide-slate-200/80 dark:divide-slate-800/80">
                {/* Header Upload Card */}
                <div className="p-4 sm:p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {tr('Institution Header Image')}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {tr('Displayed at the top of every exported PDF page.')}
                      </p>
                    </div>
                    {settings.exportHeaderImage && canEditGeneral && (
                      <button
                        type="button"
                        disabled={brandingBusy !== null}
                        onClick={() => void handleRemoveDocumentAsset('header')}
                        className="h-7 inline-flex items-center gap-1 rounded-md border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 px-2 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>{tr('Remove')}</span>
                      </button>
                    )}
                  </div>

                  <div className="h-24 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/50 flex items-center justify-center p-2 overflow-hidden">
                    {settings.exportHeaderImage ? (
                      <img
                        src={settings.exportHeaderImage}
                        alt={tr('Institution Document Header')}
                        className="max-h-full max-w-full object-contain"
                      />
                    ) : (
                      <div className="text-center text-slate-400 dark:text-slate-500">
                        <ImagePlus className="h-5 w-5 mx-auto mb-1" />
                        <p className="text-[11px]">{tr('No custom header uploaded')}</p>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-400 dark:text-slate-500">
                      {tr('PNG, JPG, WebP or SVG · Recommended 1600×260 px')}
                    </span>
                    {canEditGeneral && (
                      <label className="h-8 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] hover:bg-[#0C3D68] px-3 text-[11px] font-semibold text-white transition-colors cursor-pointer">
                        <Upload className="h-3 w-3" />
                        <span>
                          {brandingBusy === 'header'
                            ? tr('Uploading...')
                            : settings.exportHeaderImage
                              ? tr('Replace Header')
                              : tr('Upload Header')}
                        </span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          className="hidden"
                          disabled={brandingBusy !== null}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            void handleUploadDocumentAsset('header', file);
                          }}
                        />
                      </label>
                    )}
                  </div>
                </div>

                {/* Footer Upload Card */}
                <div className="p-4 sm:p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {tr('Institution Footer Image')}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {tr('Displayed at the bottom of every exported PDF page.')}
                      </p>
                    </div>
                    {settings.exportFooterImage && canEditGeneral && (
                      <button
                        type="button"
                        disabled={brandingBusy !== null}
                        onClick={() => void handleRemoveDocumentAsset('footer')}
                        className="h-7 inline-flex items-center gap-1 rounded-md border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 px-2 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>{tr('Remove')}</span>
                      </button>
                    )}
                  </div>

                  <div className="h-24 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/50 flex items-center justify-center p-2 overflow-hidden">
                    {settings.exportFooterImage ? (
                      <img
                        src={settings.exportFooterImage}
                        alt={tr('Institution Document Footer')}
                        className="max-h-full max-w-full object-contain"
                      />
                    ) : (
                      <div className="text-center text-slate-400 dark:text-slate-500">
                        <ImagePlus className="h-5 w-5 mx-auto mb-1" />
                        <p className="text-[11px]">{tr('No custom footer uploaded')}</p>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-400 dark:text-slate-500">
                      {tr('PNG, JPG, WebP or SVG · Recommended 1600×180 px')}
                    </span>
                    {canEditGeneral && (
                      <label className="h-8 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] hover:bg-[#0C3D68] px-3 text-[11px] font-semibold text-white transition-colors cursor-pointer">
                        <Upload className="h-3 w-3" />
                        <span>
                          {brandingBusy === 'footer'
                            ? tr('Uploading...')
                            : settings.exportFooterImage
                              ? tr('Replace Footer')
                              : tr('Upload Footer')}
                        </span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          className="hidden"
                          disabled={brandingBusy !== null}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            void handleUploadDocumentAsset('footer', file);
                          }}
                        />
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {/* Live Responsive Letterhead Template Preview */}
              <div className="p-4 sm:p-5 bg-slate-50/70 dark:bg-slate-950/40 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    {tr('Live Document Export Preview')}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    {settings.exportHeaderImage || settings.exportFooterImage
                      ? tr('Custom Institution Letterhead Active')
                      : tr('Default Corporate Letterhead')}
                  </span>
                </div>

                <div className="rounded-lg border border-slate-200 bg-white text-slate-900 shadow-xs overflow-hidden">
                  {settings.exportHeaderImage ? (
                    <div className="p-3 border-b border-slate-200 space-y-2">
                      <div className="flex justify-center">
                        <img
                          src={settings.exportHeaderImage}
                          alt={tr('Institution Document Header')}
                          className="w-full max-h-24 object-contain"
                        />
                      </div>
                      <div className="rounded-md border border-slate-200 border-s-4 border-s-[#0F4C81] bg-slate-50 px-3 py-1.5 flex items-center justify-between text-[10px]">
                        <span className="font-bold text-slate-900">
                          {tr('Active Shipments & Corridor Report')}
                        </span>
                        <span className="font-mono text-slate-500">
                          {new Date().toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="border-b border-slate-200">
                      <div className="h-1 bg-[#0B2239]" />
                      <div className="bg-[#0F4C81] text-white px-3.5 py-2 flex items-center justify-between gap-2">
                        <span className="font-display text-xs font-bold truncate">
                          {settings.companyName}
                        </span>
                        <span className="font-mono text-[10px] text-sky-100 truncate">
                          {settings.headquartersCity}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="px-3.5 py-2.5">
                    <div className="grid grid-cols-4 gap-2 text-[10px] font-semibold text-white bg-[#0F4C81] rounded-t px-2.5 py-1">
                      <span>{tr('Code')}</span>
                      <span>{tr('Corridor')}</span>
                      <span>{tr('Status')}</span>
                      <span className="text-end">{tr('Amount')}</span>
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-[10px] text-slate-600 border-x border-b border-slate-200 rounded-b px-2.5 py-1.5">
                      <span className="font-mono">SOM-4810</span>
                      <span>Muqdisho → Hargeysa</span>
                      <span>In Transit</span>
                      <span className="text-end font-mono">$1,450</span>
                    </div>
                  </div>

                  <div className="px-3.5 py-2 border-t border-slate-200 bg-slate-50/70 space-y-1.5">
                    <div className="flex items-center justify-between text-[9px] text-slate-500">
                      <span className="truncate">
                        {[settings.companyName, settings.hotlinePhone, settings.supportEmail]
                          .filter(Boolean)
                          .join(' | ')}
                      </span>
                      <span className="font-mono font-semibold shrink-0">{tr('Page 1 of 1')}</span>
                    </div>
                    {settings.exportFooterImage && (
                      <div className="flex justify-center">
                        <img
                          src={settings.exportFooterImage}
                          alt={tr('Institution Document Footer')}
                          className="w-full max-h-24 object-contain"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>

          <div className="border-t border-slate-200/80 dark:border-slate-800/80" />

          {/* Section D: Corridor Workflow & Automation Policies */}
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

      {/* TAB 2: OPERATING REGIONS & SHIPPING CITIES */}
      {activeTab === 'regions_cities' && (
        <div className="space-y-5">
          {/* Executive KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                <span className="text-[11px] font-semibold uppercase tracking-wider">
                  {tr('Operating Cities')}
                </span>
                <MapPin className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {hubKpis.totalCities}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {tr('Registered freight hubs & towns')}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                <span className="text-[11px] font-semibold uppercase tracking-wider">
                  {tr('Covered Regions')}
                </span>
                <Globe className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {hubKpis.totalRegions}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {tr('Regions served by dispatch corridors')}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                <span className="text-[11px] font-semibold uppercase tracking-wider">
                  {tr('Ports & Borders')}
                </span>
                <Anchor className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {hubKpis.portsAndBorders}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {tr('Maritime ports & border crossings')}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                <span className="text-[11px] font-semibold uppercase tracking-wider">
                  {tr('Active for Shipping')}
                </span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              </div>
              <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {hubKpis.activeCount}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {hubKpis.pausedCount > 0
                  ? tr('{0} paused from dispatch', hubKpis.pausedCount)
                  : tr('All cities open for shipping')}
              </p>
            </div>
          </div>

          {/* Search & Region/Type Filter Toolbar */}
          <PageToolbar
            meta={tr(
              'Showing {0} of {1} operating city hub(s)',
              filteredHubs.length,
              operatingHubs.length
            )}
          >
            <ToolbarSearch
              value={hubSearch}
              onChange={setHubSearch}
              placeholder={tr('Search city, region, or hub code...')}
              className="w-full sm:w-80"
            />
            <ToolbarSelect
              ariaLabel={tr('Filter by Region')}
              value={hubRegionFilter}
              onChange={setHubRegionFilter}
            >
              <option value="All">{tr('All Regions ({0})', hubRegions.length)}</option>
              {hubRegions.map((reg) => (
                <option key={reg} value={reg}>
                  {reg}
                </option>
              ))}
            </ToolbarSelect>
            <ToolbarSelect
              ariaLabel={tr('Filter by Hub Type')}
              value={hubTypeFilter}
              onChange={(val) => setHubTypeFilter(val as 'all' | 'hub' | 'port' | 'border')}
            >
              <option value="all">{tr('All Hub Types')}</option>
              <option value="hub">{tr('City Hub')}</option>
              <option value="port">{tr('Seaport')}</option>
              <option value="border">{tr('Border Crossing')}</option>
            </ToolbarSelect>
          </PageToolbar>

          {/* Regions & Cities Enterprise Data Table */}
          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold text-start">{tr('City & Hub Code')}</th>
                  <th className="px-4 py-3 font-semibold text-start">{tr('Region')}</th>
                  <th className="px-4 py-3 font-semibold text-start">{tr('Hub Type')}</th>
                  <th className="px-4 py-3 font-semibold text-start">{tr('GPS Coordinates')}</th>
                  <th className="px-4 py-3 font-semibold text-start">{tr('Shipping Status')}</th>
                  <th className="px-4 py-3 font-semibold text-end">{tr('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {filteredHubs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center">
                      <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-400">
                          <MapPin className="h-5 w-5" />
                        </div>
                        <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {tr('No matching cities or regions')}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {tr('Try adjusting your search filter or add a new operating city to your corridor network.')}
                        </p>
                        <div className="mt-1 flex items-center gap-2">
                          {(hubSearch || hubRegionFilter !== 'All' || hubTypeFilter !== 'all') && (
                            <button
                              type="button"
                              onClick={() => {
                                setHubSearch('');
                                setHubRegionFilter('All');
                                setHubTypeFilter('all');
                              }}
                              className="h-8 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              {tr('Reset Filters')}
                            </button>
                          )}
                          {canEditGeneral && (
                            <button
                              type="button"
                              onClick={openAddHubModal}
                              className="h-8 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3 text-xs font-semibold text-white hover:bg-[#0C3D68] cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>{tr('Add City / Hub')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredHubs.map((hub) => {
                    const isActive = hub.active !== false;
                    const isHq =
                      hub.name.toLowerCase() === settings.headquartersCity.trim().toLowerCase();
                    return (
                      <tr
                        key={hub.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-900/45 transition-colors"
                      >
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-3">
                            <div className="h-9 w-9 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-center text-[#0F4C81] dark:text-sky-400 font-mono text-[11px] font-bold shrink-0">
                              {hub.code}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {hub.name}
                                </span>
                                {isHq && (
                                  <span className="text-[10px] font-semibold uppercase tracking-wide text-[#0F4C81] dark:text-sky-400">
                                    · {tr('HQ')}
                                  </span>
                                )}
                              </div>
                              <p dir="ltr" className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                                {hub.code}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                          {hub.region}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
                            {hub.type === 'port' ? (
                              <Anchor className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                            ) : hub.type === 'border' ? (
                              <Flag className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                            ) : (
                              <Building2 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                            )}
                            <span>
                              {hub.type === 'port'
                                ? tr('Seaport')
                                : hub.type === 'border'
                                  ? tr('Border Crossing')
                                  : tr('City Hub')}
                            </span>
                          </span>
                        </td>
                        <td
                          dir="ltr"
                          className="px-4 py-3 whitespace-nowrap font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400"
                        >
                          {hub.lat.toFixed(4)}, {hub.lng.toFixed(4)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 font-semibold ${
                              isActive
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {isActive ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <PauseCircle className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>{isActive ? tr('Active') : tr('Paused')}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap">
                          {canEditGeneral ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleHubActive(hub)}
                                title={
                                  isActive
                                    ? tr('Pause city for new shipments')
                                    : tr('Activate city for shipping')
                                }
                                aria-label={
                                  isActive
                                    ? tr('Pause {0}', hub.name)
                                    : tr('Activate {0}', hub.name)
                                }
                                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:border-amber-300 dark:hover:border-amber-800 disabled:opacity-50 transition-all cursor-pointer shadow-2xs"
                              >
                                {isActive ? (
                                  <PauseCircle className="h-4 w-4" />
                                ) : (
                                  <PlayCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openEditHubModal(hub)}
                                title={tr('Edit city & region details')}
                                aria-label={tr('Edit {0}', hub.name)}
                                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 disabled:opacity-50 transition-all cursor-pointer shadow-2xs"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                disabled={busy || operatingHubs.length <= 1}
                                onClick={() => setDeletingHub(hub)}
                                title={tr('Delete operating city')}
                                aria-label={tr('Delete {0}', hub.name)}
                                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:border-rose-300 dark:hover:border-rose-800 disabled:opacity-40 transition-all cursor-pointer shadow-2xs"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500">
                              {tr('Read only')}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: APPEARANCE (THEME, SYSTEM COLORS, LANGUAGES) */}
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

      {/* TAB 4: FIREBASE CLOUD SYNC & DISASTER RECOVERY BACKUPS */}
      {activeTab === 'cloud_backups' && (
        <div className="space-y-6">
          {/* Section A: Cloud Firestore Sync (Client Google Bridge + Server Mirror) */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 xl:gap-8 items-start">
            <div className="xl:col-span-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <Cloud className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Firebase Cloud Firestore Sync')}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {tr('Automatically mirrors all 9 platform pages—shipments, customers, loads, fleet, ePODs, inventory, analytics, alerts, roles, history, audits, and settings—to Cloud Firestore.')}
              </p>
              <div dir="ltr" className="pt-1 font-mono text-[11px] text-slate-400 dark:text-slate-500 space-y-0.5 break-all text-start">
                <div>{tr('Project:')} {cloudStatus?.projectId || 'truck-dispatch-system-c0f8e'}</div>
                <div>{tr('Database:')} {cloudStatus?.databaseId || 'sahan-xamuul-tracking-system'}</div>
              </div>
            </div>

            <div className="xl:col-span-8 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
              <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                      {isClientCloudConnected
                        ? tr('Google Cloud Session Connected')
                        : cloudStatus?.connected
                          ? tr('Server-Side Firestore Sync Connected')
                          : cloudLoading
                            ? tr('Checking Cloud Firestore...')
                            : tr('Cloud Sync Disconnected')}
                    </span>
                    {isAnyCloudConnected ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{tr('Active')}</span>
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                        {tr('Standby')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isClientCloudConnected ? (
                      <>
                        {tr('Signed in as')}{' '}
                        <span dir="ltr" className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                          {cloudUserEmail}
                        </span>
                        {cloudLastSyncedAt
                          ? tr(' · Last synced {0}', new Date(cloudLastSyncedAt).toLocaleTimeString(locale))
                          : tr(' · Ready to push workspace')}
                      </>
                    ) : cloudStatus?.connected ? (
                      cloudStatus.lastSyncedAt
                        ? tr('Automatic server mirroring active · Last synced {0}', new Date(cloudStatus.lastSyncedAt).toLocaleTimeString(locale))
                        : tr('Automatic server mirroring active across all 15 collections.')
                    ) : (
                      tr('Connect a Google account to enable real-time Cloud Firestore mirroring.')
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!isClientCloudConnected && onConnectCloudGoogle && (
                    <button
                      type="button"
                      disabled={isCloudBusy}
                      onClick={() => void handleConnectGoogleClick()}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3.5 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Cloud className="h-3.5 w-3.5" />
                      <span>{tr('Connect Google Account')}</span>
                    </button>
                  )}
                  {isClientCloudConnected && canBackupsWrite && (
                    <button
                      type="button"
                      disabled={isCloudBusy}
                      onClick={() => void handleServerCloudSync()}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3.5 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <CloudUpload className="h-3.5 w-3.5" />
                      <span>{isCloudBusy ? tr('Syncing...') : tr('Sync All Collections')}</span>
                    </button>
                  )}
                  {isClientCloudConnected && onPullCloudNow && (
                    <button
                      type="button"
                      disabled={isCloudBusy}
                      onClick={() => void handlePullCloudClick()}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>{tr('Restore from Cloud')}</span>
                    </button>
                  )}
                  {isClientCloudConnected && onDisconnectCloudGoogle && (
                    <button
                      type="button"
                      disabled={isCloudBusy}
                      onClick={() => void handleDisconnectGoogleClick()}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>{tr('Disconnect')}</span>
                    </button>
                  )}
                  {!isClientCloudConnected && (
                    <button
                      type="button"
                      disabled={cloudLoading || isCloudBusy}
                      onClick={() => void loadCloudStatus()}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${cloudLoading ? 'animate-spin' : ''}`} />
                      <span>{tr('Refresh')}</span>
                    </button>
                  )}
                </div>
              </div>

              {cloudError && (
                <div className="mx-5 mb-4 rounded-lg border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>{cloudError}</span>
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
                        {isAnyCloudConnected ? metric.value : metric.local}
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
                {operatingHubs.map((h) => (
                  <option key={h.id} value={h.name}>
                    {h.name} ({h.region})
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

      {/* POPUP MODAL 2: ADD / EDIT OPERATING CITY & REGION */}
      <FormModal
        open={showHubModal}
        onClose={() => {
          setShowHubModal(false);
          setEditingHub(null);
        }}
        title={editingHub ? tr('Edit Operating City & Region') : tr('Add Operating City & Region')}
        subtitle={tr(
          'Cities added here immediately appear across dispatch corridors, load requests, fleet hubs, and warehouses.'
        )}
        icon={<MapPin className="h-4 w-4" />}
        size="md"
      >
        <form onSubmit={handleSaveHub} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('City / Hub Name')}
              </label>
              <input
                type="text"
                required
                value={hubName}
                onChange={(e) => handleHubNameChange(e.target.value)}
                placeholder={tr('e.g. Boosaaso, Gaalkacyo, Laascaanood')}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Region (Gobol)')}
              </label>
              <input
                type="text"
                required
                list="somali-regions-list"
                value={hubRegion}
                onChange={(e) => handleHubRegionChange(e.target.value)}
                placeholder={tr('Select or type region name')}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
              <datalist id="somali-regions-list">
                {SOMALI_REGION_PRESETS.map((preset) => (
                  <option key={preset.region} value={preset.region} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Short Hub Code (2–5 letters)')}
              </label>
              <input
                type="text"
                dir="ltr"
                maxLength={5}
                value={hubCode}
                onChange={(e) => {
                  setHubCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                  setHubCodeTouched(true);
                }}
                placeholder="MGQ"
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm uppercase text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Hub Classification')}
              </label>
              <select
                value={hubType}
                onChange={(e) => setHubType(e.target.value as SomaliHub['type'])}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              >
                <option value="hub">{tr('City Hub')}</option>
                <option value="port">{tr('Seaport')}</option>
                <option value="border">{tr('Border Crossing')}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Latitude (Optional GPS)')}
              </label>
              <input
                type="number"
                step="0.0001"
                min={-90}
                max={90}
                dir="ltr"
                value={hubLat}
                onChange={(e) => {
                  setHubLat(e.target.value);
                  setHubCoordsTouched(true);
                }}
                placeholder="2.0469"
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Longitude (Optional GPS)')}
              </label>
              <input
                type="number"
                step="0.0001"
                min={-180}
                max={180}
                dir="ltr"
                value={hubLng}
                onChange={(e) => {
                  setHubLng(e.target.value);
                  setHubCoordsTouched(true);
                }}
                placeholder="45.3182"
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-3 cursor-pointer">
            <div>
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                {tr('Active for Shipping Operations')}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {tr('When enabled, dispatchers and shippers can select this city as an origin or destination.')}
              </p>
            </div>
            <input
              type="checkbox"
              checked={hubActive}
              onChange={(e) => setHubActive(e.target.checked)}
              className="h-4 w-4 accent-[#0F4C81] shrink-0"
            />
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setShowHubModal(false);
                setEditingHub(null);
              }}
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
              <span>
                {busy
                  ? tr('Saving...')
                  : editingHub
                    ? tr('Save City Changes')
                    : tr('Add Operating City')}
              </span>
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 4: DELETE OPERATING CITY CONFIRMATION */}
      <FormModal
        open={Boolean(deletingHub)}
        onClose={() => setDeletingHub(null)}
        title={tr('Delete Operating City')}
        subtitle={
          deletingHub
            ? `${deletingHub.name} (${deletingHub.code}) · ${deletingHub.region}`
            : undefined
        }
        icon={<AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />}
        size="sm"
      >
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 text-rose-900 dark:text-rose-200 leading-relaxed">
            {tr(
              'Are you sure you want to remove {0} from the operating corridor network? Existing shipment history will remain intact, but this city will no longer appear in new dispatch dropdowns.',
              deletingHub?.name || ''
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setDeletingHub(null)}
              className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDeleteHub()}
              className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{busy ? tr('Deleting...') : tr('Confirm Delete')}</span>
            </button>
          </div>
        </div>
      </FormModal>
    </div>
  );
};
