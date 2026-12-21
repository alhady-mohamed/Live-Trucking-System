import React, { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  ExternalLink,
  Eye,
  MapPin,
  PackageCheck,
  Pencil,
  Plus,
  Radio,
  Scale,
  ShieldCheck,
  Trash2,
  Truck,
  User,
  Wrench,
} from 'lucide-react';
import type {
  CurrencyCode,
  FleetVehicle,
  LoadRequest,
  PublicSystemUser,
  RolePermissionMatrix,
  Shipment,
  SystemSettings,
  VehicleAvailability,
  VehicleType,
} from '../types/logistics.ts';
import { apiRequest } from '../lib/api.ts';
import {
  getUserApplicationForLoad,
  hasVehicleAppliedToLoad,
  isVehicleBusyOnTrip,
  resolveDriverLoadBoardAccess,
} from '../lib/fleetAccess.ts';
import { hasPermission } from '../lib/rbac.ts';
import {
  formatMoney,
  resolveOperatingHubs,
  VEHICLE_DEFAULT_CAPACITY,
  VEHICLE_TYPES,
} from '../lib/somaliaCorridors.ts';
import { FormModal } from './FormModal.tsx';
import { BANNER_GLASS_PRIMARY_BTN, FilterTabGroup, PageTabBar } from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch } from './PageToolbar.tsx';
import { ToolbarDataMenu } from './ToolbarDataMenu.tsx';
import { useTranslation } from '../context/LocaleContext.tsx';

interface FleetVehiclesPortalProps {
  loadRequests: LoadRequest[];
  vehicles: FleetVehicle[];
  shipments?: Shipment[];
  user?: PublicSystemUser;
  effectiveRoleId?: string;
  actualRoleId?: string;
  settings: SystemSettings;
  permissions: RolePermissionMatrix;
  currency: CurrencyCode;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onDataChanged: () => void;
  onJumpToShipment?: (shipmentId: string) => void;
}

const AVAIL_COLOR: Record<VehicleAvailability, string> = {
  Available: 'text-emerald-700 dark:text-emerald-400',
  'On-Trip': 'text-[#0F4C81] dark:text-sky-400',
  Maintenance: 'text-amber-700 dark:text-amber-400',
};

export const FleetVehiclesPortal: React.FC<FleetVehiclesPortalProps> = ({
  loadRequests,
  vehicles,
  shipments = [],
  user,
  effectiveRoleId,
  actualRoleId,
  settings,
  permissions,
  currency,
  searchQuery: controlledSearch,
  onSearchChange,
  onDataChanged,
  onJumpToShipment,
}) => {
  const { tr, tVal, locale } = useTranslation();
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
  const [viewingLoad, setViewingLoad] = useState<LoadRequest | null>(null);
  const [biddingLoad, setBiddingLoad] = useState<LoadRequest | null>(null);
  const [showVehicleModal, setShowVehicleModal] = useState(false);
  const [viewingVehicle, setViewingVehicle] = useState<FleetVehicle | null>(null);
  const [editingVehicle, setEditingVehicle] = useState<FleetVehicle | null>(null);
  const [deletingVehicle, setDeletingVehicle] = useState<FleetVehicle | null>(null);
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

  // Edit vehicle form
  const [editPlateNumber, setEditPlateNumber] = useState('');
  const [editTrailerNumber, setEditTrailerNumber] = useState('');
  const [editVehicleType, setEditVehicleType] = useState<VehicleType>('Xamuul Weyn 20T');
  const [editCapacityKg, setEditCapacityKg] = useState('20000');
  const [editDriverName, setEditDriverName] = useState('');
  const [editDriverPhone, setEditDriverPhone] = useState('');
  const [editCarrierName, setEditCarrierName] = useState('');
  const [editHomeHub, setEditHomeHub] = useState('Muqdisho');
  const [editCurrentHub, setEditCurrentHub] = useState('Muqdisho');
  const [editAvailability, setEditAvailability] = useState<VehicleAvailability>('Available');
  const [editGpsDeviceId, setEditGpsDeviceId] = useState('');
  const [editLastServiceDate, setEditLastServiceDate] = useState('');

  const canReadLoadBoard = hasPermission(permissions, 'fleet', 'load_board', 'read');
  const canReadRegistry = hasPermission(permissions, 'fleet', 'registry', 'read');
  const canExportLoadBoard = hasPermission(permissions, 'fleet', 'load_board', 'export');
  const canExportRegistry = hasPermission(permissions, 'fleet', 'registry', 'export');
  const canApply = hasPermission(permissions, 'fleet', 'load_board', 'write');
  const canAcceptBid = hasPermission(permissions, 'fleet', 'load_board', 'update');
  const canAddVehicle = hasPermission(permissions, 'fleet', 'registry', 'write');
  const canUpdateVehicle = hasPermission(permissions, 'fleet', 'registry', 'update');

  React.useEffect(() => {
    const allowed: Array<'load_board' | 'registry'> = [];
    if (canReadLoadBoard) allowed.push('load_board');
    if (canReadRegistry) allowed.push('registry');
    if (allowed.length > 0 && !allowed.includes(activeTab)) {
      setActiveTab(allowed[0]);
    }
  }, [canReadLoadBoard, canReadRegistry, activeTab]);
  const operatingHubs = useMemo(
    () => resolveOperatingHubs(settings.operatingHubs, true),
    [settings.operatingHubs]
  );

  const driverAccess = useMemo(
    () =>
      resolveDriverLoadBoardAccess({
        user,
        vehicles,
        shipments,
        effectiveRoleId,
        actualRoleId,
      }),
    [user, vehicles, shipments, effectiveRoleId, actualRoleId]
  );

  const ownVehicleIds = useMemo(
    () => new Set(driverAccess.ownVehicles.map((v) => v.id)),
    [driverAccess.ownVehicles]
  );

  const publishedLoads = useMemo(() => {
    const base = loadRequests.filter((r) => r.status === 'Published' || r.status === 'Assigned');
    if (driverAccess.isDriverScoped && !driverAccess.canSeeNewOpenLoads) {
      // Rule 3: Drivers whose vehicle is On-Trip / Maintenance / unassigned do NOT see new open loads.
      // Only show Assigned loads tied to their own vehicle so they can still view their active trip.
      return base.filter(
        (lr) =>
          lr.status === 'Assigned' &&
          lr.applications.some(
            (a) =>
              a.status === 'Accepted' &&
              (ownVehicleIds.has(a.vehicleId) ||
                (user?.id && a.submittedByUserId === user.id))
          )
      );
    }
    return base;
  }, [loadRequests, driverAccess.isDriverScoped, driverAccess.canSeeNewOpenLoads, ownVehicleIds, user?.id]);

  const liveViewingLoad = useMemo(
    () => (viewingLoad ? loadRequests.find((r) => r.id === viewingLoad.id) ?? viewingLoad : null),
    [viewingLoad, loadRequests]
  );

  const liveViewingVehicle = useMemo(
    () => (viewingVehicle ? vehicles.find((v) => v.id === viewingVehicle.id) ?? viewingVehicle : null),
    [viewingVehicle, vehicles]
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

  // Rule 2: Only Operations Directors & Admins can select any eligible vehicle.
  // Drivers (and all other non-privileged roles) strictly see ONLY their own assigned available vehicle(s).
  const eligibleVehicles = useMemo(() => {
    if (driverAccess.canBidAnyVehicle) {
      return settings.onlyIdleVehiclesCanApply
        ? vehicles.filter((v) => !isVehicleBusyOnTrip(v, shipments))
        : vehicles.filter((v) => v.availability !== 'Maintenance');
    }
    return driverAccess.availableOwnVehicles;
  }, [
    driverAccess.canBidAnyVehicle,
    driverAccess.availableOwnVehicles,
    vehicles,
    shipments,
    settings.onlyIdleVehiclesCanApply,
  ]);

  const getEligibleVehiclesForLoad = (lr: LoadRequest) =>
    eligibleVehicles.filter((v) => !hasVehicleAppliedToLoad(v.id, lr));

  const getExistingUserApplication = (lr: LoadRequest) =>
    !driverAccess.canBidAnyVehicle
      ? getUserApplicationForLoad(user, lr, ownVehicleIds)
      : undefined;

  const filteredVehicles = useMemo(() => {
    const source = driverAccess.isDriverScoped ? driverAccess.ownVehicles : vehicles;
    const q = vehicleQuery.trim().toLowerCase();
    return source.filter((v) => {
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
  }, [driverAccess.isDriverScoped, driverAccess.ownVehicles, vehicles, availFilter, vehicleQuery]);

  const getBidForm = (lr: LoadRequest) => {
    const choices = getEligibleVehiclesForLoad(lr);
    const saved = bidForms[lr.id];
    const defaultVehicleId = choices[0]?.id || '';
    const validVehicleId =
      saved && choices.some((v) => v.id === saved.vehicleId)
        ? saved.vehicleId
        : defaultVehicleId;
    return {
      vehicleId: validVehicleId,
      proposedRateUsd: saved?.proposedRateUsd ?? String(lr.offeredRateUsd),
      estimatedHours: saved?.estimatedHours ?? '10',
      note: saved?.note ?? '',
    };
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
    const existingApp = getExistingUserApplication(lr);
    if (existingApp) {
      setFeedback(
        tr(
          'You have already submitted an application for {0}. Only one request per load is allowed.',
          lr.requestCode
        )
      );
      return;
    }
    const form = getBidForm(lr);
    if (!form.vehicleId) {
      setFeedback(
        driverAccess.canBidAnyVehicle
          ? tr('No eligible idle vehicle available to apply.')
          : tr('Your assigned vehicle is not available to bid right now.')
      );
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

  const openEditVehicle = (v: FleetVehicle) => {
    setEditingVehicle(v);
    setEditPlateNumber(v.plateNumber);
    setEditTrailerNumber(v.trailerNumber || '');
    setEditVehicleType(v.vehicleType);
    setEditCapacityKg(String(v.capacityKg));
    setEditDriverName(v.driverName);
    setEditDriverPhone(v.driverPhone);
    setEditCarrierName(v.carrierName);
    setEditHomeHub(v.homeHub);
    setEditCurrentHub(v.currentHub);
    setEditAvailability(v.availability);
    setEditGpsDeviceId(v.gpsDeviceId);
    setEditLastServiceDate(v.lastServiceDate);
  };

  const handleSaveEditVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingVehicle) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/vehicles/${editingVehicle.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          plateNumber: editPlateNumber,
          trailerNumber: editTrailerNumber,
          vehicleType: editVehicleType,
          capacityKg: Number(editCapacityKg),
          driverName: editDriverName,
          driverPhone: editDriverPhone,
          carrierName: editCarrierName,
          homeHub: editHomeHub,
          currentHub: editCurrentHub,
          availability: editAvailability,
          gpsDeviceId: editGpsDeviceId,
          lastServiceDate: editLastServiceDate,
        }),
      });
      const updatedPlate = editPlateNumber.trim().toUpperCase() || editingVehicle.plateNumber;
      setEditingVehicle(null);
      setFeedback(tr('Updated vehicle {0} in fleet registry.', updatedPlate));
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('Unable to update vehicle.'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteVehicle = async () => {
    if (!deletingVehicle) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/vehicles/${deletingVehicle.id}`, {
        method: 'DELETE',
      });
      const deletedPlate = deletingVehicle.plateNumber;
      if (viewingVehicle?.id === deletingVehicle.id) {
        setViewingVehicle(null);
      }
      setDeletingVehicle(null);
      setFeedback(tr('Removed vehicle {0} from fleet registry.', deletedPlate));
      onDataChanged();
    } catch (err) {
      setDeletingVehicle(null);
      setFeedback(err instanceof Error ? err.message : tr('Unable to delete vehicle.'));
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
          ...(canReadLoadBoard
            ? [
                {
                  id: 'load_board' as const,
                  label: tr('Published Load Board'),
                  icon: PackageCheck,
                  count: publishedLoads.filter((l) => l.status === 'Published').length,
                },
              ]
            : []),
          ...(canReadRegistry
            ? [
                {
                  id: 'registry' as const,
                  label: tr('Trucks & Trailers Registry'),
                  icon: Truck,
                  count: vehicles.length,
                },
              ]
            : []),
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
        toolbarActions={
          <ToolbarDataMenu
            exportConfig={
              activeTab === 'registry'
                ? canExportRegistry
                  ? {
                      fileNameBase: 'sahan-xamuul-fleet-vehicles',
                      pdfTitle: 'Trucks & Trailers Fleet Registry',
                      companyName: settings.companyName,
                      headers: [
                        'Plate Number',
                        'Trailer ID',
                        'Vehicle Class',
                        'Capacity (kg)',
                        'Driver Name',
                        'Driver Phone',
                        'Carrier',
                        'Home Hub',
                        'Current Hub',
                        'Availability',
                      ],
                      rows: filteredVehicles.map((v) => [
                        v.plateNumber,
                        v.trailerNumber || '-',
                        v.vehicleType,
                        v.capacityKg,
                        v.driverName,
                        v.driverPhone,
                        v.carrierName,
                        v.homeHub,
                        v.currentHub,
                        v.availability,
                      ]),
                    }
                  : undefined
                : canExportLoadBoard
                ? {
                    fileNameBase: 'sahan-xamuul-load-board',
                    pdfTitle: 'Published Carrier Load Board',
                    companyName: settings.companyName,
                    headers: [
                      'Request Code',
                      'Shipper',
                      'Origin',
                      'Destination',
                      'Cargo Title',
                      'Weight (kg)',
                      'Vehicle Class',
                      'Target Rate (USD)',
                      'Pickup Date',
                      'Status',
                      'Bids',
                    ],
                    rows: filteredBoardLoads.map((lr) => [
                      lr.requestCode,
                      lr.customerName,
                      lr.originCity,
                      lr.destinationCity,
                      lr.cargoTitle,
                      lr.weightKg,
                      lr.requiredVehicleType,
                      lr.offeredRateUsd,
                      lr.pickupDate,
                      lr.status,
                      lr.applications.length,
                    ]),
                  }
                : undefined
            }
            importConfig={
              activeTab === 'registry'
                ? canAddVehicle || hasPermission(permissions, 'fleet', 'registry', 'import')
                  ? {
                      entityLabel: tr('Trucks & Trailers Registry'),
                      templateFileName: 'sahan-fleet-vehicles-template.csv',
                      templateHeaders: [
                        'plateNumber',
                        'trailerNumber',
                        'vehicleType',
                        'capacityKg',
                        'driverName',
                        'driverPhone',
                        'carrierName',
                        'homeHub',
                        'availability',
                      ],
                      templateSampleRows: [
                        [
                          'SL-9410-C',
                          'TRL-308',
                          'Xamuul Weyn 20T',
                          20000,
                          'Maxamed Cabdi Nuur',
                          '+252 63 412 8890',
                          'Sahan Express Fleet',
                          'Muqdisho',
                          'Available',
                        ],
                      ],
                      onImportRows: async (records) => {
                        const res = await apiRequest<{ imported: number; skipped: number }>(
                          '/api/bulk-import/vehicles',
                          { method: 'POST', body: JSON.stringify({ rows: records }) }
                        );
                        onDataChanged();
                        return res;
                      },
                    }
                  : undefined
                : hasPermission(permissions, 'fleet', 'load_board', 'import') ||
                  hasPermission(permissions, 'customers', 'submissions', 'write')
                ? {
                    entityLabel: tr('Published Load Board'),
                    templateFileName: 'sahan-load-board-template.csv',
                    templateHeaders: [
                      'customerName',
                      'originCity',
                      'destinationCity',
                      'cargoTitle',
                      'weightKg',
                      'packageCount',
                      'requiredVehicleType',
                      'priority',
                      'offeredRateUsd',
                      'pickupDate',
                    ],
                    templateSampleRows: [
                      [
                        'Geeddi Trading Co.',
                        'Boosaaso',
                        'Garoowe',
                        'Construction Steel & Cement',
                        22000,
                        400,
                        'Xamuul Weyn 20T',
                        'Standard',
                        1850,
                        new Date(Date.now() + 86400 * 1000).toISOString().slice(0, 10),
                      ],
                    ],
                    onImportRows: async (records) => {
                      const res = await apiRequest<{ imported: number; skipped: number }>(
                        '/api/bulk-import/load_requests',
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

          {driverAccess.isDriverScoped && !driverAccess.canSeeNewOpenLoads && (
            <div
              role="status"
              className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/75 dark:bg-amber-950/30 px-4 py-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-3"
            >
              <Truck className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold">
                  {driverAccess.blockedReason === 'no_vehicle'
                    ? tr('No vehicle linked to your driver account')
                    : driverAccess.blockedReason === 'maintenance'
                    ? tr('Your vehicle is currently in maintenance')
                    : tr('Your vehicle is currently out on an active trip')}
                </p>
                <p className="text-amber-800/90 dark:text-amber-200/80 leading-relaxed">
                  {driverAccess.blockedReason === 'no_vehicle'
                    ? tr('New open loads are hidden until an Admin or Operations Director assigns your vehicle.')
                    : tr(
                        'New open loads are only visible when your vehicle ({0}) is Available. Once your current trip is completed, open loads will appear automatically.',
                        driverAccess.ownVehicles.map((v) => v.plateNumber).join(', ')
                      )}
                </p>
              </div>
            </div>
          )}

          {filteredBoardLoads.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              {driverAccess.isDriverScoped && !driverAccess.canSeeNewOpenLoads
                ? tr('No active assigned loads right now. Open loads are hidden while your vehicle is unavailable.')
                : tr('No matching loads on the carrier board.')}
            </div>
          ) : (
            filteredBoardLoads.map((lr) => {
              const existingApp = getExistingUserApplication(lr);
              const loadVehicleChoices = getEligibleVehiclesForLoad(lr);
              return (
                <div
                  key={lr.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setViewingLoad(lr)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      setViewingLoad(lr);
                    }
                  }}
                  aria-label={tr('View full load details')}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 cursor-pointer transition-colors hover:border-[#0F4C81]/50 dark:hover:border-sky-500/50 hover:bg-slate-50/40 dark:hover:bg-slate-900/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C81]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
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

                    <div className="flex flex-col items-end gap-1.5">
                      <div className="text-end">
                        <p className="text-xs text-slate-500 dark:text-slate-400">{tr('Target Rate')}</p>
                        <p dir="ltr" className="font-mono text-lg font-semibold tabular-nums">
                          {formatMoney(lr.offeredRateUsd, currency)}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setViewingLoad(lr);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#0F4C81]/40 hover:text-[#0F4C81] dark:hover:text-sky-400 cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>{tr('View')}</span>
                        </button>
                        {lr.linkedShipmentId && lr.linkedTrackingCode && onJumpToShipment && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onJumpToShipment(lr.linkedShipmentId!);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F4C81] dark:text-sky-400 hover:underline cursor-pointer"
                          >
                            <span>{tr('Open Shipment')}</span>
                            <span dir="ltr">{lr.linkedTrackingCode}</span>
                            <span className="inline-block rtl:rotate-180">→</span>
                          </button>
                        )}
                      </div>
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
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleAcceptBid(lr.id, app.id);
                                  }}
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
                      {existingApp ? (
                        <>
                          <p className="text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5 font-medium">
                            <Check className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              {tr(
                                'Application already submitted ({0} · {1}). Only one request per load is allowed.',
                                existingApp.vehiclePlate,
                                formatMoney(existingApp.proposedRateUsd, currency)
                              )}
                            </span>
                          </p>
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            {tVal(existingApp.status)}
                          </span>
                        </>
                      ) : (
                        <>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {loadVehicleChoices.length > 0
                              ? driverAccess.canBidAnyVehicle
                                ? tr(
                                    '{0} idle vehicle(s) eligible to bid on this corridor.',
                                    loadVehicleChoices.length
                                  )
                                : tr(
                                    'Your vehicle ({0}) is ready to apply on this load.',
                                    loadVehicleChoices[0].plateNumber
                                  )
                              : eligibleVehicles.length > 0
                              ? tr('All eligible vehicles have already applied for this load.')
                              : driverAccess.canBidAnyVehicle
                              ? tr('No idle vehicles currently available for bidding.')
                              : tr('Your assigned vehicle is not currently available to bid.')}
                          </p>
                          <button
                            type="button"
                            disabled={busy || loadVehicleChoices.length === 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              setBiddingLoad(lr);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F4C81] text-[#0F4C81] dark:text-sky-400 dark:border-sky-500 px-3.5 py-1.5 text-xs font-semibold hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/20 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <Truck className="h-3.5 w-3.5" />
                            <span>{tr('Submit Vehicle Bid')}</span>
                          </button>
                        </>
                      )}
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
                  <th className="px-4 py-3 font-semibold text-end">{tr('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredVehicles.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setViewingVehicle(v)}
                        className="text-start group cursor-pointer"
                      >
                        <p dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100 group-hover:text-[#0F4C81] dark:group-hover:text-sky-400 transition-colors">
                          {v.plateNumber}
                        </p>
                        <p dir="ltr" className="font-mono text-[11px] text-slate-500">
                          {v.trailerNumber || v.gpsDeviceId}
                        </p>
                      </button>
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
                    <td className="px-4 py-3 text-end whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setViewingVehicle(v)}
                          title={tr('View vehicle dossier')}
                          aria-label={tr('View vehicle {0}', v.plateNumber)}
                          className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 transition-all cursor-pointer shadow-2xs"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {canUpdateVehicle && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openEditVehicle(v)}
                              title={tr('Edit vehicle')}
                              aria-label={tr('Edit {0}', v.plateNumber)}
                              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 transition-all cursor-pointer shadow-2xs disabled:opacity-50"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setDeletingVehicle(v)}
                              title={tr('Delete vehicle')}
                              aria-label={tr('Delete {0}', v.plateNumber)}
                              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:border-rose-300 dark:hover:border-rose-800 transition-all cursor-pointer shadow-2xs disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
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
          const choices = getEligibleVehiclesForLoad(biddingLoad);
          const existingApp = getExistingUserApplication(biddingLoad);
          const lockedSingleOwnVehicle = !driverAccess.canBidAnyVehicle && choices.length === 1;
          return (
            <form onSubmit={(e) => void handleApplyBid(e, biddingLoad)} className="space-y-4">
              {existingApp && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/75 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                  {tr(
                    'You have already applied to this load with {0}. Only one application per load is allowed.',
                    existingApp.vehiclePlate
                  )}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {driverAccess.canBidAnyVehicle
                    ? tr('Select Idle Vehicle ({0} Available)', choices.length)
                    : tr('Your Assigned Vehicle')}
                </label>
                {lockedSingleOwnVehicle ? (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 flex items-center justify-between gap-2 text-sm">
                    <div className="flex items-center gap-2 min-w-0">
                      <Truck className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                      <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {choices[0].plateNumber}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                        {tVal(choices[0].vehicleType)} ({choices[0].currentHub})
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                      {tVal(choices[0].availability)}
                    </span>
                  </div>
                ) : (
                  <select
                    value={bidForm.vehicleId}
                    disabled={Boolean(existingApp) || choices.length === 0}
                    onChange={(e) => updateBidForm(biddingLoad, { vehicleId: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm disabled:opacity-60"
                  >
                    {choices.length === 0 ? (
                      <option value="">
                        {driverAccess.canBidAnyVehicle
                          ? tr('No Available Vehicles')
                          : tr('Your Vehicle Is Not Available')}
                      </option>
                    ) : (
                      choices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.plateNumber} · {tVal(v.vehicleType)} ({v.currentHub})
                        </option>
                      ))
                    )}
                  </select>
                )}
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
                  disabled={busy || Boolean(existingApp) || choices.length === 0}
                  className="rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {busy
                    ? tr('Submitting...')
                    : existingApp
                    ? tr('Already Applied')
                    : tr('Submit Carrier Bid')}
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

      {/* POPUP MODAL 3: COMPLETE LOAD DOSSIER VIEW */}
      <FormModal
        open={Boolean(liveViewingLoad)}
        onClose={() => setViewingLoad(null)}
        title={liveViewingLoad ? tr('Load Details — {0}', liveViewingLoad.requestCode) : ''}
        subtitle={
          liveViewingLoad
            ? `${liveViewingLoad.originCity} → ${liveViewingLoad.destinationCity} · ${liveViewingLoad.cargoTitle}`
            : undefined
        }
        icon={<PackageCheck className="h-4 w-4" />}
        size="xl"
        bodyClassName="overflow-y-auto p-0"
      >
        {liveViewingLoad && (() => {
          const r = liveViewingLoad;
          return (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs">
              {/* 1. Executive Telemetry Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 bg-slate-50/50 dark:bg-slate-950/35">
                <div className="px-5 py-3.5 border-e border-b sm:border-b-0 border-slate-200/80 dark:border-slate-800/80">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Target Rate')}</p>
                  <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#0F4C81] dark:text-sky-400 inline-block">
                    {formatMoney(r.offeredRateUsd, currency)}
                  </p>
                </div>
                <div className="px-5 py-3.5 border-b sm:border-b-0 sm:border-e border-slate-200/80 dark:border-slate-800/80">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Cargo Weight')}</p>
                  <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 inline-block">
                    {(r.weightKg / 1000).toFixed(1)}T
                  </p>
                </div>
                <div className="px-5 py-3.5 border-e border-slate-200/80 dark:border-slate-800/80">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Packages')}</p>
                  <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 inline-block">
                    {r.packageCount.toLocaleString(locale)}
                  </p>
                </div>
                <div className="px-5 py-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Carrier Bids')}</p>
                  <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 inline-block">
                    {r.applications.length}
                  </p>
                </div>
              </div>

              {/* 2. Corridor Route, Equipment & Audit Lifecycle */}
              <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {tr('01. Route & Equipment Specification')}
                  </h4>
                  <dl className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <MapPin className="h-3.5 w-3.5" />
                        <span>{tr('Corridor')}</span>
                      </dt>
                      <dd className="font-semibold text-slate-900 dark:text-slate-100 text-end">
                        {r.originCity} <span className="inline-block rtl:rotate-180">→</span> {r.destinationCity}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <User className="h-3.5 w-3.5" />
                        <span>{tr('Customer / Shipper')}</span>
                      </dt>
                      <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                        {r.customerName}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <Truck className="h-3.5 w-3.5" />
                        <span>{tr('Vehicle Class')}</span>
                      </dt>
                      <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                        {tVal(r.requiredVehicleType)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>{tr('Priority')}</span>
                      </dt>
                      <dd className="font-semibold text-slate-900 dark:text-slate-100 text-end">
                        {tVal(r.priority)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <Scale className="h-3.5 w-3.5" />
                        <span>{tr('Exact Mass')}</span>
                      </dt>
                      <dd dir="ltr" className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-end">
                        {r.weightKg.toLocaleString(locale)} kg
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <Clock className="h-3.5 w-3.5" />
                        <span>{tr('Pickup Date')}</span>
                      </dt>
                      <dd dir="ltr" className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-end">
                        {r.pickupDate}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="space-y-3">
                  <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {tr('02. Submission & Review Audit')}
                  </h4>
                  <dl className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Status')}</dt>
                      <dd
                        className={`font-semibold text-end ${
                          r.status === 'Published'
                            ? 'text-[#0F4C81] dark:text-sky-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {tVal(r.status)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Submitted By')}</dt>
                      <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                        {r.createdBy}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Created At')}</dt>
                      <dd dir="ltr" className="font-mono tabular-nums text-slate-700 dark:text-slate-300 text-end">
                        {new Date(r.createdAt).toLocaleString(locale)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Updated At')}</dt>
                      <dd dir="ltr" className="font-mono tabular-nums text-slate-700 dark:text-slate-300 text-end">
                        {new Date(r.updatedAt).toLocaleString(locale)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Reviewed By')}</dt>
                      <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                        {r.reviewedBy || tr('Awaiting dispatcher')}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Linked Shipment')}</dt>
                      <dd className="font-mono tabular-nums text-end">
                        {r.linkedTrackingCode ? (
                          <span dir="ltr" className="font-semibold text-[#0F4C81] dark:text-sky-400 inline-block">
                            {r.linkedTrackingCode}
                          </span>
                        ) : (
                          <span className="text-slate-400">{tr('Not dispatched yet')}</span>
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              {/* 3. Cargo Handling & Review Notes */}
              <div className="p-5 sm:p-6 space-y-3">
                <div>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {tr('Cargo Handling Notes')}
                  </p>
                  <p className="mt-1 text-slate-700 dark:text-slate-300 leading-relaxed">
                    {r.cargoDescription || tr('No cargo handling notes provided.')}
                  </p>
                </div>
                {r.reviewNote && (
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      {tr('Dispatcher Review Note')}
                    </p>
                    <p className="mt-1 text-slate-700 dark:text-slate-300 leading-relaxed">
                      {r.reviewNote}
                    </p>
                  </div>
                )}
              </div>

              {/* 4. Carrier Applications & Bids */}
              <div className="p-5 sm:p-6 space-y-3">
                <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Carrier Applications & Bids ({0})', r.applications.length)}
                </h4>
                {r.applications.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {tr('No carrier vehicle applications have been submitted for this load yet.')}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 border-t border-slate-200/70 dark:border-slate-800/70">
                    {r.applications.map((app) => (
                      <div key={app.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            <span dir="ltr" className="font-mono font-semibold inline-block">{app.vehiclePlate}</span>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span>{app.driverName}</span>
                            {app.driverPhone && (
                              <>
                                <span className="mx-1.5 text-slate-400">·</span>
                                <span dir="ltr" className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {app.driverPhone}
                                </span>
                              </>
                            )}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {app.carrierName} · {tVal(app.vehicleType)} · {tr('{0}h est.', app.estimatedHours)}
                            <span className="mx-1.5">·</span>
                            <span>{tr('Submitted by {0}', app.submittedBy)}</span>
                            <span className="mx-1.5">·</span>
                            <span dir="ltr" className="font-mono tabular-nums">
                              {new Date(app.createdAt).toLocaleString(locale)}
                            </span>
                          </p>
                          {app.note && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 pt-0.5">{app.note}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-end">
                            <p dir="ltr" className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 inline-block">
                              {formatMoney(app.proposedRateUsd, currency)}
                            </p>
                            <p
                              className={`text-[11px] font-semibold ${
                                app.status === 'Accepted'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : app.status === 'Declined'
                                  ? 'text-slate-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {tVal(app.status)}
                            </p>
                          </div>
                          {r.status === 'Published' && app.status === 'Pending' && canAcceptBid && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAcceptBid(r.id, app.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0F4C81] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>{tr('Accept & Dispatch')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 5. Footer Actions */}
              <div className="px-5 sm:px-6 py-3.5 bg-slate-50/60 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {r.status === 'Published' && canApply && (() => {
                    const existingApp = getExistingUserApplication(r);
                    const loadChoices = getEligibleVehiclesForLoad(r);
                    if (existingApp) {
                      return (
                        <span className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          <Check className="h-3.5 w-3.5" />
                          <span>
                            {tr('Already Applied ({0})', existingApp.vehiclePlate)}
                          </span>
                        </span>
                      );
                    }
                    return (
                      <button
                        type="button"
                        disabled={busy || loadChoices.length === 0}
                        onClick={() => {
                          setViewingLoad(null);
                          setBiddingLoad(r);
                        }}
                        className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] hover:bg-[#0C3D68] px-3.5 text-xs font-semibold text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        <Truck className="h-3.5 w-3.5" />
                        <span>{tr('Submit Vehicle Bid')}</span>
                      </button>
                    );
                  })()}
                  {r.linkedShipmentId && onJumpToShipment && (
                    <button
                      type="button"
                      onClick={() => {
                        const sid = r.linkedShipmentId!;
                        setViewingLoad(null);
                        onJumpToShipment(sid);
                      }}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
                      <span>{tr('Open Live Shipment')}</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setViewingLoad(null)}
                  className="h-9 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {tr('Close')}
                </button>
              </div>
            </div>
          );
        })()}
      </FormModal>

      {/* POPUP MODAL 4: VIEW VEHICLE DOSSIER */}
      <FormModal
        open={Boolean(liveViewingVehicle)}
        onClose={() => setViewingVehicle(null)}
        title={liveViewingVehicle ? tr('Vehicle Dossier — {0}', liveViewingVehicle.plateNumber) : ''}
        subtitle={
          liveViewingVehicle
            ? `${tVal(liveViewingVehicle.vehicleType)} · ${liveViewingVehicle.carrierName}`
            : undefined
        }
        icon={<Truck className="h-4 w-4" />}
        size="xl"
        bodyClassName="overflow-y-auto p-0"
      >
        {liveViewingVehicle && (() => {
          const v = liveViewingVehicle;
          return (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs">
              {/* 1. Executive Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 bg-slate-50/50 dark:bg-slate-950/35">
                <div className="px-5 py-3.5 border-e border-b sm:border-b-0 border-slate-200/80 dark:border-slate-800/80">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Availability')}</p>
                  <p className={`mt-1 text-sm font-semibold ${AVAIL_COLOR[v.availability]}`}>
                    {tVal(v.availability)}
                  </p>
                </div>
                <div className="px-5 py-3.5 border-b sm:border-b-0 sm:border-e border-slate-200/80 dark:border-slate-800/80">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Max Capacity')}</p>
                  <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 inline-block">
                    {(v.capacityKg / 1000).toFixed(1)}T
                  </p>
                </div>
                <div className="px-5 py-3.5 border-e border-slate-200/80 dark:border-slate-800/80">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Home Hub')}</p>
                  <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {v.homeHub}
                  </p>
                </div>
                <div className="px-5 py-3.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Current Hub')}</p>
                  <p className="mt-1 font-semibold text-[#0F4C81] dark:text-sky-400 truncate">
                    {v.currentHub}
                  </p>
                </div>
              </div>

              {/* 2. Fleet Unit & Driver Details */}
              <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {tr('01. Fleet Unit & Telemetry')}
                  </h4>
                  <dl className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Plate Number')}</dt>
                      <dd dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100 text-end">
                        {v.plateNumber}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Trailer ID')}</dt>
                      <dd dir="ltr" className="font-mono text-slate-900 dark:text-slate-100 text-end">
                        {v.trailerNumber || tr('None assigned')}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <Truck className="h-3.5 w-3.5" />
                        <span>{tr('Vehicle Class')}</span>
                      </dt>
                      <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                        {tVal(v.vehicleType)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <Scale className="h-3.5 w-3.5" />
                        <span>{tr('Capacity (kg)')}</span>
                      </dt>
                      <dd dir="ltr" className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-end">
                        {v.capacityKg.toLocaleString(locale)} kg
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <Radio className="h-3.5 w-3.5" />
                        <span>{tr('GPS Device ID')}</span>
                      </dt>
                      <dd dir="ltr" className="font-mono text-slate-900 dark:text-slate-100 text-end">
                        {v.gpsDeviceId}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="space-y-3">
                  <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {tr('02. Driver & Operations')}
                  </h4>
                  <dl className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <User className="h-3.5 w-3.5" />
                        <span>{tr('Assigned Driver')}</span>
                      </dt>
                      <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                        {v.driverName}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Driver Phone')}</dt>
                      <dd dir="ltr" className="font-mono text-slate-900 dark:text-slate-100 text-end">
                        {v.driverPhone}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Carrier Company')}</dt>
                      <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                        {v.carrierName}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                        <Wrench className="h-3.5 w-3.5" />
                        <span>{tr('Last Service Date')}</span>
                      </dt>
                      <dd dir="ltr" className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-end">
                        {v.lastServiceDate}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Created At')}</dt>
                      <dd dir="ltr" className="font-mono tabular-nums text-slate-700 dark:text-slate-300 text-end">
                        {new Date(v.createdAt).toLocaleString(locale)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Active Shipment')}</dt>
                      <dd className="text-end">
                        {v.activeShipmentId ? (
                          onJumpToShipment ? (
                            <button
                              type="button"
                              onClick={() => {
                                const sid = v.activeShipmentId!;
                                setViewingVehicle(null);
                                onJumpToShipment(sid);
                              }}
                              className="inline-flex items-center gap-1 font-mono font-semibold text-[#0F4C81] dark:text-sky-400 hover:underline cursor-pointer"
                            >
                              <span dir="ltr">{v.activeShipmentId}</span>
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          ) : (
                            <span dir="ltr" className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                              {v.activeShipmentId}
                            </span>
                          )
                        ) : (
                          <span className="text-slate-400">{tr('None assigned')}</span>
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              {/* 3. Footer Actions */}
              <div className="px-5 sm:px-6 py-3.5 bg-slate-50/60 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {canUpdateVehicle && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setViewingVehicle(null);
                          openEditVehicle(v);
                        }}
                        className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] hover:bg-[#0C3D68] px-3.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>{tr('Edit Vehicle')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setViewingVehicle(null);
                          setDeletingVehicle(v);
                        }}
                        className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{tr('Delete Vehicle')}</span>
                      </button>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setViewingVehicle(null)}
                  className="h-9 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {tr('Close')}
                </button>
              </div>
            </div>
          );
        })()}
      </FormModal>

      {/* POPUP MODAL 5: EDIT VEHICLE */}
      <FormModal
        open={Boolean(editingVehicle)}
        onClose={() => setEditingVehicle(null)}
        title={editingVehicle ? tr('Edit Vehicle — {0}', editingVehicle.plateNumber) : tr('Edit Vehicle')}
        subtitle={tr('Update truck registration, assigned driver, operating hub, or telemetry details.')}
        icon={<Pencil className="h-4 w-4" />}
        size="lg"
      >
        <form onSubmit={handleSaveEditVehicle} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Plate Number')}
              </label>
              <input
                type="text"
                required
                dir="ltr"
                value={editPlateNumber}
                onChange={(e) => setEditPlateNumber(e.target.value)}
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
                value={editTrailerNumber}
                onChange={(e) => setEditTrailerNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Vehicle Class')}
              </label>
              <select
                value={editVehicleType}
                onChange={(e) => {
                  const nextType = e.target.value as VehicleType;
                  setEditVehicleType(nextType);
                  setEditCapacityKg(String(VEHICLE_DEFAULT_CAPACITY[nextType]));
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {VEHICLE_TYPES.map((vt) => (
                  <option key={vt} value={vt}>
                    {tVal(vt)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Capacity (kg)')}
              </label>
              <input
                type="number"
                min={500}
                step={500}
                required
                dir="ltr"
                value={editCapacityKg}
                onChange={(e) => setEditCapacityKg(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Availability')}
              </label>
              <select
                value={editAvailability}
                onChange={(e) => setEditAvailability(e.target.value as VehicleAvailability)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="Available">{tr('Available')}</option>
                <option value="On-Trip">{tr('On-Trip')}</option>
                <option value="Maintenance">{tr('Maintenance')}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Assigned Driver Full Name')}
              </label>
              <input
                type="text"
                required
                value={editDriverName}
                onChange={(e) => setEditDriverName(e.target.value)}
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
                value={editDriverPhone}
                onChange={(e) => setEditDriverPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Carrier Company')}
              </label>
              <input
                type="text"
                required
                value={editCarrierName}
                onChange={(e) => setEditCarrierName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Home Hub')}
              </label>
              <select
                value={editHomeHub}
                onChange={(e) => setEditHomeHub(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {operatingHubs.map((h) => (
                  <option key={h.id} value={h.name}>
                    {h.name} ({h.region})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Current Hub')}
              </label>
              <select
                value={editCurrentHub}
                onChange={(e) => setEditCurrentHub(e.target.value)}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('GPS Device ID')}
              </label>
              <input
                type="text"
                dir="ltr"
                value={editGpsDeviceId}
                onChange={(e) => setEditGpsDeviceId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Last Service Date')}
              </label>
              <input
                type="date"
                dir="ltr"
                value={editLastServiceDate}
                onChange={(e) => setEditLastServiceDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setEditingVehicle(null)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              {busy ? tr('Saving...') : tr('Save Vehicle Changes')}
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 6: DELETE VEHICLE CONFIRMATION */}
      <FormModal
        open={Boolean(deletingVehicle)}
        onClose={() => setDeletingVehicle(null)}
        title={tr('Delete Vehicle')}
        subtitle={
          deletingVehicle
            ? `${deletingVehicle.plateNumber} · ${deletingVehicle.driverName}`
            : undefined
        }
        icon={<Trash2 className="h-4 w-4 text-rose-600 dark:text-rose-400" />}
        size="sm"
      >
        {deletingVehicle && (
          <div className="space-y-4">
            <div className="rounded-xl border border-rose-200/90 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
              {tr(
                'Are you sure you want to remove vehicle "{0}" ({1}) from the Trucks & Trailers Registry? Past shipment logs remain archived.',
                deletingVehicle.plateNumber,
                deletingVehicle.driverName
              )}
            </div>
            {(deletingVehicle.availability === 'On-Trip' || Boolean(deletingVehicle.activeShipmentId)) && (
              <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                {tr('This vehicle is currently On-Trip and cannot be deleted until its active shipment is delivered.')}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingVehicle(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {tr('Cancel')}
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  deletingVehicle.availability === 'On-Trip' ||
                  Boolean(deletingVehicle.activeShipmentId)
                }
                onClick={() => void handleDeleteVehicle()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{busy ? tr('Deleting...') : tr('Delete Vehicle')}</span>
              </button>
            </div>
          </div>
        )}
      </FormModal>
    </div>
  );
};
