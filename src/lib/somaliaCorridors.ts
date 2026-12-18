import type { SomaliHub, VehicleType } from '../types/logistics.ts';

export const SOMALI_HUBS: SomaliHub[] = [
  { id: 'hub-mgq', name: 'Muqdisho', region: 'Banaadir', lat: 2.0469, lng: 45.3182, code: 'MGQ', type: 'port', active: true },
  { id: 'hub-bbo', name: 'Berbera', region: 'Saaxil', lat: 10.4396, lng: 45.0143, code: 'BBO', type: 'port', active: true },
  { id: 'hub-hga', name: 'Hargeysa', region: 'Maroodi Jeex', lat: 9.56, lng: 44.065, code: 'HGA', type: 'hub', active: true },
  { id: 'hub-bsa', name: 'Boosaaso', region: 'Bari', lat: 11.2842, lng: 49.1816, code: 'BSA', type: 'port', active: true },
  { id: 'hub-ggr', name: 'Garoowe', region: 'Nugaal', lat: 8.402, lng: 48.4845, code: 'GGR', type: 'hub', active: true },
  { id: 'hub-glk', name: 'Gaalkacyo', region: 'Mudug', lat: 6.7697, lng: 47.4308, code: 'GLK', type: 'hub', active: true },
  { id: 'hub-bib', name: 'Baydhabo', region: 'Bay', lat: 3.1138, lng: 43.6498, code: 'BIB', type: 'hub', active: true },
  { id: 'hub-kmu', name: 'Kismaayo', region: 'Jubbada Hoose', lat: -0.3582, lng: 42.5454, code: 'KMU', type: 'port', active: true },
  { id: 'hub-twj', name: 'Tog Wajaale', region: 'Gabiley', lat: 9.6012, lng: 43.3389, code: 'TWJ', type: 'border', active: true },
];

export const SOMALI_REGION_PRESETS: Array<{ region: string; lat: number; lng: number }> = [
  { region: 'Awdal', lat: 9.936, lng: 43.182 },
  { region: 'Bakool', lat: 4.121, lng: 43.889 },
  { region: 'Banaadir', lat: 2.0469, lng: 45.3182 },
  { region: 'Bari', lat: 11.2842, lng: 49.1816 },
  { region: 'Bay', lat: 3.1138, lng: 43.6498 },
  { region: 'Gabiley', lat: 9.698, lng: 43.622 },
  { region: 'Galgaduud', lat: 5.535, lng: 46.386 },
  { region: 'Gedo', lat: 3.356, lng: 42.266 },
  { region: 'Hiiraan', lat: 4.7358, lng: 45.2036 },
  { region: 'Jubbada Dhexe', lat: 1.076, lng: 42.576 },
  { region: 'Jubbada Hoose', lat: -0.3582, lng: 42.5454 },
  { region: 'Maroodi Jeex', lat: 9.56, lng: 44.065 },
  { region: 'Mudug', lat: 6.7697, lng: 47.4308 },
  { region: 'Nugaal', lat: 8.402, lng: 48.4845 },
  { region: 'Saaxil', lat: 10.4396, lng: 45.0143 },
  { region: 'Sanaag', lat: 10.616, lng: 47.367 },
  { region: 'Shabeellaha Dhexe', lat: 2.7809, lng: 45.5005 },
  { region: 'Shabeellaha Hoose', lat: 1.7159, lng: 44.7716 },
  { region: 'Sool', lat: 8.4774, lng: 47.3597 },
  { region: 'Togdheer', lat: 9.5221, lng: 45.5336 },
];

export const VEHICLE_TYPES: VehicleType[] = [
  'Xamuul Weyn 20T',
  'Gaari Qaboojiye',
  'Konteener 40ft',
  'Gaari Dhexdhexaad 10T',
  'Booyad / Shidaal',
];

export const VEHICLE_DEFAULT_CAPACITY: Record<VehicleType, number> = {
  'Xamuul Weyn 20T': 20000,
  'Gaari Qaboojiye': 14000,
  'Konteener 40ft': 28000,
  'Gaari Dhexdhexaad 10T': 10000,
  'Booyad / Shidaal': 24000,
};

export const SOS_EXCHANGE_RATE = 570; // 1 USD = 570 SOS official reference

export function resolveOperatingHubs(hubs?: SomaliHub[], onlyActive = false): SomaliHub[] {
  const source = Array.isArray(hubs) && hubs.length > 0 ? hubs : SOMALI_HUBS;
  if (!onlyActive) return source;
  const activeOnly = source.filter((h) => h.active !== false);
  return activeOnly.length > 0 ? activeOnly : source;
}

export function getHubByName(name: string, customHubs?: SomaliHub[]): SomaliHub {
  const needle = name.trim().toLowerCase();
  const list = resolveOperatingHubs(customHubs);
  const found =
    list.find((h) => h.name.toLowerCase() === needle || h.code.toLowerCase() === needle) ??
    SOMALI_HUBS.find((h) => h.name.toLowerCase() === needle || h.code.toLowerCase() === needle);
  return found ?? list[0] ?? SOMALI_HUBS[0];
}

export function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  // Road corridor factor (~1.18x great-circle distance)
  return Math.max(40, Math.round(2 * R * Math.asin(Math.sqrt(h)) * 1.18));
}

export function calculateBearing(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): number {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return Math.round((brng + 360) % 360);
}

export function interpolateCoords(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  progressPct: number
): { lat: number; lng: number } {
  const t = Math.max(0, Math.min(1, progressPct / 100));
  // Subtle corridor curvature so polylines follow inland highway arcs
  const curve = Math.sin(t * Math.PI) * 0.14;
  return {
    lat: Number((origin.lat + (destination.lat - origin.lat) * t + curve * 0.25).toFixed(5)),
    lng: Number((origin.lng + (destination.lng - origin.lng) * t - curve * 0.35).toFixed(5)),
  };
}

export function buildCorridorPolyline(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  steps = 12
): Array<{ lat: number; lng: number }> {
  const points: Array<{ lat: number; lng: number }> = [];
  for (let i = 0; i <= steps; i++) {
    points.push(interpolateCoords(origin, destination, (i / steps) * 100));
  }
  return points;
}

export function formatMoney(usdAmount: number, currency: 'USD' | 'SOS' = 'USD'): string {
  if (currency === 'SOS') {
    const sos = Math.round(usdAmount * SOS_EXCHANGE_RATE);
    return `${sos.toLocaleString('en-US')} SOS`;
  }
  return `$${usdAmount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}
