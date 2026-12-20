import React, { useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useMap,
} from '@vis.gl/react-google-maps';
import { Layers, Navigation, Truck } from 'lucide-react';
import type { DriverLiveLocation, Shipment, SomaliHub } from '../types/logistics.ts';
import { buildCorridorPolyline, resolveOperatingHubs } from '../lib/somaliaCorridors.ts';
import { useTranslation } from '../context/LocaleContext.tsx';

interface MapShipmentItem {
  id: string;
  trackingCode: string;
  originCity: string;
  destinationCity: string;
  originCoords: { lat: number; lng: number };
  destinationCoords: { lat: number; lng: number };
  currentCoords: { lat: number; lng: number };
  heading: number;
  speedKmh: number;
  progressPct: number;
  status: Shipment['status'];
  vehiclePlate?: string;
  driverName?: string;
}

interface LiveTelemetryMapProps {
  shipments: MapShipmentItem[];
  hubs?: SomaliHub[];
  selectedId?: string | null;
  onSelectShipment?: (id: string) => void;
  activeDrivers?: DriverLiveLocation[];
  showExactDriverLocation?: boolean;
  selectedDriverId?: string | null;
  onSelectDriver?: (uid: string) => void;
  heightClass?: string;
}

const STATUS_COLORS: Record<Shipment['status'], string> = {
  Pending: '#64748B',
  Dispatched: '#0F4C81',
  'In-Transit': '#16A34A',
  Delayed: '#DC2626',
  Delivered: '#0D9488',
};

const CorridorPolylines: React.FC<{
  shipments: MapShipmentItem[];
  selectedId?: string | null;
}> = ({ shipments, selectedId }) => {
  const map = useMap();
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Polyline) return;

    // Clear previous imperative polylines
    for (const pl of polylinesRef.current) {
      pl.setMap(null);
    }
    polylinesRef.current = [];

    for (const s of shipments) {
      const path = buildCorridorPolyline(s.originCoords, s.destinationCoords, 14);
      const isSelected = selectedId === s.id;
      const line = new google.maps.Polyline({
        path,
        geodesic: true,
        strokeColor: STATUS_COLORS[s.status] || '#0F4C81',
        strokeOpacity: isSelected ? 0.95 : 0.45,
        strokeWeight: isSelected ? 4 : 2.5,
        map,
      });
      polylinesRef.current.push(line);
    }

    return () => {
      for (const pl of polylinesRef.current) {
        pl.setMap(null);
      }
      polylinesRef.current = [];
    };
  }, [map, shipments, selectedId]);

  return null;
};

const PanToTarget: React.FC<{ target: { lat: number; lng: number } | null; zoom?: number }> = ({
  target,
  zoom,
}) => {
  const map = useMap();
  useEffect(() => {
    if (!map || !target) return;
    map.panTo(target);
    if (zoom) map.setZoom(zoom);
  }, [map, target?.lat, target?.lng, zoom]);
  return null;
};

// Interactive Horn of Africa Vector Corridor Map (used when offline or when Google Maps key is unavailable)
const VectorCorridorMap: React.FC<{
  shipments: MapShipmentItem[];
  hubs?: SomaliHub[];
  selectedId?: string | null;
  onSelectShipment?: (id: string) => void;
  activeDrivers?: DriverLiveLocation[];
  showExactDriverLocation?: boolean;
  selectedDriverId?: string | null;
  onSelectDriver?: (uid: string) => void;
}> = ({
  shipments,
  hubs,
  selectedId,
  onSelectShipment,
  activeDrivers = [],
  showExactDriverLocation = false,
  selectedDriverId,
  onSelectDriver,
}) => {
  const { tr } = useTranslation();
  const displayHubs = resolveOperatingHubs(hubs, true);
  // Bounding box covering Somalia & Horn of Africa corridors
  const minLat = -1.6;
  const maxLat = 12.4;
  const minLng = 41.0;
  const maxLng = 51.6;

  const project = (lat: number, lng: number) => {
    const x = ((lng - minLng) / (maxLng - minLng)) * 760 + 40;
    const y = ((maxLat - lat) / (maxLat - minLat)) * 460 + 30;
    return { x, y };
  };

  const selected = shipments.find((s) => s.id === selectedId) ?? shipments[0];

  return (
    <div className="relative h-full w-full bg-slate-100 dark:bg-slate-900 overflow-hidden select-none">
      <div dir="ltr" className="h-full w-full">
        <svg
          viewBox="0 0 840 520"
          className="h-full w-full object-contain"
          role="img"
          aria-label={tr('Somalia and Horn of Africa Freight Corridor Map')}
        >
        <defs>
          <pattern id="corridorGrid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path
              d="M 40 0 L 0 0 0 40"
              fill="none"
              stroke="currentColor"
              strokeWidth="0.6"
              className="text-slate-300/60 dark:text-slate-800/80"
            />
          </pattern>
        </defs>

        {/* Ocean / Grid Canvas */}
        <rect width="840" height="520" fill="url(#corridorGrid)" />

        {/* Stylized Horn of Africa Coastline Contour */}
        <path
          d="M 110 85 L 250 78 L 415 102 L 560 95 L 705 70 L 735 92 L 690 165 L 615 245 L 495 340 L 365 415 L 250 475 L 155 495 L 125 430 L 145 350 L 95 270 L 85 170 Z"
          className="fill-white dark:fill-slate-800/75 stroke-slate-300 dark:stroke-slate-700"
          strokeWidth="1.5"
        />

        {/* Sea Labels */}
        <text x="515" y="48" className="fill-slate-400 dark:fill-slate-500 text-[11px] font-medium tracking-widest">
          GULF OF ADEN
        </text>
        <text x="575" y="370" className="fill-slate-400 dark:fill-slate-500 text-[11px] font-medium tracking-widest">
          INDIAN OCEAN
        </text>

        {/* Corridor Polylines */}
        {shipments.map((s) => {
          const pts = buildCorridorPolyline(s.originCoords, s.destinationCoords, 12)
            .map((p) => {
              const proj = project(p.lat, p.lng);
              return `${proj.x.toFixed(1)},${proj.y.toFixed(1)}`;
            })
            .join(' ');
          const isSelected = selected?.id === s.id;
          return (
            <polyline
              key={`line-${s.id}`}
              points={pts}
              fill="none"
              stroke={STATUS_COLORS[s.status] || '#0F4C81'}
              strokeWidth={isSelected ? 3.5 : 2}
              strokeOpacity={isSelected ? 0.95 : 0.45}
              strokeDasharray={s.status === 'Pending' ? '6 4' : undefined}
            />
          );
        })}

        {/* Somali Hub Nodes */}
        {displayHubs.map((hub) => {
          const p = project(hub.lat, hub.lng);
          return (
            <g key={hub.id} transform={`translate(${p.x}, ${p.y})`}>
              <circle
                r={hub.type === 'port' ? 5 : 4}
                className="fill-slate-700 dark:fill-slate-300 stroke-white dark:stroke-slate-900"
                strokeWidth="1.5"
              />
              <text
                x={8}
                y={4}
                className="fill-slate-700 dark:fill-slate-200 text-[10.5px] font-semibold"
              >
                {hub.name}
              </text>
            </g>
          );
        })}

        {/* Truck Markers */}
        {shipments.map((s) => {
          const p = project(s.currentCoords.lat, s.currentCoords.lng);
          const isSelected = selected?.id === s.id;
          const color = STATUS_COLORS[s.status] || '#0F4C81';
          return (
            <g
              key={s.id}
              transform={`translate(${p.x}, ${p.y})`}
              onClick={() => onSelectShipment?.(s.id)}
              className="cursor-pointer"
            >
              {isSelected && (
                <circle r="17" fill={color} fillOpacity="0.18" stroke={color} strokeWidth="1.5" />
              )}
              <circle r="10" fill={color} stroke="#FFFFFF" strokeWidth="2" />
              <g transform={`rotate(${s.heading})`}>
                <path d="M 0 -5 L 3.5 3.5 L 0 1.5 L -3.5 3.5 Z" fill="#FFFFFF" />
              </g>
              <g transform="translate(14, -12)">
                <rect
                  x="0"
                  y="0"
                  width="112"
                  height="24"
                  rx="4"
                  className="fill-white/95 dark:fill-slate-900/95 stroke-slate-300 dark:stroke-slate-700"
                  strokeWidth="1"
                />
                <text
                  x="6"
                  y="11"
                  className="fill-slate-900 dark:fill-slate-100 text-[9px] font-mono font-semibold"
                >
                  {s.trackingCode}
                </text>
                <text
                  x="6"
                  y="20"
                  className="fill-slate-500 dark:fill-slate-400 text-[8.5px] font-mono"
                >
                  {s.progressPct}% · {s.speedKmh} km/h
                </text>
              </g>
            </g>
          );
        })}
        {/* Active Driver Live Pins (Super Admin & Operations Director) */}
        {showExactDriverLocation &&
          activeDrivers.map((drv) => {
            if (!drv.lat && !drv.lng) return null;
            const p = project(drv.lat, drv.lng);
            const isSelected = selectedDriverId === drv.uid;
            return (
              <g
                key={`drv-${drv.uid}`}
                transform={`translate(${p.x}, ${p.y})`}
                onClick={() => onSelectDriver?.(drv.uid)}
                className="cursor-pointer"
              >
                <circle r={isSelected ? 20 : 14} fill="#10B981" fillOpacity="0.22" stroke="#10B981" strokeWidth="1.5" />
                <circle r="7" fill="#059669" stroke="#FFFFFF" strokeWidth="2" />
                <g transform="translate(12, -11)">
                  <rect
                    x="0"
                    y="0"
                    width="116"
                    height="24"
                    rx="4"
                    className="fill-emerald-950/92 stroke-emerald-400"
                    strokeWidth="1"
                  />
                  <text x="6" y="10.5" className="fill-white text-[9px] font-semibold">
                    {drv.displayName.slice(0, 16)}
                  </text>
                  <text x="6" y="19.5" className="fill-emerald-200 text-[8px] font-mono">
                    {drv.vehiclePlate || 'ON DUTY'} · {drv.speedKmh} km/h
                  </text>
                </g>
              </g>
            );
          })}
      </svg>
      </div>

      {selectedDriverId && showExactDriverLocation && (() => {
        const drv = activeDrivers.find((d) => d.uid === selectedDriverId);
        if (!drv) return null;
        return (
          <div className="absolute bottom-3 start-3 rounded-lg border border-emerald-400/70 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2.5 text-xs shadow-sm max-w-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                {drv.displayName}
              </span>
              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {drv.speedKmh} km/h
              </span>
            </div>
            <p className="mt-0.5 text-slate-700 dark:text-slate-300">
              {drv.vehiclePlate || tr('No vehicle linked')}{drv.phone ? ` · ${drv.phone}` : ''}
            </p>
            <p dir="ltr" className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {drv.lat.toFixed(6)}, {drv.lng.toFixed(6)} · {tr('Hdg')} {drv.heading}°
            </p>
          </div>
        );
      })()}

      {selected && !(selectedDriverId && showExactDriverLocation) && (
        <div className="absolute bottom-3 start-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2.5 text-xs shadow-sm max-w-xs">
          <div className="flex items-center justify-between gap-3">
            <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
              {selected.trackingCode}
            </span>
            <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {selected.progressPct}% · {selected.speedKmh} km/h
            </span>
          </div>
          <p className="mt-1 text-slate-700 dark:text-slate-300">
            {selected.originCity} <span className="inline-block rtl:rotate-180">→</span> {selected.destinationCity}
          </p>
          <p dir="ltr" className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {selected.currentCoords.lat.toFixed(4)}, {selected.currentCoords.lng.toFixed(4)} · {tr('Hdg')} {selected.heading}°
          </p>
        </div>
      )}
    </div>
  );
};

export const LiveTelemetryMap: React.FC<LiveTelemetryMapProps> = ({
  shipments,
  hubs,
  selectedId,
  onSelectShipment,
  activeDrivers = [],
  showExactDriverLocation = false,
  selectedDriverId,
  onSelectDriver,
  heightClass = 'h-[480px] lg:h-[560px]',
}) => {
  const { locale, tr, tStatus } = useTranslation();
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const mapId = (import.meta.env.VITE_GOOGLE_MAPS_MAP_ID as string | undefined) || 'DEMO_MAP_ID';
  const [preferVector, setPreferVector] = useState(false);
  const [activeInfoId, setActiveInfoId] = useState<string | null>(null);
  const [activeDriverInfoId, setActiveDriverInfoId] = useState<string | null>(null);
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const canUseGoogleMaps = Boolean(apiKey && apiKey.trim().length > 0 && isOnline && !preferVector);
  const selected = shipments.find((s) => s.id === selectedId) ?? shipments[0];
  const activeInfo = shipments.find((s) => s.id === activeInfoId);
  const focusedDriver = showExactDriverLocation
    ? activeDrivers.find((d) => d.uid === selectedDriverId) ?? null
    : null;
  const activeDriverInfo = showExactDriverLocation
    ? activeDrivers.find((d) => d.uid === activeDriverInfoId) ?? focusedDriver
    : null;

  return (
    <div
      className={`relative w-full ${heightClass} rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden`}
    >
      {/* Layer Switcher Control */}
      <div className="absolute top-3 end-3 z-20 flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 p-1 shadow-sm">
        {apiKey && (
          <button
            type="button"
            onClick={() => setPreferVector((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{preferVector ? tr('Google Maps') : tr('Corridor Vector')}</span>
          </button>
        )}
      </div>

      {canUseGoogleMaps && apiKey ? (
        <APIProvider apiKey={apiKey} language={locale} region="SO">
          <div className="h-full w-full">
            <GoogleMap
              style={{ width: '100%', height: '100%' }}
              defaultCenter={selected ? selected.currentCoords : { lat: 6.2, lng: 45.8 }}
              defaultZoom={6}
              mapId={mapId}
              gestureHandling="greedy"
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            >
              <CorridorPolylines shipments={shipments} selectedId={selectedId} />
              <PanToTarget
                target={
                  focusedDriver && (focusedDriver.lat || focusedDriver.lng)
                    ? { lat: focusedDriver.lat, lng: focusedDriver.lng }
                    : null
                }
                zoom={14}
              />

              {shipments.map((s) => {
                const color = STATUS_COLORS[s.status] || '#0F4C81';
                const isSelected = selectedId === s.id;
                return (
                  <AdvancedMarker
                    key={s.id}
                    position={s.currentCoords}
                    title={`${s.trackingCode} (${s.originCity} → ${s.destinationCity})`}
                    onClick={() => {
                      onSelectShipment?.(s.id);
                      setActiveInfoId(s.id);
                    }}
                  >
                    <div
                      className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-mono font-semibold text-white shadow-md transition-transform ${
                        isSelected ? 'scale-110 ring-2 ring-white' : ''
                      }`}
                      style={{ backgroundColor: color, borderColor: 'rgba(255,255,255,0.6)' }}
                    >
                      <Navigation
                        className="h-3 w-3 shrink-0"
                        style={{ transform: `rotate(${s.heading}deg)` }}
                      />
                      <span>{s.trackingCode.slice(-4)}</span>
                      <span className="opacity-85">{s.progressPct}%</span>
                    </div>
                  </AdvancedMarker>
                );
              })}

              {showExactDriverLocation &&
                activeDrivers.map((drv) => {
                  if (!drv.lat && !drv.lng) return null;
                  const isSelected = selectedDriverId === drv.uid;
                  return (
                    <AdvancedMarker
                      key={`drv-${drv.uid}`}
                      position={{ lat: drv.lat, lng: drv.lng }}
                      title={`${drv.displayName} (${drv.vehiclePlate || 'On Duty'})`}
                      onClick={() => {
                        onSelectDriver?.(drv.uid);
                        setActiveDriverInfoId(drv.uid);
                        setActiveInfoId(null);
                      }}
                    >
                      <div
                        className={`flex items-center gap-1.5 rounded-lg border border-white/80 bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white shadow-lg transition-transform ${
                          isSelected ? 'scale-110 ring-2 ring-emerald-200' : ''
                        }`}
                      >
                        <Truck className="h-3 w-3 shrink-0" />
                        <span>{drv.displayName.split(' ')[0]}</span>
                        <span className="font-mono text-[10px] opacity-90">{drv.speedKmh} km/h</span>
                      </div>
                    </AdvancedMarker>
                  );
                })}

              {activeDriverInfo && (activeDriverInfo.lat || activeDriverInfo.lng) && (
                <InfoWindow
                  position={{ lat: activeDriverInfo.lat, lng: activeDriverInfo.lng }}
                  onCloseClick={() => setActiveDriverInfoId(null)}
                >
                  <div className="p-1 text-xs text-slate-900 min-w-[200px]">
                    <p className="font-semibold text-emerald-700">{activeDriverInfo.displayName}</p>
                    <p className="mt-0.5 text-slate-700">
                      {activeDriverInfo.vehiclePlate || tr('No vehicle linked')}
                      {activeDriverInfo.phone ? ` · ${activeDriverInfo.phone}` : ''}
                    </p>
                    <p dir="ltr" className="mt-1 font-mono text-[11px] text-slate-600 tabular-nums">
                      {activeDriverInfo.lat.toFixed(6)}, {activeDriverInfo.lng.toFixed(6)}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-600 tabular-nums">
                      {activeDriverInfo.speedKmh} km/h · {tr('Hdg')} {activeDriverInfo.heading}°
                      {activeDriverInfo.accuracyM ? ` · ±${activeDriverInfo.accuracyM}m` : ''}
                    </p>
                  </div>
                </InfoWindow>
              )}

              {activeInfo && (
                <InfoWindow
                  position={activeInfo.currentCoords}
                  onCloseClick={() => setActiveInfoId(null)}
                >
                  <div className="p-1 text-xs text-slate-900 min-w-[180px]">
                    <p dir="ltr" className="font-mono font-semibold">{activeInfo.trackingCode}</p>
                    <p className="mt-0.5 font-medium">
                      {activeInfo.originCity} <span className="inline-block rtl:rotate-180">→</span> {activeInfo.destinationCity}
                    </p>
                    <p className="mt-1 text-slate-600 font-mono tabular-nums">
                      {tStatus(activeInfo.status)} · {activeInfo.progressPct}% · {activeInfo.speedKmh} km/h
                    </p>
                    {activeInfo.vehiclePlate && (
                      <p className="mt-0.5 text-slate-600">
                        {activeInfo.vehiclePlate} {activeInfo.driverName ? `· ${activeInfo.driverName}` : ''}
                      </p>
                    )}
                  </div>
                </InfoWindow>
              )}
            </GoogleMap>
          </div>
        </APIProvider>
      ) : (
        <VectorCorridorMap
          shipments={shipments}
          hubs={hubs}
          selectedId={selectedId}
          onSelectShipment={onSelectShipment}
          activeDrivers={activeDrivers}
          showExactDriverLocation={showExactDriverLocation}
          selectedDriverId={selectedDriverId}
          onSelectDriver={onSelectDriver}
        />
      )}
    </div>
  );
};
