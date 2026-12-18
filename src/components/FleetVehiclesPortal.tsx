import React, { useMemo, useState } from 'react';
import { Check, PackageCheck, Plus, Truck } from 'lucide-react';
import type {
  CurrencyCode,
  FleetVehicle,
  LoadRequest,
  RolePermissionMatrix,
  SystemSettings,
  VehicleAvailability,
  VehicleType,
} from '../types/logistics.ts';
import { apiRequest } from '../lib/api.ts';
import { hasPermission } from '../lib/rbac.ts';
import { formatMoney, resolveOperatingHubs, VEHICLE_TYPES } from '../lib/somaliaCorridors.ts';
import { FormModal } from './FormModal.tsx';
import { BANNER_GLASS_PRIMARY_BTN, FilterTabGroup, PageTabBar } from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch } from './PageToolbar.tsx';
import { useTranslation } from '../context/LocaleContext.tsx';

interface FleetVehiclesPortalProps {
  loadRequests: LoadRequest[];
  vehicles: FleetVehicle[];
  settings: SystemSettings;
  permissions: RolePermissionMatrix;
  currency: CurrencyCode;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onDataChanged: () => void;
  onJumpToShipment: (shipmentId: string) => void;
}

const AVAIL_COLOR: Record<VehicleAvailability, string> = {
  Available: 'text-emerald-700 dark:text-emerald-400',
  'On-Trip': 'text-[#0F4C81] dark:text-sky-400',
  Maintenance: 'text-amber-700 dark:text-amber-400',
};

export const FleetVehiclesPortal: React.FC<FleetVehiclesPortalProps> = ({
  loadRequests,
  vehicles,
  settings,
  permissions,
  currency,
  searchQuery: controlledSearch,
  onSearchChange,
  onDataChanged,
  onJumpToShipment,
}) => {
  const { tr, tVal } = useTranslation();
  const [activeTab, setActiveTab] = useState<'load_board' | 'registry'>('load_board');
  const [boardFilter, setBoardFilter] = useState<'All' | 'Published' | 'Assigned'>('All');
  const [localSearch, setLocalSearch] = useState('');
  const activeQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setActiveQuery = onSearchChange ?? setLocalSearch;
  const boardQuery = activeQuery;
  const setBoardQuery = setActiveQuery;
  const [availFilter, setAvailFilter] = useState<'All' | VehicleAvailability>('All');
  const vehicleQuery = activeQuery;
  const setVehicleQuery = setActiveQuery;
  const [biddingLoad, setBiddingLoad] = useState<LoadRequest | null>(null);
  const [showVehicleModal, setShowVehicleModal] = useState(false);
  const [bidForms, setBidForms] = useState<
    Record<string, { vehicleId: string; proposedRateUsd: string; estimatedHours: string; note: string }>
  >({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // New vehicle form
  const [plateNumber, setPlateNumber] = useState('');
  const [trailerNumber, setTrailerNumber] = useState('');
  const [vehicleType, setVehicleType] = useState<VehicleType>('Xamuul Weyn 20T');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('+252 63 ');
  const [carrierName, setCarrierName] = useState('Sahan Express Fleet');
  const [homeHub, setHomeHub] = useState('Muqdisho');

  const canApply = hasPermission(permissions, 'fleet', 'load_board', 'write');
  const canAcceptBid = hasPermission(permissions, 'fleet', 'load_board', 'update');
  const canAddVehicle = hasPermission(permissions, 'fleet', 'registry', 'write');
  const canUpdateVehicle = hasPermission(permissions, 'fleet', 'registry', 'update');
  const operatingHubs = useMemo(
    () => resolveOperatingHubs(settings.operatingHubs, true),
    [settings.operatingHubs]
  );

  const publishedLoads = useMemo(
    () => loadRequests.filter((r) => r.status === 'Published' || r.status === 'Assigned'),
    [loadRequests]
  );

  const filteredBoardLoads = useMemo(() => {
    const q = boardQuery.trim().toLowerCase();
    return publishedLoads.filter((lr) => {
      if (boardFilter !== 'All' && lr.status !== boardFilter) return false;
      if (!q) return true;
      return (
        lr.requestCode.toLowerCase().includes(q) ||
        lr.cargoTitle.toLowerCase().includes(q) ||
        lr.originCity.toLowerCase().includes(q) ||
        lr.destinationCity.toLowerCase().includes(q) ||
        lr.customerName.toLowerCase().includes(q)
      );
    });
  }, [publishedLoads, boardFilter, boardQuery]);

  const eligibleVehicles = useMemo(
    () =>
      settings.onlyIdleVehiclesCanApply
        ? vehicles.filter((v) => v.availability === 'Available')
        : vehicles.filter((v) => v.availability !== 'Maintenance'),
    [vehicles, settings.onlyIdleVehiclesCanApply]
  );

  const filteredVehicles = useMemo(() => {
    const q = vehicleQuery.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (availFilter !== 'All' && v.availability !== availFilter) return false;
      if (!q) return true;
      return (
        v.plateNumber.toLowerCase().includes(q) ||
        v.driverName.toLowerCase().includes(q) ||
        v.carrierName.toLowerCase().includes(q) ||
        v.currentHub.toLowerCase().includes(q) ||
        v.vehicleType.toLowerCase().includes(q)
      );
    });
  }, [vehicles, availFilter, vehicleQuery]);

  const getBidForm = (lr: LoadRequest) =>
    bidForms[lr.id] ?? {
      vehicleId: eligibleVehicles[0]?.id || '',
      proposedRateUsd: String(lr.offeredRateUsd),
      estimatedHours: '10',
      note: '',
    };

  const updateBidForm = (
    lr: LoadRequest,
    patch: Partial<{ vehicleId: string; proposedRateUsd: string; estimatedHours: string; note: string }>
  ) => {
    const current = getBidForm(lr);
    setBidForms((prev) => ({ ...prev, [lr.id]: { ...current, ...patch } }));
  };

  const handleApplyBid = async (e: React.FormEvent, lr: LoadRequest) => {
    e.preventDefault();
    const form = getBidForm(lr);
    if (!form.vehicleId) {
      setFeedback(tr('No eligible idle vehicle available to apply.'));
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/load-requests/${lr.id}/apply`, {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: form.vehicleId,
          proposedRateUsd: Number(form.proposedRateUsd),
          estimatedHours: Number(form.estimatedHours),
          note: form.note,
        }),
      });
      setBiddingLoad(null);
      setFeedback(tr('Submitted carrier bid on {0}.', lr.requestCode));
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('Bid submission failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptBid = async (lrId: string, appId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ shipment: { id: string; trackingCode: string } }>(
        `/api/load-requests/${lrId}/applications/${appId}/accept`,
        { method: 'POST' }
      );
      setFeedback(
        tr('Bid accepted. Vehicle moved to On-Trip and linked shipment {0} dispatched.', res.shipment.trackingCode)
      );
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('Unable to accept vehicle bid.'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/vehicles', {
        method: 'POST',
        body: JSON.stringify({
          plateNumber,
          trailerNumber,
          vehicleType,
          driverName,
          driverPhone,
          carrierName,
          homeHub,
        }),
      });
      setPlateNumber('');
      setTrailerNumber('');
      setDriverName('');
      setShowVehicleModal(false);
      setFeedback(tr('New truck registered to Somalia corridor fleet.'));
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('Unable to register vehicle.'));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateAvailability = async (v: FleetVehicle, availability: VehicleAvailability) => {
    setBusy(true);
    try {
      await apiRequest(`/api/vehicles/${v.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ availability }),
      });
      onDataChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageTabBar
        icon={Truck}
        title={tr('Fleet & Carrier Load Board')}
        subtitle={tr('Assign idle trucks and trailers to published corridor loads and monitor fleet availability.')}
        tabs={[
          {
            id: 'load_board',
            label: tr('Published Load Board'),
            icon: PackageCheck,
            count: publishedLoads.filter((l) => l.status === 'Published').length,
          },
          {
            id: 'registry',
            label: tr('Trucks & Trailers Registry'),
            icon: Truck,
            count: vehicles.length,
          },
        ]}
        activeTab={activeTab}
        onChange={setActiveTab}
        meta={
          <span className="font-mono tabular-nums">
            {tr('Idle')}: {vehicles.filter((v) => v.availability === 'Available').length} · {tr('On-Trip')}:{' '}
            {vehicles.filter((v) => v.availability === 'On-Trip').length} · {tr('Maintenance')}:{' '}
            {vehicles.filter((v) => v.availability === 'Maintenance').length}
          </span>
        }
        actions={
          activeTab === 'registry' && canAddVehicle ? (
            <button
              type="button"
              onClick={() => setShowVehicleModal(true)}
              className={BANNER_GLASS_PRIMARY_BTN}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{tr('Register Truck / Trailer')}</span>
            </button>
          ) : undefined
        }
      />

      {feedback && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs text-slate-800 dark:text-slate-200">
          {feedback}
        </div>
      )}

      {/* TAB 1: PUBLISHED LOAD BOARD */}
      {activeTab === 'load_board' && (
        <div className="space-y-4">
          <PageToolbar meta={tr('{0} of {1} board load(s)', filteredBoardLoads.length, publishedLoads.length)}>
            <ToolbarSearch
              value={boardQuery}
              onChange={setBoardQuery}
              placeholder={tr('Search code, corridor, cargo, or shipper...')}
            />
            <FilterTabGroup
              value={boardFilter}
              onChange={setBoardFilter}
              options={[
                { id: 'All', label: tr('All') },
                { id: 'Published', label: tr('Open for Bids') },
                { id: 'Assigned', label: tr('Assigned') },
              ]}
            />
          </PageToolbar>

          {filteredBoardLoads.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
              {tr('No matching loads on the carrier board.')}
            </div>
          ) : (
            filteredBoardLoads.map((lr) => {
              return (
                <div
                  key={lr.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {lr.requestCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            lr.status === 'Published'
                              ? 'text-[#0F4C81] dark:text-sky-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {tVal(lr.status)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{tVal(lr.requiredVehicleType)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{tr('Pickup')} <span dir="ltr" className="font-mono">{lr.pickupDate}</span></span>
                      </div>
                      <h3 className="mt-1 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                        {lr.originCity} <span className="inline-block rtl:rotate-180">→</span> {lr.destinationCity} · {lr.cargoTitle}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {lr.customerName} · {(lr.weightKg / 1000).toFixed(1)}T ({tr('{0} pkgs', lr.packageCount)}) · {tr('Priority')}: {tVal(lr.priority)}
                      </p>
                    </div>

                    <div className="text-end">
                      <p className="text-xs text-slate-500 dark:text-slate-400">{tr('Target Rate')}</p>
                      <p dir="ltr" className="font-mono text-lg font-semibold tabular-nums">
                        {formatMoney(lr.offeredRateUsd, currency)}
                      </p>
                      {lr.linkedShipmentId && lr.linkedTrackingCode && (
                        <button
                          type="button"
                          onClick={() => onJumpToShipment(lr.linkedShipmentId!)}
                          className="mt-1 text-xs font-semibold text-[#0F4C81] dark:text-sky-400 hover:underline cursor-pointer"
                        >
                          {tr('Open Shipment')} <span dir="ltr">{lr.linkedTrackingCode}</span> <span className="inline-block rtl:rotate-180">→</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Bids Table */}
                  {lr.applications.length > 0 && (
                    <div className="border-t border-slate-200 dark:border-slate-800 pt-3">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                        {tr('Vehicle Applications & Bids ({0})', lr.applications.length)}
                      </p>
                      <div className="divide-y divide-slate-200 dark:divide-slate-800">
                        {lr.applications.map((app) => (
                          <div
                            key={app.id}
                            className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                          >
                            <div>
                              <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                {app.vehiclePlate}
                              </span>
                              <span className="mx-1.5 text-slate-400">·</span>
                              <span className="text-slate-700 dark:text-slate-300">
                                {app.driverName} ({app.carrierName})
                              </span>
                              <span className="mx-1.5 text-slate-400">·</span>
                              <span className="text-slate-500">{tVal(app.vehicleType)}</span>
                              {app.note && (
                                <p className="text-slate-500 dark:text-slate-400 mt-0.5">{app.note}</p>
                              )}
                            </div>

                            <div className="flex items-center gap-3">
                              <span dir="ltr" className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                                {formatMoney(app.proposedRateUsd, currency)} · {app.estimatedHours}h
                              </span>
                              <span
                                className={`font-semibold ${
                                  app.status === 'Accepted'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : app.status === 'Declined'
                                    ? 'text-slate-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {tVal(app.status)}
                              </span>
                              {lr.status === 'Published' && app.status === 'Pending' && canAcceptBid && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleAcceptBid(lr.id, app.id)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#0F4C81] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0C3D68] cursor-pointer"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  <span>{tr('Accept & Dispatch')}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Apply with Idle Vehicle Trigger */}
                  {lr.status === 'Published' && canApply && (
                    <div className="border-t border-slate-200 dark:border-slate-800 pt-3.5 flex flex-wrap items-center justify-between gap-2.5">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {eligibleVehicles.length > 0
                          ? tr('{0} idle vehicle(s) eligible to bid on this corridor.', eligibleVehicles.length)
                          : tr('No idle vehicles currently available for bidding.')}
                      </p>
                      <button
                        type="button"
                        disabled={busy || eligibleVehicles.length === 0}
                        onClick={() => setBiddingLoad(lr)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F4C81] text-[#0F4C81] dark:text-sky-400 dark:border-sky-500 px-3.5 py-1.5 text-xs font-semibold hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/20 disabled:opacity-50 cursor-pointer"
                      >
                        <Truck className="h-3.5 w-3.5" />
                        <span>{tr('Submit Vehicle Bid')}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: TRUCKS & TRAILERS REGISTRY */}
      {activeTab === 'registry' && (
        <div className="space-y-4">
          <PageToolbar meta={tr('{0} of {1} vehicle(s)', filteredVehicles.length, vehicles.length)}>
            <ToolbarSearch
              value={vehicleQuery}
              onChange={setVehicleQuery}
              placeholder={tr('Search plate, driver, carrier, or hub...')}
            />
            <FilterTabGroup
              value={availFilter}
              onChange={setAvailFilter}
              options={[
                { id: 'All', label: tr('All Vehicles') },
                { id: 'Available', label: tr('Available') },
                { id: 'On-Trip', label: tr('On-Trip') },
                { id: 'Maintenance', label: tr('Maintenance') },
              ]}
            />
          </PageToolbar>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-semibold">{tr('Plate & Trailer')}</th>
                  <th className="px-4 py-3 font-semibold">{tr('Vehicle Class')}</th>
                  <th className="px-4 py-3 font-semibold">{tr('Driver & Carrier')}</th>
                  <th className="px-4 py-3 font-semibold">{tr('Current Hub')}</th>
                  <th className="px-4 py-3 font-semibold">{tr('Availability')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredVehicles.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <p dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {v.plateNumber}
                      </p>
                      <p dir="ltr" className="font-mono text-[11px] text-slate-500">
                        {v.trailerNumber || v.gpsDeviceId}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-800 dark:text-slate-200">{tVal(v.vehicleType)}</p>
                      <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {tr('{0}T max', (v.capacityKg / 1000).toFixed(0))}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-slate-800 dark:text-slate-200">{v.driverName}</p>
                      <p className="text-slate-500">{v.carrierName}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{v.currentHub}</td>
                    <td className="px-4 py-3">
                      {canUpdateVehicle ? (
                        <select
                          value={v.availability}
                          onChange={(e) =>
                            void handleUpdateAvailability(v, e.target.value as VehicleAvailability)
                          }
                          className={`rounded-md border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs font-semibold ${AVAIL_COLOR[v.availability]}`}
                        >
                          <option value="Available">{tr('Available')}</option>
                          <option value="On-Trip">{tr('On-Trip')}</option>
                          <option value="Maintenance">{tr('Maintenance')}</option>
                        </select>
                      ) : (
                        <span className={`font-semibold ${AVAIL_COLOR[v.availability]}`}>
                          {tVal(v.availability)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* POPUP MODAL 1: SUBMIT VEHICLE BID */}
      <FormModal
        open={Boolean(biddingLoad)}
        onClose={() => setBiddingLoad(null)}
        title={tr('Submit Vehicle Bid')}
        subtitle={
          biddingLoad
            ? `${biddingLoad.requestCode} · ${biddingLoad.originCity} → ${biddingLoad.destinationCity}`
            : undefined
        }
        icon={<Truck className="h-4 w-4" />}
        size="md"
      >
        {biddingLoad && (() => {
          const bidForm = getBidForm(biddingLoad);
          return (
            <form onSubmit={(e) => void handleApplyBid(e, biddingLoad)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Select Idle Vehicle ({0} Available)', eligibleVehicles.length)}
                </label>
                <select
                  value={bidForm.vehicleId}
                  onChange={(e) => updateBidForm(biddingLoad, { vehicleId: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {eligibleVehicles.length === 0 ? (
                    <option value="">{tr('No Available Vehicles')}</option>
                  ) : (
                    eligibleVehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.plateNumber} · {tVal(v.vehicleType)} ({v.currentHub})
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('Proposed Bid Rate (USD)')}
                  </label>
                  <input
                    type="number"
                    min={100}
                    required
                    dir="ltr"
                    value={bidForm.proposedRateUsd}
                    onChange={(e) => updateBidForm(biddingLoad, { proposedRateUsd: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tr('Estimated Transit Hours')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    dir="ltr"
                    value={bidForm.estimatedHours}
                    onChange={(e) => updateBidForm(biddingLoad, { estimatedHours: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {tr('Carrier Note / Gate ETA')}
                </label>
                <textarea
                  rows={2}
                  value={bidForm.note}
                  onChange={(e) => updateBidForm(biddingLoad, { note: e.target.value })}
                  placeholder={tr('Truck staged near terminal gate, ready for loading...')}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setBiddingLoad(null)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {tr('Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy || eligibleVehicles.length === 0}
                  className="rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
                >
                  {busy ? tr('Submitting...') : tr('Submit Carrier Bid')}
                </button>
              </div>
            </form>
          );
        })()}
      </FormModal>

      {/* POPUP MODAL 2: REGISTER TRUCK / TRAILER */}
      <FormModal
        open={showVehicleModal}
        onClose={() => setShowVehicleModal(false)}
        title={tr('Register Truck / Trailer')}
        subtitle={tr('Add a new heavy truck, tanker, or trailer unit to the Somalia corridor fleet registry.')}
        icon={<Truck className="h-4 w-4" />}
        size="md"
      >
        <form onSubmit={handleAddVehicle} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Plate Number')}
              </label>
              <input
                type="text"
                required
                dir="ltr"
                value={plateNumber}
                onChange={(e) => setPlateNumber(e.target.value)}
                placeholder="SL-9012-B"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Trailer ID (Optional)')}
              </label>
              <input
                type="text"
                dir="ltr"
                value={trailerNumber}
                onChange={(e) => setTrailerNumber(e.target.value)}
                placeholder="TRL-204"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr('Vehicle Class')}
            </label>
            <select
              value={vehicleType}
              onChange={(e) => setVehicleType(e.target.value as VehicleType)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {VEHICLE_TYPES.map((vt) => (
                <option key={vt} value={vt}>
                  {tVal(vt)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Assigned Driver Full Name')}
              </label>
              <input
                type="text"
                required
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                placeholder={tr('Full Name')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Driver Phone')}
              </label>
              <input
                type="text"
                dir="ltr"
                value={driverPhone}
                onChange={(e) => setDriverPhone(e.target.value)}
                placeholder="+252 63..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Carrier Company')}
              </label>
              <input
                type="text"
                value={carrierName}
                onChange={(e) => setCarrierName(e.target.value)}
                placeholder={tr('Carrier Company')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Home Hub')}
              </label>
              <select
                value={homeHub}
                onChange={(e) => setHomeHub(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {operatingHubs.map((h) => (
                  <option key={h.id} value={h.name}>
                    {h.name} ({h.region})
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowVehicleModal(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{busy ? tr('Registering...') : tr('Add to Fleet Registry')}</span>
            </button>
          </div>
        </form>
      </FormModal>
    </div>
  );
};
