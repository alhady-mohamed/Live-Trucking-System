import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  DatabaseBackup,
  Download,
  Globe,
  MapPin,
  Monitor,
  Moon,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import type {
  BackupSnapshotMeta,
  CurrencyCode,
  LocaleCode,
  OperatingRegion,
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
import { resolveOperatingHubs } from '../lib/somaliaCorridors.ts';
import { getWorkspaceDb } from '../lib/firestoreWorkspace.ts';
import {
  bulkImportCitiesToFirestore,
  subscribeCitiesCollection,
  subscribeRegionsCollection,
} from '../lib/regionsCitiesService.ts';
import { RegionsCitiesTab } from './RegionsCitiesTab.tsx';
import { CompanyWorkflowTab } from './CompanyWorkflowTab.tsx';
import {
  saveOrganizationConfigInFirestore,
  subscribeOrganizationBranding,
  subscribeOrganizationConfig,
} from '../lib/organizationService.ts';
import { FormModal } from './FormModal.tsx';
import {
  BANNER_GLASS_PRIMARY_BTN,
  BANNER_GLASS_SECONDARY_BTN,
  PageTabBar,
} from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch, ToolbarSelect } from './PageToolbar.tsx';
import { ToolbarDataMenu } from './ToolbarDataMenu.tsx';
import { useTranslation } from '../context/LocaleContext.tsx';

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
  onDataChanged,
}) => {
  const { tr, tVal } = useTranslation();
  const canReadGeneral = hasPermission(permissions, 'settings', 'general', 'read');
  const canEditGeneral = hasPermission(permissions, 'settings', 'general', 'update');
  const canExportGeneral = hasPermission(permissions, 'settings', 'general', 'export');
  const canReadRegions = hasPermission(permissions, 'settings', 'regions_cities', 'read');
  const canWriteRegions = hasPermission(permissions, 'settings', 'regions_cities', 'write');
  const canEditRegions = hasPermission(permissions, 'settings', 'regions_cities', 'update');
  const canExportRegions = hasPermission(permissions, 'settings', 'regions_cities', 'export');
  const canReadAppearance = hasPermission(permissions, 'settings', 'appearance', 'read');
  const canEditAppearance = hasPermission(permissions, 'settings', 'appearance', 'update');
  const isCloudAdminRole =
    user?.roleId === 'role-super-admin' ||
    user?.roleId === 'role-ops-director' ||
    user?.email?.toLowerCase() === 'meta.mainacount@gmail.com';
  const canBackupsRead = hasPermission(permissions, 'settings', 'backups', 'read');
  const canBackupsWrite = hasPermission(permissions, 'settings', 'backups', 'write');
  const canBackupsRestore = hasPermission(permissions, 'settings', 'backups', 'update');
  const canBackupsExport = hasPermission(permissions, 'settings', 'backups', 'export');

  const [activeTab, setActiveTab] = useState<
    'company' | 'regions_cities' | 'appearance' | 'cloud_backups'
  >(
    canReadGeneral
      ? 'company'
      : canReadRegions
      ? 'regions_cities'
      : canReadAppearance
      ? 'appearance'
      : 'cloud_backups'
  );

  useEffect(() => {
    const allowed: Array<'company' | 'regions_cities' | 'appearance' | 'cloud_backups'> = [];
    if (canReadGeneral) allowed.push('company');
    if (canReadRegions) allowed.push('regions_cities');
    if (canReadAppearance) allowed.push('appearance');
    if (canBackupsRead) allowed.push('cloud_backups');
    if (allowed.length > 0 && !allowed.includes(activeTab)) {
      setActiveTab(allowed[0]);
    }
  }, [canReadGeneral, canReadRegions, canReadAppearance, canBackupsRead, activeTab]);

  const [localSearch, setLocalSearch] = useState('');
  const backupQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setBackupQuery = onSearchChange ?? setLocalSearch;
  const [backupTriggerFilter, setBackupTriggerFilter] = useState<'all' | 'manual' | 'auto'>('all');

  // Company & Workflow state
  const [companyName, setCompanyName] = useState(settings.companyName);
  const [tagline, setTagline] = useState(settings.tagline || '');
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

  // Live Firestore Organization & Branding collections state
  const [orgLoading, setOrgLoading] = useState(true);
  const [orgSyncError, setOrgSyncError] = useState<string | null>(null);
  const [orgDocExists, setOrgDocExists] = useState(false);
  const [orgLastSyncedAt, setOrgLastSyncedAt] = useState<string | undefined>(settings.updatedAt);

  // Live Firestore Regions & Cities collections state
  const [regionsList, setRegionsList] = useState<OperatingRegion[]>([]);
  const [citiesList, setCitiesList] = useState<SomaliHub[]>([]);
  const [regionsLoading, setRegionsLoading] = useState(true);
  const [citiesLoading, setCitiesLoading] = useState(true);
  const [geoSyncError, setGeoSyncError] = useState<string | null>(null);
  const [openCityModalSignal, setOpenCityModalSignal] = useState(0);
  const [openRegionModalSignal, setOpenRegionModalSignal] = useState(0);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  useEffect(() => {
    const unsubOrg = subscribeOrganizationConfig({
      canAutoSeed: canEditGeneral && isCloudAdminRole,
      onData: (nextSettings, meta) => {
        setOrgLoading(false);
        setOrgDocExists(meta.exists);
        setOrgSyncError(null);
        if (meta.updatedAt) setOrgLastSyncedAt(meta.updatedAt);
        if (meta.exists) {
          onSettingsUpdated(nextSettings);
        }
      },
      onError: (msg) => {
        setOrgLoading(false);
        setOrgSyncError(msg);
      },
    });
    const unsubBranding = subscribeOrganizationBranding({
      onData: (_assets, nextSettings) => {
        onSettingsUpdated(nextSettings);
      },
      onError: (msg) => {
        setOrgSyncError(msg);
      },
    });
    const unsubRegions = subscribeRegionsCollection({
      canAutoSeed: canEditGeneral && isCloudAdminRole,
      onData: (items) => {
        setRegionsList(items);
        setRegionsLoading(false);
        setGeoSyncError(null);
      },
      onError: (msg) => {
        setRegionsLoading(false);
        setGeoSyncError(msg);
      },
    });
    const unsubCities = subscribeCitiesCollection({
      canAutoSeed: canEditGeneral && isCloudAdminRole,
      onData: (items) => {
        setCitiesList(items);
        setCitiesLoading(false);
        setGeoSyncError(null);
        if (items.length > 0) {
          onSettingsUpdated({ ...getWorkspaceDb().settings, operatingHubs: items });
        }
      },
      onError: (msg) => {
        setCitiesLoading(false);
        setGeoSyncError(msg);
      },
    });
    return () => {
      unsubOrg();
      unsubBranding();
      unsubRegions();
      unsubCities();
    };
    // Intentionally subscribe once per permission change so snapshots stay live without restart loops
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEditGeneral, isCloudAdminRole]);

  const operatingHubs = useMemo(
    () =>
      citiesList.length > 0
        ? citiesList
        : resolveOperatingHubs(settings.operatingHubs),
    [citiesList, settings.operatingHubs]
  );

  const cityUsageCounts = useMemo(() => {
    const dbState = getWorkspaceDb();
    const counts: Record<string, { shipments: number; vehicles: number }> = {};
    const ensure = (cityName: string) => {
      const k = cityName.trim().toLowerCase();
      if (!k) return null;
      if (!counts[k]) counts[k] = { shipments: 0, vehicles: 0 };
      return counts[k];
    };
    for (const s of dbState.shipments) {
      const orig = ensure(s.originCity);
      if (orig) orig.shipments += 1;
      const dest = ensure(s.destinationCity);
      if (dest && s.destinationCity.toLowerCase() !== s.originCity.toLowerCase()) {
        dest.shipments += 1;
      }
    }
    for (const v of dbState.vehicles) {
      const hub = ensure(v.currentHub || v.homeHub);
      if (hub) hub.vehicles += 1;
    }
    return counts;
    // Recompute whenever cities update
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [citiesList, settings.operatingHubs]);

  const filteredBackups = useMemo(() => {
    const q = backupQuery.trim().toLowerCase();
    return backups.filter((b) => {
      if (backupTriggerFilter !== 'all' && b.trigger !== backupTriggerFilter) return false;
      return !q || b.id.toLowerCase().includes(q) || b.sha256.toLowerCase().includes(q);
    });
  }, [backups, backupQuery, backupTriggerFilter]);

  const openCompanyModal = () => {
    setCompanyName(settings.companyName);
    setTagline(settings.tagline || '');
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
      const updated = await saveOrganizationConfigInFirestore({
        companyName,
        tagline,
        hotlinePhone,
        supportEmail,
        headquartersCity,
        defaultLocale,
        currency,
        requireAdminApprovalForLoads,
        onlyIdleVehiclesCanApply,
        autoDispatchShipmentOnAccept,
        autoDailyBackups,
      });
      onSettingsUpdated(updated);
      onChangeLocale(updated.defaultLocale);
      setOrgDocExists(true);
      setOrgLastSyncedAt(updated.updatedAt);
      setShowCompanyModal(false);
      setFeedback({
        tone: 'success',
        text: tr('Company profile and workflow rules saved to cloud database.'),
      });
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

  const activePreset = getSystemColorPreset(systemColor);

  const handleSetOrgDefaultLocale = async (targetLocale: LocaleCode) => {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = isCloudAdminRole
        ? await saveOrganizationConfigInFirestore({ defaultLocale: targetLocale })
        : (
            await apiRequest<{ settings: SystemSettings }>('/api/settings', {
              method: 'PATCH',
              body: JSON.stringify({ defaultLocale: targetLocale }),
            })
          ).settings;
      onSettingsUpdated(updated);
      setDefaultLocale(updated.defaultLocale);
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
        title={tr('Platform Settings')}
        subtitle={tr('Configure organization identity, document header & footer, appearance, corridor workflow rules, and backups.')}
        tabs={[
          ...(canReadGeneral
            ? [{ id: 'company' as const, label: tr('Company & Workflow'), icon: Building2 }]
            : []),
          ...(canReadRegions
            ? [
                {
                  id: 'regions_cities' as const,
                  label: tr('Regions & Cities'),
                  icon: MapPin,
                  count: operatingHubs.length,
                },
              ]
            : []),
          ...(canReadAppearance
            ? [{ id: 'appearance' as const, label: tr('Appearance'), icon: Palette }]
            : []),
          ...(canBackupsRead
            ? [
                {
                  id: 'cloud_backups' as const,
                  label: tr('Backups'),
                  icon: DatabaseBackup,
                  count: backups.length,
                },
              ]
            : []),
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
            {activeTab === 'regions_cities' && (canWriteRegions || canEditGeneral) && (
              <>
                <button
                  type="button"
                  onClick={() => setOpenRegionModalSignal((n) => n + 1)}
                  className={BANNER_GLASS_SECONDARY_BTN}
                >
                  <Globe className="h-3.5 w-3.5 text-sky-200" />
                  <span>{tr('Add Region')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOpenCityModalSignal((n) => n + 1)}
                  className={BANNER_GLASS_PRIMARY_BTN}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{tr('Add City / Hub')}</span>
                </button>
              </>
            )}
            {activeTab === 'appearance' && canEditAppearance && (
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
                ? canExportRegions
                  ? {
                      fileNameBase: 'sahan-xamuul-regions-cities',
                      pdfTitle: 'Operating Regions & Shipping Cities',
                      companyName: settings.companyName,
                      headers: ['Code', 'City Name', 'Region (Gobol)', 'Type', 'Latitude', 'Longitude', 'Status'],
                      rows: operatingHubs.map((h) => [
                        h.code,
                        h.name,
                        h.region,
                        h.type,
                        h.lat,
                        h.lng,
                        h.active !== false ? 'Active' : 'Paused',
                      ]),
                    }
                  : undefined
                : activeTab === 'cloud_backups'
                ? canBackupsExport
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
                  : undefined
                : canExportGeneral
                ? {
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
                : undefined
            }
            importConfig={
              activeTab === 'regions_cities' &&
              (canWriteRegions || canEditRegions || canEditGeneral || hasPermission(permissions, 'settings', 'general', 'import'))
                ? {
                    entityLabel: tr('Operating Cities & Hubs'),
                    templateFileName: 'sahan-regions-cities-template.csv',
                    templateHeaders: ['name', 'region', 'code', 'type', 'lat', 'lng', 'active'],
                    templateSampleRows: [
                      ['Afgooye', 'Shabeellaha Hoose', 'AFG', 'hub', 2.1419, 45.1211, 'true'],
                    ],
                    onImportRows: async (records) => {
                      const res = await bulkImportCitiesToFirestore(
                        records,
                        regionsList,
                        operatingHubs
                      );
                      onDataChanged();
                      return { imported: res.imported, skipped: res.skipped, ok: true };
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

      {/* TAB 1: COMPANY PROFILE & WORKFLOW RULES (Firestore Collections) */}
      {activeTab === 'company' && canReadGeneral && (
        <CompanyWorkflowTab
          settings={settings}
          operatingHubs={operatingHubs}
          loading={orgLoading}
          syncError={orgSyncError}
          lastSyncedAt={orgLastSyncedAt}
          docExists={orgDocExists}
          canEdit={canEditGeneral}
          canUseCloudAdminWrites={isCloudAdminRole}
          locale={locale}
          globalQuery={backupQuery}
          onEditCompany={openCompanyModal}
          onSettingsUpdated={(next) => {
            setOrgDocExists(true);
            setOrgLastSyncedAt(next.updatedAt);
            onSettingsUpdated(next);
          }}
          onFeedback={setFeedback}
        />
      )}

      {/* TAB 2: OPERATING REGIONS & SHIPPING CITIES (Firestore Collections) */}
      {activeTab === 'regions_cities' && canReadRegions && (
        <RegionsCitiesTab
          regions={regionsList}
          cities={operatingHubs}
          loading={regionsLoading || citiesLoading}
          syncError={geoSyncError}
          settings={settings}
          canEdit={canWriteRegions || canEditRegions || canEditGeneral}
          canUseCloudAdminWrites={isCloudAdminRole}
          globalQuery={backupQuery}
          cityUsageCounts={cityUsageCounts}
          onFeedback={setFeedback}
          onSettingsMirrored={(nextHubs) =>
            onSettingsUpdated({ ...settings, operatingHubs: nextHubs })
          }
          openCityModalSignal={openCityModalSignal}
          openRegionModalSignal={openRegionModalSignal}
        />
      )}

      {/* TAB 3: APPEARANCE (THEME, SYSTEM COLORS, LANGUAGES) */}
      {activeTab === 'appearance' && canReadAppearance && (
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

      {/* TAB 4: DISASTER RECOVERY & ENCRYPTED JSON BACKUPS */}
      {activeTab === 'cloud_backups' && canBackupsRead && (
        <div className="space-y-6">
          {canBackupsRead && (
            <>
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
                minLength={2}
                maxLength={100}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Tagline / Subtitle')}
              </label>
              <input
                type="text"
                maxLength={120}
                placeholder={tr('Horn of Africa Freight & Fleet Network')}
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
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

    </div>
  );
};
