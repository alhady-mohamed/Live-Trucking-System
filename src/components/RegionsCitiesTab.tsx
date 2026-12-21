import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Anchor,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Flag,
  Globe,
  Layers,
  LayoutGrid,
  List,
  MapPin,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Truck,
} from 'lucide-react';
import type { OperatingRegion, SomaliHub, SystemSettings } from '../types/logistics.ts';
import { useTranslation } from '../context/LocaleContext.tsx';
import { SOMALI_REGION_PRESETS } from '../lib/somaliaCorridors.ts';
import {
  createCityInFirestore,
  createRegionInFirestore,
  deleteCityInFirestore,
  deleteRegionInFirestore,
  suggestCode,
  syncDefaultRegionsAndCities,
  updateCityInFirestore,
  updateRegionInFirestore,
} from '../lib/regionsCitiesService.ts';
import { PageToolbar, ToolbarSearch, ToolbarSelect } from './PageToolbar.tsx';
import { FormModal } from './FormModal.tsx';

export type RegionsCitiesView = 'cities' | 'regions' | 'grouped';

interface RegionsCitiesTabProps {
  regions: OperatingRegion[];
  cities: SomaliHub[];
  loading: boolean;
  syncError: string | null;
  settings: SystemSettings;
  canEdit: boolean;
  canUseCloudAdminWrites: boolean;
  globalQuery?: string;
  cityUsageCounts: Record<string, { shipments: number; vehicles: number }>;
  onFeedback: (feedback: { tone: 'success' | 'error'; text: string } | null) => void;
  onSettingsMirrored: (nextHubs: SomaliHub[]) => void;
  /** External modal triggers controlled by parent PageTabBar buttons */
  openCityModalSignal?: number;
  openRegionModalSignal?: number;
}

export const RegionsCitiesTab: React.FC<RegionsCitiesTabProps> = ({
  regions,
  cities,
  loading,
  syncError,
  settings,
  canEdit,
  canUseCloudAdminWrites,
  globalQuery = '',
  cityUsageCounts,
  onFeedback,
  onSettingsMirrored,
  openCityModalSignal = 0,
  openRegionModalSignal = 0,
}) => {
  const { tr } = useTranslation();
  const [viewMode, setViewMode] = useState<RegionsCitiesView>('cities');
  const [search, setSearch] = useState('');
  const [regionFilter, setRegionFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState<'all' | 'hub' | 'port' | 'border'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [sortBy, setSortBy] = useState<'name' | 'region' | 'usage'>('name');
  const [collapsedRegions, setCollapsedRegions] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  // City modal state
  const [showCityModal, setShowCityModal] = useState(false);
  const [editingCity, setEditingCity] = useState<SomaliHub | null>(null);
  const [deletingCity, setDeletingCity] = useState<SomaliHub | null>(null);
  const [cityName, setCityName] = useState('');
  const [cityRegion, setCityRegion] = useState('');
  const [cityRegionId, setCityRegionId] = useState<string | undefined>(undefined);
  const [cityCode, setCityCode] = useState('');
  const [cityCodeTouched, setCityCodeTouched] = useState(false);
  const [cityType, setCityType] = useState<SomaliHub['type']>('hub');
  const [cityLat, setCityLat] = useState('');
  const [cityLng, setCityLng] = useState('');
  const [cityCoordsTouched, setCityCoordsTouched] = useState(false);
  const [cityNotes, setCityNotes] = useState('');
  const [cityActive, setCityActive] = useState(true);

  // Region modal state
  const [showRegionModal, setShowRegionModal] = useState(false);
  const [editingRegion, setEditingRegion] = useState<OperatingRegion | null>(null);
  const [deletingRegion, setDeletingRegion] = useState<OperatingRegion | null>(null);
  const [regName, setRegName] = useState('');
  const [regCode, setRegCode] = useState('');
  const [regCodeTouched, setRegCodeTouched] = useState(false);
  const [regLat, setRegLat] = useState('');
  const [regLng, setRegLng] = useState('');
  const [regNotes, setRegNotes] = useState('');
  const [regActive, setRegActive] = useState(true);

  // Respond to parent toolbar signals cleanly
  const lastCitySignalRef = React.useRef(openCityModalSignal);
  const lastRegionSignalRef = React.useRef(openRegionModalSignal);

  const openAddCityModal = React.useCallback(
    (presetRegion?: OperatingRegion) => {
      const targetRegion =
        presetRegion ||
        regions.find((r) => r.name === regionFilter) ||
        regions[0] ||
        null;
      const fallbackPreset = SOMALI_REGION_PRESETS[0];
      setEditingCity(null);
      setCityName('');
      setCityRegion(targetRegion?.name || fallbackPreset?.region || 'Banaadir');
      setCityRegionId(targetRegion?.id);
      setCityCode('');
      setCityCodeTouched(false);
      setCityType('hub');
      setCityLat(String(targetRegion?.lat ?? fallbackPreset?.lat ?? 2.0469));
      setCityLng(String(targetRegion?.lng ?? fallbackPreset?.lng ?? 45.3182));
      setCityCoordsTouched(false);
      setCityNotes('');
      setCityActive(true);
      setShowCityModal(true);
    },
    [regions, regionFilter]
  );

  const openAddRegionModal = React.useCallback(() => {
    const preset = SOMALI_REGION_PRESETS.find(
      (p) => !regions.some((r) => r.name.toLowerCase() === p.region.toLowerCase())
    );
    setEditingRegion(null);
    setRegName(preset ? preset.region : '');
    setRegCode(preset ? suggestCode(preset.region, 3) : '');
    setRegCodeTouched(false);
    setRegLat(preset ? String(preset.lat) : '2.0469');
    setRegLng(preset ? String(preset.lng) : '45.3182');
    setRegNotes('');
    setRegActive(true);
    setShowRegionModal(true);
  }, [regions]);

  React.useEffect(() => {
    if (openCityModalSignal > lastCitySignalRef.current) {
      lastCitySignalRef.current = openCityModalSignal;
      openAddCityModal();
    }
  }, [openCityModalSignal, openAddCityModal]);

  React.useEffect(() => {
    if (openRegionModalSignal > lastRegionSignalRef.current) {
      lastRegionSignalRef.current = openRegionModalSignal;
      openAddRegionModal();
    }
  }, [openRegionModalSignal, openAddRegionModal]);

  const effectiveQuery = (search || globalQuery).trim().toLowerCase();

  // Compute linked city counts per region
  const citiesByRegionName = useMemo(() => {
    const map = new Map<string, SomaliHub[]>();
    for (const c of cities) {
      const key = c.region.trim().toLowerCase();
      const list = map.get(key) || [];
      list.push(c);
      map.set(key, list);
    }
    return map;
  }, [cities]);

  const kpis = useMemo(() => {
    let activeCities = 0;
    let ports = 0;
    let borders = 0;
    let totalActivity = 0;
    for (const c of cities) {
      if (c.active !== false) activeCities += 1;
      if (c.type === 'port') ports += 1;
      if (c.type === 'border') borders += 1;
      const usage = cityUsageCounts[c.name.toLowerCase()];
      if (usage) totalActivity += usage.shipments + usage.vehicles;
    }
    const coveredRegionNames = new Set(cities.map((c) => c.region.trim().toLowerCase()));
    const totalRegions = Math.max(regions.length, coveredRegionNames.size);
    const activeRegions = regions.filter((r) => r.active !== false).length;
    const coveragePct = cities.length > 0 ? Math.round((activeCities / cities.length) * 100) : 0;

    return {
      totalCities: cities.length,
      activeCities,
      pausedCities: cities.length - activeCities,
      totalRegions,
      coveredRegionsCount: coveredRegionNames.size,
      activeRegions: regions.length > 0 ? activeRegions : coveredRegionNames.size,
      ports,
      borders,
      portsAndBorders: ports + borders,
      coveragePct,
      totalActivity,
    };
  }, [cities, regions, cityUsageCounts]);

  const availableRegionNames = useMemo(() => {
    const set = new Set<string>();
    for (const r of regions) {
      if (r.name.trim()) set.add(r.name.trim());
    }
    for (const c of cities) {
      if (c.region.trim()) set.add(c.region.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [regions, cities]);

  const filteredCities = useMemo(() => {
    const list = cities.filter((c) => {
      if (regionFilter !== 'All' && c.region !== regionFilter) return false;
      if (typeFilter !== 'all' && c.type !== typeFilter) return false;
      const isActive = c.active !== false;
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'paused' && isActive) return false;
      if (!effectiveQuery) return true;
      return (
        c.name.toLowerCase().includes(effectiveQuery) ||
        c.region.toLowerCase().includes(effectiveQuery) ||
        c.code.toLowerCase().includes(effectiveQuery) ||
        c.type.toLowerCase().includes(effectiveQuery) ||
        (c.notes || '').toLowerCase().includes(effectiveQuery)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'region') {
        const cmp = a.region.localeCompare(b.region);
        return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
      }
      if (sortBy === 'usage') {
        const ua = cityUsageCounts[a.name.toLowerCase()];
        const ub = cityUsageCounts[b.name.toLowerCase()];
        const scoreA = (ua?.shipments || 0) + (ua?.vehicles || 0);
        const scoreB = (ub?.shipments || 0) + (ub?.vehicles || 0);
        return scoreB - scoreA || a.name.localeCompare(b.name);
      }
      return a.name.localeCompare(b.name);
    });
  }, [cities, regionFilter, typeFilter, statusFilter, effectiveQuery, sortBy, cityUsageCounts]);

  const filteredRegions = useMemo(() => {
    return regions.filter((r) => {
      if (statusFilter === 'active' && r.active === false) return false;
      if (statusFilter === 'paused' && r.active !== false) return false;
      if (!effectiveQuery) return true;
      const linked = citiesByRegionName.get(r.name.toLowerCase()) || [];
      return (
        r.name.toLowerCase().includes(effectiveQuery) ||
        r.code.toLowerCase().includes(effectiveQuery) ||
        (r.notes || '').toLowerCase().includes(effectiveQuery) ||
        linked.some((c) => c.name.toLowerCase().includes(effectiveQuery))
      );
    });
  }, [regions, statusFilter, effectiveQuery, citiesByRegionName]);

  const groupedEntries = useMemo(() => {
    const groups = new Map<
      string,
      { key: string; name: string; regionObj?: OperatingRegion; cities: SomaliHub[] }
    >();

    for (const r of regions) {
      if (regionFilter !== 'All' && r.name !== regionFilter) continue;
      groups.set(r.name.toLowerCase(), {
        key: r.name.toLowerCase(),
        name: r.name,
        regionObj: r,
        cities: [],
      });
    }

    for (const c of filteredCities) {
      const k = c.region.toLowerCase();
      const existing = groups.get(k);
      if (existing) {
        existing.cities.push(c);
      } else {
        groups.set(k, {
          key: k,
          name: c.region,
          cities: [c],
        });
      }
    }

    return Array.from(groups.values())
      .filter((g) => {
        if (effectiveQuery || typeFilter !== 'all' || statusFilter !== 'all') {
          return g.cities.length > 0;
        }
        return true;
      })
      .sort((a, b) => b.cities.length - a.cities.length || a.name.localeCompare(b.name));
  }, [regions, filteredCities, regionFilter, effectiveQuery, typeFilter, statusFilter]);

  const openEditCityModal = (hub: SomaliHub) => {
    setEditingCity(hub);
    setCityName(hub.name);
    setCityRegion(hub.region);
    setCityRegionId(
      hub.regionId ||
        regions.find((r) => r.name.toLowerCase() === hub.region.toLowerCase())?.id
    );
    setCityCode(hub.code);
    setCityCodeTouched(true);
    setCityType(hub.type);
    setCityLat(String(hub.lat));
    setCityLng(String(hub.lng));
    setCityCoordsTouched(true);
    setCityNotes(hub.notes || '');
    setCityActive(hub.active !== false);
    setShowCityModal(true);
  };

  const openEditRegionModal = (reg: OperatingRegion) => {
    setEditingRegion(reg);
    setRegName(reg.name);
    setRegCode(reg.code);
    setRegCodeTouched(true);
    setRegLat(String(reg.lat));
    setRegLng(String(reg.lng));
    setRegNotes(reg.notes || '');
    setRegActive(reg.active !== false);
    setShowRegionModal(true);
  };

  const handleCityRegionSelect = (value: string) => {
    setCityRegion(value);
    const dbMatch = regions.find((r) => r.name.toLowerCase() === value.trim().toLowerCase());
    setCityRegionId(dbMatch?.id);
    if (dbMatch && (!editingCity || !cityCoordsTouched)) {
      setCityLat(String(dbMatch.lat));
      setCityLng(String(dbMatch.lng));
      return;
    }
    const preset = SOMALI_REGION_PRESETS.find(
      (p) => p.region.toLowerCase() === value.trim().toLowerCase()
    );
    if (preset && (!editingCity || !cityCoordsTouched)) {
      setCityLat(String(preset.lat));
      setCityLng(String(preset.lng));
    }
  };

  const handleSaveCity = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = cityName.trim();
    const trimmedRegion = cityRegion.trim();
    if (trimmedName.length < 2 || trimmedRegion.length < 2) {
      onFeedback({ tone: 'error', text: tr('Please enter both a city name and region.') });
      return;
    }
    setBusy(true);
    onFeedback(null);
    try {
      // Ensure matching region exists in Firestore /regions collection
      let resolvedRegionId = cityRegionId;
      const existingReg = regions.find(
        (r) => r.name.toLowerCase() === trimmedRegion.toLowerCase()
      );
      if (existingReg) {
        resolvedRegionId = existingReg.id;
      } else {
        const createdReg = await createRegionInFirestore({
          name: trimmedRegion,
          lat: cityLat ? Number(cityLat) : 2.0469,
          lng: cityLng ? Number(cityLng) : 45.3182,
          active: true,
        });
        resolvedRegionId = createdReg.id;
      }

      if (editingCity) {
        const updated = await updateCityInFirestore(
          editingCity,
          {
            name: trimmedName,
            region: trimmedRegion,
            regionId: resolvedRegionId,
            code: cityCode.trim().toUpperCase() || suggestCode(trimmedName, 3),
            type: cityType,
            lat: cityLat !== '' ? Number(cityLat) : editingCity.lat,
            lng: cityLng !== '' ? Number(cityLng) : editingCity.lng,
            active: cityActive,
            notes: cityNotes,
          },
          cities
        );
        onSettingsMirrored(cities.map((c) => (c.id === editingCity.id ? updated : c)));
        onFeedback({
          tone: 'success',
          text: tr('Updated operating city {0} ({1}).', updated.name, updated.region),
        });
      } else {
        const created = await createCityInFirestore(
          {
            name: trimmedName,
            region: trimmedRegion,
            regionId: resolvedRegionId,
            code: cityCode.trim().toUpperCase() || suggestCode(trimmedName, 3),
            type: cityType,
            lat: cityLat !== '' ? Number(cityLat) : 2.0469,
            lng: cityLng !== '' ? Number(cityLng) : 45.3182,
            active: cityActive,
            notes: cityNotes,
          },
          cities
        );
        onSettingsMirrored([...cities, created]);
        onFeedback({
          tone: 'success',
          text: tr(
            'Added operating city {0} ({1}) to shipping corridors.',
            created.name,
            created.region
          ),
        });
      }
      setShowCityModal(false);
      setEditingCity(null);
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to save operating city.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCity = async (hub: SomaliHub) => {
    const nextActive = !(hub.active !== false);
    setBusy(true);
    onFeedback(null);
    try {
      const updated = await updateCityInFirestore(hub, { active: nextActive }, cities);
      onSettingsMirrored(cities.map((c) => (c.id === hub.id ? updated : c)));
      onFeedback({
        tone: 'success',
        text: nextActive
          ? tr('{0} is now active for shipping dispatches.', updated.name)
          : tr('{0} has been paused for new shipping dispatches.', updated.name),
      });
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to update city status.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCity = async () => {
    if (!deletingCity) return;
    setBusy(true);
    onFeedback(null);
    try {
      await deleteCityInFirestore(deletingCity.id, cities);
      onSettingsMirrored(cities.filter((c) => c.id !== deletingCity.id));
      const removed = deletingCity.name;
      setDeletingCity(null);
      onFeedback({
        tone: 'success',
        text: tr('Removed {0} from operating shipping cities.', removed),
      });
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to delete operating city.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRegion = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = regName.trim();
    if (trimmedName.length < 2) {
      onFeedback({ tone: 'error', text: tr('Please enter a region name.') });
      return;
    }
    setBusy(true);
    onFeedback(null);
    try {
      if (editingRegion) {
        const linked = citiesByRegionName.get(editingRegion.name.toLowerCase()) || [];
        const updated = await updateRegionInFirestore(
          editingRegion,
          {
            name: trimmedName,
            code: regCode.trim().toUpperCase() || suggestCode(trimmedName, 3),
            lat: regLat !== '' ? Number(regLat) : editingRegion.lat,
            lng: regLng !== '' ? Number(regLng) : editingRegion.lng,
            active: regActive,
            notes: regNotes,
          },
          linked
        );
        onFeedback({
          tone: 'success',
          text: tr('Updated region {0}.', updated.name),
        });
      } else {
        const duplicate = regions.find(
          (r) => r.name.toLowerCase() === trimmedName.toLowerCase()
        );
        if (duplicate) {
          onFeedback({
            tone: 'error',
            text: tr('Region {0} already exists.', duplicate.name),
          });
          setBusy(false);
          return;
        }
        const created = await createRegionInFirestore({
          name: trimmedName,
          code: regCode.trim().toUpperCase() || suggestCode(trimmedName, 3),
          lat: regLat !== '' ? Number(regLat) : 2.0469,
          lng: regLng !== '' ? Number(regLng) : 45.3182,
          active: regActive,
          notes: regNotes,
        });
        onFeedback({
          tone: 'success',
          text: tr('Added region {0} to database.', created.name),
        });
      }
      setShowRegionModal(false);
      setEditingRegion(null);
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to save region.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRegion = async (reg: OperatingRegion) => {
    const nextActive = !(reg.active !== false);
    setBusy(true);
    onFeedback(null);
    try {
      await updateRegionInFirestore(reg, { active: nextActive });
      onFeedback({
        tone: 'success',
        text: nextActive
          ? tr('{0} region is now active.', reg.name)
          : tr('{0} region has been paused.', reg.name),
      });
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to update region status.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRegion = async () => {
    if (!deletingRegion) return;
    const linked = citiesByRegionName.get(deletingRegion.name.toLowerCase()) || [];
    if (linked.length > 0) {
      onFeedback({
        tone: 'error',
        text: tr(
          'Reassign or delete the {0} linked city(s) before removing {1}.',
          linked.length,
          deletingRegion.name
        ),
      });
      setDeletingRegion(null);
      return;
    }
    setBusy(true);
    onFeedback(null);
    try {
      await deleteRegionInFirestore(deletingRegion.id);
      const removed = deletingRegion.name;
      setDeletingRegion(null);
      onFeedback({
        tone: 'success',
        text: tr('Removed region {0}.', removed),
      });
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to delete region.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncDefaults = async () => {
    setBusy(true);
    onFeedback(null);
    try {
      const { regionsAdded, citiesAdded } = await syncDefaultRegionsAndCities(
        regions,
        cities
      );
      if (regionsAdded === 0 && citiesAdded === 0) {
        onFeedback({
          tone: 'success',
          text: tr('All default regions and cities are already synced in the database.'),
        });
      } else {
        onFeedback({
          tone: 'success',
          text: tr(
            'Synced {0} region(s) and {1} city hub(s) into the database.',
            regionsAdded,
            citiesAdded
          ),
        });
      }
    } catch (err) {
      onFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to sync default regions and cities.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const hasEditAccess = canEdit && canUseCloudAdminWrites;

  const renderTypeDisplay = (type: SomaliHub['type']) => {
    if (type === 'port') {
      return (
        <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
          <Anchor className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400 shrink-0" />
          <span>{tr('Seaport')}</span>
        </span>
      );
    }
    if (type === 'border') {
      return (
        <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
          <Flag className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>{tr('Border Crossing')}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
        <Building2 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
        <span>{tr('City Hub')}</span>
      </span>
    );
  };

  const renderStatusDot = (isActive: boolean) => (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
        isActive
          ? 'text-emerald-700 dark:text-emerald-400'
          : 'text-amber-700 dark:text-amber-400'
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full shrink-0 ${
          isActive ? 'bg-emerald-500' : 'bg-amber-500'
        }`}
      />
      <span>{isActive ? tr('Active') : tr('Paused')}</span>
    </span>
  );

  const resetFilters = () => {
    setSearch('');
    setRegionFilter('All');
    setTypeFilter('all');
    setStatusFilter('all');
  };

  return (
    <div className="space-y-5">
      {/* Executive KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs transition-colors">
          <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
            <span className="text-[11px] font-semibold uppercase tracking-wider">
              {tr('Operating Cities')}
            </span>
            <div className="h-7 w-7 rounded-lg bg-[#EFF6FC] dark:bg-[#0F4C81]/25 flex items-center justify-center shrink-0">
              <MapPin className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
            </div>
          </div>
          <p
            dir="ltr"
            className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100"
          >
            {kpis.totalCities}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {tr('{0} active · {1} paused', kpis.activeCities, kpis.pausedCities)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs transition-colors">
          <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
            <span className="text-[11px] font-semibold uppercase tracking-wider">
              {tr('Covered Regions')}
            </span>
            <div className="h-7 w-7 rounded-lg bg-sky-50 dark:bg-sky-950/40 flex items-center justify-center shrink-0">
              <Globe className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            </div>
          </div>
          <p
            dir="ltr"
            className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100"
          >
            {kpis.totalRegions}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {tr('{0} with active city hubs', kpis.coveredRegionsCount)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs transition-colors">
          <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
            <span className="text-[11px] font-semibold uppercase tracking-wider">
              {tr('Ports & Borders')}
            </span>
            <div className="h-7 w-7 rounded-lg bg-amber-50 dark:bg-amber-950/35 flex items-center justify-center shrink-0">
              <Anchor className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            </div>
          </div>
          <p
            dir="ltr"
            className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100"
          >
            {kpis.portsAndBorders}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {tr('{0} seaports · {1} borders', kpis.ports, kpis.borders)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs transition-colors">
          <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
            <span className="text-[11px] font-semibold uppercase tracking-wider">
              {tr('Active Coverage')}
            </span>
            <div className="h-7 w-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/35 flex items-center justify-center shrink-0">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <p
              dir="ltr"
              className="font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400"
            >
              {kpis.coveragePct}%
            </p>
            <span dir="ltr" className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {kpis.activeCities}/{kpis.totalCities}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${kpis.coveragePct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Sync / Setup Notice (only if error or empty database) */}
      {syncError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/25 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          <Database className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span className="leading-relaxed">{syncError}</span>
        </div>
      )}

      {!loading && hasEditAccess && (regions.length === 0 || cities.length === 0) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#0F4C81]/20 dark:border-sky-800/40 bg-[#EFF6FC]/60 dark:bg-[#0F4C81]/15 px-4 py-3.5 text-xs">
          <div className="flex items-start gap-2.5">
            <Database className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                {tr('Initialize Regions & Cities Database')}
              </p>
              <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                {tr('Load the standard Somali regions and port hubs into your live database collections.')}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSyncDefaults()}
            className="h-8 shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F4C81] px-3.5 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>{tr('Sync Defaults')}</span>
          </button>
        </div>
      )}

      {/* View Switcher & Primary Quick Actions Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-slate-100/80 dark:bg-slate-900/70 p-1 w-fit">
          {(
            [
              { id: 'cities', label: tr('Cities Directory'), count: cities.length, icon: List },
              { id: 'regions', label: tr('Regions'), count: regions.length, icon: LayoutGrid },
              { id: 'grouped', label: tr('Grouped View'), count: groupedEntries.length, icon: Layers },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = viewMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setViewMode(item.id)}
                className={`h-8 inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-all cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-[#0D1526] text-[#0F4C81] dark:text-sky-400 shadow-2xs border border-slate-200/80 dark:border-slate-700/80'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{item.label}</span>
                <span
                  dir="ltr"
                  className={`font-mono text-[10px] tabular-nums ${
                    active ? 'text-[#0F4C81]/80 dark:text-sky-400/80' : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        {hasEditAccess && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSyncDefaults()}
              title={tr('Sync missing default Somali regions and hubs')}
              className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700/90 bg-white dark:bg-[#0D1526] px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-slate-500 dark:text-slate-400 ${busy ? 'animate-spin' : ''}`} />
              <span>{tr('Sync Defaults')}</span>
            </button>
            <button
              type="button"
              onClick={openAddRegionModal}
              className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[#0F4C81]/30 dark:border-sky-500/30 bg-[#EFF6FC]/70 dark:bg-[#0F4C81]/20 px-3 text-xs font-semibold text-[#0F4C81] dark:text-sky-300 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/35 transition-colors cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{tr('Add Region')}</span>
            </button>
            <button
              type="button"
              onClick={() => openAddCityModal()}
              className="h-8 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3.5 text-xs font-semibold text-white hover:bg-[#0C3D68] transition-colors cursor-pointer shadow-2xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{tr('Add City / Hub')}</span>
            </button>
          </div>
        )}
      </div>

      {/* Unified Search & Filter Toolbar */}
      <PageToolbar
        meta={
          viewMode === 'regions'
            ? tr('Showing {0} of {1} region(s)', filteredRegions.length, regions.length)
            : tr(
                'Showing {0} of {1} operating city hub(s)',
                filteredCities.length,
                cities.length
              )
        }
      >
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          placeholder={tr('Search city, region, or hub code...')}
          className="w-full sm:w-72"
        />
        {viewMode !== 'regions' && (
          <>
            <ToolbarSelect
              ariaLabel={tr('Filter by Region')}
              value={regionFilter}
              onChange={setRegionFilter}
            >
              <option value="All">{tr('All Regions ({0})', availableRegionNames.length)}</option>
              {availableRegionNames.map((reg) => (
                <option key={reg} value={reg}>
                  {reg}
                </option>
              ))}
            </ToolbarSelect>
            <ToolbarSelect
              ariaLabel={tr('Filter by Hub Type')}
              value={typeFilter}
              onChange={(val) => setTypeFilter(val as 'all' | 'hub' | 'port' | 'border')}
            >
              <option value="all">{tr('All Hub Types')}</option>
              <option value="hub">{tr('City Hub')}</option>
              <option value="port">{tr('Seaport')}</option>
              <option value="border">{tr('Border Crossing')}</option>
            </ToolbarSelect>
          </>
        )}
        <ToolbarSelect
          ariaLabel={tr('Filter by Status')}
          value={statusFilter}
          onChange={(val) => setStatusFilter(val as 'all' | 'active' | 'paused')}
        >
          <option value="all">{tr('All Statuses')}</option>
          <option value="active">{tr('Active Only')}</option>
          <option value="paused">{tr('Paused Only')}</option>
        </ToolbarSelect>
        {viewMode === 'cities' && (
          <ToolbarSelect
            ariaLabel={tr('Sort cities')}
            value={sortBy}
            onChange={(val) => setSortBy(val as 'name' | 'region' | 'usage')}
          >
            <option value="name">{tr('Sort: City Name')}</option>
            <option value="region">{tr('Sort: Region')}</option>
            <option value="usage">{tr('Sort: Corridor Activity')}</option>
          </ToolbarSelect>
        )}
      </PageToolbar>

      {/* Loading Skeleton */}
      {loading && cities.length === 0 && regions.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-5">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className="h-11 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse"
            />
          ))}
        </div>
      ) : viewMode === 'cities' ? (
        /* VIEW 1: CITIES ENTERPRISE DIRECTORY TABLE */
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-x-auto">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold text-start">{tr('City & Hub Code')}</th>
                <th className="px-4 py-3 font-semibold text-start">{tr('Region')}</th>
                <th className="px-4 py-3 font-semibold text-start">{tr('Hub Type')}</th>
                <th className="px-4 py-3 font-semibold text-start">{tr('Corridor Usage')}</th>
                <th className="px-4 py-3 font-semibold text-start">{tr('GPS Coordinates')}</th>
                <th className="px-4 py-3 font-semibold text-start">{tr('Shipping Status')}</th>
                <th className="px-4 py-3 font-semibold text-end">{tr('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
              {filteredCities.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-400">
                        <MapPin className="h-5 w-5" />
                      </div>
                      <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {tr('No matching cities or regions')}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {tr('Try adjusting your search filter or add a new operating city to your corridor network.')}
                      </p>
                      <div className="mt-1 flex items-center gap-2">
                        {(search || regionFilter !== 'All' || typeFilter !== 'all' || statusFilter !== 'all') && (
                          <button
                            type="button"
                            onClick={resetFilters}
                            className="h-8 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {tr('Reset Filters')}
                          </button>
                        )}
                        {hasEditAccess && (
                          <button
                            type="button"
                            onClick={() => openAddCityModal()}
                            className="h-8 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3 text-xs font-semibold text-white hover:bg-[#0C3D68] cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>{tr('Add City / Hub')}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredCities.map((hub) => {
                  const isActive = hub.active !== false;
                  const isHq =
                    hub.name.toLowerCase() === settings.headquartersCity.trim().toLowerCase();
                  const usage = cityUsageCounts[hub.name.toLowerCase()] || {
                    shipments: 0,
                    vehicles: 0,
                  };
                  return (
                    <tr
                      key={hub.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-900/45 transition-colors"
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <div
                            dir="ltr"
                            className="h-9 w-9 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-center text-[#0F4C81] dark:text-sky-400 font-mono text-[11px] font-bold shrink-0"
                          >
                            {hub.code}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {hub.name}
                              </span>
                              {isHq && (
                                <span className="text-[10px] font-semibold uppercase tracking-wide text-[#0F4C81] dark:text-sky-400">
                                  · {tr('HQ')}
                                </span>
                              )}
                            </div>
                            {hub.notes ? (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                                {hub.notes}
                              </p>
                            ) : (
                              <p dir="ltr" className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                                {hub.code}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setRegionFilter(hub.region)}
                          className="font-medium text-slate-700 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 transition-colors cursor-pointer"
                        >
                          {hub.region}
                        </button>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {renderTypeDisplay(hub.type)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {usage.shipments > 0 || usage.vehicles > 0 ? (
                          <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            <span title={tr('Linked Shipments')}>
                              {usage.shipments} {tr('loads')}
                            </span>
                            <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400" title={tr('Stationed Vehicles')}>
                              <Truck className="h-3 w-3" />
                              {usage.vehicles}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">—</span>
                        )}
                      </td>
                      <td
                        dir="ltr"
                        className="px-4 py-3 whitespace-nowrap font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400"
                      >
                        {hub.lat.toFixed(4)}, {hub.lng.toFixed(4)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {renderStatusDot(isActive)}
                      </td>
                      <td className="px-4 py-3 text-end whitespace-nowrap">
                        {hasEditAccess ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleCity(hub)}
                              title={
                                isActive
                                  ? tr('Pause city for new shipments')
                                  : tr('Activate city for shipping')
                              }
                              aria-label={
                                isActive
                                  ? tr('Pause {0}', hub.name)
                                  : tr('Activate {0}', hub.name)
                              }
                              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:border-amber-300 dark:hover:border-amber-800 disabled:opacity-50 transition-all cursor-pointer shadow-2xs"
                            >
                              {isActive ? (
                                <PauseCircle className="h-4 w-4" />
                              ) : (
                                <PlayCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openEditCityModal(hub)}
                              title={tr('Edit city & region details')}
                              aria-label={tr('Edit {0}', hub.name)}
                              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 disabled:opacity-50 transition-all cursor-pointer shadow-2xs"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              disabled={busy || cities.length <= 1}
                              onClick={() => setDeletingCity(hub)}
                              title={tr('Delete operating city')}
                              aria-label={tr('Delete {0}', hub.name)}
                              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:border-rose-300 dark:hover:border-rose-800 disabled:opacity-40 transition-all cursor-pointer shadow-2xs"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">
                            {tr('Read only')}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : viewMode === 'regions' ? (
        /* VIEW 2: REGIONS (GOBOLLADA) CARD GRID */
        filteredRegions.length === 0 ? (
          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] px-4 py-12 text-center shadow-2xs">
            <Globe className="mx-auto h-6 w-6 text-slate-400" />
            <p className="mt-2 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tr('No regions found')}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {tr('Add a new region to organize your operating cities and trade corridors.')}
            </p>
            {hasEditAccess && (
              <button
                type="button"
                onClick={openAddRegionModal}
                className="mt-3 h-8 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3.5 text-xs font-semibold text-white hover:bg-[#0C3D68] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{tr('Add Region')}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {filteredRegions.map((reg) => {
              const linkedCities = citiesByRegionName.get(reg.name.toLowerCase()) || [];
              const activeLinked = linkedCities.filter((c) => c.active !== false).length;
              const pct =
                linkedCities.length > 0
                  ? Math.round((activeLinked / linkedCities.length) * 100)
                  : 0;
              const isActive = reg.active !== false;

              return (
                <div
                  key={reg.id}
                  className="group flex flex-col justify-between rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-4 shadow-2xs hover:border-[#0F4C81]/35 dark:hover:border-sky-600/40 transition-all"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          dir="ltr"
                          className="h-10 w-10 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-[#EFF6FC] dark:bg-[#0F4C81]/20 flex items-center justify-center font-mono text-xs font-bold text-[#0F4C81] dark:text-sky-400 shrink-0"
                        >
                          {reg.code}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {reg.name}
                          </h3>
                          <p
                            dir="ltr"
                            className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500"
                          >
                            {reg.lat.toFixed(4)}, {reg.lng.toFixed(4)}
                          </p>
                        </div>
                      </div>
                      {renderStatusDot(isActive)}
                    </div>

                    {reg.notes && (
                      <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                        {reg.notes}
                      </p>
                    )}

                    <div className="mt-3.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-slate-600 dark:text-slate-300">
                          {linkedCities.length === 1
                            ? tr('1 linked city')
                            : tr('{0} linked cities', linkedCities.length)}
                        </span>
                        <span dir="ltr" className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {linkedCities.length > 0 ? `${activeLinked}/${linkedCities.length} active` : '—'}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#0F4C81] dark:bg-sky-500 transition-all duration-300"
                          style={{ width: `${linkedCities.length > 0 ? pct : 0}%` }}
                        />
                      </div>
                    </div>

                    {linkedCities.length > 0 && (
                      <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {linkedCities.map((c) => c.name).join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800/80 pt-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRegionFilter(reg.name);
                          setViewMode('cities');
                        }}
                        className="text-[11px] font-semibold text-[#0F4C81] dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        {tr('View Cities')}
                      </button>
                      {hasEditAccess && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <button
                            type="button"
                            onClick={() => openAddCityModal(reg)}
                            className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 cursor-pointer"
                          >
                            + {tr('Add City')}
                          </button>
                        </>
                      )}
                    </div>

                    {hasEditAccess && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleRegion(reg)}
                          title={isActive ? tr('Pause region') : tr('Activate region')}
                          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors cursor-pointer"
                        >
                          {isActive ? (
                            <PauseCircle className="h-3.5 w-3.5" />
                          ) : (
                            <PlayCircle className="h-3.5 w-3.5 text-emerald-600" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openEditRegionModal(reg)}
                          title={tr('Edit region')}
                          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 transition-colors cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setDeletingRegion(reg)}
                          title={tr('Delete region')}
                          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* VIEW 3: GROUPED REGION -> CITIES ACCORDION */
        <div className="space-y-3">
          {groupedEntries.map((group) => {
            const isCollapsed = Boolean(collapsedRegions[group.key]);
            const activeCount = group.cities.filter((c) => c.active !== false).length;
            return (
              <div
                key={group.key}
                className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] overflow-hidden shadow-2xs"
              >
                <div className="flex items-center justify-between gap-3 px-4 py-3 bg-slate-50/70 dark:bg-slate-950/50 border-b border-slate-200/70 dark:border-slate-800/70">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedRegions((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                    }
                    className="flex items-center gap-2.5 text-start min-w-0 cursor-pointer"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
                    )}
                    <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {group.name}
                    </span>
                    {group.regionObj && (
                      <span dir="ltr" className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                        {group.regionObj.code}
                      </span>
                    )}
                  </button>
                  <div className="flex items-center gap-3 shrink-0 text-[11px]">
                    <span dir="ltr" className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {activeCount}/{group.cities.length} {tr('active')}
                    </span>
                    {hasEditAccess && (
                      <button
                        type="button"
                        onClick={() => openAddCityModal(group.regionObj)}
                        className="font-semibold text-[#0F4C81] dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        + {tr('Add City')}
                      </button>
                    )}
                  </div>
                </div>

                {!isCollapsed && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {group.cities.length === 0 ? (
                      <div className="px-4 py-4 text-xs text-slate-400 dark:text-slate-500 flex items-center justify-between">
                        <span>{tr('No cities registered in this region yet.')}</span>
                        {hasEditAccess && group.regionObj && (
                          <button
                            type="button"
                            onClick={() => openAddCityModal(group.regionObj)}
                            className="font-semibold text-[#0F4C81] dark:text-sky-400 hover:underline cursor-pointer"
                          >
                            {tr('Add first city')}
                          </button>
                        )}
                      </div>
                    ) : (
                      group.cities.map((city) => (
                        <div
                          key={city.id}
                          className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              dir="ltr"
                              className="font-mono text-[11px] font-bold text-[#0F4C81] dark:text-sky-400 w-10 shrink-0"
                            >
                              {city.code}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {city.name}
                            </span>
                            <span className="hidden sm:inline-flex">{renderTypeDisplay(city.type)}</span>
                          </div>

                          <div className="flex items-center gap-4 shrink-0">
                            <span
                              dir="ltr"
                              className="hidden md:inline font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500"
                            >
                              {city.lat.toFixed(4)}, {city.lng.toFixed(4)}
                            </span>
                            {renderStatusDot(city.active !== false)}
                            {hasEditAccess && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditCityModal(city)}
                                  aria-label={tr('Edit {0}', city.name)}
                                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 cursor-pointer"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={cities.length <= 1}
                                  onClick={() => setDeletingCity(city)}
                                  aria-label={tr('Delete {0}', city.name)}
                                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL: ADD / EDIT CITY */}
      <FormModal
        open={showCityModal}
        onClose={() => {
          setShowCityModal(false);
          setEditingCity(null);
        }}
        title={
          editingCity ? tr('Edit Operating City & Region') : tr('Add Operating City & Region')
        }
        subtitle={tr(
          'Cities added here immediately appear across dispatch corridors, load requests, fleet hubs, and warehouses.'
        )}
        icon={<MapPin className="h-4 w-4" />}
        size="md"
      >
        <form onSubmit={handleSaveCity} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('City / Hub Name')}
              </label>
              <input
                type="text"
                required
                value={cityName}
                onChange={(e) => {
                  const val = e.target.value;
                  setCityName(val);
                  if (!editingCity && !cityCodeTouched) {
                    setCityCode(suggestCode(val, 3));
                  }
                }}
                placeholder={tr('e.g. Boosaaso, Gaalkacyo, Laascaanood')}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Region (Gobol)')}
              </label>
              <input
                type="text"
                required
                list="db-regions-datalist"
                value={cityRegion}
                onChange={(e) => handleCityRegionSelect(e.target.value)}
                placeholder={tr('Select or type region name')}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
              <datalist id="db-regions-datalist">
                {availableRegionNames.map((name) => (
                  <option key={name} value={name} />
                ))}
                {SOMALI_REGION_PRESETS.filter(
                  (p) => !availableRegionNames.some((n) => n.toLowerCase() === p.region.toLowerCase())
                ).map((preset) => (
                  <option key={preset.region} value={preset.region} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Short Hub Code (2–5 letters)')}
              </label>
              <input
                type="text"
                dir="ltr"
                maxLength={6}
                value={cityCode}
                onChange={(e) => {
                  setCityCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                  setCityCodeTouched(true);
                }}
                placeholder="MGQ"
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm uppercase text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Hub Classification')}
              </label>
              <select
                value={cityType}
                onChange={(e) => setCityType(e.target.value as SomaliHub['type'])}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              >
                <option value="hub">{tr('City Hub')}</option>
                <option value="port">{tr('Seaport')}</option>
                <option value="border">{tr('Border Crossing')}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Latitude (Optional GPS)')}
              </label>
              <input
                type="number"
                step="0.0001"
                min={-90}
                max={90}
                dir="ltr"
                value={cityLat}
                onChange={(e) => {
                  setCityLat(e.target.value);
                  setCityCoordsTouched(true);
                }}
                placeholder="2.0469"
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Longitude (Optional GPS)')}
              </label>
              <input
                type="number"
                step="0.0001"
                min={-180}
                max={180}
                dir="ltr"
                value={cityLng}
                onChange={(e) => {
                  setCityLng(e.target.value);
                  setCityCoordsTouched(true);
                }}
                placeholder="45.3182"
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {tr('Operational Notes (Optional)')}
            </label>
            <input
              type="text"
              maxLength={300}
              value={cityNotes}
              onChange={(e) => setCityNotes(e.target.value)}
              placeholder={tr('e.g. Main port gate, customs clearance hours, staging yard...')}
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
            />
          </div>

          <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-3 cursor-pointer">
            <div>
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                {tr('Active for Shipping Operations')}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {tr('When enabled, dispatchers and shippers can select this city as an origin or destination.')}
              </p>
            </div>
            <input
              type="checkbox"
              checked={cityActive}
              onChange={(e) => setCityActive(e.target.checked)}
              className="h-4 w-4 accent-[#0F4C81] shrink-0"
            />
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setShowCityModal(false);
                setEditingCity(null);
              }}
              className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-5 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>
                {busy
                  ? tr('Saving...')
                  : editingCity
                    ? tr('Save City Changes')
                    : tr('Add Operating City')}
              </span>
            </button>
          </div>
        </form>
      </FormModal>

      {/* MODAL: ADD / EDIT REGION */}
      <FormModal
        open={showRegionModal}
        onClose={() => {
          setShowRegionModal(false);
          setEditingRegion(null);
        }}
        title={editingRegion ? tr('Edit Region (Gobol)') : tr('Add Region (Gobol)')}
        subtitle={tr('Regions organize your shipping cities and default map coordinates across corridors.')}
        icon={<Globe className="h-4 w-4" />}
        size="md"
      >
        <form onSubmit={handleSaveRegion} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Region Name')}
              </label>
              <input
                type="text"
                required
                list="somali-region-presets-only"
                value={regName}
                onChange={(e) => {
                  const val = e.target.value;
                  setRegName(val);
                  if (!editingRegion && !regCodeTouched) {
                    setRegCode(suggestCode(val, 3));
                  }
                  const preset = SOMALI_REGION_PRESETS.find(
                    (p) => p.region.toLowerCase() === val.trim().toLowerCase()
                  );
                  if (preset && !editingRegion) {
                    setRegLat(String(preset.lat));
                    setRegLng(String(preset.lng));
                  }
                }}
                placeholder={tr('e.g. Sanaag, Awdal, Hiiraan')}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
              <datalist id="somali-region-presets-only">
                {SOMALI_REGION_PRESETS.map((p) => (
                  <option key={p.region} value={p.region} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Region Code (2–5 letters)')}
              </label>
              <input
                type="text"
                dir="ltr"
                maxLength={6}
                value={regCode}
                onChange={(e) => {
                  setRegCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                  setRegCodeTouched(true);
                }}
                placeholder="BNR"
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm uppercase text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Default Latitude')}
              </label>
              <input
                type="number"
                step="0.0001"
                min={-90}
                max={90}
                dir="ltr"
                value={regLat}
                onChange={(e) => setRegLat(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {tr('Default Longitude')}
              </label>
              <input
                type="number"
                step="0.0001"
                min={-180}
                max={180}
                dir="ltr"
                value={regLng}
                onChange={(e) => setRegLng(e.target.value)}
                className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {tr('Corridor Notes (Optional)')}
            </label>
            <input
              type="text"
              maxLength={300}
              value={regNotes}
              onChange={(e) => setRegNotes(e.target.value)}
              placeholder={tr('e.g. Northern coastal corridor, trade hub coverage...')}
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none"
            />
          </div>

          <label className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-3 cursor-pointer">
            <div>
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                {tr('Region Active')}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {tr('Active regions appear in city setup and corridor planning.')}
              </p>
            </div>
            <input
              type="checkbox"
              checked={regActive}
              onChange={(e) => setRegActive(e.target.checked)}
              className="h-4 w-4 accent-[#0F4C81] shrink-0"
            />
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setShowRegionModal(false);
                setEditingRegion(null);
              }}
              className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-5 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>
                {busy
                  ? tr('Saving...')
                  : editingRegion
                    ? tr('Save Region Changes')
                    : tr('Add Region')}
              </span>
            </button>
          </div>
        </form>
      </FormModal>

      {/* CONFIRM DELETE CITY */}
      <FormModal
        open={Boolean(deletingCity)}
        onClose={() => setDeletingCity(null)}
        title={tr('Delete Operating City')}
        subtitle={
          deletingCity
            ? `${deletingCity.name} (${deletingCity.code}) · ${deletingCity.region}`
            : undefined
        }
        icon={<AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />}
        size="sm"
      >
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 text-rose-900 dark:text-rose-200 leading-relaxed">
            {tr(
              'Are you sure you want to remove {0} from the operating corridor network? Existing shipment history will remain intact, but this city will no longer appear in new dispatch dropdowns.',
              deletingCity?.name || ''
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setDeletingCity(null)}
              className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDeleteCity()}
              className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{busy ? tr('Deleting...') : tr('Confirm Delete')}</span>
            </button>
          </div>
        </div>
      </FormModal>

      {/* CONFIRM DELETE REGION */}
      <FormModal
        open={Boolean(deletingRegion)}
        onClose={() => setDeletingRegion(null)}
        title={tr('Delete Region')}
        subtitle={
          deletingRegion ? `${deletingRegion.name} (${deletingRegion.code})` : undefined
        }
        icon={<AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />}
        size="sm"
      >
        {(() => {
          const linkedCount = deletingRegion
            ? (citiesByRegionName.get(deletingRegion.name.toLowerCase()) || []).length
            : 0;
          return (
            <div className="space-y-4 text-xs">
              <div
                className={`rounded-xl border p-3.5 leading-relaxed ${
                  linkedCount > 0
                    ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                    : 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
                }`}
              >
                {linkedCount > 0
                  ? tr(
                      '{0} still has {1} linked city(s). Please move or remove them first before deleting this region.',
                      deletingRegion?.name || '',
                      linkedCount
                    )
                  : tr(
                      'Are you sure you want to delete the {0} region?',
                      deletingRegion?.name || ''
                    )}
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDeletingRegion(null)}
                  className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {tr('Cancel')}
                </button>
                {linkedCount === 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteRegion()}
                    className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{busy ? tr('Deleting...') : tr('Confirm Delete')}</span>
                  </button>
                )}
              </div>
            </div>
          );
        })()}
      </FormModal>
    </div>
  );
};
