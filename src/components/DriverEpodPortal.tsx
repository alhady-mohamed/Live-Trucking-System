import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudOff,
  Download,
  Eraser,
  FileSignature,
  MapPin,
  Paperclip,
  RefreshCw,
  Upload,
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
  const { locale, tr, tStatus } = useTranslation();
  const isOnline = useOnlineStatus();
  const canCapture = hasPermission(permissions, 'epod', 'capture', 'write');
  const [activeTab, setActiveTab] = useState<'capture' | 'receipts'>(
    canCapture ? 'capture' : 'receipts'
  );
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
    ...(canCapture
      ? [
          {
            id: 'capture' as const,
            label: tr('Signature & Delivery Capture'),
            icon: FileSignature,
            count: openShipments.length,
          },
        ]
      : []),
    {
      id: 'receipts',
      label: tr('Verified ePOD Receipts'),
      icon: CheckCircle2,
      count: epods.length,
    },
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
            {pendingQueue.length > 0 && (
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
      />

      {feedback && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs text-slate-800 dark:text-slate-200">
          {feedback}
        </div>
      )}

      {activeTab === 'capture' && canCapture && (
        <div className="space-y-4">
          <PageToolbar meta={tr('{0} active shipment(s) ready', filteredOpenShipments.length)}>
            <ToolbarSearch
              value={epodQuery}
              onChange={setEpodQuery}
              placeholder={tr('Search tracking code, plate, driver, or city...')}
              className="w-full sm:w-96"
            />
          </PageToolbar>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Active Shipments Awaiting Delivery Sign-Off */}
            <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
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
                    className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 text-xs">
                        <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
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
                    <button
                      type="button"
                      onClick={() => openCaptureModal(s.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F4C81] text-[#0F4C81] dark:text-sky-400 dark:border-sky-500 px-3.5 py-2 text-xs font-semibold hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/20 cursor-pointer shrink-0"
                    >
                      <FileSignature className="h-3.5 w-3.5" />
                      <span>{tr('Capture ePOD')}</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Pending Offline Queue Column */}
          <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tr('IndexedDB Offline Sync Queue')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {tr('Each delivery submission carries an idempotent mutation key so re-syncing across intermittent highway networks never creates duplicates.')}
            </p>
            {pendingQueue.length === 0 ? (
              <p className="pt-2 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                {tr('All driver ePOD submissions are synchronized with the central server.')}
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 pt-2">
                {pendingQueue.map((item) => (
                  <div key={item.clientMutationId} className="py-2.5 text-xs">
                    <p dir="ltr" className="font-mono font-semibold">{item.trackingCode}</p>
                    <p className="text-slate-600 dark:text-slate-400">
                      {tr('Signed by')} {item.recipientName} · <span dir="ltr">{new Date(item.submittedAt).toLocaleTimeString(locale)}</span>
                    </p>
                  </div>
                ))}
              </div>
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
                  className="p-5 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span dir="ltr" className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {epod.trackingCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        {tr('Verified ePOD')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono">{new Date(epod.submittedAt).toLocaleString(locale)}</span>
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

                  <div className="flex items-center gap-3">
                    {epod.signatureDataUrl && (
                      <img
                        src={epod.signatureDataUrl}
                        alt={tr('Signature of {0}', epod.recipientName)}
                        className="h-12 w-28 object-contain rounded border border-slate-200 dark:border-slate-700 bg-white p-1"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => downloadEpodReceiptPdf(epod, linkedShipment, companyName)}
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
    </div>
  );
};
