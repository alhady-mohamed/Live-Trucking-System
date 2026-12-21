import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  BarChart3,
  CheckCircle2,
  Clock,
  DollarSign,
  FileSpreadsheet,
  Gauge,
  Package,
  ShieldCheck,
  TrendingUp,
  Truck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CurrencyCode,
  RolePermissionMatrix,
  Shipment,
  ShipmentStatus,
} from '../types/logistics.ts';
import { downloadExecutiveReportPdf } from '../lib/exports.ts';
import { hasPermission } from '../lib/rbac.ts';
import { formatMoney } from '../lib/somaliaCorridors.ts';
import { useTranslation } from '../context/LocaleContext.tsx';
import { FilterTabGroup, PageTabBar } from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch } from './PageToolbar.tsx';
import { ToolbarDataMenu } from './ToolbarDataMenu.tsx';

interface AnalyticsSummary {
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

interface AnalyticsDashboardProps {
  analytics: AnalyticsSummary | null;
  companyName: string;
  currency: CurrencyCode;
  permissions: RolePermissionMatrix;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
}

type CarrierMetric = 'revenue' | 'onTime' | 'tonnage';

const STATUS_CHART_COLORS: Record<ShipmentStatus, string> = {
  Delivered: '#0D9488',
  'In-Transit': '#10B981',
  Dispatched: '#0F4C81',
  Pending: '#64748B',
  Delayed: '#DC2626',
};

const STATUS_TEXT_COLOR: Record<ShipmentStatus, string> = {
  Delivered: 'text-teal-700 dark:text-teal-400',
  'In-Transit': 'text-emerald-700 dark:text-emerald-400',
  Dispatched: 'text-[#0F4C81] dark:text-sky-400',
  Pending: 'text-slate-600 dark:text-slate-400',
  Delayed: 'text-rose-700 dark:text-rose-400',
};

const STATUS_DOT_COLOR: Record<ShipmentStatus, string> = {
  Delivered: 'bg-teal-500',
  'In-Transit': 'bg-emerald-500',
  Dispatched: 'bg-[#0F4C81] dark:bg-sky-400',
  Pending: 'bg-slate-400',
  Delayed: 'bg-rose-500',
};

const PRIORITY_COLORS: Record<string, string> = {
  Standard: '#0F4C81',
  Priority: '#0EA5E9',
  'Cold Chain': '#0D9488',
};

const STATUS_ORDER: ShipmentStatus[] = [
  'Delivered',
  'In-Transit',
  'Dispatched',
  'Pending',
  'Delayed',
];

function shortCity(name: string): string {
  if (name.length <= 10) return name;
  return `${name.slice(0, 9)}.`;
}

function shortCarrier(name: string): string {
  const words = name.trim().split(/\s+/);
  if (words.length <= 2 && name.length <= 18) return name;
  return words.slice(0, 2).join(' ').slice(0, 18);
}

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string;
}

const ChartTooltipCard: React.FC<{
  active?: boolean;
  label?: string;
  payload?: CustomTooltipPayloadItem[];
  formatValue?: (key: string, value: number | string) => string;
}> = ({ active, label, payload, formatValue }) => {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 shadow-lg text-xs backdrop-blur-sm">
      {label && (
        <p className="font-semibold text-slate-900 dark:text-slate-100 mb-1.5 pb-1 border-b border-slate-100 dark:border-slate-800">
          {label}
        </p>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const key = String(entry.dataKey || entry.name || idx);
          const rawVal = entry.value ?? '';
          const formatted = formatValue ? formatValue(key, rawVal) : String(rawVal);
          return (
            <div key={key} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: entry.color || '#0F4C81' }}
                />
                <span>{entry.name}</span>
              </span>
              <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatted}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const AnalyticsDashboard: React.FC<AnalyticsDashboardProps> = ({
  analytics,
  companyName,
  currency,
  permissions,
  searchQuery: controlledSearch,
  onSearchChange,
}) => {
  const { locale, tr, tStatus, tVal } = useTranslation();
  const [activeTab, setActiveTab] = useState<'overview' | 'scorecard' | 'ledger'>('overview');
  const [statusFilter, setStatusFilter] = useState<'All' | ShipmentStatus>('All');
  const [carrierMetric, setCarrierMetric] = useState<CarrierMetric>('revenue');
  const [localSearch, setLocalSearch] = useState('');
  const ledgerQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setLedgerQuery = onSearchChange ?? setLocalSearch;
  const [sortBy, setSortBy] = useState<'trackingCode' | 'cargoWeightKg' | 'rateUsd' | 'progressPct'>(
    'trackingCode'
  );
  const [sortDesc, setSortDesc] = useState(true);

  const canReadKpis = hasPermission(permissions, 'analytics', 'kpis', 'read');
  const canReadScorecard = hasPermission(permissions, 'analytics', 'scorecard', 'read');
  const canReadLedger = hasPermission(permissions, 'analytics', 'ledger', 'read');
  const canExportKpis = hasPermission(permissions, 'analytics', 'kpis', 'export');
  const canExportScorecard = hasPermission(permissions, 'analytics', 'scorecard', 'export');
  const canExportLedger = hasPermission(permissions, 'analytics', 'ledger', 'export');

  useEffect(() => {
    const allowed: Array<'overview' | 'scorecard' | 'ledger'> = [];
    if (canReadKpis) allowed.push('overview');
    if (canReadScorecard) allowed.push('scorecard');
    if (canReadLedger) allowed.push('ledger');
    if (allowed.length > 0 && !allowed.includes(activeTab)) {
      setActiveTab(allowed[0]);
    }
  }, [canReadKpis, canReadScorecard, canReadLedger, activeTab]);

  const canExport =
    activeTab === 'scorecard'
      ? canExportScorecard
      : activeTab === 'ledger'
      ? canExportLedger
      : canExportKpis;

  const ledgerRows = useMemo(() => {
    if (!analytics) return [];
    const q = ledgerQuery.trim().toLowerCase();
    const list = analytics.shipments.filter((s) => {
      if (statusFilter !== 'All' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.trackingCode.toLowerCase().includes(q) ||
        s.originCity.toLowerCase().includes(q) ||
        s.destinationCity.toLowerCase().includes(q) ||
        s.carrierName.toLowerCase().includes(q) ||
        s.vehiclePlate.toLowerCase().includes(q) ||
        s.cargoTitle.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortDesc ? bv - av : av - bv;
      }
      return sortDesc ? String(bv).localeCompare(String(av)) : String(av).localeCompare(String(bv));
    });
  }, [analytics, ledgerQuery, statusFilter, sortBy, sortDesc]);

  const filteredScorecard = useMemo(() => {
    if (!analytics) return [];
    const q = ledgerQuery.trim().toLowerCase();
    if (!q) return analytics.carrierScorecard;
    return analytics.carrierScorecard.filter((c) => c.carrierName.toLowerCase().includes(q));
  }, [analytics, ledgerQuery]);

  // Derived real-time datasets for interactive charts
  const chartData = useMemo(() => {
    const source = ledgerRows;
    const totalRevenue = source.reduce((sum, s) => sum + (s.rateUsd || 0), 0);
    const totalKg = source.reduce((sum, s) => sum + (s.cargoWeightKg || 0), 0);
    const epodVerifiedCount = source.filter((s) => s.epodVerified).length;

    // 1. Corridor Revenue & Tonnage
    const corridorMap = new Map<
      string,
      { label: string; fullLabel: string; revenueUsd: number; tonnage: number; loads: number }
    >();
    for (const s of source) {
      const key = `${s.originCity} → ${s.destinationCity}`;
      const existing = corridorMap.get(key) || {
        label: `${shortCity(s.originCity)}–${shortCity(s.destinationCity)}`,
        fullLabel: key,
        revenueUsd: 0,
        tonnage: 0,
        loads: 0,
      };
      existing.revenueUsd += s.rateUsd || 0;
      existing.tonnage = Number((existing.tonnage + (s.cargoWeightKg || 0) / 1000).toFixed(1));
      existing.loads += 1;
      corridorMap.set(key, existing);
    }
    const corridors = Array.from(corridorMap.values())
      .sort((a, b) => b.revenueUsd - a.revenueUsd)
      .slice(0, 7);

    // 2. Status Distribution Donut
    const allShipments = analytics?.shipments ?? [];
    const statusBreakdown = STATUS_ORDER.map((status) => {
      const count = allShipments.filter((s) => s.status === status).length;
      const pct = allShipments.length > 0 ? Math.round((count / allShipments.length) * 100) : 0;
      return {
        status,
        name: tStatus(status),
        value: count,
        pct,
        color: STATUS_CHART_COLORS[status],
      };
    });
    const statusNonZero = statusBreakdown.filter((item) => item.value > 0);

    // 3. Priority Mix & Average Progress
    const priorityMap = new Map<string, { name: string; loads: number; progressSum: number; revenueUsd: number }>();
    for (const s of source) {
      const key = s.priority || 'Standard';
      const entry = priorityMap.get(key) || {
        name: key,
        loads: 0,
        progressSum: 0,
        revenueUsd: 0,
      };
      entry.loads += 1;
      entry.progressSum += s.progressPct || 0;
      entry.revenueUsd += s.rateUsd || 0;
      priorityMap.set(key, entry);
    }
    const priorities = Array.from(priorityMap.values()).map((p) => ({
      name: tVal(p.name),
      rawKey: p.name,
      loads: p.loads,
      avgProgress: p.loads > 0 ? Math.round(p.progressSum / p.loads) : 0,
      revenueUsd: p.revenueUsd,
      color: PRIORITY_COLORS[p.name] || '#0F4C81',
    }));

    // 4. Carrier Chart Data
    const carriers = [...filteredScorecard]
      .map((c) => ({
        carrierName: c.carrierName,
        shortName: shortCarrier(c.carrierName),
        revenueUsd: c.revenueUsd,
        onTimeRate: c.onTimeRate,
        tonnage: c.tonnage,
        loads: c.loads,
      }))
      .sort((a, b) => {
        if (carrierMetric === 'onTime') return b.onTimeRate - a.onTimeRate;
        if (carrierMetric === 'tonnage') return b.tonnage - a.tonnage;
        return b.revenueUsd - a.revenueUsd;
      })
      .slice(0, 7);

    return {
      totalRevenue,
      totalTonnage: Number((totalKg / 1000).toFixed(1)),
      epodVerifiedCount,
      corridors,
      statusBreakdown,
      statusNonZero,
      priorities,
      carriers,
    };
  }, [analytics, ledgerRows, filteredScorecard, carrierMetric, tStatus, tVal]);

  if (!analytics) {
    return (
      <div className="space-y-4">
        <div className="h-32 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 h-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
          <div className="lg:col-span-4 h-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
        </div>
      </div>
    );
  }

  const toggleSort = (field: typeof sortBy) => {
    if (sortBy === field) setSortDesc((d) => !d);
    else {
      setSortBy(field);
      setSortDesc(true);
    }
  };

  const handleExportPdf = () => {
    downloadExecutiveReportPdf({
      companyName,
      currency,
      kpis: analytics.kpis,
      carrierScorecard: analytics.carrierScorecard,
      shipments: ledgerRows,
    });
  };

  const kpiCards = [
    {
      label: tr('Total Freight Value'),
      value: formatMoney(chartData.totalRevenue, currency),
      sub: tr('{0} corridor loads', ledgerRows.length),
      icon: DollarSign,
      iconTone: 'text-[#0F4C81] dark:text-sky-400 bg-[#0F4C81]/10 dark:bg-sky-500/15',
      progress: undefined as number | undefined,
      barColor: 'bg-[#0F4C81] dark:bg-sky-400',
    },
    {
      label: tr('On-Time Delivery'),
      value: `${analytics.kpis.onTimeDeliveryPct}%`,
      sub: tr('Schedule adherence'),
      icon: CheckCircle2,
      iconTone: 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 dark:bg-emerald-500/15',
      progress: analytics.kpis.onTimeDeliveryPct,
      barColor: 'bg-emerald-500',
    },
    {
      label: tr('Avg Transit Time'),
      value: `${analytics.kpis.avgTransitHours}h`,
      sub: tr('Origin to receiving hub'),
      icon: Clock,
      iconTone: 'text-sky-700 dark:text-sky-300 bg-sky-500/10 dark:bg-sky-500/15',
      progress: undefined,
      barColor: 'bg-sky-500',
    },
    {
      label: tr('Total Tonnage'),
      value: `${chartData.totalTonnage}T`,
      sub: tr('Metric tons dispatched'),
      icon: Package,
      iconTone: 'text-indigo-700 dark:text-indigo-300 bg-indigo-500/10 dark:bg-indigo-500/15',
      progress: undefined,
      barColor: 'bg-indigo-500',
    },
    {
      label: tr('Avg Fleet Speed'),
      value: `${analytics.kpis.avgFleetSpeedKmh} km/h`,
      sub: tr('Active highway units'),
      icon: Gauge,
      iconTone: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 dark:bg-amber-500/15',
      progress: undefined,
      barColor: 'bg-amber-500',
    },
    {
      label: tr('ePOD Coverage'),
      value: `${analytics.kpis.epodCoveragePct}%`,
      sub: tr('{0} verified sign-offs', chartData.epodVerifiedCount),
      icon: ShieldCheck,
      iconTone: 'text-teal-700 dark:text-teal-300 bg-teal-500/10 dark:bg-teal-500/15',
      progress: analytics.kpis.epodCoveragePct,
      barColor: 'bg-teal-500',
    },
  ];

  const scorecardTotals = filteredScorecard.reduce(
    (acc, c) => {
      acc.loads += c.loads;
      acc.delivered += c.delivered;
      acc.delayed += c.delayed;
      acc.tonnage = Number((acc.tonnage + c.tonnage).toFixed(1));
      acc.revenueUsd += c.revenueUsd;
      return acc;
    },
    { loads: 0, delivered: 0, delayed: 0, tonnage: 0, revenueUsd: 0 }
  );

  const carrierBarColor =
    carrierMetric === 'onTime'
      ? '#10B981'
      : carrierMetric === 'tonnage'
        ? '#0EA5E9'
        : '#0F4C81';
  const carrierDataKey =
    carrierMetric === 'onTime'
      ? 'onTimeRate'
      : carrierMetric === 'tonnage'
        ? 'tonnage'
        : 'revenueUsd';
  const carrierMetricLabel =
    carrierMetric === 'onTime'
      ? tr('On-Time %')
      : carrierMetric === 'tonnage'
        ? tr('Tonnage (T)')
        : tr('Freight Value');

  return (
    <div className="space-y-5">
      <PageTabBar
        icon={BarChart3}
        title={tr('Corridor Analytics & Executive Reports')}
        subtitle={tr('Live freight revenue, corridor throughput, delivery performance, and carrier scorecards.')}
        tabs={[
          ...(canReadKpis
            ? [{ id: 'overview' as const, label: tr('Executive Overview'), icon: BarChart3 }]
            : []),
          ...(canReadScorecard
            ? [
                {
                  id: 'scorecard' as const,
                  label: tr('Carrier Scorecard'),
                  icon: Truck,
                  count: filteredScorecard.length,
                },
              ]
            : []),
          ...(canReadLedger
            ? [
                {
                  id: 'ledger' as const,
                  label: tr('Shipment Ledger'),
                  icon: FileSpreadsheet,
                  count: ledgerRows.length,
                },
              ]
            : []),
        ]}
        activeTab={activeTab}
        onChange={setActiveTab}
        toolbarActions={
          canExport ? (
            <ToolbarDataMenu
              exportConfig={
                activeTab === 'scorecard'
                  ? {
                      fileNameBase: 'sahan-xamuul-carrier-scorecard',
                      pdfTitle: 'Carrier Performance Scorecard',
                      companyName,
                      onCustomPdf: handleExportPdf,
                      headers: [
                        'Carrier',
                        'Total Loads',
                        'Delivered',
                        'Delayed',
                        'On-Time %',
                        'Tonnage (t)',
                        'Revenue (USD)',
                      ],
                      rows: filteredScorecard.map((c) => [
                        c.carrierName,
                        c.loads,
                        c.delivered,
                        c.delayed,
                        c.onTimeRate,
                        c.tonnage,
                        c.revenueUsd,
                      ]),
                    }
                  : {
                      fileNameBase: 'sahan-xamuul-shipments',
                      pdfTitle: 'Executive Logistics Report',
                      companyName,
                      onCustomPdf: handleExportPdf,
                      headers: [
                        'Tracking Code',
                        'Origin',
                        'Destination',
                        'Customer',
                        'Cargo',
                        'Weight (kg)',
                        'Status',
                        'Vehicle Plate',
                        'Carrier',
                        'Progress %',
                        'Rate (USD)',
                        'ePOD Verified',
                      ],
                      rows: ledgerRows.map((s) => [
                        s.trackingCode,
                        s.originCity,
                        s.destinationCity,
                        s.customerName,
                        s.cargoTitle,
                        s.cargoWeightKg,
                        s.status,
                        s.vehiclePlate,
                        s.carrierName,
                        s.progressPct,
                        s.rateUsd,
                        s.epodVerified ? 'Yes' : 'No',
                      ]),
                    }
              }
            />
          ) : undefined
        }
      />

      {/* Synchronized Filter Toolbar */}
      <PageToolbar meta={tr('{0} of {1} shipment(s)', ledgerRows.length, analytics.shipments.length)}>
        <ToolbarSearch
          value={ledgerQuery}
          onChange={setLedgerQuery}
          placeholder={tr('Search tracking code, carrier, plate, or city...')}
        />
        <FilterTabGroup
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { id: 'All', label: tr('All') },
            { id: 'Pending', label: tStatus('Pending') },
            { id: 'Dispatched', label: tStatus('Dispatched') },
            { id: 'In-Transit', label: tStatus('In-Transit') },
            { id: 'Delayed', label: tStatus('Delayed') },
            { id: 'Delivered', label: tStatus('Delivered') },
          ]}
        />
      </PageToolbar>

      {/* Executive Overview: KPI Strip + Interactive Recharts Suite */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {/* 6 Responsive KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
            {kpiCards.map((k) => {
              const Icon = k.icon;
              return (
                <div
                  key={k.label}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between transition-colors hover:border-slate-300 dark:hover:border-slate-700"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400 leading-snug">
                      {k.label}
                    </p>
                    <span
                      className={`h-7 w-7 rounded-lg inline-flex items-center justify-center shrink-0 ${k.iconTone}`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                  </div>
                  <div className="mt-3">
                    <p
                      dir="ltr"
                      className="font-mono text-xl sm:text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100 leading-none"
                    >
                      {k.value}
                    </p>
                    {k.progress !== undefined && (
                      <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${k.barColor}`}
                          style={{ width: `${Math.min(100, Math.max(0, k.progress))}%` }}
                        />
                      </div>
                    )}
                    <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {k.sub}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Charts Row 1: Corridor Revenue & Tonnage + Status Distribution Donut */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Corridor Revenue & Tonnage ComposedChart */}
            <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                    <span>{tr('Corridor Freight Value & Tonnage')}</span>
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {tr('Revenue contribution (bars) compared with cargo tonnage (line) per active corridor.')}
                  </p>
                </div>
                <div className="flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#0F4C81] dark:bg-sky-500" />
                    <span>{tr('Freight Value')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-3.5 rounded-full bg-emerald-500" />
                    <span>{tr('Tonnage (T)')}</span>
                  </span>
                </div>
              </div>

              {chartData.corridors.length === 0 ? (
                <div className="h-[280px] flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                  {tr('No corridor data matches the current filter.')}
                </div>
              ) : (
                <div dir="ltr" className="h-[280px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={chartData.corridors}
                      margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="rgba(148,163,184,0.22)"
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        yAxisId="left"
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(val) => `$${val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}`}
                      />
                      <YAxis
                        yAxisId="right"
                        orientation="right"
                        tick={{ fontSize: 11, fill: '#10B981' }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(val) => `${val}T`}
                      />
                      <Tooltip
                        content={
                          <ChartTooltipCard
                            formatValue={(key, value) => {
                              if (key === 'revenueUsd') return formatMoney(Number(value), currency);
                              if (key === 'tonnage') return `${value}T`;
                              return String(value);
                            }}
                          />
                        }
                      />
                      <Bar
                        yAxisId="left"
                        dataKey="revenueUsd"
                        name={tr('Freight Value')}
                        fill="#0F4C81"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={44}
                      />
                      <Line
                        yAxisId="right"
                        type="monotone"
                        dataKey="tonnage"
                        name={tr('Tonnage')}
                        stroke="#10B981"
                        strokeWidth={2.5}
                        dot={{ r: 4, fill: '#10B981', strokeWidth: 2, stroke: '#FFFFFF' }}
                        activeDot={{ r: 6 }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Shipment Status Donut Chart */}
            <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between min-w-0">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Shipment Status Breakdown')}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {tr('Live share across all freight stages.')}
                </p>
              </div>

              <div dir="ltr" className="relative h-[200px] w-full min-w-0 my-2">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={
                        chartData.statusNonZero.length > 0
                          ? chartData.statusNonZero
                          : [{ name: tr('No data'), value: 1, color: '#CBD5E1' }]
                      }
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={58}
                      outerRadius={82}
                      paddingAngle={2}
                      strokeWidth={0}
                    >
                      {(chartData.statusNonZero.length > 0
                        ? chartData.statusNonZero
                        : [{ name: tr('No data'), value: 1, color: '#CBD5E1' }]
                      ).map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      content={
                        <ChartTooltipCard
                          formatValue={(_key, value) => tr('{0} loads', value)}
                        />
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100 leading-none">
                    {analytics.shipments.length}
                  </span>
                  <span className="mt-1 text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                    {tr('Total Loads')}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                {chartData.statusBreakdown.map((item) => (
                  <button
                    key={item.status}
                    type="button"
                    onClick={() =>
                      setStatusFilter((prev) => (prev === item.status ? 'All' : item.status))
                    }
                    className={`flex items-center justify-between rounded-md px-2 py-1 transition-colors cursor-pointer ${
                      statusFilter === item.status
                        ? 'bg-slate-100 dark:bg-slate-800'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span>{item.name}</span>
                    </span>
                    <span dir="ltr" className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                      <strong className="text-slate-900 dark:text-slate-100">{item.value}</strong> · {item.pct}%
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Charts Row 2: Carrier Performance Comparison + Priority Mix & Progress */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Carrier Horizontal BarChart with metric toggle */}
            <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {tr('Carrier Comparison')}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {tr('Ranked by selected operational KPI.')}
                  </p>
                </div>
                <div className="inline-flex items-center gap-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 p-0.5 text-[11px] font-medium">
                  {(
                    [
                      { id: 'revenue', label: tr('Revenue') },
                      { id: 'onTime', label: tr('On-Time %') },
                      { id: 'tonnage', label: tr('Tonnage') },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCarrierMetric(opt.id)}
                      className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                        carrierMetric === opt.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {chartData.carriers.length === 0 ? (
                <div className="h-[250px] flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                  {tr('No carrier data available.')}
                </div>
              ) : (
                <div dir="ltr" className="h-[250px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={chartData.carriers}
                      layout="vertical"
                      margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        horizontal={false}
                        stroke="rgba(148,163,184,0.2)"
                      />
                      <XAxis
                        type="number"
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                        domain={carrierMetric === 'onTime' ? [0, 100] : ['auto', 'auto']}
                        tickFormatter={(val) => {
                          if (carrierMetric === 'onTime') return `${val}%`;
                          if (carrierMetric === 'tonnage') return `${val}T`;
                          return `$${val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}`;
                        }}
                      />
                      <YAxis
                        type="category"
                        dataKey="shortName"
                        width={118}
                        tick={{ fontSize: 11, fill: '#475569' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        content={
                          <ChartTooltipCard
                            formatValue={(_key, value) => {
                              if (carrierMetric === 'onTime') return `${value}%`;
                              if (carrierMetric === 'tonnage') return `${value}T`;
                              return formatMoney(Number(value), currency);
                            }}
                          />
                        }
                      />
                      <Bar
                        dataKey={carrierDataKey}
                        name={carrierMetricLabel}
                        fill={carrierBarColor}
                        radius={[0, 6, 6, 0]}
                        barSize={22}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Priority Mix & Avg Progress Chart */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between min-w-0">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Average Progress by Priority')}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {tr('Transit completion rate across freight service tiers.')}
                </p>
              </div>

              {chartData.priorities.length === 0 ? (
                <div className="h-[210px] flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                  {tr('No priority data matches the current filter.')}
                </div>
              ) : (
                <div dir="ltr" className="h-[200px] w-full min-w-0 my-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={chartData.priorities}
                      margin={{ top: 10, right: 12, left: -12, bottom: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="rgba(148,163,184,0.22)"
                      />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        domain={[0, 100]}
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(val) => `${val}%`}
                      />
                      <Tooltip
                        content={
                          <ChartTooltipCard
                            formatValue={(key, value) =>
                              key === 'avgProgress' ? `${value}%` : String(value)
                            }
                          />
                        }
                      />
                      <Bar
                        dataKey="avgProgress"
                        name={tr('Avg Progress')}
                        radius={[6, 6, 0, 0]}
                        maxBarSize={48}
                      >
                        {chartData.priorities.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                {chartData.priorities.map((p) => (
                  <div key={p.name} className="min-w-0">
                    <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: p.color }}
                      />
                      <span className="truncate">{p.name}</span>
                    </div>
                    <p dir="ltr" className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {p.loads} · {formatMoney(p.revenueUsd, currency)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Carrier Performance Scorecard */}
      {(activeTab === 'overview' || activeTab === 'scorecard') && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tr('Carrier Performance Scorecard')}
            </h3>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {tr('{0} carrier(s)', filteredScorecard.length)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3 font-semibold">{tr('Carrier')}</th>
                  <th className="px-5 py-3 font-semibold text-end">{tr('Loads')}</th>
                  <th className="px-5 py-3 font-semibold text-end">{tr('Delivered')}</th>
                  <th className="px-5 py-3 font-semibold text-end">{tr('Delayed')}</th>
                  <th className="px-5 py-3 font-semibold min-w-[140px]">{tr('On-Time %')}</th>
                  <th className="px-5 py-3 font-semibold text-end">{tr('Tonnage')}</th>
                  <th className="px-5 py-3 font-semibold text-end">{tr('Freight Value')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredScorecard.map((c) => (
                  <tr key={c.carrierName} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="px-5 py-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {c.carrierName}
                    </td>
                    <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums">
                      {c.loads.toLocaleString(locale)}
                    </td>
                    <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {c.delivered.toLocaleString(locale)}
                    </td>
                    <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums text-rose-600 dark:text-rose-400">
                      {c.delayed.toLocaleString(locale)}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden min-w-[64px]">
                          <div
                            className={`h-full rounded-full ${
                              c.onTimeRate >= 85
                                ? 'bg-emerald-500'
                                : c.onTimeRate >= 65
                                  ? 'bg-amber-500'
                                  : 'bg-rose-500'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, c.onTimeRate))}%` }}
                          />
                        </div>
                        <span dir="ltr" className="font-mono font-semibold tabular-nums w-9 text-end">
                          {c.onTimeRate}%
                        </span>
                      </div>
                    </td>
                    <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums">
                      {c.tonnage}T
                    </td>
                    <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {formatMoney(c.revenueUsd, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
              {filteredScorecard.length > 0 && (
                <tfoot className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 font-semibold text-slate-900 dark:text-slate-100">
                  <tr>
                    <td className="px-5 py-3">{tr('Total')}</td>
                    <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums">
                      {scorecardTotals.loads.toLocaleString(locale)}
                    </td>
                    <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums">
                      {scorecardTotals.delivered.toLocaleString(locale)}
                    </td>
                    <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums text-rose-600 dark:text-rose-400">
                      {scorecardTotals.delayed.toLocaleString(locale)}
                    </td>
                    <td dir="ltr" className="px-5 py-3 font-mono tabular-nums">
                      {analytics.kpis.onTimeDeliveryPct}%
                    </td>
                    <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums">
                      {scorecardTotals.tonnage}T
                    </td>
                    <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums">
                      {formatMoney(scorecardTotals.revenueUsd, currency)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Filterable & Sortable Shipment Ledger */}
      {(activeTab === 'overview' || activeTab === 'ledger') && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tr('Shipment Ledger ({0})', ledgerRows.length)}
            </h3>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {formatMoney(chartData.totalRevenue, currency)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('trackingCode')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-slate-200"
                    >
                      <span>{tr('Tracking Code')}</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 font-semibold">{tr('Corridor & Cargo')}</th>
                  <th className="px-4 py-3 font-semibold">{tr('Vehicle & Carrier')}</th>
                  <th className="px-4 py-3 font-semibold">{tr('Status')}</th>
                  <th className="px-4 py-3 font-semibold text-end">
                    <button
                      type="button"
                      onClick={() => toggleSort('cargoWeightKg')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-slate-200"
                    >
                      <span>{tr('Weight')}</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 font-semibold min-w-[120px]">
                    <button
                      type="button"
                      onClick={() => toggleSort('progressPct')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-slate-200"
                    >
                      <span>{tr('Progress')}</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 font-semibold text-end">
                    <button
                      type="button"
                      onClick={() => toggleSort('rateUsd')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-slate-200"
                    >
                      <span>{tr('Rate')}</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {ledgerRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                      {tr('No shipments match the current filter.')}
                    </td>
                  </tr>
                ) : (
                  ledgerRows.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td dir="ltr" className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {s.trackingCode}
                        {s.epodVerified && (
                          <span className="block text-[10px] font-sans font-medium text-teal-600 dark:text-teal-400 mt-0.5">
                            {tr('ePOD Verified')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {s.originCity} <span className="inline-block rtl:rotate-180">→</span> {s.destinationCity}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400 truncate max-w-xs">{s.cargoTitle}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p dir="ltr" className="font-mono text-slate-800 dark:text-slate-200 inline-block">{s.vehiclePlate}</p>
                        <p className="text-slate-500 dark:text-slate-400 whitespace-nowrap">{s.carrierName}</p>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 font-semibold ${STATUS_TEXT_COLOR[s.status]}`}>
                          <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${STATUS_DOT_COLOR[s.status]}`} />
                          <span>{tStatus(s.status)}</span>
                        </span>
                      </td>
                      <td dir="ltr" className="px-4 py-3 text-end font-mono tabular-nums whitespace-nowrap">
                        {(s.cargoWeightKg / 1000).toFixed(1)}T
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden min-w-[48px]">
                            <div
                              className="h-full rounded-full bg-[#0F4C81] dark:bg-sky-400"
                              style={{ width: `${Math.min(100, Math.max(0, s.progressPct))}%` }}
                            />
                          </div>
                          <span dir="ltr" className="font-mono tabular-nums text-[11px] w-8 text-end">
                            {s.progressPct}%
                          </span>
                        </div>
                      </td>
                      <td dir="ltr" className="px-4 py-3 text-end font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {formatMoney(s.rateUsd, currency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
