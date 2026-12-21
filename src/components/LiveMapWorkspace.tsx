import React, { useMemo, useState } from 'react';
import {
  Activity,
  ExternalLink,
  MapPin,
  Navigation,
  Phone,
  Plus,
  Radio,
  Send,
  Truck,
} from 'lucide-react';
import type {
  CurrencyCode,
  CustomerCompany,
  DriverLiveLocation,
  FleetVehicle,
  LocaleCode,
  RolePermissionMatrix,
  Shipment,
  ShipmentStatus,
  SomaliHub,
} from '../types/logistics.ts';
import { apiRequest } from '../lib/api.ts';
import { hasPermission } from '../lib/rbac.ts';
import { tr, translate, translateDomainValue, translateStatus } from '../lib/i18n.ts';
import { formatMoney } from '../lib/somaliaCorridors.ts';
import { LiveTelemetryMap } from './LiveTelemetryMap.tsx';
import { NewLoadModal } from './NewLoadModal.tsx';
import { FormModal } from './FormModal.tsx';
import {
  BANNER_GLASS_PRIMARY_BTN,
  BANNER_GLASS_SECONDARY_BTN,
  PageTabBar,
} from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch } from './PageToolbar.tsx';
import { ToolbarDataMenu } from './ToolbarDataMenu.tsx';

interface LiveMapWorkspaceProps {
  shipments: Shipment[];
  vehicles: FleetVehicle[];
  customers: CustomerCompany[];
  hubs?: SomaliHub[];
  selectedShipmentId: string | null;
  onSelectShipment: (id: string) => void;
  onShipmentsChanged: () => void;
  onOpenPublicTracking: (code: string) => void;
  permissions: RolePermissionMatrix;
  locale: LocaleCode;
  currency: CurrencyCode;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  activeDrivers?: DriverLiveLocation[];
  showExactDriverLocation?: boolean;
  driverGpsStatus?: 'idle' | 'tracking' | 'denied' | 'unavailable';
}

const STATUS_OPTIONS: Array<'All' | ShipmentStatus> = [
  'All',
  'Pending',
  'Dispatched',
  'In-Transit',
  'Delayed',
  'Delivered',
];

const STATUS_TEXT_COLOR: Record<ShipmentStatus, string> = {
  Pending: 'text-slate-600 dark:text-slate-400',
  Dispatched: 'text-[#0F4C81] dark:text-sky-400',
  'In-Transit': 'text-emerald-700 dark:text-emerald-400',
  Delayed: 'text-red-700 dark:text-red-400',
  Delivered: 'text-teal-700 dark:text-teal-400',
};

export const LiveMapWorkspace: React.FC<LiveMapWorkspaceProps> = ({
  shipments,
  vehicles,
  customers,
  hubs,
  selectedShipmentId,
  onSelectShipment,
  onShipmentsChanged,
  onOpenPublicTracking,
  permissions,
  locale,
  currency,
  searchQuery: controlledSearch,
  onSearchChange,
  activeDrivers = [],
  showExactDriverLocation = false,
  driverGpsStatus = 'idle',
}) => {
  const [statusFilter, setStatusFilter] = useState<'All' | ShipmentStatus | 'ACTIVE_DRIVERS'>('All');
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);
  const [localSearch, setLocalSearch] = useState('');
  const searchQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setSearchQuery = onSearchChange ?? setLocalSearch;
  const [showNewModal, setShowNewModal] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [showPingModal, setShowPingModal] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  const [nextStatus, setNextStatus] = useState<ShipmentStatus>('In-Transit');
  const [pingLat, setPingLat] = useState('');
  const [pingLng, setPingLng] = useState('');
  const [pingSpeed, setPingSpeed] = useState('64');
  const [feedback, setFeedback] = useState<string | null>(null);

  const canReadTracking = hasPermission(permissions, 'map', 'live_tracking', 'read');
  const canExportTracking = hasPermission(permissions, 'map', 'live_tracking', 'export');
  const canExportDrivers = hasPermission(permissions, 'map', 'active_drivers', 'export');
  const canImportTracking = hasPermission(permissions, 'map', 'live_tracking', 'import');
  const canCreate = hasPermission(permissions, 'map', 'live_tracking', 'write');
  const canUpdateStatus = hasPermission(permissions, 'map', 'live_tracking', 'update');
  const canSimulate = hasPermission(permissions, 'map', 'telemetry_sim', 'update');
  const canIngestGps = hasPermission(permissions, 'map', 'telemetry_sim', 'write');

  React.useEffect(() => {
    if (statusFilter === 'ACTIVE_DRIVERS' && !showExactDriverLocation && canReadTracking) {
      setStatusFilter('All');
    } else if (statusFilter !== 'ACTIVE_DRIVERS' && !canReadTracking && showExactDriverLocation) {
      setStatusFilter('ACTIVE_DRIVERS');
    }
  }, [statusFilter, showExactDriverLocation, canReadTracking]);

  const onlineDrivers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeDrivers.filter((d) => {
      if (!d.isOnDuty) return false;
      if (!q) return true;
      return (
        d.displayName.toLowerCase().includes(q) ||
        (d.vehiclePlate || '').toLowerCase().includes(q) ||
        (d.phone || '').toLowerCase().includes(q)
      );
    });
  }, [activeDrivers, searchQuery]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return shipments.filter((s) => {
      if (statusFilter !== 'All' && statusFilter !== 'ACTIVE_DRIVERS' && s.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        s.trackingCode.toLowerCase().includes(q) ||
        s.vehiclePlate.toLowerCase().includes(q) ||
        s.originCity.toLowerCase().includes(q) ||
        s.destinationCity.toLowerCase().includes(q) ||
        s.driverName.toLowerCase().includes(q) ||
        s.cargoTitle.toLowerCase().includes(q)
      );
    });
  }, [shipments, statusFilter, searchQuery]);

  const selected = useMemo(() => {
    return (
      filtered.find((s) => s.id === selectedShipmentId) ??
      shipments.find((s) => s.id === selectedShipmentId) ??
      filtered[0] ??
      null
    );
  }, [filtered, shipments, selectedShipmentId]);

  const handleSimulateTick = async () => {
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ updatedCount: number }>('/api/telemetry/simulate-tick', {
        method: 'POST',
      });
      setFeedback(tr(locale, 'Updated GPS coordinates across {0} active truck(s).', res.updatedCount));
      onShipmentsChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr(locale, 'Simulation failed.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleUpdateStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/shipments/${selected.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          note: statusNote,
          delayReason: nextStatus === 'Delayed' ? statusNote : undefined,
        }),
      });
      setStatusNote('');
      setShowStatusModal(false);
      setFeedback(tr(locale, 'Updated {0} to {1}.', selected.trackingCode, translateStatus(locale, nextStatus)));
      onShipmentsChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr(locale, 'Status update failed.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleIngestPing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    const lat = Number(pingLat || selected.currentCoords.lat);
    const lng = Number(pingLng || selected.currentCoords.lng);
    const speedKmh = Number(pingSpeed || 60);
    setBusyAction(true);
    setFeedback(null);
    try {
      await apiRequest('/api/telemetry/ingest', {
        method: 'POST',
        body: JSON.stringify({
          shipmentId: selected.id,
          lat,
          lng,
          speedKmh,
          clientMutationId: `gps-${selected.id}-${Date.now()}`,
        }),
      });
      setShowPingModal(false);
      setFeedback(
        tr(locale, 'Ingested GPS ping ({0}, {1}) for {2}.', lat.toFixed(4), lng.toFixed(4), selected.trackingCode)
      );
      onShipmentsChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr(locale, 'GPS ingest failed.'));
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Unified Enterprise Page Header Banner & Tab Bar */}
      <PageTabBar
        icon={MapPin}
        title={tr(locale, 'Corridor Operations & Live Fleet Map')}
        subtitle={tr(locale, 'Real-time GPS telemetry, milestone tracking, and dispatch control across Somali freight corridors.')}
        tabs={[
          ...(canReadTracking
            ? STATUS_OPTIONS.map((st) => ({
                id: st as 'All' | ShipmentStatus | 'ACTIVE_DRIVERS',
                label: st === 'All' ? tr(locale, 'All Shipments') : translateStatus(locale, st),
                count:
                  st === 'All'
                    ? shipments.length
                    : shipments.filter((s) => s.status === st).length,
                highlight:
                  st === 'Delayed' && shipments.some((s) => s.status === 'Delayed')
                    ? ('alert' as const)
                    : undefined,
              }))
            : []),
          ...(showExactDriverLocation
            ? [
                {
                  id: 'ACTIVE_DRIVERS' as const,
                  label: tr(locale, 'Active Drivers'),
                  count: activeDrivers.filter((d) => d.isOnDuty).length,
                },
              ]
            : []),
        ]}
        activeTab={statusFilter}
        onChange={setStatusFilter}
        actions={
          <>
            {canSimulate && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleSimulateTick()}
                className={BANNER_GLASS_SECONDARY_BTN}
              >
                <Activity className="h-3.5 w-3.5 text-sky-200" />
                <span>{translate(locale, 'simulate_gps')}</span>
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={() => setShowNewModal(true)}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{translate(locale, 'new_load')}</span>
              </button>
            )}
          </>
        }
        toolbarActions={
          <ToolbarDataMenu
            exportConfig={
              statusFilter === 'ACTIVE_DRIVERS'
                ? canExportDrivers
                  ? {
                      fileNameBase: 'sahan-xamuul-active-drivers',
                      pdfTitle: 'Active Drivers Live Telemetry',
                      pdfSubtitle: 'Exact GPS Coordinates Snapshot',
                      headers: ['Driver Name', 'Vehicle Plate', 'Phone', 'Latitude', 'Longitude', 'Speed (km/h)', 'Heading', 'Updated At'],
                      rows: onlineDrivers.map((d) => [
                        d.displayName,
                        d.vehiclePlate || '-',
                        d.phone || '-',
                        d.lat,
                        d.lng,
                        d.speedKmh,
                        d.heading,
                        d.updatedAt,
                      ]),
                    }
                  : undefined
                : canExportTracking
                ? {
                    fileNameBase: 'sahan-xamuul-shipments',
                    pdfTitle: 'Corridor Shipments Ledger',
                    pdfSubtitle: 'Live Fleet Telemetry & Dispatch Status',
                    headers: [
                      'Tracking Code',
                      'Origin',
                      'Destination',
                      'Customer',
                      'Cargo',
                      'Weight (kg)',
                      'Vehicle Plate',
                      'Driver',
                      'Status',
                      'Rate (USD)',
                    ],
                    rows: filtered.map((s) => [
                      s.trackingCode,
                      s.originCity,
                      s.destinationCity,
                      s.customerName,
                      s.cargoTitle,
                      s.cargoWeightKg,
                      s.vehiclePlate,
                      s.driverName,
                      s.status,
                      s.rateUsd,
                    ]),
                  }
                : undefined
            }
            importConfig={
              canImportTracking || canCreate
                ? {
                    entityLabel: tr(locale, 'Corridor Shipments'),
                    templateFileName: 'sahan-shipments-template.csv',
                    templateHeaders: [
                      'originCity',
                      'destinationCity',
                      'cargoTitle',
                      'customerName',
                      'cargoWeightKg',
                      'packageCount',
                      'priority',
                      'rateUsd',
                      'vehiclePlate',
                      'driverName',
                    ],
                    templateSampleRows: [
                      [
                        'Muqdisho',
                        'Hargeysa',
                        'Electronics & Solar Inverters',
                        'Horn Solar Supplies Ltd',
                        14500,
                        180,
                        'Priority',
                        2400,
                        'SL-4821-A',
                        'Cabdiqaadir Cali',
                      ],
                    ],
                    onImportRows: async (records) => {
                      const res = await apiRequest<{ imported: number; skipped: number }>(
                        '/api/bulk-import/shipments',
                        { method: 'POST', body: JSON.stringify({ rows: records }) }
                      );
                      onShipmentsChanged();
                      return res;
                    },
                  }
                : undefined
            }
          />
        }
      />

      {/* Unified Responsive Search & Corridor Toolbar */}
      <PageToolbar
        meta={tr(locale, 'Showing {0} of {1} corridor load(s)', filtered.length, shipments.length)}
      >
        <ToolbarSearch
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder={translate(locale, 'search_placeholder')}
          className="w-full sm:w-96"
        />
      </PageToolbar>

      {feedback && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs text-slate-700 dark:text-slate-200">
          {feedback}
        </div>
      )}

      {driverGpsStatus === 'denied' && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          {tr(locale, 'Browser location access is currently blocked. Enable location in browser site settings so dispatch can track your position.')}
        </div>
      )}

      {/* Main Split: Map (8 cols) + Dispatch Queue / Active Drivers (4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 space-y-5">
          <LiveTelemetryMap
            shipments={filtered}
            hubs={hubs}
            selectedId={statusFilter === 'ACTIVE_DRIVERS' ? null : selected?.id}
            activeDrivers={activeDrivers.filter((d) => d.isOnDuty)}
            showExactDriverLocation={showExactDriverLocation}
            selectedDriverId={selectedDriverId}
            onSelectDriver={(uid) => setSelectedDriverId(uid)}
            onSelectShipment={(id) => {
              setSelectedDriverId(null);
              onSelectShipment(id);
              const found = shipments.find((s) => s.id === id);
              if (found) {
                setNextStatus(found.status);
                setPingLat(String(found.currentCoords.lat));
                setPingLng(String(found.currentCoords.lng));
                setPingSpeed(String(found.speedKmh || 60));
              }
            }}
          />

          {/* Selected Shipment Telemetry & Control Panel */}
          {selected && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {selected.trackingCode}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className={`font-semibold ${STATUS_TEXT_COLOR[selected.status]}`}>
                      {translateStatus(locale, selected.status)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{translateDomainValue(locale, selected.priority)}</span>
                  </div>
                  <h3 className="mt-1 font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {selected.originCity} <span className="inline-block rtl:rotate-180">→</span> {selected.destinationCity}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    {selected.cargoTitle} · {selected.customerName}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenPublicTracking(selected.trackingCode)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>{tr(locale, 'Public Tracking View')}</span>
                </button>
              </div>

              {/* Clean Tabular Telemetry Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-b border-slate-200 dark:border-slate-800 text-xs">
                <div>
                  <p className="text-slate-500 dark:text-slate-400">{tr(locale, 'Progress & Speed')}</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selected.progressPct}% · {selected.speedKmh} km/h
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">{tr(locale, 'Vehicle & Driver')}</p>
                  <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {selected.vehiclePlate} · {selected.driverName}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">{tr(locale, 'Weight & Rate')}</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {(selected.cargoWeightKg / 1000).toFixed(1)}T · {formatMoney(selected.rateUsd, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">{tr(locale, 'ETA & Distance')}</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selected.etaHours}h · {selected.distanceKm} km
                  </p>
                </div>
              </div>

              {selected.delayReason && (
                <div className="mt-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-300">
                  <strong>{tr(locale, 'Delay Notice:')}</strong> {selected.delayReason}
                </div>
              )}

              {/* Actions: Popup Triggers for Status Update & GPS Ingest */}
              {(canUpdateStatus || canIngestGps) && (
                <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2.5">
                  {canUpdateStatus && (
                    <button
                      type="button"
                      onClick={() => {
                        setNextStatus(selected.status);
                        setStatusNote('');
                        setShowStatusModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] transition-colors cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{tr(locale, 'Update Milestone Status')}</span>
                    </button>
                  )}
                  {canIngestGps && (
                    <button
                      type="button"
                      onClick={() => {
                        setPingLat(selected.currentCoords.lat.toFixed(4));
                        setPingLng(selected.currentCoords.lng.toFixed(4));
                        setPingSpeed(String(selected.speedKmh || 60));
                        setShowPingModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Radio className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
                      <span>{tr(locale, 'Ingest GPS Telemetry Ping')}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Panel: Active Drivers OR Dispatch Queue */}
        <div className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {statusFilter === 'ACTIVE_DRIVERS' && showExactDriverLocation ? (
            <>
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-3.5">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Radio className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>{tr(locale, 'Active Drivers')}</span>
                </h3>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {tr(locale, '{0} online', onlineDrivers.length)}
                </span>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[680px] overflow-y-auto">
                {onlineDrivers.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    {tr(locale, 'No drivers are currently broadcasting live GPS location.')}
                  </div>
                ) : (
                  onlineDrivers.map((drv) => {
                    const isSelected = selectedDriverId === drv.uid;
                    const updatedTime = new Date(drv.updatedAt);
                    const timeLabel = Number.isNaN(updatedTime.getTime())
                      ? ''
                      : updatedTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    return (
                      <button
                        key={drv.uid}
                        type="button"
                        onClick={() => setSelectedDriverId(drv.uid)}
                        className={`w-full text-start px-4 py-3.5 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-50 dark:bg-emerald-950/35'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {drv.displayName}
                            </span>
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                            {drv.speedKmh} km/h
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <Truck className="h-3 w-3 shrink-0" />
                            {drv.vehiclePlate || tr(locale, 'No vehicle linked')}
                          </span>
                          {drv.phone && (
                            <span dir="ltr" className="inline-flex items-center gap-1 font-mono text-[11px]">
                              <Phone className="h-3 w-3 shrink-0" />
                              {drv.phone}
                            </span>
                          )}
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          <span dir="ltr" className="inline-flex items-center gap-1">
                            <Navigation className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            {drv.lat || drv.lng
                              ? `${drv.lat.toFixed(6)}, ${drv.lng.toFixed(6)}`
                              : tr(locale, 'Waiting for GPS fix...')}
                          </span>
                          {timeLabel && <span>{timeLabel}</span>}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-3.5">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr(locale, 'Dispatch Queue')}
                </h3>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {tr(locale, '{0} loads', filtered.length)}
                </span>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[680px] overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {tr(locale, 'No shipments match the current corridor filter.')}
              </div>
            ) : (
              filtered.map((s) => {
                const isSelected = selected?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      onSelectShipment(s.id);
                      setNextStatus(s.status);
                      setPingLat(String(s.currentCoords.lat));
                      setPingLng(String(s.currentCoords.lng));
                    }}
                    className={`w-full text-start px-4 py-3.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#EFF6FC] dark:bg-[#0F4C81]/20'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span dir="ltr" className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {s.trackingCode}
                      </span>
                      <span className={`text-xs font-semibold ${STATUS_TEXT_COLOR[s.status]}`}>
                        {translateStatus(locale, s.status)}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {s.originCity} <span className="inline-block rtl:rotate-180">→</span> {s.destinationCity}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {s.vehiclePlate} · {s.driverName} · {translateDomainValue(locale, s.vehicleType)}
                    </p>
                    <div className="mt-2.5 flex items-center gap-2.5">
                      <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#0F4C81] dark:bg-sky-500 transition-all"
                          style={{ width: `${s.progressPct}%` }}
                        />
                      </div>
                      <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                        {s.progressPct}%
                      </span>
                    </div>
                  </button>
                );
              })
            )}
              </div>
            </>
          )}
        </div>
      </div>

      <NewLoadModal
        open={showNewModal}
        onClose={() => setShowNewModal(false)}
        vehicles={vehicles}
        customers={customers}
        hubs={hubs}
        onCreated={(created) => {
          onSelectShipment(created.id);
          onShipmentsChanged();
        }}
      />

      <FormModal
        open={showStatusModal && Boolean(selected)}
        onClose={() => setShowStatusModal(false)}
        title={tr(locale, 'Update Milestone Status')}
        subtitle={
          selected
            ? `${selected.trackingCode} · ${selected.originCity} → ${selected.destinationCity}`
            : undefined
        }
        icon={<Send className="h-4 w-4" />}
        size="sm"
      >
        <form onSubmit={handleUpdateStatus} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr(locale, 'Milestone Status')}
            </label>
            <select
              value={nextStatus}
              onChange={(e) => setNextStatus(e.target.value as ShipmentStatus)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-[#0F4C81] focus:outline-none"
            >
              {STATUS_OPTIONS.filter((s) => s !== 'All').map((st) => (
                <option key={st} value={st}>
                  {translateStatus(locale, st)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {nextStatus === 'Delayed' ? tr(locale, 'Delay Reason') : tr(locale, 'Milestone Note')}
            </label>
            <textarea
              rows={3}
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
              placeholder={
                nextStatus === 'Delayed'
                  ? tr(locale, 'Describe checkpoint delay, weather, or mechanical issue...')
                  : tr(locale, 'Optional dispatch or checkpoint update note...')
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-[#0F4C81] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowStatusModal(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr(locale, 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={busyAction}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{busyAction ? tr(locale, 'Updating...') : tr(locale, 'Save Status Update')}</span>
            </button>
          </div>
        </form>
      </FormModal>

      <FormModal
        open={showPingModal && Boolean(selected)}
        onClose={() => setShowPingModal(false)}
        title={tr(locale, 'Ingest GPS Telemetry Ping')}
        subtitle={
          selected
            ? `${selected.trackingCode} · ${tr(locale, 'Vehicle {0}', selected.vehiclePlate)}`
            : undefined
        }
        icon={<Radio className="h-4 w-4" />}
        size="sm"
      >
        <form onSubmit={handleIngestPing} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr(locale, 'Latitude')}
              </label>
              <input
                type="number"
                step="0.0001"
                required
                dir="ltr"
                value={pingLat}
                onChange={(e) => setPingLat(e.target.value)}
                placeholder={selected?.currentCoords.lat.toFixed(4)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm focus:border-[#0F4C81] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr(locale, 'Longitude')}
              </label>
              <input
                type="number"
                step="0.0001"
                required
                dir="ltr"
                value={pingLng}
                onChange={(e) => setPingLng(e.target.value)}
                placeholder={selected?.currentCoords.lng.toFixed(4)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm focus:border-[#0F4C81] focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr(locale, 'Ground Speed (km/h)')}
            </label>
            <input
              type="number"
              min={0}
              max={160}
              required
              dir="ltr"
              value={pingSpeed}
              onChange={(e) => setPingSpeed(e.target.value)}
              placeholder="64"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm focus:border-[#0F4C81] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowPingModal(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr(locale, 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={busyAction}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>{busyAction ? tr(locale, 'Sending...') : tr(locale, 'Ingest Ping')}</span>
            </button>
          </div>
        </form>
      </FormModal>
    </div>
  );
};
