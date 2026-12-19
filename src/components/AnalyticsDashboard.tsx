import React, { useMemo, useState } from 'react';
import { ArrowUpDown, BarChart3, FileSpreadsheet, Truck } from 'lucide-react';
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
import {
  FilterTabGroup,
  PageTabBar,
} from './PageTabBar.tsx';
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

export const AnalyticsDashboard: React.FC<AnalyticsDashboardProps> = ({
  analytics,
  companyName,
  currency,
  permissions,
  searchQuery: controlledSearch,
  onSearchChange,
}) => {
  const { locale, tr, tStatus } = useTranslation();
  const [activeTab, setActiveTab] = useState<'overview' | 'scorecard' | 'ledger'>('overview');
  const [statusFilter, setStatusFilter] = useState<'All' | ShipmentStatus>('All');
  const [localSearch, setLocalSearch] = useState('');
  const ledgerQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setLedgerQuery = onSearchChange ?? setLocalSearch;
  const [sortBy, setSortBy] = useState<'trackingCode' | 'cargoWeightKg' | 'rateUsd' | 'progressPct'>(
    'trackingCode'
  );
  const [sortDesc, setSortDesc] = useState(true);

  const canExport =
    hasPermission(permissions, 'analytics', 'ledger', 'export') ||
    hasPermission(permissions, 'analytics', 'kpis', 'export');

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

  if (!analytics) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-sm text-slate-500">
        {tr('Loading corridor performance analytics...')}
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
      label: tr('On-Time Delivery'),
      value: `${analytics.kpis.onTimeDeliveryPct}%`,
      sub: tr('{0} corridor loads', analytics.kpis.totalShipments),
    },
    {
      label: tr('Avg Transit Time'),
      value: `${analytics.kpis.avgTransitHours}h`,
      sub: tr('Origin to receiving hub'),
    },
    {
      label: tr('Total Tonnage'),
      value: `${analytics.kpis.totalTonnage}T`,
      sub: tr('Metric tons dispatched'),
    },
    {
      label: tr('Avg Fleet Speed'),
      value: `${analytics.kpis.avgFleetSpeedKmh} km/h`,
      sub: tr('Active highway units'),
    },
    {
      label: tr('ePOD Coverage'),
      value: `${analytics.kpis.epodCoveragePct}%`,
      sub: tr('Verified digital sign-offs'),
    },
  ];

  return (
    <div className="space-y-5">
      <PageTabBar
        icon={BarChart3}
        title={tr('Corridor Analytics & Executive Reports')}
        subtitle={tr('Carrier on-time performance scorecards, freight tonnage throughput, and shipment ledgers.')}
        tabs={[
          { id: 'overview', label: tr('Executive Overview'), icon: BarChart3 },
          {
            id: 'scorecard',
            label: tr('Carrier Scorecard'),
            icon: Truck,
            count: filteredScorecard.length,
          },
          {
            id: 'ledger',
            label: tr('Shipment Ledger'),
            icon: FileSpreadsheet,
            count: ledgerRows.length,
          },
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

      {/* 5 Executive KPI Cards */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          {kpiCards.map((k) => (
            <div
              key={k.label}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
            >
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{k.label}</p>
              <p dir="ltr" className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 inline-block">
                {k.value}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{k.sub}</p>
            </div>
          ))}
        </div>
      )}

      {/* Carrier Performance Scorecard */}
      {(activeTab === 'overview' || activeTab === 'scorecard') && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            {tr('Carrier Performance Scorecard')}
          </h3>
        </div>
        <table className="w-full text-start text-xs">
          <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400">
            <tr>
              <th className="px-5 py-3 font-semibold">{tr('Carrier')}</th>
              <th className="px-5 py-3 font-semibold text-end">{tr('Loads')}</th>
              <th className="px-5 py-3 font-semibold text-end">{tr('Delivered')}</th>
              <th className="px-5 py-3 font-semibold text-end">{tr('Delayed')}</th>
              <th className="px-5 py-3 font-semibold text-end">{tr('On-Time %')}</th>
              <th className="px-5 py-3 font-semibold text-end">{tr('Tonnage')}</th>
              <th className="px-5 py-3 font-semibold text-end">{tr('Freight Value')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredScorecard.map((c) => (
              <tr key={c.carrierName} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-5 py-3 font-semibold text-slate-900 dark:text-slate-100">
                  {c.carrierName}
                </td>
                <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums">{c.loads.toLocaleString(locale)}</td>
                <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums">{c.delivered.toLocaleString(locale)}</td>
                <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums text-red-600 dark:text-red-400">
                  {c.delayed.toLocaleString(locale)}
                </td>
                <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums font-semibold">
                  {c.onTimeRate}%
                </td>
                <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums">{c.tonnage}T</td>
                <td dir="ltr" className="px-5 py-3 text-end font-mono tabular-nums font-semibold">
                  {formatMoney(c.revenueUsd, currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}

      {/* Filterable & Sortable Shipment Ledger */}
      {(activeTab === 'overview' || activeTab === 'ledger') && (
        <div className="space-y-4">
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

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                {tr('Shipment Ledger ({0})', ledgerRows.length)}
              </h3>
            </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('trackingCode')}
                    className="inline-flex items-center gap-1 cursor-pointer"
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
                    className="inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>{tr('Weight')}</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold text-end">
                  <button
                    type="button"
                    onClick={() => toggleSort('progressPct')}
                    className="inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>{tr('Progress')}</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold text-end">
                  <button
                    type="button"
                    onClick={() => toggleSort('rateUsd')}
                    className="inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>{tr('Rate')}</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {ledgerRows.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td dir="ltr" className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {s.trackingCode}
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-900 dark:text-slate-100">
                      {s.originCity} <span className="inline-block rtl:rotate-180">→</span> {s.destinationCity}
                    </p>
                    <p className="text-slate-500 truncate max-w-xs">{s.cargoTitle}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p dir="ltr" className="font-mono text-slate-800 dark:text-slate-200 inline-block">{s.vehiclePlate}</p>
                    <p className="text-slate-500">{s.carrierName}</p>
                  </td>
                  <td className="px-4 py-3 font-semibold">{tStatus(s.status)}</td>
                  <td dir="ltr" className="px-4 py-3 text-end font-mono tabular-nums">
                    {(s.cargoWeightKg / 1000).toFixed(1)}T
                  </td>
                  <td dir="ltr" className="px-4 py-3 text-end font-mono tabular-nums">{s.progressPct}%</td>
                  <td dir="ltr" className="px-4 py-3 text-end font-mono tabular-nums font-semibold">
                    {formatMoney(s.rateUsd, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </div>
        </div>
      )}
    </div>
  );
};
