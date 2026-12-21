import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  CloudOff,
  Database,
  Download,
  Eraser,
  Eye,
  FileSignature,
  FileText,
  MapPin,
  Package,
  Paperclip,
  RefreshCw,
  Truck,
  Upload,
  User,
} from 'lucide-react';
import type {
  EpodAttachment,
  EpodAttachmentType,
  EpodSubmission,
  RolePermissionMatrix,
  Shipment,
} from '../types/logistics.ts';
import { apiRequest } from '../lib/api.ts';
import { downloadEpodReceiptPdf } from '../lib/exports.ts';
import {
  enqueueOfflineEpod,
  type QueuedEpodPayload,
} from '../lib/offlineQueue.ts';
import { hasPermission } from '../lib/rbac.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { FormModal } from './FormModal.tsx';
import {
  BANNER_GLASS_PRIMARY_BTN,
  BANNER_GLASS_SECONDARY_BTN,
  PageTabBar,
  type PageTabItem,
} from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch } from './PageToolbar.tsx';
import { ToolbarDataMenu } from './ToolbarDataMenu.tsx';
import { useTranslation } from '../context/LocaleContext.tsx';

interface DriverEpodPortalProps {
  shipments: Shipment[];
  epods: EpodSubmission[];
  pendingQueue: QueuedEpodPayload[];
  companyName: string;
  permissions: RolePermissionMatrix;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onDataChanged: () => void;
  onSyncQueue: () => void;
}

export const DriverEpodPortal: React.FC<DriverEpodPortalProps> = ({
  shipments,
  epods,
  pendingQueue,
  companyName,
  permissions,
  searchQuery: controlledSearch,
  onSearchChange,
  onDataChanged,
  onSyncQueue,
}) => {
  const { locale, tr, tStatus, tVal } = useTranslation();
  const isOnline = useOnlineStatus();
  const canReadCapture = hasPermission(permissions, 'epod', 'capture', 'read');
  const canCapture = hasPermission(permissions, 'epod', 'capture', 'write');
  const canSyncOffline = hasPermission(permissions, 'epod', 'capture', 'update');
  const canReadReceipts = hasPermission(permissions, 'epod', 'receipts', 'read');
  const [activeTab, setActiveTab] = useState<'capture' | 'receipts'>(
    canReadCapture || canCapture ? 'capture' : 'receipts'
  );

  useEffect(() => {
    const allowed: Array<'capture' | 'receipts'> = [];
    if (canReadCapture || canCapture) allowed.push('capture');
    if (canReadReceipts) allowed.push('receipts');
    if (allowed.length > 0 && !allowed.includes(activeTab)) {
      setActiveTab(allowed[0]);
    }
  }, [canReadCapture, canCapture, canReadReceipts, activeTab]);
  const [localSearch, setLocalSearch] = useState('');
  const epodQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setEpodQuery = onSearchChange ?? setLocalSearch;

  const openShipments = shipments.filter((s) => s.status !== 'Delivered');
  const filteredOpenShipments = openShipments.filter((s) => {
    const q = epodQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      s.trackingCode.toLowerCase().includes(q) ||
      s.driverName.toLowerCase().includes(q) ||
      s.vehiclePlate.toLowerCase().includes(q) ||
      s.originCity.toLowerCase().includes(q) ||
      s.destinationCity.toLowerCase().includes(q)
    );
  });
  const filteredEpods = epods.filter((ep) => {
    const q = epodQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      ep.trackingCode.toLowerCase().includes(q) ||
      ep.recipientName.toLowerCase().includes(q) ||
      ep.recipientTitle.toLowerCase().includes(q)
    );
  });
  const [shipmentId, setShipmentId] = useState(openShipments[0]?.id || shipments[0]?.id || '');
  const [recipientName, setRecipientName] = useState('');
  const [recipientTitle, setRecipientTitle] = useState('Warehouse Supervisor');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [attachmentType, setAttachmentType] = useState<EpodAttachmentType>('bol');
  const [attachments, setAttachments] = useState<EpodAttachment[]>([]);
  const [showCaptureModal, setShowCaptureModal] = useState(false);
  const [showOfflineQueueModal, setShowOfflineQueueModal] = useState(false);
  const [viewingShipment, setViewingShipment] = useState<Shipment | null>(null);
  const [viewingEpod, setViewingEpod] = useState<EpodSubmission | null>(null);
  const [hasSignature, setHasSignature] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const openCaptureModal = (targetShipmentId?: string) => {
    if (targetShipmentId) {
      setShipmentId(targetShipmentId);
    } else if (!shipmentId && (openShipments[0] || shipments[0])) {
      setShipmentId(openShipments[0]?.id || shipments[0]?.id || '');
    }
    setGpsCoords(null);
    setHasSignature(false);
    setShowCaptureModal(true);
  };

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    if (!shipmentId && openShipments[0]) {
      setShipmentId(openShipments[0].id);
    }
  }, [openShipments, shipmentId]);

  const getPointerCoords = (e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    if ('touches' in e && e.touches.length > 0) {
      return {
        x: (e.touches[0].clientX - rect.left) * scaleX,
        y: (e.touches[0].clientY - rect.top) * scaleY,
      };
    }
    const me = e as React.MouseEvent;
    return {
      x: (me.clientX - rect.left) * scaleX,
      y: (me.clientY - rect.top) * scaleY,
    };
  };

  const startDraw = (e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    drawingRef.current = true;
    const pt = getPointerCoords(e);
    ctx.strokeStyle = '#0F4C81';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  };

  const moveDraw = (e: React.MouseEvent | React.TouchEvent) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getPointerCoords(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    setHasSignature(true);
  };

  const endDraw = () => {
    drawingRef.current = false;
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasSignature(false);
  };

  const captureGps = () => {
    const selected = shipments.find((s) => s.id === shipmentId);
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGpsCoords({
            lat: Number(pos.coords.latitude.toFixed(5)),
            lng: Number(pos.coords.longitude.toFixed(5)),
          });
          setFeedback(tr('Captured device GPS coordinates.'));
        },
        () => {
          if (selected) {
            setGpsCoords(selected.destinationCoords);
            setFeedback(tr('Device GPS unavailable; locked to {0} hub coordinates.', selected.destinationCity));
          }
        },
        { timeout: 4000 }
      );
    } else if (selected) {
      setGpsCoords(selected.destinationCoords);
    }
  };

  const handleFileAttach = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const file = files[0];
    if (file.size > 2 * 1024 * 1024) {
      setFeedback(tr('Attachment must be under 2 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAttachments((prev) => [
          ...prev,
          {
            id: `att-${Date.now()}`,
            type: attachmentType,
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            dataUrl: reader.result as string,
          },
        ]);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmitEpod = async (e: React.FormEvent) => {
    e.preventDefault();
    const selected = shipments.find((s) => s.id === shipmentId);
    if (!selected) {
      setFeedback(tr('Select a shipment to submit ePOD.'));
      return;
    }
    if (!hasSignature || !canvasRef.current) {
      setFeedback(tr('Recipient digital signature is required on the pad.'));
      return;
    }

    const payload: QueuedEpodPayload = {
      clientMutationId: `epod-${selected.trackingCode}-${Date.now()}`,
      shipmentId: selected.id,
      trackingCode: selected.trackingCode,
      recipientName: recipientName.trim(),
      recipientTitle: recipientTitle.trim() || 'Receiving Officer',
      deliveryNotes: deliveryNotes.trim(),
      signatureDataUrl: canvasRef.current.toDataURL('image/png'),
      gpsCoords: gpsCoords ?? selected.destinationCoords,
      attachments,
      submittedAt: new Date().toISOString(),
    };

    setBusy(true);
    setFeedback(null);

    if (!isOnline) {
      await enqueueOfflineEpod(payload);
      clearSignature();
      setRecipientName('');
      setDeliveryNotes('');
      setAttachments([]);
      setShowCaptureModal(false);
      setFeedback(tr('Offline: ePOD for {0} queued in IndexedDB and will auto-sync when online.', selected.trackingCode));
      onSyncQueue();
      setBusy(false);
      return;
    }

    try {
      await apiRequest('/api/epods', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      clearSignature();
      setRecipientName('');
      setDeliveryNotes('');
      setAttachments([]);
      setShowCaptureModal(false);
      setFeedback(
        tr('Verified ePOD recorded for {0}. Truck {1} automatically returned to Available.', selected.trackingCode, selected.vehiclePlate)
      );
      onDataChanged();
    } catch {
      await enqueueOfflineEpod(payload);
      setShowCaptureModal(false);
      setFeedback(tr('Connection interrupted: ePOD queued locally in IndexedDB ({0}).', payload.clientMutationId));
      onSyncQueue();
    } finally {
      setBusy(false);
    }
  };

  const epodTabs: PageTabItem<'capture' | 'receipts'>[] = [
    ...(canReadCapture || canCapture
      ? [
          {
            id: 'capture' as const,
            label: tr('Signature & Delivery Capture'),
            icon: FileSignature,
            count: openShipments.length,
          },
        ]
      : []),
    ...(canReadReceipts
      ? [
          {
            id: 'receipts' as const,
            label: tr('Verified ePOD Receipts'),
            icon: CheckCircle2,
            count: epods.length,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <PageTabBar
        icon={FileSignature}
        title={tr('Driver Digital ePOD & Receipts')}
        subtitle={tr('Capture recipient signatures, GPS delivery verification, and offline-resilient proof documents.')}
        tabs={epodTabs}
        activeTab={activeTab}
        onChange={setActiveTab}
        meta={
          !isOnline ? (
            <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-semibold">
              <CloudOff className="h-3.5 w-3.5" />
              <span>{tr('Offline Queue Ready')}</span>
            </span>
          ) : undefined
        }
        actions={
          <>
            {pendingQueue.length > 0 && (canSyncOffline || canCapture) && (
              <button
                type="button"
                onClick={onSyncQueue}
                className={BANNER_GLASS_SECONDARY_BTN}
              >
                <RefreshCw className="h-3.5 w-3.5 text-sky-200" />
                <span>{tr('Sync {0} Queued ePOD', pendingQueue.length)}</span>
              </button>
            )}
            {canCapture && (
              <button
                type="button"
                onClick={() => openCaptureModal()}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <FileSignature className="h-3.5 w-3.5" />
                <span>{tr('Capture Digital ePOD')}</span>
              </button>
            )}
          </>
        }
        toolbarActions={
          <ToolbarDataMenu
            exportConfig={
              activeTab === 'capture'
                ? {
                    fileNameBase: 'sahan-xamuul-pending-epod',
                    pdfTitle: 'Active Deliveries Awaiting ePOD',
                    companyName,
                    headers: [
                      'Tracking Code',
                      'Origin',
                      'Destination',
                      'Cargo',
                      'Shipper',
                      'Vehicle Plate',
                      'Driver',
                      'Status',
                    ],
                    rows: filteredOpenShipments.map((s) => [
                      s.trackingCode,
                      s.originCity,
                      s.destinationCity,
                      s.cargoTitle,
                      s.customerName,
                      s.vehiclePlate,
                      s.driverName,
                      s.status,
                    ]),
                  }
                : {
                    fileNameBase: 'sahan-xamuul-verified-epods',
                    pdfTitle: 'Verified Electronic Proof of Delivery Receipts',
                    companyName,
                    headers: [
                      'Receipt ID',
                      'Tracking Code',
                      'Recipient Name',
                      'Recipient Role',
                      'Submitted By',
                      'Submitted At',
                      'Verified',
                    ],
                    rows: filteredEpods.map((ep) => [
                      ep.id,
                      ep.trackingCode,
                      ep.recipientName,
                      ep.recipientTitle,
                      ep.submittedBy,
                      new Date(ep.submittedAt).toLocaleString(locale),
                      ep.verified ? 'Verified' : 'Pending',
                    ]),
                  }
            }
          />
        }
      />

      {feedback && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs text-slate-800 dark:text-slate-200">
          {feedback}
        </div>
      )}

      {activeTab === 'capture' && canCapture && (
        <div className="space-y-4">
          <PageToolbar
            meta={tr('{0} active shipment(s) ready', filteredOpenShipments.length)}
            actions={
              <button
                type="button"
                onClick={() => setShowOfflineQueueModal(true)}
                className="h-9 inline-flex items-center gap-1.5 rounded-xl border border-slate-200/85 dark:border-white/20 bg-white/70 dark:bg-white/[0.08] px-3 text-xs font-semibold text-slate-700 dark:text-slate-100 hover:bg-white dark:hover:bg-white/[0.14] hover:border-[#0F4C81]/30 dark:hover:border-sky-400/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Database className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
                <span>{tr('Offline Sync Queue')}</span>
                <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-300">
                  ({pendingQueue.length})
                </span>
              </button>
            }
          >
            <ToolbarSearch
              value={epodQuery}
              onChange={setEpodQuery}
              placeholder={tr('Search tracking code, plate, driver, or city...')}
              className="w-full sm:w-96"
            />
          </PageToolbar>

          {/* Active Shipments Awaiting Delivery Sign-Off */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tr('Active Deliveries Ready for ePOD ({0})', filteredOpenShipments.length)}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {tr('Select a shipment to open the digital signature pad, GPS verification, and proof attachment popup.')}
                </p>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredOpenShipments.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    {tr('No matching active shipments awaiting ePOD.')}
                  </div>
                ) : (
                  filteredOpenShipments.map((s) => (
                  <div
                    key={s.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setViewingShipment(s)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setViewingShipment(s);
                      }
                    }}
                    className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer group"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100 group-hover:text-[#0F4C81] dark:group-hover:text-sky-400 transition-colors">
                          {s.trackingCode}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-[#0F4C81] dark:text-sky-400">
                          {tStatus(s.status)}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span dir="ltr" className="font-mono text-slate-500">{s.vehiclePlate}</span>
                      </div>
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {s.originCity} <span className="inline-block rtl:rotate-180">→</span> {s.destinationCity}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {s.cargoTitle} · {tr('Driver')}: {s.driverName} · {s.customerName}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setViewingShipment(s);
                        }}
                        title={tr('View delivery & shipment details')}
                        aria-label={tr('View details for {0}', s.trackingCode)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/20 hover:border-[#0F4C81]/30 transition-colors cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>{tr('View')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openCaptureModal(s.id);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F4C81] text-[#0F4C81] dark:text-sky-400 dark:border-sky-500 px-3.5 py-2 text-xs font-semibold hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/20 cursor-pointer shrink-0"
                      >
                        <FileSignature className="h-3.5 w-3.5" />
                        <span>{tr('Capture ePOD')}</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'receipts' && (
        <div className="space-y-4">
          <PageToolbar meta={tr('{0} of {1} verified receipt(s)', filteredEpods.length, epods.length)}>
            <ToolbarSearch
              value={epodQuery}
              onChange={setEpodQuery}
              placeholder={tr('Search tracking code, signer, or role...')}
              className="w-full sm:w-96"
            />
          </PageToolbar>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
            {filteredEpods.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                {tr('No matching digital ePOD receipts found.')}
              </div>
            ) : (
              filteredEpods.map((epod) => {
              const linkedShipment = shipments.find((s) => s.id === epod.shipmentId);
              return (
                <div
                  key={epod.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setViewingEpod(epod)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setViewingEpod(epod);
                    }
                  }}
                  className="p-5 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors cursor-pointer group"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 flex-wrap">
                      <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100 group-hover:text-[#0F4C81] dark:group-hover:text-sky-400 transition-colors">
                        {epod.trackingCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{tr('Verified ePOD')}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono tabular-nums">{new Date(epod.submittedAt).toLocaleString(locale)}</span>
                    </div>
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {tr('Signed by')} {epod.recipientName} ({epod.recipientTitle})
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {linkedShipment ? (
                        <>
                          {linkedShipment.originCity}{' '}
                          <span className="inline-block rtl:rotate-180">→</span>{' '}
                          {linkedShipment.destinationCity} ·{' '}
                          <span dir="ltr">{linkedShipment.vehiclePlate}</span>
                        </>
                      ) : (
                        <span dir="ltr">{epod.id}</span>
                      )}{' '}
                      · {tr('{0} attachment(s)', epod.attachments.length)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 flex-wrap">
                    {epod.signatureDataUrl && (
                      <img
                        src={epod.signatureDataUrl}
                        alt={tr('Signature of {0}', epod.recipientName)}
                        className="h-12 w-28 object-contain rounded border border-slate-200 dark:border-slate-700 bg-white p-1"
                      />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewingEpod(epod);
                      }}
                      title={tr('Inspect verified ePOD receipt')}
                      aria-label={tr('View ePOD {0}', epod.trackingCode)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/20 hover:border-[#0F4C81]/30 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{tr('View')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        downloadEpodReceiptPdf(epod, linkedShipment, companyName);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{tr('Download PDF Receipt')}</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
          </div>
        </div>
      )}

      {/* POPUP MODAL: CAPTURE DIGITAL EPOD */}
      <FormModal
        open={showCaptureModal && canCapture}
        onClose={() => setShowCaptureModal(false)}
        title={tr('Capture Digital Proof of Delivery (ePOD)')}
        subtitle={tr('Record recipient signature, GPS verification, proof attachments, and cargo condition.')}
        icon={<FileSignature className="h-4 w-4" />}
        size="xl"
      >
        <form onSubmit={handleSubmitEpod} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Active Shipment')}
              </label>
              <select
                value={shipmentId}
                onChange={(e) => setShipmentId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {shipments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.trackingCode} · {s.originCity} → {s.destinationCity} ({tStatus(s.status)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('GPS Verification Coordinates')}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  dir="ltr"
                  value={
                    gpsCoords
                      ? `${gpsCoords.lat.toFixed(5)}, ${gpsCoords.lng.toFixed(5)}`
                      : tr('Not captured yet')
                  }
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={captureGps}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <MapPin className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
                  <span>{tr('Capture GPS')}</span>
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Recipient Full Name')}
              </label>
              <input
                type="text"
                required
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder={tr('e.g. Abdullahi Mohamed')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Recipient Title / Gate')}
              </label>
              <input
                type="text"
                value={recipientTitle}
                onChange={(e) => setRecipientTitle(e.target.value)}
                placeholder={tr('Warehouse Supervisor')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {/* Interactive Canvas Signature Pad */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {tr('Recipient Digital Signature Pad (Mouse or Touch)')}
              </label>
              <button
                type="button"
                onClick={clearSignature}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>{tr('Clear Pad')}</span>
              </button>
            </div>
            <canvas
              ref={canvasRef}
              width={640}
              height={180}
              onMouseDown={startDraw}
              onMouseMove={moveDraw}
              onMouseUp={endDraw}
              onMouseLeave={endDraw}
              onTouchStart={(e) => {
                e.preventDefault();
                startDraw(e);
              }}
              onTouchMove={(e) => {
                e.preventDefault();
                moveDraw(e);
              }}
              onTouchEnd={endDraw}
              className="w-full h-44 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 cursor-crosshair touch-none"
            />
          </div>

          {/* Attachments */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {tr('Proof Attachments (BOL, Manifest, Cargo Photo)')}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={attachmentType}
                onChange={(e) => setAttachmentType(e.target.value as EpodAttachmentType)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              >
                <option value="bol">{tr('Bill of Lading (BOL)')}</option>
                <option value="manifest">{tr('Customs Manifest')}</option>
                <option value="cargo_photo">{tr('Cargo Unload Photo')}</option>
              </select>
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <Upload className="h-3.5 w-3.5" />
                <span>{tr('Attach File')}</span>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={handleFileAttach}
                  className="hidden"
                />
              </label>
            </div>
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {attachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300"
                  >
                    <Paperclip className="h-3 w-3" />
                    <span dir="ltr">
                      {att.type.toUpperCase()}: {att.fileName}
                    </span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr('Delivery Condition Notes')}
            </label>
            <textarea
              rows={2}
              value={deliveryNotes}
              onChange={(e) => setDeliveryNotes(e.target.value)}
              placeholder={tr('Seal intact, package count verified, zero moisture or damage...')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowCaptureModal(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-60 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {busy
                  ? tr('Recording ePOD...')
                  : isOnline
                  ? tr('Verify & Submit Digital ePOD')
                  : tr('Save ePOD to Offline Queue')}
              </span>
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 2: VIEW ACTIVE SHIPMENT / DELIVERY PREVIEW */}
      <FormModal
        open={Boolean(viewingShipment)}
        onClose={() => setViewingShipment(null)}
        title={tr('Delivery & Shipment Preview')}
        subtitle={
          viewingShipment
            ? `${viewingShipment.trackingCode} · ${viewingShipment.originCity} → ${viewingShipment.destinationCity}`
            : undefined
        }
        icon={<Eye className="h-4 w-4" />}
        size="lg"
      >
        {viewingShipment && (
          <div className="space-y-5 text-xs">
            {/* Corridor & Status Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{tr('Tracking Code')}</p>
                <p dir="ltr" className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {viewingShipment.trackingCode}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{tr('Status')}</p>
                <p className="mt-1 font-semibold text-[#0F4C81] dark:text-sky-400">
                  {tStatus(viewingShipment.status)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{tr('Progress & ETA')}</p>
                <p dir="ltr" className="mt-1 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {viewingShipment.progressPct}% · {viewingShipment.etaHours}h
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{tr('Distance')}</p>
                <p dir="ltr" className="mt-1 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {viewingShipment.distanceKm} km
                </p>
              </div>
            </div>

            {/* Cargo & Fleet Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 p-4 space-y-2.5">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                  <Package className="h-4 w-4 text-[#0F4C81] dark:text-sky-400" />
                  <span>{tr('Cargo & Shipper Details')}</span>
                </div>
                <dl className="space-y-1.5">
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">{tr('Cargo')}</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                      {viewingShipment.cargoTitle}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">{tr('Shipper')}</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                      {viewingShipment.customerName}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">{tr('Weight & Packages')}</dt>
                    <dd dir="ltr" className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {(viewingShipment.cargoWeightKg / 1000).toFixed(1)}T · {viewingShipment.packageCount}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">{tr('Priority')}</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100">
                      {tVal(viewingShipment.priority)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 p-4 space-y-2.5">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                  <Truck className="h-4 w-4 text-[#0F4C81] dark:text-sky-400" />
                  <span>{tr('Vehicle & Driver')}</span>
                </div>
                <dl className="space-y-1.5">
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">{tr('Driver')}</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                      {viewingShipment.driverName}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">{tr('Plate Number')}</dt>
                    <dd dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {viewingShipment.vehiclePlate}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">{tr('Vehicle Type')}</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                      {tVal(viewingShipment.vehicleType)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">{tr('Current GPS')}</dt>
                    <dd dir="ltr" className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {viewingShipment.currentCoords.lat.toFixed(4)}, {viewingShipment.currentCoords.lng.toFixed(4)}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>

            {viewingShipment.delayReason && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 px-4 py-3 text-rose-900 dark:text-rose-200">
                <span className="font-semibold">{tr('Delay Notice:')} </span>
                <span>{viewingShipment.delayReason}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setViewingShipment(null)}
                className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {tr('Close')}
              </button>
              {canCapture && (
                <button
                  type="button"
                  onClick={() => {
                    const targetId = viewingShipment.id;
                    setViewingShipment(null);
                    openCaptureModal(targetId);
                  }}
                  className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-4 text-xs font-semibold text-white hover:bg-[#0C3D68] cursor-pointer"
                >
                  <FileSignature className="h-3.5 w-3.5" />
                  <span>{tr('Capture ePOD')}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </FormModal>

      {/* POPUP MODAL 3: VIEW VERIFIED DIGITAL EPOD RECEIPT DOSSIER */}
      <FormModal
        open={Boolean(viewingEpod)}
        onClose={() => setViewingEpod(null)}
        title={tr('Verified Digital ePOD Receipt')}
        subtitle={
          viewingEpod
            ? `${viewingEpod.trackingCode} · ${tr('Receipt ID')}: ${viewingEpod.id}`
            : undefined
        }
        icon={<CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />}
        size="lg"
      >
        {viewingEpod && (() => {
          const linkedShipment = shipments.find((s) => s.id === viewingEpod.shipmentId);
          return (
            <div className="space-y-5 text-xs">
              {/* Verification Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-4">
                <div>
                  <p className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <User className="h-3.5 w-3.5" />
                    <span>{tr('Recipient Signer')}</span>
                  </p>
                  <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                    {viewingEpod.recipientName}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {viewingEpod.recipientTitle}
                  </p>
                </div>
                <div>
                  <p className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <Clock className="h-3.5 w-3.5" />
                    <span>{tr('Signed At')}</span>
                  </p>
                  <p dir="ltr" className="mt-1 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {new Date(viewingEpod.submittedAt).toLocaleString(locale)}
                  </p>
                </div>
                <div>
                  <p className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <MapPin className="h-3.5 w-3.5" />
                    <span>{tr('Verified GPS')}</span>
                  </p>
                  <p dir="ltr" className="mt-1 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {viewingEpod.gpsCoords
                      ? `${viewingEpod.gpsCoords.lat.toFixed(5)}, ${viewingEpod.gpsCoords.lng.toFixed(5)}`
                      : '—'}
                  </p>
                </div>
              </div>

              {/* Linked Corridor & Cargo Details */}
              {linkedShipment && (
                <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{tr('Corridor Route')}</p>
                    <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                      {linkedShipment.originCity}{' '}
                      <span className="inline-block rtl:rotate-180">→</span>{' '}
                      {linkedShipment.destinationCity}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {linkedShipment.customerName}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{tr('Cargo Summary')}</p>
                    <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                      {linkedShipment.cargoTitle}
                    </p>
                    <p dir="ltr" className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {(linkedShipment.cargoWeightKg / 1000).toFixed(1)}T · {linkedShipment.packageCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{tr('Vehicle & Driver')}</p>
                    <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                      {linkedShipment.driverName}
                    </p>
                    <p dir="ltr" className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {linkedShipment.vehiclePlate}
                    </p>
                  </div>
                </div>
              )}

              {/* Digital Signature Display */}
              <div className="space-y-1.5">
                <p className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <FileSignature className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
                  <span>{tr('Digital Signature')}</span>
                </p>
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-4 flex items-center justify-center min-h-[120px]">
                  {viewingEpod.signatureDataUrl ? (
                    <img
                      src={viewingEpod.signatureDataUrl}
                      alt={tr('Signature of {0}', viewingEpod.recipientName)}
                      className="max-h-36 w-auto object-contain"
                    />
                  ) : (
                    <span className="text-slate-400">{tr('No signature image recorded.')}</span>
                  )}
                </div>
              </div>

              {/* Delivery Notes */}
              <div className="space-y-1.5">
                <p className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
                  <span>{tr('Delivery Condition Notes')}</span>
                </p>
                <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-4 py-3 text-slate-700 dark:text-slate-300 leading-relaxed">
                  {viewingEpod.deliveryNotes || tr('No delivery notes recorded.')}
                </div>
              </div>

              {/* Proof Attachments */}
              <div className="space-y-2">
                <p className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Paperclip className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
                  <span>{tr('Proof Attachments')} ({viewingEpod.attachments.length})</span>
                </p>
                {viewingEpod.attachments.length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400">
                    {tr('No proof attachments uploaded.')}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {viewingEpod.attachments.map((att) => {
                      const isSafeDataUrl = att.dataUrl.startsWith('data:');
                      const isImage = isSafeDataUrl && att.mimeType.startsWith('image/');
                      return (
                        <div
                          key={att.id}
                          className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-3 space-y-2"
                        >
                          {isImage && (
                            <img
                              src={att.dataUrl}
                              alt={att.fileName}
                              className="h-32 w-full object-cover rounded-lg border border-slate-200 dark:border-slate-800"
                            />
                          )}
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-mono text-[10px] font-semibold uppercase text-[#0F4C81] dark:text-sky-400">
                                {att.type}
                              </p>
                              <p dir="ltr" className="truncate font-medium text-slate-800 dark:text-slate-200">
                                {att.fileName}
                              </p>
                            </div>
                            {isSafeDataUrl && (
                              <a
                                href={att.dataUrl}
                                download={att.fileName}
                                className="h-8 inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                              >
                                <Download className="h-3 w-3" />
                                <span>{tr('Download')}</span>
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setViewingEpod(null)}
                  className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {tr('Close')}
                </button>
                <button
                  type="button"
                  onClick={() => downloadEpodReceiptPdf(viewingEpod, linkedShipment, companyName)}
                  className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-4 text-xs font-semibold text-white hover:bg-[#0C3D68] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{tr('Download PDF Receipt')}</span>
                </button>
              </div>
            </div>
          );
        })()}
      </FormModal>

      {/* POPUP MODAL 4: INDEXEDDB OFFLINE SYNC QUEUE */}
      <FormModal
        open={showOfflineQueueModal}
        onClose={() => setShowOfflineQueueModal(false)}
        title={tr('IndexedDB Offline Sync Queue')}
        subtitle={tr('Offline-resilient delivery sign-offs waiting to synchronize with the central server.')}
        icon={<Database className="h-4 w-4" />}
        size="md"
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
            {tr('Each delivery submission carries an idempotent mutation key so re-syncing across intermittent highway networks never creates duplicates.')}
          </p>

          {pendingQueue.length === 0 ? (
            <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 p-4 flex items-center gap-2.5 text-emerald-800 dark:text-emerald-300 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{tr('All driver ePOD submissions are synchronized with the central server.')}</span>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 max-h-72 overflow-y-auto">
              {pendingQueue.map((item) => (
                <div key={item.clientMutationId} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {item.trackingCode}
                    </p>
                    <p className="text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                      {tr('Signed by')} {item.recipientName} ({item.recipientTitle})
                    </p>
                  </div>
                  <span dir="ltr" className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {new Date(item.submittedAt).toLocaleTimeString(locale)}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowOfflineQueueModal(false)}
              className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Close')}
            </button>
            {pendingQueue.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onSyncQueue();
                  setShowOfflineQueueModal(false);
                }}
                className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-4 text-xs font-semibold text-white hover:bg-[#0C3D68] cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{tr('Sync Now')}</span>
              </button>
            )}
          </div>
        </div>
      </FormModal>
    </div>
  );
};
