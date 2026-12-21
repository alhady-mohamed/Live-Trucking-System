import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  FileText,
  Globe,
  ImagePlus,
  KeyRound,
  Layers,
  LayoutGrid,
  Mail,
  MapPin,
  Pencil,
  Phone,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import type { LocaleCode, SomaliHub, SystemSettings } from '../types/logistics.ts';
import { useTranslation } from '../context/LocaleContext.tsx';
import { LOCALE_LABELS } from '../lib/i18n.ts';
import { downloadTablePdf, normalizeImageFileForPdf } from '../lib/exports.ts';
import {
  removeOrganizationBrandingInFirestore,
  saveOrganizationBrandingInFirestore,
  saveOrganizationConfigInFirestore,
  updateWorkflowRuleInFirestore,
  type WorkflowRuleKey,
} from '../lib/organizationService.ts';
import {
  BrandLogo,
  buildBrandLogoSvg,
  type BrandLogoVariant,
} from './BrandLogo.tsx';

type CompanySubView = 'all' | 'workflow' | 'brand';

interface CompanyWorkflowTabProps {
  settings: SystemSettings;
  operatingHubs: SomaliHub[];
  loading: boolean;
  syncError: string | null;
  lastSyncedAt?: string;
  docExists: boolean;
  canEdit: boolean;
  canUseCloudAdminWrites: boolean;
  locale: LocaleCode;
  globalQuery?: string;
  onEditCompany: () => void;
  onSettingsUpdated: (settings: SystemSettings) => void;
  onFeedback: (feedback: { tone: 'success' | 'error'; text: string } | null) => void;
}

const MAX_CLOUD_DATA_URL = 850_000;

async function optimizeBrandingImageForCloud(file: File): Promise<string> {
  const pngUrl = await normalizeImageFileForPdf(file, {
    maxWidth: 1600,
    maxHeight: 360,
  });
  if (pngUrl.length <= MAX_CLOUD_DATA_URL) return pngUrl;

  // Fallback compression via JPEG on clean white surface so rich banners always fit Firestore limits
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1400 / Math.max(1, img.naturalWidth), 280 / Math.max(1, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable.'));
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const jpegUrl = canvas.toDataURL('image/jpeg', 0.84);
      if (jpegUrl.length > MAX_CLOUD_DATA_URL) {
        reject(new Error('Image is still too large after compression. Please use a simpler banner image.'));
        return;
      }
      resolve(jpegUrl);
    };
    img.onerror = () => reject(new Error('Unable to compress image file.'));
    img.src = pngUrl;
  });
}

function formatUpdatedTime(iso?: string, locale = 'en'): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CompanyWorkflowTab: React.FC<CompanyWorkflowTabProps> = ({
  settings,
  operatingHubs,
  loading,
  syncError,
  lastSyncedAt,
  docExists,
  canEdit,
  canUseCloudAdminWrites,
  locale,
  globalQuery = '',
  onEditCompany,
  onSettingsUpdated,
  onFeedback,
}) => {
  const { tr, tVal } = useTranslation();
  const [subView, setSubView] = useState<CompanySubView>('all');
  const [logoSurfaceTone, setLogoSurfaceTone] = useState<'light' | 'dark' | 'mono'>('light');
  const [togglingKey, setTogglingKey] = useState<WorkflowRuleKey | null>(null);
  const [brandingBusy, setBrandingBusy] = useState<'header' | 'footer' | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);
  const [copiedField, setCopiedField] = useState<'phone' | 'email' | null>(null);
  const [localeBusy, setLocaleBusy] = useState(false);

  const canWriteCloud = canEdit && canUseCloudAdminWrites;

  const workflowRules: Array<{
    key: WorkflowRuleKey;
    category: string;
    title: string;
    description: string;
    impact: string;
    enabled: boolean;
  }> = useMemo(
    () => [
      {
        key: 'requireAdminApprovalForLoads',
        category: tr('Load Governance'),
        title: tr('Load Publishing Gate'),
        description: tr(
          'Require Admin or Dispatcher approval before publishing customer load requests to carriers.'
        ),
        impact: tr('Prevents unverified requests from entering active bidding.'),
        enabled: settings.requireAdminApprovalForLoads,
      },
      {
        key: 'onlyIdleVehiclesCanApply',
        category: tr('Fleet Eligibility'),
        title: tr('Idle Fleet Eligibility'),
        description: tr('Only idle (Available) trucks can apply or bid on published corridor loads.'),
        impact: tr('Eliminates double-booking conflicts on active transit units.'),
        enabled: settings.onlyIdleVehiclesCanApply,
      },
      {
        key: 'autoDispatchShipmentOnAccept',
        category: tr('Auto-Dispatch'),
        title: tr('Automated Bid Dispatch'),
        description: tr(
          'Automatically dispatch the linked SOM-2026 shipment when a carrier bid is accepted.'
        ),
        impact: tr('Accelerates turnaround from award to corridor departure.'),
        enabled: settings.autoDispatchShipmentOnAccept,
      },
      {
        key: 'autoDailyBackups',
        category: tr('Data Protection'),
        title: tr('Scheduled Daily Snapshots'),
        description: tr(
          'Enable automated daily JSON backup snapshots with SHA-256 integrity verification.'
        ),
        impact: tr('Protects operational history against accidental loss.'),
        enabled: settings.autoDailyBackups,
      },
    ],
    [
      settings.autoDailyBackups,
      settings.autoDispatchShipmentOnAccept,
      settings.onlyIdleVehiclesCanApply,
      settings.requireAdminApprovalForLoads,
      tr,
    ]
  );

  const enabledRulesCount = workflowRules.filter((r) => r.enabled).length;
  const rulesProgressPct = Math.round((enabledRulesCount / workflowRules.length) * 100);
  const customAssetsCount =
    (settings.exportHeaderImage ? 1 : 0) + (settings.exportFooterImage ? 1 : 0);

  const visibleWorkflowRules = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return workflowRules;
    return workflowRules.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
    );
  }, [workflowRules, globalQuery]);

  const handleCopy = async (field: 'phone' | 'email', value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 1800);
    } catch {
      onFeedback({ tone: 'error', text: tr('Unable to copy to clipboard.') });
    }
  };

  const handleToggleRule = async (key: WorkflowRuleKey, nextValue: boolean, title: string) => {
    if (!canWriteCloud) {
      onFeedback({
        tone: 'error',
        text: tr('Administrator privileges are required to modify cloud workflow rules.'),
      });
      return;
    }
    setTogglingKey(key);
    onFeedback(null);
    try {
      const updated = await updateWorkflowRuleInFirestore(key, nextValue);
      onSettingsUpdated(updated);
      onFeedback({
        tone: 'success',
        text: tr('{0} {1}.', title, nextValue ? tr('enabled') : tr('disabled')),
      });
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to update workflow rule.'),
      });
    } finally {
      setTogglingKey(null);
    }
  };

  const handleQuickLocaleChange = async (nextLocale: LocaleCode) => {
    if (!canWriteCloud || nextLocale === settings.defaultLocale) return;
    setLocaleBusy(true);
    onFeedback(null);
    try {
      const updated = await saveOrganizationConfigInFirestore({ defaultLocale: nextLocale });
      onSettingsUpdated(updated);
      onFeedback({
        tone: 'success',
        text: tr('Organization default language updated to {0}.', LOCALE_LABELS[nextLocale]),
      });
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to update default language.'),
      });
    } finally {
      setLocaleBusy(false);
    }
  };

  const handleForceSyncToCloud = async () => {
    if (!canWriteCloud) return;
    setSyncingNow(true);
    onFeedback(null);
    try {
      const updated = await saveOrganizationConfigInFirestore({});
      onSettingsUpdated(updated);
      onFeedback({
        tone: 'success',
        text: tr('Organization profile and workflow rules synchronized to cloud database.'),
      });
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to sync organization settings.'),
      });
    } finally {
      setSyncingNow(false);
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
      subtitle: settings.tagline || 'Horn of Africa Freight',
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
    onFeedback({
      tone: 'success',
      text: tr('Downloaded {0} logo SVG ({1} surface).', tVal(variant), tVal(tone)),
    });
  };

  const handleUploadDocumentAsset = async (
    slot: 'header' | 'footer',
    file: File | undefined
  ) => {
    if (!file) return;
    if (!canWriteCloud) {
      onFeedback({
        tone: 'error',
        text: tr('Administrator privileges are required to upload document branding.'),
      });
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      onFeedback({
        tone: 'error',
        text: tr('Image file is too large. Please choose an image under 8 MB.'),
      });
      return;
    }
    setBrandingBusy(slot);
    onFeedback(null);
    try {
      const optimizedUrl = await optimizeBrandingImageForCloud(file);
      const updated = await saveOrganizationBrandingInFirestore(slot, optimizedUrl);
      onSettingsUpdated(updated);
      onFeedback({
        tone: 'success',
        text:
          slot === 'header'
            ? tr('Document export header saved to cloud and applied to all reports.')
            : tr('Document export footer saved to cloud and applied to all reports.'),
      });
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to upload image.'),
      });
    } finally {
      setBrandingBusy(null);
    }
  };

  const handleRemoveDocumentAsset = async (slot: 'header' | 'footer') => {
    if (!canWriteCloud) return;
    setBrandingBusy(slot);
    onFeedback(null);
    try {
      const updated = await removeOrganizationBrandingInFirestore(slot);
      onSettingsUpdated(updated);
      onFeedback({
        tone: 'success',
        text:
          slot === 'header'
            ? tr('Custom document header removed. Default corporate letterhead restored.')
            : tr('Custom document footer removed.'),
      });
    } catch (err) {
      onFeedback({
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

  const formattedUpdated = formatUpdatedTime(lastSyncedAt || settings.updatedAt, locale);
  const showIdentityAndWorkflow = subView === 'all' || subView === 'workflow';
  const showIdentity = subView === 'all';
  const showBrandAndLetterhead = subView === 'all' || subView === 'brand';

  return (
    <div className="space-y-6">
      {/* Error banner if cloud sync reports an issue */}
      {syncError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/75 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="font-medium leading-relaxed">{syncError}</span>
          </div>
          {canWriteCloud && (
            <button
              type="button"
              disabled={syncingNow}
              onClick={() => void handleForceSyncToCloud()}
              className="h-7 inline-flex items-center gap-1.5 rounded-md border border-amber-400/70 dark:border-amber-700 bg-white dark:bg-slate-900 px-2.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/60 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${syncingNow ? 'animate-spin' : ''}`} />
              <span>{tr('Retry Sync')}</span>
            </button>
          )}
        </div>
      )}

      {/* Executive Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: Headquarters & Currency */}
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {tr('Headquarters & Currency')}
              </p>
              <p className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                {settings.headquartersCity}
              </p>
            </div>
            <div className="h-9 w-9 rounded-lg bg-[#0F4C81]/10 dark:bg-sky-500/15 flex items-center justify-center shrink-0">
              <MapPin className="h-4 w-4 text-[#0F4C81] dark:text-sky-400" />
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800/80">
            <span dir="ltr" className="font-mono font-semibold text-slate-700 dark:text-slate-300">
              {settings.currency}
            </span>
            <span>{LOCALE_LABELS[settings.defaultLocale]}</span>
          </div>
        </div>

        {/* KPI 2: Dispatch Contact Desk */}
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {tr('Dispatch Contact Desk')}
              </p>
              <p
                dir="ltr"
                className="font-mono text-base font-bold text-slate-900 dark:text-slate-100 mt-1 truncate text-start tabular-nums"
              >
                {settings.hotlinePhone || '—'}
              </p>
            </div>
            <div className="h-9 w-9 rounded-lg bg-emerald-500/10 dark:bg-emerald-500/15 flex items-center justify-center shrink-0">
              <Phone className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800/80">
            <span dir="ltr" className="truncate">
              {settings.supportEmail || tr('No email set')}
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {settings.hotlinePhone ? tr('Live') : tr('Unset')}
            </span>
          </div>
        </div>

        {/* KPI 3: Active Workflow Rules */}
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {tr('Workflow Policies')}
              </p>
              <p className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {enabledRulesCount}
                <span className="text-sm font-normal text-slate-400 dark:text-slate-500">
                  {' '}
                  / {workflowRules.length} {tr('enabled')}
                </span>
              </p>
            </div>
            <div className="h-9 w-9 rounded-lg bg-indigo-500/10 dark:bg-indigo-500/15 flex items-center justify-center shrink-0">
              <ShieldCheck className="h-4 w-4 text-indigo-700 dark:text-indigo-400" />
            </div>
          </div>
          <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#0F4C81] dark:bg-sky-400 transition-all duration-300"
                style={{ width: `${rulesProgressPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* KPI 4: Brand Letterhead & Cloud Record */}
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {tr('PDF Letterhead Assets')}
              </p>
              <p className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                {customAssetsCount === 0
                  ? tr('Default')
                  : tr('{0} / 2 custom', customAssetsCount)}
              </p>
            </div>
            <div className="h-9 w-9 rounded-lg bg-amber-500/10 dark:bg-amber-500/15 flex items-center justify-center shrink-0">
              <Database className="h-4 w-4 text-amber-700 dark:text-amber-400" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800/80">
            <span className="inline-flex items-center gap-1.5 font-medium truncate">
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  syncError
                    ? 'bg-amber-500'
                    : loading
                      ? 'bg-sky-500 animate-pulse'
                      : docExists
                        ? 'bg-emerald-500'
                        : 'bg-slate-400'
                }`}
              />
              <span className="truncate">
                {loading
                  ? tr('Syncing...')
                  : docExists
                    ? tr('Cloud Connected')
                    : tr('Ready to Sync')}
              </span>
            </span>
            {formattedUpdated && (
              <span dir="ltr" className="font-mono text-[10px] text-slate-400 shrink-0 tabular-nums">
                {formattedUpdated}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Focused Sub-View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex h-9 items-center gap-0.5 rounded-lg border border-slate-200/90 dark:border-slate-800/90 bg-slate-100/85 dark:bg-slate-900 p-0.5">
          {(
            [
              { id: 'all', label: tr('All Settings'), icon: LayoutGrid },
              { id: 'workflow', label: tr('Workflow Policies'), icon: SlidersHorizontal },
              { id: 'brand', label: tr('Brand & Letterhead'), icon: Layers },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = subView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubView(item.id)}
                className={`h-8 inline-flex items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs border border-slate-200/70 dark:border-slate-700/70'
                    : 'border border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {canWriteCloud && !docExists && (
            <button
              type="button"
              disabled={syncingNow}
              onClick={() => void handleForceSyncToCloud()}
              className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[#0F4C81]/30 dark:border-sky-500/40 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-[#0F4C81] dark:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/20 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
              <span>{syncingNow ? tr('Syncing...') : tr('Initialize Cloud Profile')}</span>
            </button>
          )}
          {!canWriteCloud && (
            <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
              {tr('Read-only access for your current role.')}
            </span>
          )}
        </div>
      </div>

      {/* SECTION A: ORGANIZATION IDENTITY */}
      {showIdentity && (
        <section className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="h-11 w-11 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900 flex items-center justify-center shrink-0">
                <BrandLogo
                  name={settings.companyName}
                  variant="icon"
                  tone="light"
                  size="sm"
                />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                  {settings.companyName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {settings.tagline ||
                    tr('Official organization identity and corridor dispatch profile.')}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {canWriteCloud && (
                <button
                  type="button"
                  onClick={onEditCompany}
                  className="h-8 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] hover:bg-[#0C3D68] px-3.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>{tr('Edit Profile')}</span>
                </button>
              )}
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-slate-100/80 dark:bg-slate-800/60 text-xs">
            <div className="bg-white dark:bg-[#0D1526] p-4 sm:p-5">
              <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <Building2 className="h-3.5 w-3.5 text-slate-400" />
                <span>{tr('Company Name')}</span>
              </dt>
              <dd className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {settings.companyName}
              </dd>
            </div>

            <div className="bg-white dark:bg-[#0D1526] p-4 sm:p-5">
              <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <Phone className="h-3.5 w-3.5 text-slate-400" />
                <span>{tr('Dispatch Hotline')}</span>
              </dt>
              <dd className="mt-1.5 flex items-center justify-between gap-2">
                <span
                  dir="ltr"
                  className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums text-start truncate"
                >
                  {settings.hotlinePhone || '—'}
                </span>
                {settings.hotlinePhone && (
                  <button
                    type="button"
                    onClick={() => void handleCopy('phone', settings.hotlinePhone)}
                    aria-label={tr('Copy hotline phone')}
                    className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                  >
                    {copiedField === 'phone' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </dd>
            </div>

            <div className="bg-white dark:bg-[#0D1526] p-4 sm:p-5">
              <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <Mail className="h-3.5 w-3.5 text-slate-400" />
                <span>{tr('Support Email')}</span>
              </dt>
              <dd className="mt-1.5 flex items-center justify-between gap-2">
                <span
                  dir="ltr"
                  className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate text-start"
                >
                  {settings.supportEmail || '—'}
                </span>
                {settings.supportEmail && (
                  <button
                    type="button"
                    onClick={() => void handleCopy('email', settings.supportEmail)}
                    aria-label={tr('Copy support email')}
                    className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                  >
                    {copiedField === 'email' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </dd>
            </div>

            <div className="bg-white dark:bg-[#0D1526] p-4 sm:p-5">
              <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <MapPin className="h-3.5 w-3.5 text-slate-400" />
                <span>{tr('Headquarters Hub')}</span>
              </dt>
              <dd className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {settings.headquartersCity}
              </dd>
            </div>

            <div className="bg-white dark:bg-[#0D1526] p-4 sm:p-5">
              <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <Globe className="h-3.5 w-3.5 text-slate-400" />
                <span>{tr('Default Language')}</span>
              </dt>
              <dd className="mt-1.5">
                {canWriteCloud ? (
                  <select
                    value={settings.defaultLocale}
                    disabled={localeBusy}
                    onChange={(e) => void handleQuickLocaleChange(e.target.value as LocaleCode)}
                    className="h-8 w-full max-w-[220px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none disabled:opacity-50"
                  >
                    {(Object.keys(LOCALE_LABELS) as LocaleCode[]).map((code) => (
                      <option key={code} value={code}>
                        {LOCALE_LABELS[code]} ({code.toUpperCase()})
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {LOCALE_LABELS[settings.defaultLocale]} ({settings.defaultLocale.toUpperCase()})
                  </span>
                )}
              </dd>
            </div>

            <div className="bg-white dark:bg-[#0D1526] p-4 sm:p-5">
              <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                <span>{tr('Display Currency')}</span>
              </dt>
              <dd
                dir="ltr"
                className="mt-1.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 text-start"
              >
                {settings.currency === 'USD'
                  ? 'USD · US Dollar ($)'
                  : 'SOS · Somali Shilling'}
              </dd>
            </div>
          </dl>
        </section>
      )}

      {/* SECTION B: INTERACTIVE CORRIDOR WORKFLOW POLICIES */}
      {showIdentityAndWorkflow && (
        <section className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-lg bg-[#0F4C81]/10 dark:bg-sky-500/15 flex items-center justify-center shrink-0">
                <ShieldCheck className="h-4 w-4 text-[#0F4C81] dark:text-sky-400" />
              </div>
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Corridor Workflow Rules')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {tr(
                    'Operational guardrails synced instantly across dispatchers, drivers, and customer load requests.'
                  )}
                </p>
              </div>
            </div>
            <span className="text-xs font-mono font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
              {enabledRulesCount}/{workflowRules.length} {tr('Active')}
            </span>
          </div>

          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {visibleWorkflowRules.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {tr('No workflow rules match "{0}".', globalQuery.trim())}
              </div>
            ) : (
              visibleWorkflowRules.map((rule) => {
                const isUpdating = togglingKey === rule.key;
                return (
                  <div
                    key={rule.key}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#0F4C81] dark:text-sky-400">
                          {rule.category}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span
                          className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                            rule.enabled
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              rule.enabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                            }`}
                          />
                          {rule.enabled ? tr('Enabled') : tr('Disabled')}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {rule.title}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {rule.description}
                      </p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        {rule.impact}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                      {isUpdating && (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#0F4C81] dark:text-sky-400" />
                      )}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.enabled}
                        aria-label={rule.title}
                        disabled={!canWriteCloud || isUpdating}
                        onClick={() => void handleToggleRule(rule.key, !rule.enabled, rule.title)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/30 dark:focus:ring-sky-500/30 ${
                          rule.enabled
                            ? 'bg-[#0F4C81] dark:bg-sky-500'
                            : 'bg-slate-200 dark:bg-slate-700'
                        } ${
                          !canWriteCloud || isUpdating
                            ? 'opacity-60 cursor-not-allowed'
                            : 'cursor-pointer'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                            rule.enabled ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* SECTION C: DOCUMENT EXPORT HEADER & FOOTER (LETTERHEAD) */}
      {showBrandAndLetterhead && (
        <section className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden divide-y divide-slate-200/80 dark:divide-slate-800/80">
          <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-lg bg-[#0F4C81]/10 dark:bg-sky-500/15 flex items-center justify-center shrink-0">
                <FileText className="h-4 w-4 text-[#0F4C81] dark:text-sky-400" />
              </div>
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Document Export Header & Footer')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {tr(
                    'Stored in cloud branding storage and applied automatically to every exported PDF report.'
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDownloadSampleTemplatePdf}
              className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[#0F4C81]/30 dark:border-sky-500/35 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-[#0F4C81] dark:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 transition-colors cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{tr('Test Export (.pdf)')}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x rtl:md:divide-x-reverse divide-slate-200/80 dark:divide-slate-800/80">
            {/* Header Upload Slot */}
            <div className="p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {tr('Institution Header Image')}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {tr('Displayed at the top of every exported PDF page.')}
                  </p>
                </div>
                {settings.exportHeaderImage && canWriteCloud && (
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

              <div className="h-28 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/50 flex items-center justify-center p-2.5 overflow-hidden">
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
                {canWriteCloud && (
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

            {/* Footer Upload Slot */}
            <div className="p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {tr('Institution Footer Image')}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {tr('Displayed at the bottom of every exported PDF page.')}
                  </p>
                </div>
                {settings.exportFooterImage && canWriteCloud && (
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

              <div className="h-28 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/50 flex items-center justify-center p-2.5 overflow-hidden">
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
                {canWriteCloud && (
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

          {/* Live Letterhead Preview */}
          <div className="p-5 bg-slate-50/70 dark:bg-slate-950/40 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                {tr('Live Document Export Preview')}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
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
                    <span dir="ltr" className="font-mono text-slate-500">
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
                  <span dir="ltr" className="font-mono">SOM-4810</span>
                  <span>Muqdisho → Hargeysa</span>
                  <span>In Transit</span>
                  <span dir="ltr" className="text-end font-mono">$1,450</span>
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
        </section>
      )}

      {/* SECTION D: BRAND LOGO SYSTEM */}
      {showBrandAndLetterhead && (
        <section className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-lg bg-[#0F4C81]/10 dark:bg-sky-500/15 flex items-center justify-center shrink-0">
                <Layers className="h-4 w-4 text-[#0F4C81] dark:text-sky-400" />
              </div>
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Brand Logo System')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {tr(
                    'Download vector SVG logos across horizontal, stacked, icon, wordmark, compact, and print formats.'
                  )}
                </p>
              </div>
            </div>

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

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
            {(
              [
                {
                  id: 'horizontal',
                  title: tr('Horizontal Lockup'),
                  usage: tr('Headers · Sidebars · Portals'),
                  variant: 'horizontal' as BrandLogoVariant,
                  tone: logoSurfaceTone,
                  subtitle: settings.tagline || tr('Horn of Africa Freight'),
                },
                {
                  id: 'vertical',
                  title: tr('Vertical Stacked'),
                  usage: tr('Splash Screens · Invoices · Banners'),
                  variant: 'vertical' as BrandLogoVariant,
                  tone: logoSurfaceTone,
                  subtitle: settings.tagline || tr('Horn of Africa Freight'),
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
                  } ${idx < 3 ? 'xl:border-b' : 'xl:border-b-0'} ${
                    idx % 2 === 0 ? 'sm:border-e xl:border-e-0' : ''
                  } ${idx % 3 !== 2 ? 'xl:border-e' : ''}`}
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
        </section>
      )}
    </div>
  );
};
