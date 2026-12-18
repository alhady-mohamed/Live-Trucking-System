import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Clock,
  Eye,
  Layers,
  MapPin,
  Package,
  Plus,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Webhook,
  X,
} from 'lucide-react';
import type { InventoryItem, RolePermissionMatrix, SomaliHub } from '../types/logistics.ts';
import { apiRequest } from '../lib/api.ts';
import { hasPermission } from '../lib/rbac.ts';
import { resolveOperatingHubs } from '../lib/somaliaCorridors.ts';
import { FormModal } from './FormModal.tsx';
import {
  BANNER_GLASS_PRIMARY_BTN,
  BANNER_GLASS_SECONDARY_BTN,
  PageTabBar,
} from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch, ToolbarSelect } from './PageToolbar.tsx';
import { useTranslation } from '../context/LocaleContext.tsx';

interface InventoryModuleProps {
  items: InventoryItem[];
  hubs?: SomaliHub[];
  webhookSecretConfigured: boolean;
  permissions: RolePermissionMatrix;
  onDataChanged: () => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
}

export const InventoryModule: React.FC<InventoryModuleProps> = ({
  items,
  hubs,
  webhookSecretConfigured,
  permissions,
  onDataChanged,
  searchQuery: controlledSearch,
  onSearchChange,
}) => {
  const { locale, tr, tVal } = useTranslation();
  const operatingHubs = useMemo(() => resolveOperatingHubs(hubs, true), [hubs]);
  const [activeTab, setActiveTab] = useState<'all' | 'low_stock'>('all');
  const [hubFilter, setHubFilter] = useState('All');
  const [localSkuQuery, setLocalSkuQuery] = useState('');
  const skuQuery = controlledSearch !== undefined ? controlledSearch : localSkuQuery;
  const setSkuQuery = onSearchChange ?? setLocalSkuQuery;
  const [showAddSkuModal, setShowAddSkuModal] = useState(false);
  const [showWmsModal, setShowWmsModal] = useState(false);
  const [viewingItem, setViewingItem] = useState<InventoryItem | null>(null);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [editOnHand, setEditOnHand] = useState('0');
  const [editReserved, setEditReserved] = useState('0');
  const [editThreshold, setEditThreshold] = useState('0');
  const [editZone, setEditZone] = useState('');

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Food Staples');
  const [hubCity, setHubCity] = useState('Muqdisho');
  const [warehouseZone, setWarehouseZone] = useState('Port Shed A-01');
  const [unit, setUnit] = useState('pallets');
  const [quantityOnHand, setQuantityOnHand] = useState('120');
  const [reorderThreshold, setReorderThreshold] = useState('40');

  // Inbound WMS Webhook Simulator
  const [wmsSku, setWmsSku] = useState(items[1]?.sku || items[0]?.sku || 'BBO-COLD-VAX');
  const [wmsDelta, setWmsDelta] = useState('-10');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canWrite = hasPermission(permissions, 'inventory', 'stock', 'write');
  const canUpdate = hasPermission(permissions, 'inventory', 'stock', 'update');

  const filtered = useMemo(() => {
    const q = skuQuery.trim().toLowerCase();
    return items.filter((i) => {
      if (hubFilter !== 'All' && i.hubCity !== hubFilter) return false;
      if (activeTab === 'low_stock' && i.quantityOnHand >= i.reorderThreshold) return false;
      if (!q) return true;
      return (
        i.sku.toLowerCase().includes(q) ||
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        i.warehouseZone.toLowerCase().includes(q)
      );
    });
  }, [items, hubFilter, activeTab, skuQuery]);

  const kpis = useMemo(() => {
    let totalUnitsOnHand = 0;
    let totalReserved = 0;
    let lowStock = 0;
    let wmsSynced = 0;
    const hubs = new Set<string>();

    for (const item of items) {
      totalUnitsOnHand += item.quantityOnHand;
      totalReserved += item.reservedQty;
      if (item.quantityOnHand < item.reorderThreshold) lowStock += 1;
      if (item.source === 'wms_webhook') wmsSynced += 1;
      if (item.hubCity) hubs.add(item.hubCity);
    }

    return {
      totalSkus: items.length,
      totalUnitsOnHand,
      totalReserved,
      lowStockCount: lowStock,
      nominalCount: items.length - lowStock,
      activeHubCount: hubs.size,
      wmsSyncedCount: wmsSynced,
    };
  }, [items]);

  const lowStockCount = kpis.lowStockCount;

  const liveViewingItem = useMemo(
    () => (viewingItem ? items.find((i) => i.id === viewingItem.id) ?? viewingItem : null),
    [viewingItem, items]
  );

  useEffect(() => {
    if (!viewingItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewingItem(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewingItem]);

  const openEditModal = (item: InventoryItem) => {
    setEditingItem(item);
    setEditOnHand(String(item.quantityOnHand));
    setEditReserved(String(item.reservedQty));
    setEditThreshold(String(item.reorderThreshold));
    setEditZone(item.warehouseZone);
  };

  const openWmsForSku = (targetSku: string) => {
    setWmsSku(targetSku);
    setShowWmsModal(true);
  };

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/inventory/${editingItem.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          quantityOnHand: Number(editOnHand),
          reservedQty: Number(editReserved),
          reorderThreshold: Number(editThreshold),
          warehouseZone: editZone.trim() || editingItem.warehouseZone,
        }),
      });
      setFeedback(tr('Updated stock levels for {0}.', editingItem.sku));
      setEditingItem(null);
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('Stock update failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddSku = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/inventory', {
        method: 'POST',
        body: JSON.stringify({
          sku,
          name,
          category,
          hubCity,
          warehouseZone,
          unit,
          quantityOnHand: Number(quantityOnHand),
          reservedQty: 0,
          reorderThreshold: Number(reorderThreshold),
        }),
      });
      setSku('');
      setName('');
      setShowAddSkuModal(false);
      setFeedback(tr('Added new SKU to hub warehouse ledger.'));
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('Failed to create SKU.'));
    } finally {
      setBusy(false);
    }
  };

  const handleTriggerWmsWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ item: InventoryItem; lowStockTriggered: boolean }>(
        '/api/webhooks/inventory/store-command',
        {
          method: 'POST',
          body: JSON.stringify({
            sku: wmsSku,
            delta: Number(wmsDelta),
          }),
        }
      );
      setShowWmsModal(false);
      const lowSuffix = res.lowStockTriggered ? ` (${tr('LowStock alert triggered')})` : '';
      setFeedback(
        tr('WMS Store Command synced {0} -> {1} {2}{3}.', res.item.sku, res.item.quantityOnHand, tVal(res.item.unit), lowSuffix)
      );
      onDataChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : tr('WMS sync failed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageTabBar
        icon={Boxes}
        title={tr('Warehouse & Hub Inventory')}
        subtitle={tr('Track corridor warehouse stock levels, reorder thresholds, and inbound WMS webhook syncs.')}
        tabs={[
          {
            id: 'all',
            label: tr('All Warehouse Stock'),
            icon: Boxes,
            count: items.length,
          },
          {
            id: 'low_stock',
            label: tr('Low Stock Alerts'),
            icon: AlertTriangle,
            count: lowStockCount,
            highlight: lowStockCount > 0 ? 'warning' : undefined,
          },
        ]}
        activeTab={activeTab}
        onChange={setActiveTab}
        actions={
          <>
            {canUpdate && (
              <button
                type="button"
                onClick={() => setShowWmsModal(true)}
                className={BANNER_GLASS_SECONDARY_BTN}
              >
                <Webhook className="h-3.5 w-3.5 text-sky-200" />
                <span>{tr('WMS Webhook Sync')}</span>
              </button>
            )}
            {canWrite && (
              <button
                type="button"
                onClick={() => setShowAddSkuModal(true)}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{tr('Add Warehouse SKU')}</span>
              </button>
            )}
          </>
        }
      />

      {/* Executive KPI Summary Strip */}
      <section
        aria-label={tr('Warehouse inventory summary')}
        className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden grid grid-cols-2 lg:grid-cols-4"
      >
        <div className="px-4 sm:px-5 py-3.5 border-e border-b lg:border-b-0 border-slate-200/80 dark:border-slate-800/80">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Warehouse SKUs')}</p>
          <p className="mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {kpis.totalSkus}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {tr('{0} active corridor hub(s)', kpis.activeHubCount)}
          </p>
        </div>
        <div className="px-4 sm:px-5 py-3.5 border-b lg:border-b-0 lg:border-e border-slate-200/80 dark:border-slate-800/80">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Total Units On Hand')}</p>
          <p className="mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#0F4C81] dark:text-sky-400">
            {kpis.totalUnitsOnHand.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {tr('{0} reserved in sheds', kpis.totalReserved.toLocaleString())}
          </p>
        </div>
        <div className="px-4 sm:px-5 py-3.5 border-e border-slate-200/80 dark:border-slate-800/80">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Healthy Stock')}</p>
          <p className="mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {kpis.nominalCount}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {tr('{0} WMS webhook synced', kpis.wmsSyncedCount)}
          </p>
        </div>
        <div className="px-4 sm:px-5 py-3.5">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Low Stock Alerts')}</p>
          <p
            className={`mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums ${
              kpis.lowStockCount > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {kpis.lowStockCount}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {kpis.lowStockCount > 0 ? tr('Below reorder threshold') : tr('All SKUs above threshold')}
          </p>
        </div>
      </section>

      {/* Unified Warehouse Search & Hub Filter Toolbar */}
      <PageToolbar meta={tr('{0} of {1} SKU(s)', filtered.length, items.length)}>
        <ToolbarSearch
          value={skuQuery}
          onChange={setSkuQuery}
          placeholder={tr('Search SKU, item name, category, or zone...')}
        />
        <ToolbarSelect
          ariaLabel={tr('Filter by Somali Hub')}
          value={hubFilter}
          onChange={setHubFilter}
        >
          <option value="All">{tr('All Somali Hubs ({0})', items.length)}</option>
          {operatingHubs.map((h) => (
            <option key={h.id} value={h.name}>
              {h.name} ({h.region})
            </option>
          ))}
        </ToolbarSelect>
      </PageToolbar>

      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] px-4 py-3 text-xs text-slate-800 dark:text-slate-200 shadow-2xs"
        >
          <span className="font-medium">{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label={tr('Dismiss message')}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Inventory Table */}
      <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-x-auto">
        <table className="w-full text-start text-xs">
          <thead className="border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3 font-semibold">{tr('SKU & Commodity')}</th>
              <th className="px-4 py-3 font-semibold">{tr('Hub & Zone')}</th>
              <th className="px-4 py-3 font-semibold text-end">{tr('On Hand')}</th>
              <th className="px-4 py-3 font-semibold text-end">{tr('Reserved')}</th>
              <th className="px-4 py-3 font-semibold text-end">{tr('Reorder At')}</th>
              <th className="px-4 py-3 font-semibold">{tr('Status')}</th>
              <th className="px-4 py-3 font-semibold text-end">{tr('Actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center">
                  <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-400">
                      <Boxes className="h-5 w-5" />
                    </div>
                    <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {items.length === 0 ? tr('No warehouse SKUs registered') : tr('No matching inventory SKUs')}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {items.length === 0
                        ? tr('Add your first warehouse SKU to begin tracking hub stock and reorder alerts.')
                        : tr('Try clearing your search term or switching the Somali hub filter.')}
                    </p>
                    {(skuQuery || hubFilter !== 'All' || activeTab === 'low_stock') ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSkuQuery('');
                          setHubFilter('All');
                          setActiveTab('all');
                        }}
                        className="mt-1 h-8 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {tr('Reset Filters')}
                      </button>
                    ) : canWrite ? (
                      <button
                        type="button"
                        onClick={() => setShowAddSkuModal(true)}
                        className="mt-1 h-8 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3 text-xs font-semibold text-white hover:bg-[#0C3D68] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{tr('Add Warehouse SKU')}</span>
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ) : (
              filtered.map((item) => {
                const isOut = item.quantityOnHand === 0;
                const isLow = item.quantityOnHand < item.reorderThreshold;
                const available = Math.max(0, item.quantityOnHand - item.reservedQty);
                const thresholdDenom = Math.max(1, item.reorderThreshold * 2);
                const fillPct = Math.min(100, Math.round((item.quantityOnHand / thresholdDenom) * 100));

                return (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-900/45 transition-colors group"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-9 w-9 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-center text-[#0F4C81] dark:text-sky-400 shrink-0">
                          <Package className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              dir="ltr"
                              onClick={() => setViewingItem(item)}
                              className="font-mono font-semibold text-slate-900 dark:text-slate-100 hover:text-[#0F4C81] dark:hover:text-sky-400 transition-colors text-start cursor-pointer"
                            >
                              {item.sku}
                            </button>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {tVal(item.category)}
                            </span>
                          </div>
                          <p className="font-medium text-slate-700 dark:text-slate-300 truncate max-w-xs">
                            {item.name}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{item.hubCity}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {item.warehouseZone} · {item.source === 'wms_webhook' ? tr('WMS Webhook') : tr('Manual Ledger')}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-end whitespace-nowrap">
                      <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {item.quantityOnHand.toLocaleString()}{' '}
                        <span className="font-normal text-slate-500 dark:text-slate-400">{tVal(item.unit)}</span>
                      </p>
                      <div className="mt-1 ms-auto w-20 h-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            isOut
                              ? 'bg-rose-600 dark:bg-rose-500'
                              : isLow
                              ? 'bg-amber-500 dark:bg-amber-400'
                              : 'bg-emerald-600 dark:bg-emerald-500'
                          }`}
                          style={{ width: `${fillPct}%` }}
                        />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-end whitespace-nowrap">
                      <p className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                        {item.reservedQty.toLocaleString()}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                        {tr('{0} free', available.toLocaleString())}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-end font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {item.reorderThreshold.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 font-semibold ${
                          isOut
                            ? 'text-rose-700 dark:text-rose-400'
                            : isLow
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {isLow ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{isOut ? tr('Out of Stock') : isLow ? tr('Low Stock') : tr('Nominal')}</span>
                      </span>
                      <p dir="ltr" className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                        {new Date(item.lastSyncedAt).toLocaleDateString(locale)}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-end whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setViewingItem(item)}
                          title={tr('View SKU dossier & stock breakdown')}
                          aria-label={tr('View details for {0}', item.sku)}
                          className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 transition-all cursor-pointer shadow-2xs"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {canUpdate && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              title={tr('Adjust stock levels & zone')}
                              aria-label={tr('Adjust stock for {0}', item.sku)}
                              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 transition-all cursor-pointer shadow-2xs"
                            >
                              <SlidersHorizontal className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openWmsForSku(item.sku)}
                              title={tr('Sync via WMS webhook')}
                              aria-label={tr('Sync {0} via WMS webhook', item.sku)}
                              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-800 transition-all cursor-pointer shadow-2xs"
                            >
                              <Webhook className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* POPUP MODAL 1: ADD HUB WAREHOUSE SKU */}
      <FormModal
        open={showAddSkuModal}
        onClose={() => setShowAddSkuModal(false)}
        title={tr('Add Hub Warehouse SKU')}
        subtitle={tr('Register a new commodity SKU in a regional Somalia logistics hub warehouse.')}
        icon={<Plus className="h-4 w-4" />}
        size="md"
      >
        <form onSubmit={handleAddSku} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('SKU Code')}
              </label>
              <input
                type="text"
                required
                dir="ltr"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="e.g. GGR-FUEL-200"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Hub City')}
              </label>
              <select
                value={hubCity}
                onChange={(e) => setHubCity(e.target.value)}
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
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr('Commodity Name')}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tr('e.g. Commercial Diesel Drums')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Warehouse Zone')}
              </label>
              <input
                type="text"
                value={warehouseZone}
                onChange={(e) => setWarehouseZone(e.target.value)}
                placeholder={tr('Port Shed A-01')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Category')}
              </label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder={tr('Food Staples')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Unit')}
              </label>
              <input
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder={tr('pallets')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Initial On-Hand')}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={quantityOnHand}
                onChange={(e) => setQuantityOnHand(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Reorder Threshold')}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={reorderThreshold}
                onChange={(e) => setReorderThreshold(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowAddSkuModal(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              {busy ? tr('Adding...') : tr('Add Inventory SKU')}
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 2: INBOUND WMS STORE-COMMAND WEBHOOK */}
      <FormModal
        open={showWmsModal}
        onClose={() => setShowWmsModal(false)}
        title={tr('Inbound WMS Store-Command Webhook')}
        subtitle={tr('HMAC Secret: {0}', webhookSecretConfigured ? tr('Configured') : tr('Bearer Fallback'))}
        icon={<Webhook className="h-4 w-4" />}
        size="md"
      >
        <form onSubmit={handleTriggerWmsWebhook} className="space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-400 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
            {tr('Endpoint:')}{' '}
            <span dir="ltr" className="font-mono text-slate-900 dark:text-slate-100 inline-block">
              POST /api/webhooks/inventory/store-command
            </span>
            . {tr('Verified via')}{' '}
            <span dir="ltr" className="font-mono inline-block">x-webhook-signature</span>{' '}
            {tr('(HMAC-SHA256) or an authorized Bearer session.')}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Target SKU')}
              </label>
              <select
                dir="ltr"
                value={wmsSku}
                onChange={(e) => setWmsSku(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs"
              >
                {items.map((i) => (
                  <option key={i.id} value={i.sku}>
                    {i.sku} ({i.hubCity})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Stock Delta (+/-)')}
              </label>
              <input
                type="number"
                required
                dir="ltr"
                value={wmsDelta}
                onChange={(e) => setWmsDelta(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowWmsModal(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy || !canUpdate}
              className="rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              {busy ? tr('Syncing...') : tr('Send WMS Stock Adjustment')}
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 3: ADJUST STOCK LEVELS */}
      <FormModal
        open={Boolean(editingItem)}
        onClose={() => setEditingItem(null)}
        title={tr('Adjust Stock Levels')}
        subtitle={
          editingItem
            ? `${editingItem.sku} · ${editingItem.name} (${editingItem.hubCity})`
            : undefined
        }
        icon={<SlidersHorizontal className="h-4 w-4" />}
        size="sm"
      >
        <form onSubmit={handleSaveAdjustment} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('On-Hand Quantity ({0})', tVal(editingItem?.unit || ''))}
              </label>
              <input
                type="number"
                min={0}
                required
                dir="ltr"
                value={editOnHand}
                onChange={(e) => setEditOnHand(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Warehouse Zone')}
              </label>
              <input
                type="text"
                required
                value={editZone}
                onChange={(e) => setEditZone(e.target.value)}
                placeholder={tr('Port Shed A-01')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Reserved Qty')}
              </label>
              <input
                type="number"
                min={0}
                required
                dir="ltr"
                value={editReserved}
                onChange={(e) => setEditReserved(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Reorder Threshold')}
              </label>
              <input
                type="number"
                min={0}
                required
                dir="ltr"
                value={editThreshold}
                onChange={(e) => setEditThreshold(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setEditingItem(null)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{busy ? tr('Saving...') : tr('Save Stock Levels')}</span>
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 4: WAREHOUSE SKU DOSSIER VIEW */}
      {liveViewingItem && (() => {
        const isOut = liveViewingItem.quantityOnHand === 0;
        const isLow = liveViewingItem.quantityOnHand < liveViewingItem.reorderThreshold;
        const availableQty = Math.max(0, liveViewingItem.quantityOnHand - liveViewingItem.reservedQty);
        const headroom = liveViewingItem.quantityOnHand - liveViewingItem.reorderThreshold;
        const denom = Math.max(1, liveViewingItem.quantityOnHand, liveViewingItem.reorderThreshold * 2);
        const availablePct = Math.min(100, Math.round((availableQty / denom) * 100));
        const reservedPct = Math.min(100 - availablePct, Math.round((liveViewingItem.reservedQty / denom) * 100));

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={tr('Warehouse SKU details for {0}', liveViewingItem.sku)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setViewingItem(null);
            }}
          >
            <div className="w-full max-w-2xl rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
              {/* Header */}
              <div className="px-5 sm:px-6 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-start justify-between gap-4 shrink-0">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="h-12 w-12 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-[#EFF6FC] dark:bg-[#0F4C81]/25 flex items-center justify-center text-[#0F4C81] dark:text-sky-400 shrink-0">
                    <Package className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                        {liveViewingItem.name}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold ${
                          isOut
                            ? 'text-rose-700 dark:text-rose-400'
                            : isLow
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {isLow ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{isOut ? tr('Out of Stock') : isLow ? tr('Low Stock') : tr('Nominal')}</span>
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span dir="ltr" className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                        {liveViewingItem.sku}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#0F4C81] dark:text-sky-400">
                        {liveViewingItem.hubCity}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{tVal(liveViewingItem.category)}</span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingItem(null)}
                  aria-label={tr('Close SKU details')}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs">
                {/* 1. Stock Telemetry Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 bg-slate-50/50 dark:bg-slate-950/35">
                  <div className="px-5 py-3.5 border-e border-b sm:border-b-0 border-slate-200/80 dark:border-slate-800/80">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('On Hand')}</p>
                    <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      <span dir="ltr">{liveViewingItem.quantityOnHand.toLocaleString(locale)}</span>
                      <span className="ms-1 text-xs font-normal text-slate-400">{tVal(liveViewingItem.unit)}</span>
                    </p>
                  </div>
                  <div className="px-5 py-3.5 border-b sm:border-b-0 sm:border-e border-slate-200/80 dark:border-slate-800/80">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Available Free')}</p>
                    <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      <span dir="ltr">{availableQty.toLocaleString(locale)}</span>
                      <span className="ms-1 text-xs font-normal text-slate-400">{tVal(liveViewingItem.unit)}</span>
                    </p>
                  </div>
                  <div className="px-5 py-3.5 border-e border-slate-200/80 dark:border-slate-800/80">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Reserved')}</p>
                    <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#0F4C81] dark:text-sky-400">
                      <span dir="ltr">{liveViewingItem.reservedQty.toLocaleString(locale)}</span>
                      <span className="ms-1 text-xs font-normal text-slate-400">{tVal(liveViewingItem.unit)}</span>
                    </p>
                  </div>
                  <div className="px-5 py-3.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Reorder At')}</p>
                    <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      <span dir="ltr">{liveViewingItem.reorderThreshold.toLocaleString(locale)}</span>
                      <span className="ms-1 text-xs font-normal text-slate-400">{tVal(liveViewingItem.unit)}</span>
                    </p>
                  </div>
                </div>

                {/* 2. Stock Allocation & Threshold Health Bar */}
                <div className="p-5 sm:p-6 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {tr('Stock Allocation & Threshold Margin')}
                    </h4>
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums ${
                        headroom < 0
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {headroom >= 0
                        ? tr('+{0} {1} above reorder point', headroom.toLocaleString(locale), tVal(liveViewingItem.unit))
                        : tr('{0} {1} below reorder point', Math.abs(headroom).toLocaleString(locale), tVal(liveViewingItem.unit))}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                    <div
                      className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all"
                      style={{ width: `${availablePct}%` }}
                      title={tr('Available: {0} {1}', availableQty, tVal(liveViewingItem.unit))}
                    />
                    <div
                      className="h-full bg-[#0F4C81] dark:bg-sky-500 transition-all"
                      style={{ width: `${reservedPct}%` }}
                      title={tr('Reserved: {0} {1}', liveViewingItem.reservedQty, tVal(liveViewingItem.unit))}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-xs bg-emerald-600 dark:bg-emerald-500" />
                      <span>{tr('Available ({0})', availableQty.toLocaleString(locale))}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-xs bg-[#0F4C81] dark:bg-sky-500" />
                      <span>{tr('Reserved ({0})', liveViewingItem.reservedQty.toLocaleString(locale))}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-xs bg-slate-300 dark:bg-slate-700" />
                      <span>{tr('Target Buffer ({0})', denom.toLocaleString(locale))}</span>
                    </span>
                  </div>
                </div>

                {/* 3. Warehouse Location & Sync Telemetry Grid */}
                <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-3">
                    <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {tr('01. Warehouse & Corridor Station')}
                    </h4>
                    <dl className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <MapPin className="h-3.5 w-3.5" />
                          <span>{tr('Corridor Hub')}</span>
                        </dt>
                        <dd className="font-semibold text-slate-900 dark:text-slate-100 text-end">
                          {liveViewingItem.hubCity}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Layers className="h-3.5 w-3.5" />
                          <span>{tr('Storage Zone')}</span>
                        </dt>
                        <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                          {liveViewingItem.warehouseZone}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Boxes className="h-3.5 w-3.5" />
                          <span>{tr('Category & Unit')}</span>
                        </dt>
                        <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                          {tVal(liveViewingItem.category)} · {tVal(liveViewingItem.unit)}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="space-y-3">
                    <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {tr('02. Ledger & Sync Telemetry')}
                    </h4>
                    <dl className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Webhook className="h-3.5 w-3.5" />
                          <span>{tr('Sync Source')}</span>
                        </dt>
                        <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                          {liveViewingItem.source === 'wms_webhook'
                            ? tr('WMS Store-Command Webhook')
                            : tr('Manual Warehouse Ledger')}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Clock className="h-3.5 w-3.5" />
                          <span>{tr('Last Synced')}</span>
                        </dt>
                        <dd dir="ltr" className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-end">
                          {new Date(liveViewingItem.lastSyncedAt).toLocaleString(locale)}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>{tr('Ledger ID')}</span>
                        </dt>
                        <dd dir="ltr" className="font-mono tabular-nums text-slate-700 dark:text-slate-300 text-end">
                          {liveViewingItem.id}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              </div>

              {/* Footer Actions */}
              <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  {canUpdate && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const target = liveViewingItem;
                          setViewingItem(null);
                          openEditModal(target);
                        }}
                        className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] hover:bg-[#0C3D68] px-3.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        <span>{tr('Adjust Stock Levels')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const targetSku = liveViewingItem.sku;
                          setViewingItem(null);
                          openWmsForSku(targetSku);
                        }}
                        className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <Webhook className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
                        <span>{tr('WMS Sync')}</span>
                      </button>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setViewingItem(null)}
                  className="h-9 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {tr('Close')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
