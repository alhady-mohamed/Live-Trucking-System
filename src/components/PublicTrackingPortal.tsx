import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  MapPin,
  Search,
  WifiOff,
} from 'lucide-react';
import type { ShipmentStatus, VehicleType } from '../types/logistics.ts';
import { cacheOfflineSnapshot, getOfflineSnapshot } from '../lib/offlineQueue.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { BrandLogo } from './BrandLogo.tsx';
import { LiveTelemetryMap } from './LiveTelemetryMap.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { useTranslation } from '../context/LocaleContext.tsx';

interface PublicTrackingData {
  trackingCode: string;
  status: ShipmentStatus;
  priority: string;
  cargoTitle: string;
  packageCount: number;
  cargoWeightKg: number;
  originCity: string;
  destinationCity: string;
  originCoords: { lat: number; lng: number };
  destinationCoords: { lat: number; lng: number };
  currentCoords: { lat: number; lng: number };
  heading: number;
  speedKmh: number;
  progressPct: number;
  distanceKm: number;
  etaHours: number;
  etaIso: string;
  delayReason: string | null;
  vehicleType: VehicleType;
  carrierName: string;
  epodVerified: boolean;
  epodSubmittedAt: string | null;
  milestones: Array<{
    id: string;
    status: ShipmentStatus;
    location: string;
    note: string;
    timestamp: string;
  }>;
  updatedAt: string;
  companyName: string;
  hotlinePhone: string;
}

interface PublicTrackingPortalProps {
  initialCode: string;
  onExit: () => void;
}

export const PublicTrackingPortal: React.FC<PublicTrackingPortalProps> = ({
  initialCode,
  onExit,
}) => {
  const { tr, tStatus, tVal } = useTranslation();
  const isOnline = useOnlineStatus();
  const [query, setQuery] = useState(initialCode || 'SOM-2026-4810');
  const [data, setData] = useState<PublicTrackingData | null>(null);
  const [showingCached, setShowingCached] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchTracking = async (code: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setError(null);
    setShowingCached(false);
    try {
      const res = await fetch(`/api/tracking/${encodeURIComponent(clean)}`);
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || tr('Shipment not found.'));
      }
      const payload = (await res.json()) as PublicTrackingData;
      setData(payload);
      void cacheOfflineSnapshot(`tracking:${clean}`, payload);
    } catch (err) {
      const cached = await getOfflineSnapshot<PublicTrackingData>(`tracking:${clean}`);
      if (cached) {
        setData(cached);
        setShowingCached(true);
      } else {
        setData(null);
        setError(
          !navigator.onLine
            ? tr('Unable to locate tracking record while offline.')
            : err instanceof Error
            ? err.message
            : tr('Unable to locate tracking record.')
        );
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchTracking(initialCode || 'SOM-2026-4810');
  }, [initialCode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchTracking(query);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="border-b border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] px-4 sm:px-6 py-3 sm:py-0">
        <div className="mx-auto max-w-6xl sm:h-16 md:h-[68px] flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="md:hidden shrink-0">
            <BrandLogo variant="horizontal" size="md" subtitle={tr('Horn of Africa Freight')} />
          </div>
          <div className="hidden md:flex items-center shrink-0">
            <BrandLogo variant="vertical" size="sm" subtitle={tr('Horn of Africa Freight')} />
          </div>

          <div className="sm:order-3 flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={onExit}
              className="h-9 inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[#0F4C81] dark:hover:text-sky-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" />
              <span>{tr('Back to Portal')}</span>
            </button>
          </div>

          <form
            onSubmit={handleSubmit}
            className="w-full sm:w-auto sm:flex-1 sm:max-w-md sm:order-2 flex items-center gap-2"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                dir="ltr"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="SOM-2026-4810"
                className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 ps-8.5 pe-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none transition-colors"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="h-9 rounded-lg bg-[#0F4C81] px-4 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {loading ? tr('Searching...') : tr('Track')}
            </button>
          </form>
        </div>
      </header>

      <main className="mx-auto max-w-6xl p-6 space-y-6">
        {(showingCached || (!isOnline && data)) && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 flex items-center gap-2.5 text-xs font-medium text-amber-900 dark:text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>{tr('Offline Mode — Showing last saved shipment telemetry.')}</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-5 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {data && (
          <>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {data.trackingCode}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{tVal(data.priority)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{tVal(data.vehicleType)}</span>
                  </div>
                  <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
                    {data.originCity} <span className="inline-block rtl:rotate-180">→</span> {data.destinationCity}
                  </h1>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    {data.cargoTitle} ({(data.cargoWeightKg / 1000).toFixed(1)}T · {tr('{0} pkgs', data.packageCount)})
                  </p>
                </div>

                <div className="text-end">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{tr('Current Status')}</p>
                  <p className="mt-0.5 font-display text-lg font-bold text-[#0F4C81] dark:text-sky-400">
                    {tStatus(data.status)}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {data.status === 'Delivered'
                      ? tr('Arrived at Destination')
                      : tr('ETA ~{0}h', data.etaHours)}
                  </p>
                </div>
              </div>

              <div className="mt-5">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {tr('Corridor Completion')}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {data.progressPct}% ({data.distanceKm} km)
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#0F4C81] transition-all"
                    style={{ width: `${data.progressPct}%` }}
                  />
                </div>
              </div>

              {data.delayReason && (
                <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">{tr('Corridor Delay Advisory')}</p>
                    <p className="mt-0.5">{data.delayReason}</p>
                  </div>
                </div>
              )}

              <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex items-center gap-2">
                  <CheckCircle2
                    className={`h-4 w-4 ${
                      data.epodVerified ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                    }`}
                  />
                  <span>
                    {tr('ePOD Verification:')}{' '}
                    <strong className="text-slate-900 dark:text-slate-100">
                      {data.epodVerified
                        ? tr('Verified Digital Signature on File')
                        : tr('Pending Delivery')}
                    </strong>
                  </span>
                </div>
                <div className="flex items-center gap-2 font-mono">
                  <Clock className="h-3.5 w-3.5" />
                  <span>{tr('Updated {0}', new Date(data.updatedAt).toLocaleString())}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7">
                <LiveTelemetryMap
                  heightClass="h-[420px]"
                  shipments={[
                    {
                      id: data.trackingCode,
                      trackingCode: data.trackingCode,
                      originCity: data.originCity,
                      destinationCity: data.destinationCity,
                      originCoords: data.originCoords,
                      destinationCoords: data.destinationCoords,
                      currentCoords: data.currentCoords,
                      heading: data.heading,
                      speedKmh: data.speedKmh,
                      progressPct: data.progressPct,
                      status: data.status,
                    },
                  ]}
                  selectedId={data.trackingCode}
                />
              </div>

              <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Corridor Milestone Timeline')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {tr('Personal driver and billing details are redacted for public tracking privacy.')}
                </p>

                <ol className="mt-4 space-y-4">
                  {[...data.milestones].reverse().map((m) => (
                    <li key={m.id} className="flex gap-3">
                      <MapPin className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0 mt-0.5" />
                      <div className="text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {tStatus(m.status)}
                          </span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span className="text-slate-600 dark:text-slate-300">{m.location}</span>
                        </div>
                        <p className="mt-0.5 text-slate-600 dark:text-slate-400">{m.note}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                          {new Date(m.timestamp).toLocaleString()}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>

                <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  {tr('Need dispatch support? Call {0} Hotline:', data.companyName)}{' '}
                  <span dir="ltr" className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {data.hotlinePhone}
                  </span>
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
};
