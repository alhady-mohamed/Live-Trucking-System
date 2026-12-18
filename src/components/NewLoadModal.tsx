import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type {
  CustomerCompany,
  FleetVehicle,
  LoadPriority,
  Shipment,
  SomaliHub,
  VehicleType,
} from '../types/logistics.ts';
import { apiRequest } from '../lib/api.ts';
import { resolveOperatingHubs, VEHICLE_TYPES } from '../lib/somaliaCorridors.ts';
import { useTranslation } from '../context/LocaleContext.tsx';

interface NewLoadModalProps {
  open: boolean;
  onClose: () => void;
  vehicles: FleetVehicle[];
  customers: CustomerCompany[];
  hubs?: SomaliHub[];
  onCreated: (shipment: Shipment) => void;
}

export const NewLoadModal: React.FC<NewLoadModalProps> = ({
  open,
  onClose,
  vehicles,
  customers,
  hubs,
  onCreated,
}) => {
  const { tr, tVal } = useTranslation();
  const operatingHubs = useMemo(() => resolveOperatingHubs(hubs, true), [hubs]);
  const [originCity, setOriginCity] = useState(operatingHubs[1]?.name || operatingHubs[0]?.name || 'Berbera');
  const [destinationCity, setDestinationCity] = useState(operatingHubs[0]?.name || 'Hargeysa');
  const [customerId, setCustomerId] = useState(customers[0]?.id || '');
  const [cargoTitle, setCargoTitle] = useState('');
  const [cargoWeightKg, setCargoWeightKg] = useState('14500');
  const [packageCount, setPackageCount] = useState('180');
  const [priority, setPriority] = useState<LoadPriority>('Standard');
  const [vehicleType, setVehicleType] = useState<VehicleType>('Xamuul Weyn 20T');
  const [vehicleId, setVehicleId] = useState('');
  const [rateUsd, setRateUsd] = useState('1650');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const availableVehicles = vehicles.filter((v) => v.availability === 'Available');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (originCity === destinationCity) {
      setError(tr('Origin and destination hubs must be different.'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const cust = customers.find((c) => c.id === customerId);
      const { shipment } = await apiRequest<{ shipment: Shipment }>('/api/shipments', {
        method: 'POST',
        body: JSON.stringify({
          originCity,
          destinationCity,
          customerId: cust?.id,
          customerName: cust?.companyName || 'Direct Corridor Shipper',
          cargoTitle,
          cargoWeightKg: Number(cargoWeightKg),
          packageCount: Number(packageCount),
          priority,
          vehicleType,
          vehicleId: vehicleId || undefined,
          rateUsd: Number(rateUsd),
        }),
      });
      onCreated(shipment);
      setCargoTitle('');
      setVehicleId('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Unable to dispatch load.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
      <div className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {tr('Dispatch New Corridor Load')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {tr('Generates an automatic SOM-2026-XXXX tracking code and corridor polyline.')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Close modal')}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Origin Hub')}
              </label>
              <select
                value={originCity}
                onChange={(e) => setOriginCity(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-[#0F4C81] focus:outline-none"
              >
                {operatingHubs.map((h) => (
                  <option key={h.id} value={h.name}>
                    {h.name} ({h.code}) · {h.region}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Destination Hub')}
              </label>
              <select
                value={destinationCity}
                onChange={(e) => setDestinationCity(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-[#0F4C81] focus:outline-none"
              >
                {operatingHubs.map((h) => (
                  <option key={h.id} value={h.name}>
                    {h.name} ({h.code}) · {h.region}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr('Cargo Title & Manifest Summary')}
            </label>
            <input
              type="text"
              required
              value={cargoTitle}
              onChange={(e) => setCargoTitle(e.target.value)}
              placeholder={tr('e.g. 20T Imported Flour & Humanitarian Supplies')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-[#0F4C81] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Customer / Shipper')}
              </label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-[#0F4C81] focus:outline-none"
              >
                <option value="">{tr('Direct Corridor Shipper')}</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.companyName} ({c.city})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Assign Idle Truck (Optional)')}
              </label>
              <select
                value={vehicleId}
                onChange={(e) => setVehicleId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-[#0F4C81] focus:outline-none"
              >
                <option value="">{tr('Leave Pending (Assign Later)')}</option>
                {availableVehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plateNumber} — {tVal(v.vehicleType)} ({v.driverName})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Weight (kg)')}
              </label>
              <input
                type="number"
                min={100}
                required
                value={cargoWeightKg}
                onChange={(e) => setCargoWeightKg(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm focus:border-[#0F4C81] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Packages')}
              </label>
              <input
                type="number"
                min={1}
                required
                value={packageCount}
                onChange={(e) => setPackageCount(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm focus:border-[#0F4C81] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Rate (USD)')}
              </label>
              <input
                type="number"
                min={100}
                required
                value={rateUsd}
                onChange={(e) => setRateUsd(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm focus:border-[#0F4C81] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Priority')}
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as LoadPriority)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm focus:border-[#0F4C81] focus:outline-none"
              >
                <option value="Standard">{tVal('Standard')}</option>
                <option value="Priority">{tVal('Priority')}</option>
                <option value="Cold Chain">{tVal('Cold Chain')}</option>
              </select>
            </div>
          </div>

          {!vehicleId && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Required Vehicle Type')}
              </label>
              <select
                value={vehicleType}
                onChange={(e) => setVehicleType(e.target.value as VehicleType)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-[#0F4C81] focus:outline-none"
              >
                {VEHICLE_TYPES.map((vt) => (
                  <option key={vt} value={vt}>
                    {tVal(vt)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {error && (
            <p className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-[#0F4C81] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-60 cursor-pointer"
            >
              {busy ? tr('Dispatching...') : tr('Create & Dispatch Load')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
