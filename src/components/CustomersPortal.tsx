import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  Eye,
  FilePlus2,
  Mail,
  MapPin,
  Package,
  Pencil,
  Phone,
  Plus,
  Scale,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Truck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  CurrencyCode,
  CustomerCompany,
  LoadPriority,
  LoadRequest,
  LoadRequestStatus,
  RolePermissionMatrix,
  SystemSettings,
  VehicleType,
} from '../types/logistics.ts';
import { apiRequest } from '../lib/api.ts';
import { hasPermission } from '../lib/rbac.ts';
import { formatMoney, resolveOperatingHubs, VEHICLE_TYPES } from '../lib/somaliaCorridors.ts';
import { useTranslation } from '../context/LocaleContext.tsx';
import { FormModal } from './FormModal.tsx';
import {
  BANNER_GLASS_PRIMARY_BTN,
  BANNER_GLASS_SECONDARY_BTN,
  FilterTabGroup,
  PageTabBar,
} from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch } from './PageToolbar.tsx';
import { ToolbarDataMenu } from './ToolbarDataMenu.tsx';

interface CustomersPortalProps {
  loadRequests: LoadRequest[];
  customers: CustomerCompany[];
  settings: SystemSettings;
  permissions: RolePermissionMatrix;
  currency: CurrencyCode;
  highlightedRequestId?: string | null;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onDataChanged: () => void;
  onJumpToShipment?: (shipmentId: string) => void;
}

const REQUEST_STATUS_COLORS: Record<LoadRequestStatus, string> = {
  PendingReview: 'text-amber-700 dark:text-amber-400',
  Published: 'text-[#0F4C81] dark:text-sky-400',
  Assigned: 'text-emerald-700 dark:text-emerald-400',
  Rejected: 'text-rose-700 dark:text-rose-400',
};

export const CustomersPortal: React.FC<CustomersPortalProps> = ({
  loadRequests,
  customers,
  settings,
  permissions,
  currency,
  highlightedRequestId,
  searchQuery: controlledSearch,
  onSearchChange,
  onDataChanged,
  onJumpToShipment,
}) => {
  const { locale, tr, tVal } = useTranslation();
  const canReadSubmissions = hasPermission(permissions, 'customers', 'submissions', 'read');
  const canReadCustomerView = hasPermission(permissions, 'customers', 'customer_view', 'read');
  const canReadDirectory = hasPermission(permissions, 'customers', 'directory', 'read');
  const canReview = hasPermission(permissions, 'customers', 'submissions', 'update');
  const canSubmit =
    hasPermission(permissions, 'customers', 'customer_view', 'write') ||
    hasPermission(permissions, 'customers', 'submissions', 'write');
  const canDirectoryWrite = hasPermission(permissions, 'customers', 'directory', 'write');
  const canDirectoryVerify = hasPermission(permissions, 'customers', 'directory', 'update');
  const canExportSubmissions = hasPermission(permissions, 'customers', 'submissions', 'export');
  const canExportCustomerView = hasPermission(permissions, 'customers', 'customer_view', 'export');
  const canExportDirectory = hasPermission(permissions, 'customers', 'directory', 'export');
  const canImportDirectory = hasPermission(permissions, 'customers', 'directory', 'import');
  const canImportSubmissions = hasPermission(permissions, 'customers', 'submissions', 'import');
  const operatingHubs = useMemo(
    () => resolveOperatingHubs(settings.operatingHubs, true),
    [settings.operatingHubs]
  );

  const [activeTab, setActiveTab] = useState<'submissions' | 'customer_view' | 'directory'>(
    canReadSubmissions ? 'submissions' : canReadCustomerView ? 'customer_view' : 'directory'
  );

  useEffect(() => {
    const allowed: Array<'submissions' | 'customer_view' | 'directory'> = [];
    if (canReadSubmissions) allowed.push('submissions');
    if (canReadCustomerView) allowed.push('customer_view');
    if (canReadDirectory) allowed.push('directory');
    if (allowed.length > 0 && !allowed.includes(activeTab)) {
      setActiveTab(allowed[0]);
    }
  }, [canReadSubmissions, canReadCustomerView, canReadDirectory, activeTab]);
  const [statusFilter, setStatusFilter] = useState<'All' | LoadRequestStatus>('All');
  const [localSearch, setLocalSearch] = useState('');
  const activeQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setActiveQuery = onSearchChange ?? setLocalSearch;
  const requestQuery = activeQuery;
  const setRequestQuery = setActiveQuery;
  const customerQuery = activeQuery;
  const setCustomerQuery = setActiveQuery;
  const [verifiedFilter, setVerifiedFilter] = useState<'All' | 'Verified' | 'Pending'>('All');
  const [viewingRequest, setViewingRequest] = useState<LoadRequest | null>(null);
  const [viewingCustomer, setViewingCustomer] = useState<CustomerCompany | null>(null);
  const [reviewingRequest, setReviewingRequest] = useState<LoadRequest | null>(null);
  const [reviewNoteInput, setReviewNoteInput] = useState('');
  const [showLoadModal, setShowLoadModal] = useState(false);
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Customer Load Request form state
  const [customerId, setCustomerId] = useState(customers[0]?.id || '');
  const [originCity, setOriginCity] = useState('Berbera');
  const [destinationCity, setDestinationCity] = useState('Hargeysa');
  const [cargoTitle, setCargoTitle] = useState('');
  const [cargoDescription, setCargoDescription] = useState('');
  const [packageCount, setPackageCount] = useState('120');
  const [weightKg, setWeightKg] = useState('14000');
  const [requiredVehicleType, setRequiredVehicleType] = useState<VehicleType>('Xamuul Weyn 20T');
  const [priority, setPriority] = useState<LoadPriority>('Standard');
  const [offeredRateUsd, setOfferedRateUsd] = useState('1450');
  const [pickupDate, setPickupDate] = useState(new Date(Date.now() + 86400 * 1000).toISOString().slice(0, 10));

  // New Customer Company form state
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newContactName, setNewContactName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newCity, setNewCity] = useState('Muqdisho');
  const [newIndustry, setNewIndustry] = useState('Import & Wholesale');

  // Edit & Delete Shipper Company state
  const [editingCustomer, setEditingCustomer] = useState<CustomerCompany | null>(null);
  const [editCompanyName, setEditCompanyName] = useState('');
  const [editRegistrationCode, setEditRegistrationCode] = useState('');
  const [editContactName, setEditContactName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editCity, setEditCity] = useState('Muqdisho');
  const [editIndustry, setEditIndustry] = useState('');
  const [editVerified, setEditVerified] = useState(false);
  const [deletingCustomer, setDeletingCustomer] = useState<CustomerCompany | null>(null);

  const pendingReviewCount = useMemo(
    () => loadRequests.filter((r) => r.status === 'PendingReview').length,
    [loadRequests]
  );

  const totalTonnage = useMemo(
    () => Math.round(loadRequests.reduce((acc, r) => acc + r.weightKg, 0) / 1000),
    [loadRequests]
  );

  const verifiedCustomersCount = useMemo(
    () => customers.filter((c) => c.verified).length,
    [customers]
  );

  const filteredRequests = useMemo(() => {
    const q = requestQuery.trim().toLowerCase();
    return loadRequests.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.requestCode.toLowerCase().includes(q) ||
        r.cargoTitle.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.originCity.toLowerCase().includes(q) ||
        r.destinationCity.toLowerCase().includes(q)
      );
    });
  }, [loadRequests, statusFilter, requestQuery]);

  const filteredCustomerView = useMemo(() => {
    const q = requestQuery.trim().toLowerCase();
    if (!q) return loadRequests;
    return loadRequests.filter(
      (r) =>
        r.requestCode.toLowerCase().includes(q) ||
        r.cargoTitle.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.originCity.toLowerCase().includes(q) ||
        r.destinationCity.toLowerCase().includes(q)
    );
  }, [loadRequests, requestQuery]);

  const liveViewingRequest = useMemo(
    () => (viewingRequest ? loadRequests.find((r) => r.id === viewingRequest.id) ?? viewingRequest : null),
    [viewingRequest, loadRequests]
  );

  const liveViewingCustomer = useMemo(
    () => (viewingCustomer ? customers.find((c) => c.id === viewingCustomer.id) ?? viewingCustomer : null),
    [viewingCustomer, customers]
  );

  useEffect(() => {
    if (!viewingRequest && !viewingCustomer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setViewingRequest(null);
        setViewingCustomer(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewingRequest, viewingCustomer]);

  const filteredCustomers = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    return customers.filter((c) => {
      if (verifiedFilter === 'Verified' && !c.verified) return false;
      if (verifiedFilter === 'Pending' && c.verified) return false;
      if (!q) return true;
      return (
        c.companyName.toLowerCase().includes(q) ||
        c.contactName.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q) ||
        c.industry.toLowerCase().includes(q)
      );
    });
  }, [customers, verifiedFilter, customerQuery]);

  const handleReview = async (id: string, decision: 'Published' | 'Rejected') => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/load-requests/${id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({
          decision,
          reviewNote: reviewNoteInput,
        }),
      });
      setReviewingRequest(null);
      setReviewNoteInput('');
      setFeedback({ tone: 'success', text: tr('Load request marked {0}.', tVal(decision)) });
      onDataChanged();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to review load request.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitLoad = async (e: React.FormEvent) => {
    e.preventDefault();
    if (originCity === destinationCity) {
      setFeedback({ tone: 'error', text: tr('Origin and destination cities must be different.') });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const cust = customers.find((c) => c.id === customerId);
      const res = await apiRequest<{ loadRequest: LoadRequest }>('/api/load-requests', {
        method: 'POST',
        body: JSON.stringify({
          customerId: cust?.id,
          customerName: cust?.companyName,
          originCity,
          destinationCity,
          cargoTitle,
          cargoDescription,
          packageCount: Number(packageCount),
          weightKg: Number(weightKg),
          requiredVehicleType,
          priority,
          offeredRateUsd: Number(offeredRateUsd),
          pickupDate,
        }),
      });
      setShowLoadModal(false);
      setCargoTitle('');
      setCargoDescription('');
      setFeedback({
        tone: 'success',
        text: tr('Submitted new cargo load request {0}.', res.loadRequest.requestCode),
      });
      onDataChanged();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to submit load request.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/customers', {
        method: 'POST',
        body: JSON.stringify({
          companyName: newCompanyName.trim(),
          contactName: newContactName.trim(),
          email: newEmail.trim(),
          phone: newPhone.trim(),
          city: newCity,
          industry: newIndustry.trim(),
        }),
      });
      const savedName = newCompanyName.trim();
      setNewCompanyName('');
      setNewContactName('');
      setNewEmail('');
      setNewPhone('');
      setShowCustomerModal(false);
      setFeedback({
        tone: 'success',
        text: tr('Registered shipper company "{0}".', savedName),
      });
      onDataChanged();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to register customer.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyCustomer = async (id: string, verified: boolean) => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/customers/${id}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ verified }),
      });
      setFeedback({
        tone: 'success',
        text: tr('Shipper verification status updated to {0}.', verified ? tr('Verified') : tr('Pending')),
      });
      onDataChanged();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to update verification status.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const openEditCustomer = (c: CustomerCompany) => {
    setEditingCustomer(c);
    setEditCompanyName(c.companyName);
    setEditRegistrationCode(c.registrationCode);
    setEditContactName(c.contactName);
    setEditEmail(c.email);
    setEditPhone(c.phone);
    setEditCity(c.city);
    setEditIndustry(c.industry);
    setEditVerified(c.verified);
  };

  const handleUpdateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer) return;
    setBusy(true);
    setFeedback(null);
    try {
      const savedName = editCompanyName.trim();
      await apiRequest(`/api/customers/${editingCustomer.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          companyName: savedName,
          registrationCode: editRegistrationCode.trim(),
          contactName: editContactName.trim(),
          email: editEmail.trim(),
          phone: editPhone.trim(),
          city: editCity,
          industry: editIndustry.trim(),
          verified: editVerified,
        }),
      });
      setEditingCustomer(null);
      setFeedback({
        tone: 'success',
        text: tr('Updated shipper company "{0}".', savedName),
      });
      onDataChanged();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to update shipper company.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCustomer = async () => {
    if (!deletingCustomer) return;
    setBusy(true);
    setFeedback(null);
    try {
      const removedName = deletingCustomer.companyName;
      const removedId = deletingCustomer.id;
      await apiRequest(`/api/customers/${removedId}`, {
        method: 'DELETE',
      });
      if (viewingCustomer?.id === removedId) {
        setViewingCustomer(null);
      }
      setDeletingCustomer(null);
      setFeedback({
        tone: 'success',
        text: tr('Deleted shipper company "{0}".', removedName),
      });
      onDataChanged();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to delete shipper company.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const executiveKpis = [
    {
      label: tr('Total Load Requests'),
      value: loadRequests.length.toLocaleString(locale),
      sub: tr('Active corridor submissions'),
      tone: 'text-slate-900 dark:text-slate-100',
    },
    {
      label: tr('Pending Review Queue'),
      value: pendingReviewCount.toLocaleString(locale),
      sub: pendingReviewCount > 0 ? tr('Actionable dispatcher approvals') : tr('All submissions reviewed'),
      tone:
        pendingReviewCount > 0
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-slate-900 dark:text-slate-100',
    },
    {
      label: tr('Total Cargo Tonnage'),
      value: `${totalTonnage}T`,
      sub: tr('Metric tons registered'),
      tone: 'text-slate-900 dark:text-slate-100',
    },
    {
      label: tr('Verified Shippers'),
      value: `${verifiedCustomersCount}/${customers.length}`,
      sub: tr('Corporate enterprise directory'),
      tone: 'text-emerald-700 dark:text-emerald-400',
    },
  ];

  return (
    <div className="space-y-6">
      <PageTabBar
        icon={Package}
        title={tr('Customers & Load Requests')}
        subtitle={tr('Manage shipper load submissions, dispatcher approvals, and verified commercial accounts.')}
        tabs={[
          ...(canReadSubmissions
            ? [
                {
                  id: 'submissions' as const,
                  label: tr('Load Requests & Review'),
                  icon: ClipboardCheck,
                  count: loadRequests.length,
                  highlight: pendingReviewCount > 0 ? ('warning' as const) : undefined,
                },
              ]
            : []),
          ...(canReadCustomerView
            ? [
                {
                  id: 'customer_view' as const,
                  label: tr('Customer Portal View'),
                  icon: FilePlus2,
                  count: filteredCustomerView.length,
                },
              ]
            : []),
          ...(canReadDirectory
            ? [
                {
                  id: 'directory' as const,
                  label: tr('Shipper Directory'),
                  icon: Users,
                  count: customers.length,
                },
              ]
            : []),
        ]}
        activeTab={activeTab}
        onChange={setActiveTab}
        actions={
          <>
            {canSubmit && (
              <button
                type="button"
                onClick={() => setShowLoadModal(true)}
                className={BANNER_GLASS_SECONDARY_BTN}
              >
                <FilePlus2 className="h-3.5 w-3.5 text-sky-200" />
                <span>{tr('Submit Load Request')}</span>
              </button>
            )}
            {activeTab === 'directory' && canDirectoryWrite && (
              <button
                type="button"
                onClick={() => setShowCustomerModal(true)}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{tr('Register Shipper')}</span>
              </button>
            )}
          </>
        }
        toolbarActions={
          <ToolbarDataMenu
            exportConfig={
              activeTab === 'directory'
                ? canExportDirectory
                  ? {
                      fileNameBase: 'sahan-xamuul-shippers',
                      pdfTitle: 'Verified Shippers & Customers Directory',
                      companyName: settings.companyName,
                      headers: [
                        'Reg Code',
                        'Company Name',
                        'Industry',
                        'Contact Person',
                        'Email',
                        'Phone',
                        'City',
                        'Verified',
                        'Total Loads',
                      ],
                      rows: filteredCustomers.map((c) => [
                        c.registrationCode,
                        c.companyName,
                        c.industry,
                        c.contactName,
                        c.email || '-',
                        c.phone || '-',
                        c.city,
                        c.verified ? 'Yes' : 'Pending',
                        c.totalLoads,
                      ]),
                    }
                  : undefined
                : (activeTab === 'customer_view' ? canExportCustomerView : canExportSubmissions)
                ? {
                    fileNameBase: 'sahan-xamuul-load-requests',
                    pdfTitle: 'Customer Cargo Load Requests',
                    companyName: settings.companyName,
                    headers: [
                      'Request Code',
                      'Shipper',
                      'Origin',
                      'Destination',
                      'Cargo Title',
                      'Weight (kg)',
                      'Vehicle Class',
                      'Offered Rate (USD)',
                      'Pickup Date',
                      'Status',
                    ],
                    rows: (activeTab === 'customer_view' ? filteredCustomerView : filteredRequests).map((r) => [
                      r.requestCode,
                      r.customerName,
                      r.originCity,
                      r.destinationCity,
                      r.cargoTitle,
                      r.weightKg,
                      r.requiredVehicleType,
                      r.offeredRateUsd,
                      r.pickupDate,
                      r.status,
                    ]),
                  }
                : undefined
            }
            importConfig={
              activeTab === 'directory'
                ? canDirectoryWrite || canImportDirectory
                  ? {
                      entityLabel: tr('Shipper Directory'),
                      templateFileName: 'sahan-shippers-template.csv',
                      templateHeaders: [
                        'companyName',
                        'contactName',
                        'city',
                        'phone',
                        'email',
                        'industry',
                        'registrationCode',
                        'verified',
                      ],
                      templateSampleRows: [
                        [
                          'Banadir Agri Imports Ltd',
                          'Xasan Maxamed Warsame',
                          'Muqdisho',
                          '+252 61 555 0192',
                          'dispatch@banadiragri.so',
                          'Import & Wholesale',
                          'SOM-COM-4088',
                          'true',
                        ],
                      ],
                      onImportRows: async (records) => {
                        const res = await apiRequest<{ imported: number; skipped: number }>(
                          '/api/bulk-import/customers',
                          { method: 'POST', body: JSON.stringify({ rows: records }) }
                        );
                        onDataChanged();
                        return res;
                      },
                    }
                  : undefined
                : canSubmit || canImportSubmissions
                ? {
                    entityLabel: tr('Load Requests'),
                    templateFileName: 'sahan-load-requests-template.csv',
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
                      'cargoDescription',
                    ],
                    templateSampleRows: [
                      [
                        customers[0]?.companyName || 'Al-Baraka Wholesale',
                        'Berbera',
                        'Hargeysa',
                        'Dry Cereals & Cooking Oil',
                        18000,
                        320,
                        'Xamuul Weyn 20T',
                        'Standard',
                        1650,
                        new Date(Date.now() + 86400 * 1000).toISOString().slice(0, 10),
                        'Palletized bags, tarpaulin cover required',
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

      {/* Executive KPI Summary Strip */}
      <section
        aria-label={tr('Executive customer metrics')}
        className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden grid grid-cols-2 lg:grid-cols-4"
      >
        {executiveKpis.map((kpi, idx) => (
          <div
            key={kpi.label}
            className={`px-4 sm:px-5 py-3.5 border-slate-200/80 dark:border-slate-800/80 ${
              idx < 2 ? 'border-b lg:border-b-0' : ''
            } ${idx % 2 === 0 ? 'border-e' : ''} ${
              idx === 1 ? 'lg:border-e' : ''
            }`}
          >
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {kpi.label}
            </p>
            <p dir="ltr" className={`mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums inline-block ${kpi.tone}`}>
              {kpi.value}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {kpi.sub}
            </p>
          </div>
        ))}
      </section>

      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            feedback.tone === 'success'
              ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
              : 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {feedback.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            )}
            <span className="font-medium leading-relaxed">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label={tr('Dismiss notification')}
            className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/5 shrink-0 cursor-pointer"
          >
            <XCircle className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: LOAD REQUESTS & REVIEW */}
      {activeTab === 'submissions' && (
        <div className="space-y-4">
          <PageToolbar meta={tr('{0} of {1} request(s)', filteredRequests.length, loadRequests.length)}>
            <ToolbarSearch
              value={requestQuery}
              onChange={setRequestQuery}
              placeholder={tr('Search request code, cargo, shipper, or city...')}
            />
            <FilterTabGroup
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { id: 'All', label: tr('All Status') },
                { id: 'PendingReview', label: tr('Pending Review') },
                { id: 'Published', label: tr('Published') },
                { id: 'Assigned', label: tr('Assigned') },
                { id: 'Rejected', label: tr('Rejected') },
              ]}
            />
          </PageToolbar>

          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
            {filteredRequests.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2.5">
                <div className="mx-auto h-10 w-10 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-400 flex items-center justify-center">
                  <ClipboardCheck className="h-5 w-5" />
                </div>
                <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {loadRequests.length === 0 ? tr('No load requests submitted yet') : tr('No matching load requests')}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  {loadRequests.length === 0
                    ? tr('Submit a cargo load request to publish corridor freight for verified carriers.')
                    : tr('No load requests match your current search term or status filter.')}
                </p>
                {(requestQuery || statusFilter !== 'All') ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRequestQuery('');
                      setStatusFilter('All');
                    }}
                    className="mt-1 h-8 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {tr('Reset Filters')}
                  </button>
                ) : canSubmit ? (
                  <button
                    type="button"
                    onClick={() => setShowLoadModal(true)}
                    className="mt-1 h-8 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3 text-xs font-semibold text-white hover:bg-[#0C3D68] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{tr('Submit Load Request')}</span>
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-5 py-3 font-semibold">{tr('Request Code')}</th>
                      <th className="px-4 py-3 font-semibold">{tr('Shipper & Cargo')}</th>
                      <th className="px-4 py-3 font-semibold">{tr('Corridor & Pickup')}</th>
                      <th className="px-4 py-3 font-semibold text-end">{tr('Weight / Rate')}</th>
                      <th className="px-4 py-3 font-semibold">{tr('Status & Bids')}</th>
                      <th className="px-5 py-3 font-semibold text-end">{tr('Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                    {filteredRequests.map((r) => {
                      const isHighlighted = highlightedRequestId === r.id;
                      const StatusIcon =
                        r.status === 'Assigned'
                          ? CheckCircle2
                          : r.status === 'Rejected'
                          ? XCircle
                          : r.status === 'Published'
                          ? Truck
                          : Clock;

                      return (
                        <tr
                          key={r.id}
                          className={`transition-colors ${
                            isHighlighted
                              ? 'bg-amber-50/80 dark:bg-amber-950/30'
                              : 'hover:bg-slate-50/80 dark:hover:bg-slate-900/45'
                          }`}
                        >
                          <td className="px-5 py-3.5 whitespace-nowrap">
                            <button
                              type="button"
                              dir="ltr"
                              onClick={() => setViewingRequest(r)}
                              className="font-mono font-semibold text-slate-900 dark:text-slate-100 hover:text-[#0F4C81] dark:hover:text-sky-400 transition-colors cursor-pointer"
                            >
                              {r.requestCode}
                            </button>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {tVal(r.priority)}
                            </p>
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="h-9 w-9 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-center text-[#0F4C81] dark:text-sky-400 shrink-0">
                                <Package className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-xs">
                                  {r.cargoTitle}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xs">
                                  {r.customerName} · {tVal(r.requiredVehicleType)}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              {r.originCity} <span className="inline-block rtl:rotate-180">→</span> {r.destinationCity}
                            </p>
                            <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {tr('Pickup')}: <span dir="ltr">{r.pickupDate}</span>
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-end font-mono tabular-nums whitespace-nowrap">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">
                              <span dir="ltr">{(r.weightKg / 1000).toFixed(1)}T</span>{' '}
                              <span className="font-normal text-slate-500 dark:text-slate-400">
                                · {tr('{0} pkgs', r.packageCount)}
                              </span>
                            </p>
                            <p dir="ltr" className="text-[11px] text-[#0F4C81] dark:text-sky-400 font-semibold inline-block">
                              {formatMoney(r.offeredRateUsd, currency)}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 font-semibold ${
                                REQUEST_STATUS_COLORS[r.status] || 'text-slate-600'
                              }`}
                            >
                              <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                              <span>{r.status === 'PendingReview' ? tr('Pending Review') : tVal(r.status)}</span>
                            </span>
                            <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                              {r.applications.length === 1
                                ? tr('{0} bid', r.applications.length)
                                : tr('{0} bids', r.applications.length)}
                            </p>
                          </td>
                          <td className="px-5 py-3.5 text-end whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setViewingRequest(r)}
                                title={tr('View load request dossier & bids')}
                                aria-label={tr('View load request {0}', r.requestCode)}
                                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 transition-all cursor-pointer shadow-2xs"
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                              {r.status === 'PendingReview' && canReview && (
                                <button
                                  type="button"
                                  onClick={() => setReviewingRequest(r)}
                                  title={tr('Review & approve load request')}
                                  aria-label={tr('Review and approve {0}', r.requestCode)}
                                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-[#0F4C81] text-white hover:bg-[#0C3D68] transition-all cursor-pointer shadow-2xs"
                                >
                                  <ClipboardCheck className="h-4 w-4" />
                                </button>
                              )}
                              {r.linkedShipmentId && onJumpToShipment && (
                                <button
                                  type="button"
                                  onClick={() => onJumpToShipment(r.linkedShipmentId!)}
                                  title={tr('Open linked shipment on live map')}
                                  aria-label={tr('View linked shipment for {0}', r.requestCode)}
                                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-800 transition-all cursor-pointer shadow-2xs"
                                >
                                  <ExternalLink className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CUSTOMER PORTAL VIEW */}
      {activeTab === 'customer_view' && (
        <div className="space-y-4">
          <PageToolbar meta={tr('{0} load request(s) listed', filteredCustomerView.length)}>
            <ToolbarSearch
              value={requestQuery}
              onChange={setRequestQuery}
              placeholder={tr('Search load request catalog...')}
            />
          </PageToolbar>

          {filteredCustomerView.length === 0 ? (
            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              {tr('No load requests match your search catalog query.')}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredCustomerView.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] p-5 shadow-2xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p dir="ltr" className="font-mono text-xs font-semibold text-[#0F4C81] dark:text-sky-400 inline-block">
                        {r.requestCode}
                      </p>
                      <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                        {r.cargoTitle}
                      </h3>
                    </div>
                    <span className={`text-xs font-semibold shrink-0 ${REQUEST_STATUS_COLORS[r.status]}`}>
                      {r.status === 'PendingReview' ? tr('Pending Review') : tVal(r.status)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
                    <div>
                      <p className="text-[11px] text-slate-500">{tr('Corridor Route')}</p>
                      <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                        {r.originCity} <span className="inline-block rtl:rotate-180">→</span> {r.destinationCity}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">{tr('Shipper & Rate')}</p>
                      <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                        {r.customerName} · <span dir="ltr">{formatMoney(r.offeredRateUsd, currency)}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 text-xs pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
                    <span className="font-mono text-slate-500 text-[11px] tabular-nums">
                      <span dir="ltr">{(r.weightKg / 1000).toFixed(1)}T</span> · {tVal(r.requiredVehicleType)} · {tr('Pickup')} <span dir="ltr">{r.pickupDate}</span>
                    </span>
                    <div className="inline-flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setViewingRequest(r)}
                        title={tr('View load request details')}
                        aria-label={tr('View {0}', r.requestCode)}
                        className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 transition-colors cursor-pointer"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                      {r.linkedShipmentId && onJumpToShipment && (
                        <button
                          type="button"
                          onClick={() => onJumpToShipment(r.linkedShipmentId!)}
                          title={tr('Open shipment on live map')}
                          aria-label={tr('Open shipment for {0}', r.requestCode)}
                          className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors cursor-pointer"
                        >
                          <ExternalLink className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SHIPPER DIRECTORY */}
      {activeTab === 'directory' && (
        <div className="space-y-4">
          <PageToolbar meta={tr('{0} of {1} shipper(s)', filteredCustomers.length, customers.length)}>
            <ToolbarSearch
              value={customerQuery}
              onChange={setCustomerQuery}
              placeholder={tr('Search company, contact, or industry...')}
            />
            <FilterTabGroup
              value={verifiedFilter}
              onChange={setVerifiedFilter}
              options={[
                { id: 'All', label: tr('All Shippers') },
                { id: 'Verified', label: tr('Verified') },
                { id: 'Pending', label: tr('Pending') },
              ]}
            />
          </PageToolbar>

          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
            {filteredCustomers.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2.5">
                <div className="mx-auto h-10 w-10 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-400 flex items-center justify-center">
                  <Building2 className="h-5 w-5" />
                </div>
                <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {customers.length === 0 ? tr('No shipper companies registered') : tr('No matching shipper companies')}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  {customers.length === 0
                    ? tr('Register verified commercial shippers and importers to track corridor loads.')
                    : tr('Try clearing your search filter or switching verification status.')}
                </p>
                {(customerQuery || verifiedFilter !== 'All') && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerQuery('');
                      setVerifiedFilter('All');
                    }}
                    className="mt-1 h-8 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {tr('Reset Filters')}
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-5 py-3 font-semibold">{tr('Company & Industry')}</th>
                      <th className="px-4 py-3 font-semibold">{tr('Primary Contact')}</th>
                      <th className="px-4 py-3 font-semibold">{tr('Hub City')}</th>
                      <th className="px-4 py-3 font-semibold text-end">{tr('Total Loads')}</th>
                      <th className="px-4 py-3 font-semibold">{tr('Verification')}</th>
                      <th className="px-5 py-3 font-semibold text-end">{tr('Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                    {filteredCustomers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-900/45 transition-colors">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="h-9 w-9 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-center text-[#0F4C81] dark:text-sky-400 shrink-0">
                              <Building2 className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => setViewingCustomer(c)}
                                className="font-semibold text-slate-900 dark:text-slate-100 hover:text-[#0F4C81] dark:hover:text-sky-400 transition-colors text-start truncate max-w-xs cursor-pointer"
                              >
                                {c.companyName}
                              </button>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xs">
                                <span dir="ltr" className="font-mono">{c.registrationCode}</span> · {tVal(c.industry)}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <p className="font-medium text-slate-800 dark:text-slate-200">
                            {c.contactName}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xs">
                            <span dir="ltr">{c.email || tr('No email')}</span> · <span dir="ltr">{c.phone || tr('No phone')}</span>
                          </p>
                        </td>
                        <td className="px-4 py-3.5 font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {c.city}
                        </td>
                        <td className="px-4 py-3.5 text-end font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {c.totalLoads}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {c.verified ? (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              <span>{tr('Verified')}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
                              <Clock className="h-3.5 w-3.5 shrink-0" />
                              <span>{tr('Pending')}</span>
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-end whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingCustomer(c)}
                              title={tr('View shipper company dossier')}
                              aria-label={tr('View profile for {0}', c.companyName)}
                              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 transition-all cursor-pointer shadow-2xs"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                            {canDirectoryVerify && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => openEditCustomer(c)}
                                  title={tr('Edit shipper company')}
                                  aria-label={tr('Edit {0}', c.companyName)}
                                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#0F4C81] dark:hover:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/25 hover:border-[#0F4C81]/30 transition-all cursor-pointer shadow-2xs disabled:opacity-50"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleVerifyCustomer(c.id, !c.verified)}
                                  title={c.verified ? tr('Revoke shipper verification') : tr('Verify shipper company')}
                                  aria-label={
                                    c.verified
                                      ? tr('Revoke verification for {0}', c.companyName)
                                      : tr('Verify {0}', c.companyName)
                                  }
                                  className={`h-8 w-8 inline-flex items-center justify-center rounded-lg border transition-all cursor-pointer shadow-2xs disabled:opacity-50 ${
                                    c.verified
                                      ? 'border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 hover:border-amber-300 dark:hover:border-amber-800'
                                      : 'border-emerald-300/80 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/50'
                                  }`}
                                >
                                  {c.verified ? (
                                    <ShieldOff className="h-4 w-4" />
                                  ) : (
                                    <ShieldCheck className="h-4 w-4" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setDeletingCustomer(c)}
                                  title={tr('Delete shipper company')}
                                  aria-label={tr('Delete {0}', c.companyName)}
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
            )}
          </div>
        </div>
      )}

      {/* POPUP MODAL 1: SUBMIT LOAD REQUEST */}
      <FormModal
        open={showLoadModal}
        onClose={() => setShowLoadModal(false)}
        title={tr('Submit Cargo Load Request')}
        subtitle={tr('Publish a freight load requirement for verified Somali corridor carriers.')}
        icon={<FilePlus2 className="h-4 w-4" />}
        size="lg"
      >
        <form onSubmit={handleSubmitLoad} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Shipper Company')}
              </label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.companyName} ({c.city})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Cargo Title')}
              </label>
              <input
                type="text"
                required
                value={cargoTitle}
                onChange={(e) => setCargoTitle(e.target.value)}
                placeholder={tr('e.g. 120 Pallets Imported Rice & Sugar')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Origin Hub')}
              </label>
              <select
                value={originCity}
                onChange={(e) => setOriginCity(e.target.value)}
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
                {tr('Destination Hub')}
              </label>
              <select
                value={destinationCity}
                onChange={(e) => setDestinationCity(e.target.value)}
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

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Package Count')}
              </label>
              <input
                type="number"
                min={1}
                required
                dir="ltr"
                value={packageCount}
                onChange={(e) => setPackageCount(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Weight (kg)')}
              </label>
              <input
                type="number"
                min={100}
                required
                dir="ltr"
                value={weightKg}
                onChange={(e) => setWeightKg(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Offered Rate (USD)')}
              </label>
              <input
                type="number"
                min={100}
                required
                dir="ltr"
                value={offeredRateUsd}
                onChange={(e) => setOfferedRateUsd(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Pickup Date')}
              </label>
              <input
                type="date"
                required
                dir="ltr"
                value={pickupDate}
                onChange={(e) => setPickupDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Required Vehicle Type')}
              </label>
              <select
                value={requiredVehicleType}
                onChange={(e) => setRequiredVehicleType(e.target.value as VehicleType)}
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
                {tr('Service Priority')}
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as LoadPriority)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="Standard">{tVal('Standard')}</option>
                <option value="Priority">{tVal('Priority')}</option>
                <option value="Cold Chain">{tVal('Cold Chain')}</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowLoadModal(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy || !canSubmit}
              className="rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              {busy ? tr('Submitting...') : tr('Submit Cargo Load Request')}
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 2: REVIEW LOAD REQUEST */}
      <FormModal
        open={Boolean(reviewingRequest)}
        onClose={() => setReviewingRequest(null)}
        title={tr('Review Cargo Load Request')}
        subtitle={
          reviewingRequest
            ? `${reviewingRequest.requestCode} · ${reviewingRequest.originCity} → ${reviewingRequest.destinationCity}`
            : undefined
        }
        icon={<ClipboardCheck className="h-4 w-4" />}
        size="md"
      >
        {reviewingRequest && (
          <div className="space-y-4">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-1">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                {reviewingRequest.cargoTitle}
              </p>
              <p className="text-slate-600 dark:text-slate-400">
                {reviewingRequest.customerName} · {tVal(reviewingRequest.requiredVehicleType)} ·{' '}
                <span dir="ltr">{(reviewingRequest.weightKg / 1000).toFixed(1)}T</span> ({tr('{0} pkgs', reviewingRequest.packageCount)})
              </p>
              <p className="font-mono font-semibold text-[#0F4C81] dark:text-sky-400">
                {tr('Offered Rate')}: <span dir="ltr">{formatMoney(reviewingRequest.offeredRateUsd, currency)}</span> · {tr('Pickup')} <span dir="ltr">{reviewingRequest.pickupDate}</span>
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Dispatcher Review Note (Optional)')}
              </label>
              <textarea
                rows={3}
                value={reviewNoteInput}
                onChange={(e) => setReviewNoteInput(e.target.value)}
                placeholder={tr('Add approval remarks, gate notes, or reason for rejection...')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-[#0F4C81] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setReviewingRequest(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {tr('Cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReview(reviewingRequest.id, 'Rejected')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 dark:border-red-800 px-4 py-2 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
              >
                <XCircle className="h-3.5 w-3.5" />
                <span>{tr('Reject')}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReview(reviewingRequest.id, 'Published')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{tr('Approve & Publish')}</span>
              </button>
            </div>
          </div>
        )}
      </FormModal>

      {/* POPUP MODAL 3: REGISTER SHIPPER COMPANY */}
      <FormModal
        open={showCustomerModal}
        onClose={() => setShowCustomerModal(false)}
        title={tr('Register Shipper Company')}
        subtitle={tr('Add a verified shipper or commercial enterprise to the customer directory.')}
        icon={<Building2 className="h-4 w-4" />}
        size="md"
      >
        <form onSubmit={handleCreateCustomer} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr('Company Name')}
            </label>
            <input
              type="text"
              required
              value={newCompanyName}
              onChange={(e) => setNewCompanyName(e.target.value)}
              placeholder={tr('e.g. Banaadir Commercial Imports')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr('Primary Contact Person')}
            </label>
            <input
              type="text"
              required
              value={newContactName}
              onChange={(e) => setNewContactName(e.target.value)}
              placeholder={tr('Full Name')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Email')}
              </label>
              <input
                type="email"
                dir="ltr"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="dispatch@company.so"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Phone Number')}
              </label>
              <input
                type="text"
                dir="ltr"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="+252 63..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Primary Hub City')}
              </label>
              <select
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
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
                {tr('Industry')}
              </label>
              <input
                type="text"
                value={newIndustry}
                onChange={(e) => setNewIndustry(e.target.value)}
                placeholder={tr('Import & Wholesale')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowCustomerModal(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              {busy ? tr('Saving...') : tr('Register Customer')}
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 4: LOAD REQUEST DOSSIER VIEW */}
      {liveViewingRequest && (() => {
        const r = liveViewingRequest;
        const StatusIcon =
          r.status === 'Assigned'
            ? CheckCircle2
            : r.status === 'Rejected'
            ? XCircle
            : r.status === 'Published'
            ? Truck
            : Clock;

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={tr('Load request details for {0}', r.requestCode)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setViewingRequest(null);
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
                        {r.cargoTitle}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold ${
                          REQUEST_STATUS_COLORS[r.status] || 'text-slate-600'
                        }`}
                      >
                        <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                        <span>{r.status === 'PendingReview' ? tr('Pending Review') : tVal(r.status)}</span>
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span dir="ltr" className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                        {r.requestCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#0F4C81] dark:text-sky-400">
                        {r.customerName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{tVal(r.priority)}</span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingRequest(null)}
                  aria-label={tr('Close load request details')}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs">
                {/* 1. Executive Telemetry Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 bg-slate-50/50 dark:bg-slate-950/35">
                  <div className="px-5 py-3.5 border-e border-b sm:border-b-0 border-slate-200/80 dark:border-slate-800/80">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Offered Rate')}</p>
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

                {/* 2. Corridor Route & Review Lifecycle */}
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
                          <Truck className="h-3.5 w-3.5" />
                          <span>{tr('Vehicle Class')}</span>
                        </dt>
                        <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                          {tVal(r.requiredVehicleType)}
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

                {(r.cargoDescription || r.reviewNote) && (
                  <div className="p-5 sm:p-6 space-y-3">
                    {r.cargoDescription && (
                      <div>
                        <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          {tr('Cargo Handling Notes')}
                        </p>
                        <p className="mt-1 text-slate-700 dark:text-slate-300 leading-relaxed">
                          {r.cargoDescription}
                        </p>
                      </div>
                    )}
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
                )}

                {/* 3. Carrier Bids & Applications */}
                <div className="p-5 sm:p-6 space-y-2.5">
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
                        <div key={app.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              <span dir="ltr" className="font-mono font-semibold inline-block">{app.vehiclePlate}</span> · {app.driverName}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {app.carrierName} · {tVal(app.vehicleType)} · {tr('{0}h est.', app.estimatedHours)}
                            </p>
                          </div>
                          <div className="text-end shrink-0">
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
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Footer Actions */}
              <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  {r.status === 'PendingReview' && canReview && (
                    <button
                      type="button"
                      onClick={() => {
                        setViewingRequest(null);
                        setReviewingRequest(r);
                      }}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] hover:bg-[#0C3D68] px-3.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                    >
                      <ClipboardCheck className="h-3.5 w-3.5" />
                      <span>{tr('Review & Approve')}</span>
                    </button>
                  )}
                  {r.linkedShipmentId && onJumpToShipment && (
                    <button
                      type="button"
                      onClick={() => {
                        const sid = r.linkedShipmentId!;
                        setViewingRequest(null);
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
                  onClick={() => setViewingRequest(null)}
                  className="h-9 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {tr('Close')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* POPUP MODAL 5: SHIPPER COMPANY DOSSIER VIEW */}
      {liveViewingCustomer && (() => {
        const c = liveViewingCustomer;
        const companyLoads = loadRequests.filter(
          (r) => r.customerId === c.id || r.customerName.toLowerCase() === c.companyName.toLowerCase()
        );
        const assignedLoads = companyLoads.filter((r) => r.status === 'Assigned').length;
        const totalFreightValue = companyLoads.reduce((sum, r) => sum + r.offeredRateUsd, 0);

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={tr('Shipper profile for {0}', c.companyName)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setViewingCustomer(null);
            }}
          >
            <div className="w-full max-w-2xl rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
              {/* Header */}
              <div className="px-5 sm:px-6 py-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-start justify-between gap-4 shrink-0">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="h-12 w-12 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-[#EFF6FC] dark:bg-[#0F4C81]/25 flex items-center justify-center text-[#0F4C81] dark:text-sky-400 shrink-0">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                        {c.companyName}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold ${
                          c.verified
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {c.verified ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{c.verified ? tr('Verified Shipper') : tr('Verification Pending')}</span>
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span dir="ltr" className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                        {c.registrationCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#0F4C81] dark:text-sky-400">{c.city}</span>
                      <span aria-hidden="true">·</span>
                      <span>{tVal(c.industry)}</span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingCustomer(null)}
                  aria-label={tr('Close shipper dossier')}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs">
                {/* 1. Executive Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 bg-slate-50/50 dark:bg-slate-950/35">
                  <div className="px-5 py-3.5 border-e border-b sm:border-b-0 border-slate-200/80 dark:border-slate-800/80">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Total Loads')}</p>
                    <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 inline-block">
                      {c.totalLoads}
                    </p>
                  </div>
                  <div className="px-5 py-3.5 border-b sm:border-b-0 sm:border-e border-slate-200/80 dark:border-slate-800/80">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Tracked Requests')}</p>
                    <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#0F4C81] dark:text-sky-400 inline-block">
                      {companyLoads.length}
                    </p>
                  </div>
                  <div className="px-5 py-3.5 border-e border-slate-200/80 dark:border-slate-800/80">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Assigned')}</p>
                    <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 inline-block">
                      {assignedLoads}
                    </p>
                  </div>
                  <div className="px-5 py-3.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{tr('Freight Value')}</p>
                    <p dir="ltr" className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 inline-block">
                      {formatMoney(totalFreightValue, currency)}
                    </p>
                  </div>
                </div>

                {/* 2. Contact & Registration Grid */}
                <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-3">
                    <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {tr('01. Primary Contact Directory')}
                    </h4>
                    <dl className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Users className="h-3.5 w-3.5" />
                          <span>{tr('Contact Lead')}</span>
                        </dt>
                        <dd className="font-semibold text-slate-900 dark:text-slate-100 text-end">
                          {c.contactName}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Mail className="h-3.5 w-3.5" />
                          <span>{tr('Email')}</span>
                        </dt>
                        <dd dir="ltr" className="font-mono text-slate-900 dark:text-slate-100 text-end break-all">
                          {c.email || tr('Not provided')}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <Phone className="h-3.5 w-3.5" />
                          <span>{tr('Phone')}</span>
                        </dt>
                        <dd dir="ltr" className="font-mono tabular-nums text-slate-900 dark:text-slate-100 text-end">
                          {c.phone || tr('Not provided')}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="space-y-3">
                    <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {tr('02. Corporate Registration')}
                    </h4>
                    <dl className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <dt className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
                          <MapPin className="h-3.5 w-3.5" />
                          <span>{tr('Primary Hub')}</span>
                        </dt>
                        <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                          {c.city}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Industry')}</dt>
                        <dd className="font-medium text-slate-900 dark:text-slate-100 text-end">
                          {tVal(c.industry)}
                        </dd>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <dt className="text-slate-500 dark:text-slate-400 shrink-0">{tr('Onboarded')}</dt>
                        <dd dir="ltr" className="font-mono tabular-nums text-slate-700 dark:text-slate-300 text-end">
                          {new Date(c.createdAt).toLocaleDateString(locale)}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>

                {/* 3. Company Load Requests */}
                <div className="p-5 sm:p-6 space-y-2.5">
                  <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {tr('Recent Corridor Load Requests ({0})', companyLoads.length)}
                  </h4>
                  {companyLoads.length === 0 ? (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {tr('No load requests recorded under this shipper yet.')}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 border-t border-slate-200/70 dark:border-slate-800/70">
                      {companyLoads.slice(0, 5).map((lr) => (
                        <div key={lr.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <button
                              type="button"
                              dir="ltr"
                              onClick={() => {
                                setViewingCustomer(null);
                                setViewingRequest(lr);
                              }}
                              className="font-mono font-semibold text-[#0F4C81] dark:text-sky-400 hover:underline cursor-pointer"
                            >
                              {lr.requestCode}
                            </button>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {lr.cargoTitle}
                            </span>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {lr.originCity} <span className="inline-block rtl:rotate-180">→</span> {lr.destinationCity} · {tr('Pickup')} <span dir="ltr">{lr.pickupDate}</span>
                            </p>
                          </div>
                          <div className="text-end shrink-0">
                            <p dir="ltr" className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 inline-block">
                              {formatMoney(lr.offeredRateUsd, currency)}
                            </p>
                            <p className={`text-[11px] font-semibold ${REQUEST_STATUS_COLORS[lr.status]}`}>
                              {lr.status === 'PendingReview' ? tr('Pending Review') : tVal(lr.status)}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Footer Actions */}
              <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  {canDirectoryVerify && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setViewingCustomer(null);
                          openEditCustomer(c);
                        }}
                        className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5 text-[#0F4C81] dark:text-sky-400" />
                        <span>{tr('Edit')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleVerifyCustomer(c.id, !c.verified)}
                        className={`h-9 inline-flex items-center gap-1.5 rounded-lg border px-3.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          c.verified
                            ? 'border-amber-300/80 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 hover:bg-amber-100/70'
                            : 'border-emerald-300/80 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70'
                        }`}
                      >
                        {c.verified ? (
                          <>
                            <ShieldOff className="h-3.5 w-3.5" />
                            <span>{tr('Revoke Verification')}</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="h-3.5 w-3.5" />
                            <span>{tr('Verify Shipper')}</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setDeletingCustomer(c)}
                        className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 px-3.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100/70 dark:hover:bg-rose-950/50 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{tr('Delete')}</span>
                      </button>
                    </>
                  )}
                  {canSubmit && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomerId(c.id);
                        setViewingCustomer(null);
                        setShowLoadModal(true);
                      }}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] hover:bg-[#0C3D68] px-3.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                    >
                      <FilePlus2 className="h-3.5 w-3.5" />
                      <span>{tr('New Load for Shipper')}</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setViewingCustomer(null)}
                  className="h-9 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {tr('Close')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* POPUP MODAL 6: EDIT SHIPPER COMPANY */}
      <FormModal
        open={Boolean(editingCustomer)}
        onClose={() => setEditingCustomer(null)}
        title={tr('Edit Shipper Company')}
        subtitle={tr('Update commercial shipper details, primary hub, and contact directory.')}
        icon={<Pencil className="h-4 w-4" />}
        size="md"
      >
        <form onSubmit={handleUpdateCustomer} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Company Name')}
              </label>
              <input
                type="text"
                required
                value={editCompanyName}
                onChange={(e) => setEditCompanyName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Registration Code')}
              </label>
              <input
                type="text"
                dir="ltr"
                value={editRegistrationCode}
                onChange={(e) => setEditRegistrationCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {tr('Primary Contact Person')}
            </label>
            <input
              type="text"
              required
              value={editContactName}
              onChange={(e) => setEditContactName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Email')}
              </label>
              <input
                type="email"
                dir="ltr"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                placeholder="dispatch@company.so"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Phone Number')}
              </label>
              <input
                type="text"
                dir="ltr"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                placeholder="+252 63..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Primary Hub City')}
              </label>
              <select
                value={editCity}
                onChange={(e) => setEditCity(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {editCity && !operatingHubs.some((h) => h.name === editCity) && (
                  <option value={editCity}>{editCity}</option>
                )}
                {operatingHubs.map((h) => (
                  <option key={h.id} value={h.name}>
                    {h.name} ({h.region})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {tr('Industry')}
              </label>
              <input
                type="text"
                value={editIndustry}
                onChange={(e) => setEditIndustry(e.target.value)}
                placeholder={tr('Import & Wholesale')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={editVerified}
              onChange={(e) => setEditVerified(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#0F4C81] focus:ring-[#0F4C81]"
            />
            <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
              {tr('Verified Commercial Shipper')}
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setEditingCustomer(null)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
            >
              {busy ? tr('Saving...') : tr('Save Changes')}
            </button>
          </div>
        </form>
      </FormModal>

      {/* POPUP MODAL 7: DELETE SHIPPER CONFIRMATION */}
      <FormModal
        open={Boolean(deletingCustomer)}
        onClose={() => setDeletingCustomer(null)}
        title={tr('Delete Shipper Company')}
        subtitle={
          deletingCustomer
            ? `${deletingCustomer.companyName} · ${deletingCustomer.registrationCode}`
            : undefined
        }
        icon={<AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />}
        size="sm"
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-rose-200/90 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 p-3.5 text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
            {tr(
              'Are you sure you want to permanently remove "{0}" from the Shipper Directory? Existing historical load records will remain archived.',
              deletingCustomer?.companyName || ''
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              disabled={busy}
              onClick={() => setDeletingCustomer(null)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              {tr('Cancel')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDeleteCustomer()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{busy ? tr('Deleting...') : tr('Delete Shipper')}</span>
            </button>
          </div>
        </div>
      </FormModal>
    </div>
  );
};
