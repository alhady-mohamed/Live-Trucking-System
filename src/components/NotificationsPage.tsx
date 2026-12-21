import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  CheckCircle2,
  ExternalLink,
  Mail,
  MessageSquare,
  Package,
  PauseCircle,
  Plus,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Truck,
  Webhook,
  Workflow,
  X,
} from 'lucide-react';
import type {
  AlertNotification,
  AlertRule,
  AlertTriggerEvent,
  NotificationCategory,
  NotificationChannel,
  RolePermissionMatrix,
} from '../types/logistics.ts';
import { apiRequest } from '../lib/api.ts';
import { hasPermission } from '../lib/rbac.ts';
import { useTranslation } from '../context/LocaleContext.tsx';
import { FormModal } from './FormModal.tsx';
import {
  BANNER_GLASS_PRIMARY_BTN,
  BANNER_GLASS_SECONDARY_BTN,
  FilterTabGroup,
  PageTabBar,
} from './PageTabBar.tsx';
import { PageToolbar, ToolbarSearch, ToolbarSelect } from './PageToolbar.tsx';
import { ToolbarDataMenu } from './ToolbarDataMenu.tsx';

interface NotificationsPageProps {
  notifications: AlertNotification[];
  alertRules: AlertRule[];
  permissions: RolePermissionMatrix;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onDataChanged: () => void;
  onJumpToShipment?: (shipmentId: string) => void;
  onJumpToLoadRequest?: (loadRequestId: string) => void;
}

type FeedbackState = {
  tone: 'success' | 'error';
  text: string;
} | null;

const TRIGGER_EVENTS: AlertTriggerEvent[] = [
  'Pending',
  'Dispatched',
  'In-Transit',
  'Delayed',
  'Delivered',
  'LowStock',
];

const CHANNEL_LABELS: Record<NotificationChannel, string> = {
  email: 'Email',
  sms: 'SMS',
  webhook: 'Webhook',
};

function formatAlertTimestamp(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getCategoryMeta(category: NotificationCategory) {
  switch (category) {
    case 'shipment':
      return {
        label: 'Shipment',
        icon: Truck,
      };
    case 'workflow':
      return {
        label: 'Workflow',
        icon: Workflow,
      };
    case 'system':
      return {
        label: 'System',
        icon: ShieldAlert,
      };
  }
}

function getTriggerSemantic(triggerEvent: AlertNotification['triggerEvent']) {
  if (triggerEvent === 'Delayed' || triggerEvent === 'LowStock' || triggerEvent === 'Security') {
    return {
      textClass: 'text-rose-700 dark:text-rose-400',
      icon: AlertTriangle,
    };
  }
  if (triggerEvent === 'Delivered') {
    return {
      textClass: 'text-emerald-700 dark:text-emerald-400',
      icon: CheckCircle2,
    };
  }
  if (triggerEvent === 'Pending') {
    return {
      textClass: 'text-amber-700 dark:text-amber-400',
      icon: Package,
    };
  }
  return {
    textClass: 'text-[#0F4C81] dark:text-sky-400',
    icon: Bell,
  };
}

function renderChannelIcon(channel: NotificationChannel) {
  switch (channel) {
    case 'email':
      return <Mail className="h-3.5 w-3.5 text-slate-400 shrink-0" />;
    case 'sms':
      return <MessageSquare className="h-3.5 w-3.5 text-slate-400 shrink-0" />;
    case 'webhook':
      return <Webhook className="h-3.5 w-3.5 text-slate-400 shrink-0" />;
  }
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  notifications,
  alertRules,
  permissions,
  searchQuery: controlledSearch,
  onSearchChange,
  onDataChanged,
  onJumpToShipment,
  onJumpToLoadRequest,
}) => {
  const { locale, tr, tVal } = useTranslation();
  const [activeTab, setActiveTab] = useState<'inbox' | 'rules'>('inbox');
  const [catFilter, setCatFilter] = useState<'all' | 'unread' | NotificationCategory>('all');
  const [channelFilter, setChannelFilter] = useState<'all' | NotificationChannel>('all');
  const [localSearch, setLocalSearch] = useState('');
  const activeQuery = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setActiveQuery = onSearchChange ?? setLocalSearch;
  const inboxQuery = activeQuery;
  const setInboxQuery = setActiveQuery;
  const [ruleFilter, setRuleFilter] = useState<'all' | 'enabled' | 'paused'>('all');
  const ruleQuery = activeQuery;
  const setRuleQuery = setActiveQuery;
  const [showRuleModal, setShowRuleModal] = useState(false);

  // New Alert Rule state
  const [ruleName, setRuleName] = useState('');
  const [triggerEvent, setTriggerEvent] = useState<AlertTriggerEvent>('Delayed');
  const [channels, setChannels] = useState<NotificationChannel[]>(['email', 'sms']);
  const [recipientTarget, setRecipientTarget] = useState('ops-desk@sahanxamuul.so');
  const [webhookUrl, setWebhookUrl] = useState('');

  // Operation state
  const [busy, setBusy] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  const canReadInbox = hasPermission(permissions, 'notifications', 'inbox', 'read');
  const canReadRules = hasPermission(permissions, 'notifications', 'rules', 'read');
  const canManageRules = hasPermission(permissions, 'notifications', 'rules', 'write');
  const canUpdateInbox = hasPermission(permissions, 'notifications', 'inbox', 'update');
  const canExportInbox = hasPermission(permissions, 'notifications', 'inbox', 'export');
  const canExportRules = hasPermission(permissions, 'notifications', 'rules', 'export');
  const canImportRules = hasPermission(permissions, 'notifications', 'rules', 'import');

  useEffect(() => {
    const allowed: Array<'inbox' | 'rules'> = [];
    if (canReadInbox) allowed.push('inbox');
    if (canReadRules) allowed.push('rules');
    if (allowed.length > 0 && !allowed.includes(activeTab)) {
      setActiveTab(allowed[0]);
    }
  }, [canReadInbox, canReadRules, activeTab]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const criticalCount = useMemo(
    () =>
      notifications.filter(
        (n) =>
          !n.read &&
          (n.triggerEvent === 'Delayed' ||
            n.triggerEvent === 'LowStock' ||
            n.triggerEvent === 'Security')
      ).length,
    [notifications]
  );

  const enabledRulesCount = useMemo(
    () => alertRules.filter((r) => r.enabled).length,
    [alertRules]
  );

  const filteredInbox = useMemo(() => {
    const q = inboxQuery.trim().toLowerCase();
    return notifications.filter((n) => {
      if (catFilter === 'unread' && n.read) return false;
      if (catFilter !== 'all' && catFilter !== 'unread' && n.category !== catFilter) return false;
      if (channelFilter !== 'all' && n.channel !== channelFilter) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.message.toLowerCase().includes(q) ||
        n.category.toLowerCase().includes(q) ||
        n.triggerEvent.toLowerCase().includes(q) ||
        (n.trackingCode?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [notifications, catFilter, channelFilter, inboxQuery]);

  const filteredRules = useMemo(() => {
    const q = ruleQuery.trim().toLowerCase();
    return alertRules.filter((r) => {
      if (ruleFilter === 'enabled' && !r.enabled) return false;
      if (ruleFilter === 'paused' && r.enabled) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.triggerEvent.toLowerCase().includes(q) ||
        r.recipientTarget.toLowerCase().includes(q) ||
        r.channels.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [alertRules, ruleFilter, ruleQuery]);

  const hasActiveInboxFilters =
    catFilter !== 'all' || channelFilter !== 'all' || inboxQuery.trim().length > 0;
  const hasActiveRuleFilters = ruleFilter !== 'all' || ruleQuery.trim().length > 0;

  const handleMarkRead = async (id: string) => {
    setBusyItemId(id);
    setFeedback(null);
    try {
      await apiRequest(`/api/notifications/${id}/read`, { method: 'PATCH' });
      onDataChanged();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to mark alert as read.'),
      });
    } finally {
      setBusyItemId(null);
    }
  };

  const handleReadAll = async () => {
    setMarkingAll(true);
    setFeedback(null);
    try {
      await apiRequest('/api/notifications/read-all', { method: 'POST' });
      onDataChanged();
      setFeedback({
        tone: 'success',
        text: tr('All unread corridor alerts marked as read.'),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to mark all alerts as read.'),
      });
    } finally {
      setMarkingAll(false);
    }
  };

  const toggleChannel = (ch: NotificationChannel) => {
    setChannels((prev) =>
      prev.includes(ch) ? (prev.length > 1 ? prev.filter((c) => c !== ch) : prev) : [...prev, ch]
    );
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const savedName = ruleName.trim();
      await apiRequest('/api/alert-rules', {
        method: 'POST',
        body: JSON.stringify({
          name: savedName,
          triggerEvent,
          channels,
          recipientTarget: recipientTarget.trim(),
          webhookUrl: webhookUrl.trim() || undefined,
          enabled: true,
        }),
      });
      setRuleName('');
      setWebhookUrl('');
      setShowRuleModal(false);
      setFeedback({
        tone: 'success',
        text: tr('Automated rule "{0}" created and activated.', savedName),
      });
      onDataChanged();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to save alert rule.'),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRule = async (rule: AlertRule) => {
    setBusyItemId(rule.id);
    setFeedback(null);
    try {
      await apiRequest(`/api/alert-rules/${rule.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !rule.enabled }),
      });
      onDataChanged();
      setFeedback({
        tone: 'success',
        text: !rule.enabled
          ? tr('Rule "{0}" is now enabled.', rule.name)
          : tr('Rule "{0}" is now paused.', rule.name),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to update alert rule.'),
      });
    } finally {
      setBusyItemId(null);
    }
  };

  const handleDeleteRule = async (rule: AlertRule) => {
    setBusyItemId(rule.id);
    setConfirmDeleteId(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/alert-rules/${rule.id}`, { method: 'DELETE' });
      onDataChanged();
      setFeedback({
        tone: 'success',
        text: tr('Deleted alert rule "{0}".', rule.name),
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Unable to delete alert rule.'),
      });
    } finally {
      setBusyItemId(null);
    }
  };

  const summaryMetrics = [
    {
      label: tr('Unread Alerts'),
      value: unreadCount.toLocaleString(locale),
      sub: unreadCount > 0 ? tr('Awaiting operator review') : tr('All alerts reviewed'),
      tone:
        unreadCount > 0
          ? 'text-[#0F4C81] dark:text-sky-400'
          : 'text-slate-900 dark:text-slate-100',
    },
    {
      label: tr('Priority Escalations'),
      value: criticalCount.toLocaleString(locale),
      sub: tr('Unread delays & stock warnings'),
      tone:
        criticalCount > 0
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-slate-900 dark:text-slate-100',
    },
    {
      label: tr('Total Logged Alerts'),
      value: notifications.length.toLocaleString(locale),
      sub: tr('Across Email, SMS & Webhook'),
      tone: 'text-slate-900 dark:text-slate-100',
    },
    {
      label: tr('Active Alert Rules'),
      value: `${enabledRulesCount}/${alertRules.length}`,
      sub: tr('Automated escalation policies'),
      tone:
        enabledRulesCount > 0
          ? 'text-emerald-700 dark:text-emerald-400'
          : 'text-slate-900 dark:text-slate-100',
    },
  ];

  return (
    <div className="space-y-6">
      <PageTabBar
        icon={Bell}
        title={tr('Operations Alerts & Automation Rules')}
        subtitle={tr('Monitor real-time corridor escalations and configure Email, SMS, and ERP webhook triggers.')}
        tabs={[
          ...(canReadInbox
            ? [
                {
                  id: 'inbox' as const,
                  label: tr('Alerts Inbox'),
                  icon: Bell,
                  count: unreadCount,
                  highlight: unreadCount > 0 ? ('alert' as const) : undefined,
                },
              ]
            : []),
          ...(canReadRules
            ? [
                {
                  id: 'rules' as const,
                  label: tr('Automated Alert Rules'),
                  icon: SlidersHorizontal,
                  count: alertRules.length,
                },
              ]
            : []),
        ]}
        activeTab={activeTab}
        onChange={setActiveTab}
        actions={
          <>
            {activeTab === 'inbox' && canUpdateInbox && (
              <button
                type="button"
                disabled={unreadCount === 0 || markingAll}
                onClick={() => void handleReadAll()}
                className={BANNER_GLASS_SECONDARY_BTN}
              >
                <CheckCheck className="h-3.5 w-3.5 text-sky-200" />
                <span>{markingAll ? tr('Updating...') : tr('Mark All Read')}</span>
              </button>
            )}
            {activeTab === 'rules' && canManageRules && (
              <button
                type="button"
                onClick={() => setShowRuleModal(true)}
                className={BANNER_GLASS_PRIMARY_BTN}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{tr('New Alert Rule')}</span>
              </button>
            )}
          </>
        }
        toolbarActions={
          <ToolbarDataMenu
            exportConfig={
              activeTab === 'inbox'
                ? canExportInbox
                  ? {
                      fileNameBase: 'sahan-xamuul-alerts-inbox',
                      pdfTitle: 'Operations Alerts Inbox',
                      headers: ['Title', 'Category', 'Channel', 'Trigger', 'Tracking Code', 'Status', 'Created At'],
                      rows: filteredInbox.map((n) => [
                        n.title,
                        n.category,
                        n.channel,
                        n.triggerEvent,
                        n.trackingCode || '-',
                        n.read ? 'Read' : 'Unread',
                        new Date(n.createdAt).toLocaleString(locale),
                      ]),
                    }
                  : undefined
                : canExportRules
                ? {
                    fileNameBase: 'sahan-xamuul-alert-rules',
                    pdfTitle: 'Automated Alert Rules',
                    headers: ['Rule Name', 'Trigger Event', 'Channels', 'Recipient Target', 'Webhook URL', 'Enabled'],
                    rows: filteredRules.map((r) => [
                      r.name,
                      r.triggerEvent,
                      r.channels.join(', '),
                      r.recipientTarget,
                      r.webhookUrl || '-',
                      r.enabled ? 'Enabled' : 'Paused',
                    ]),
                  }
                : undefined
            }
            importConfig={
              activeTab === 'rules' && (canManageRules || canImportRules)
                ? {
                    entityLabel: tr('Automated Alert Rules'),
                    templateFileName: 'sahan-alert-rules-template.csv',
                    templateHeaders: [
                      'name',
                      'triggerEvent',
                      'channels',
                      'recipientTarget',
                      'webhookUrl',
                      'enabled',
                    ],
                    templateSampleRows: [
                      [
                        'Berbera Corridor Delay SMS',
                        'Delayed',
                        'email;sms',
                        'ops-desk@sahanxamuul.so',
                        '',
                        'true',
                      ],
                    ],
                    onImportRows: async (records) => {
                      const res = await apiRequest<{ imported: number; skipped: number }>(
                        '/api/bulk-import/alert_rules',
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

      {/* Unified Summary Strip */}
      <section
        aria-label={tr('Notification summary')}
        className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden grid grid-cols-2 lg:grid-cols-4"
      >
        {summaryMetrics.map((metric, idx) => (
          <div
            key={metric.label}
            className={`px-4 sm:px-5 py-3.5 border-slate-200/80 dark:border-slate-800/80 ${
              idx < 2 ? 'border-b lg:border-b-0' : ''
            } ${idx % 2 === 0 ? 'border-e' : ''} ${
              idx === 1 ? 'lg:border-e' : ''
            }`}
          >
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {metric.label}
            </p>
            <p
              dir="ltr"
              className={`mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums inline-block ${metric.tone}`}
            >
              {metric.value}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {metric.sub}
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
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            )}
            <span className="font-medium leading-relaxed">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label={tr('Dismiss notification')}
            className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/5 shrink-0 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: ALERTS INBOX */}
      {activeTab === 'inbox' && (
        <div className="space-y-4">
          <PageToolbar meta={tr('{0} of {1} alert(s)', filteredInbox.length, notifications.length)}>
            <ToolbarSearch
              value={inboxQuery}
              onChange={setInboxQuery}
              placeholder={tr('Search alert title, code, or details...')}
            />
            <FilterTabGroup
              value={catFilter}
              onChange={setCatFilter}
              options={[
                { id: 'all', label: tr('All') },
                { id: 'unread', label: tr('Unread') },
                { id: 'workflow', label: tr('Workflow') },
                { id: 'shipment', label: tr('Shipment') },
                { id: 'system', label: tr('System') },
              ]}
            />
            <ToolbarSelect
              ariaLabel={tr('Filter by channel')}
              value={channelFilter}
              onChange={(val) => setChannelFilter(val as 'all' | NotificationChannel)}
            >
              <option value="all">{tr('All Channels')}</option>
              <option value="email">{tr('Email')}</option>
              <option value="sms">{tr('SMS')}</option>
              <option value="webhook">{tr('Webhook')}</option>
            </ToolbarSelect>
          </PageToolbar>

          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs divide-y divide-slate-200/80 dark:divide-slate-800/80 overflow-hidden">
            {filteredInbox.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-3">
                <div className="mx-auto h-10 w-10 rounded-xl bg-slate-100 dark:bg-slate-900 text-slate-400 dark:text-slate-500 flex items-center justify-center">
                  <BellOff className="h-5 w-5" />
                </div>
                <div className="space-y-1 max-w-sm mx-auto">
                  <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {hasActiveInboxFilters ? tr('No matching alerts') : tr('All alerts are cleared')}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {hasActiveInboxFilters
                      ? tr('No notifications match your current category, channel, or search filter.')
                      : tr('Corridor status escalations, dispatch updates, and system alerts will appear here in real time.')}
                  </p>
                </div>
                {hasActiveInboxFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setCatFilter('all');
                      setChannelFilter('all');
                      setInboxQuery('');
                    }}
                    className="h-9 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    {tr('Clear Filters')}
                  </button>
                )}
              </div>
            ) : (
              filteredInbox.map((n) => {
                const catMeta = getCategoryMeta(n.category);
                const CatIcon = catMeta.icon;
                const triggerMeta = getTriggerSemantic(n.triggerEvent);
                const TriggerIcon = triggerMeta.icon;
                const isBusy = busyItemId === n.id;

                return (
                  <article
                    key={n.id}
                    className={`px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                      !n.read
                        ? 'bg-[#EFF6FC]/55 dark:bg-[#0F4C81]/14 hover:bg-[#EFF6FC]/80 dark:hover:bg-[#0F4C81]/20'
                        : 'hover:bg-slate-50/75 dark:hover:bg-slate-900/45'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      {/* Unboxed Metadata Line */}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                          <CatIcon className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          <span>{tr(catMeta.label)}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${triggerMeta.textClass}`}
                        >
                          <TriggerIcon className="h-3.5 w-3.5 shrink-0" />
                          <span>{tVal(n.triggerEvent)}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] uppercase">
                          {renderChannelIcon(n.channel)}
                          <span>{tr(CHANNEL_LABELS[n.channel])}</span>
                        </span>
                        {n.trackingCode && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              dir="ltr"
                              className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300 tabular-nums"
                            >
                              {n.trackingCode}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <time
                          dir="ltr"
                          dateTime={n.createdAt}
                          className="font-mono text-[11px] tabular-nums"
                        >
                          {formatAlertTimestamp(n.createdAt, locale)}
                        </time>
                        {!n.read && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-[#0F4C81] dark:text-sky-400">
                              {tr('Unread')}
                            </span>
                          </>
                        )}
                      </div>

                      {/* Title & Message */}
                      <h4 className="text-[14px] font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                        {n.title}
                      </h4>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
                        {n.message}
                      </p>
                    </div>

                    {/* Row Actions */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {n.shipmentId && onJumpToShipment && (
                        <button
                          type="button"
                          onClick={() => onJumpToShipment(n.shipmentId!)}
                          className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                          <span>{tr('View on Map')}</span>
                        </button>
                      )}
                      {n.loadRequestId && onJumpToLoadRequest && (
                        <button
                          type="button"
                          onClick={() => onJumpToLoadRequest(n.loadRequestId!)}
                          className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-slate-900/90 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                          <span>{tr('Open Request')}</span>
                        </button>
                      )}
                      {!n.read && canUpdateInbox && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMarkRead(n.id)}
                          className="h-8 inline-flex items-center gap-1 rounded-lg border border-[#0F4C81]/25 dark:border-sky-500/30 bg-[#EFF6FC] dark:bg-[#0F4C81]/25 px-3 text-xs font-semibold text-[#0F4C81] dark:text-sky-300 hover:bg-[#0F4C81]/15 dark:hover:bg-[#0F4C81]/40 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>{isBusy ? tr('Saving...') : tr('Mark Read')}</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 2: AUTOMATED ALERT RULES */}
      {activeTab === 'rules' && (
        <div className="space-y-4">
          <PageToolbar meta={tr('{0} of {1} rule(s)', filteredRules.length, alertRules.length)}>
            <ToolbarSearch
              value={ruleQuery}
              onChange={setRuleQuery}
              placeholder={tr('Search rule name, trigger, or recipient...')}
            />
            <FilterTabGroup
              value={ruleFilter}
              onChange={setRuleFilter}
              options={[
                { id: 'all', label: tr('All Rules') },
                { id: 'enabled', label: tr('Enabled') },
                { id: 'paused', label: tr('Paused') },
              ]}
            />
          </PageToolbar>

          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0D1526] shadow-2xs overflow-hidden">
            {filteredRules.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-3">
                <div className="mx-auto h-10 w-10 rounded-xl bg-slate-100 dark:bg-slate-900 text-slate-400 dark:text-slate-500 flex items-center justify-center">
                  <SlidersHorizontal className="h-5 w-5" />
                </div>
                <div className="space-y-1 max-w-sm mx-auto">
                  <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {hasActiveRuleFilters
                      ? tr('No matching alert rules')
                      : tr('No automated rules configured')}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {hasActiveRuleFilters
                      ? tr('Adjust your status filter or search query to inspect existing escalation rules.')
                      : tr('Create automated alert rules to notify dispatchers via Email, SMS, or ERP webhooks when corridor events occur.')}
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2">
                  {hasActiveRuleFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setRuleFilter('all');
                        setRuleQuery('');
                      }}
                      className="h-9 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      {tr('Clear Filters')}
                    </button>
                  )}
                  {canManageRules && (
                    <button
                      type="button"
                      onClick={() => setShowRuleModal(true)}
                      className="h-9 inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-3.5 text-xs font-semibold text-white hover:bg-[#0C3D68] transition-colors cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{tr('New Alert Rule')}</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {/* Desktop & Tablet Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-5 py-3 font-semibold">{tr('Rule & Trigger')}</th>
                        <th className="px-4 py-3 font-semibold">{tr('Channels')}</th>
                        <th className="px-4 py-3 font-semibold">{tr('Recipient / Endpoint')}</th>
                        <th className="px-4 py-3 font-semibold">{tr('Last Triggered')}</th>
                        <th className="px-5 py-3 font-semibold text-end">{tr('Status & Actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                      {filteredRules.map((r) => {
                        const triggerMeta = getTriggerSemantic(r.triggerEvent);
                        const TriggerIcon = triggerMeta.icon;
                        const isBusy = busyItemId === r.id;
                        const isConfirmingDelete = confirmDeleteId === r.id;

                        return (
                          <tr
                            key={r.id}
                            className="hover:bg-slate-50/75 dark:hover:bg-slate-900/45 transition-colors"
                          >
                            <td className="px-5 py-3.5">
                              <p className="font-semibold text-[13px] text-slate-900 dark:text-slate-100">
                                {r.name}
                              </p>
                              <p
                                className={`mt-0.5 inline-flex items-center gap-1 text-xs font-semibold ${triggerMeta.textClass}`}
                              >
                                <TriggerIcon className="h-3.5 w-3.5 shrink-0" />
                                <span>{tr('On {0}', tVal(r.triggerEvent))}</span>
                              </p>
                            </td>

                            <td className="px-4 py-3.5">
                              <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-300 font-mono text-[11px] uppercase">
                                {r.channels.map((ch, idx) => (
                                  <React.Fragment key={ch}>
                                    {idx > 0 && (
                                      <span aria-hidden="true" className="text-slate-400">
                                        ·
                                      </span>
                                    )}
                                    <span className="inline-flex items-center gap-1">
                                      {renderChannelIcon(ch)}
                                      <span>{tr(CHANNEL_LABELS[ch])}</span>
                                    </span>
                                  </React.Fragment>
                                ))}
                              </div>
                            </td>

                            <td className="px-4 py-3.5 max-w-xs">
                              <p dir="ltr" className="font-medium text-slate-800 dark:text-slate-200 truncate text-start">
                                {r.recipientTarget}
                              </p>
                              {r.webhookUrl && (
                                <p dir="ltr" className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate text-start">
                                  {r.webhookUrl}
                                </p>
                              )}
                            </td>

                            <td className="px-4 py-3.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              {r.lastTriggeredAt ? (
                                <span dir="ltr">{formatAlertTimestamp(r.lastTriggeredAt, locale)}</span>
                              ) : (
                                tr('Never triggered')
                              )}
                            </td>

                            <td className="px-5 py-3.5 text-end whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleToggleRule(r)}
                                  className={`h-8 inline-flex items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                                    r.enabled
                                      ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/60 dark:hover:bg-emerald-950/50'
                                      : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                                  }`}
                                >
                                  {r.enabled ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  ) : (
                                    <PauseCircle className="h-3.5 w-3.5 shrink-0" />
                                  )}
                                  <span>{r.enabled ? tr('Enabled') : tr('Paused')}</span>
                                </button>

                                {canManageRules &&
                                  (isConfirmingDelete ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleDeleteRule(r)}
                                        className="h-8 rounded-lg bg-rose-600 px-2.5 text-xs font-semibold text-white hover:bg-rose-700 transition-colors cursor-pointer"
                                      >
                                        {tr('Confirm')}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(null)}
                                        className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 px-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                      >
                                        {tr('Cancel')}
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => setConfirmDeleteId(r.id)}
                                      className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-transparent text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                                      aria-label={tr('Delete {0}', r.name)}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile List */}
                <div className="md:hidden divide-y divide-slate-200/80 dark:divide-slate-800/80">
                  {filteredRules.map((r) => {
                    const triggerMeta = getTriggerSemantic(r.triggerEvent);
                    const TriggerIcon = triggerMeta.icon;
                    const isBusy = busyItemId === r.id;
                    const isConfirmingDelete = confirmDeleteId === r.id;

                    return (
                      <div key={r.id} className="p-4 space-y-3 text-xs">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                              {r.name}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-500 dark:text-slate-400">
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${triggerMeta.textClass}`}
                              >
                                <TriggerIcon className="h-3.5 w-3.5 shrink-0" />
                                <span>{tr('On {0}', tVal(r.triggerEvent))}</span>
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono uppercase text-[11px]">
                                {r.channels.map((ch) => tr(CHANNEL_LABELS[ch])).join(' / ')}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="space-y-1 text-slate-600 dark:text-slate-400">
                          <p className="truncate">
                            {tr('Target:')}{' '}
                            <span dir="ltr" className="font-medium text-slate-800 dark:text-slate-200">
                              {r.recipientTarget}
                            </span>
                          </p>
                          {r.webhookUrl && (
                            <p dir="ltr" className="font-mono text-[11px] truncate text-start">
                              {r.webhookUrl}
                            </p>
                          )}
                          <p className="font-mono text-[11px] tabular-nums text-slate-500">
                            {tr('Last run:')}{' '}
                            {r.lastTriggeredAt ? (
                              <span dir="ltr">{formatAlertTimestamp(r.lastTriggeredAt, locale)}</span>
                            ) : (
                              tr('Never triggered')
                            )}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleRule(r)}
                            className={`h-8 inline-flex items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                              r.enabled
                                ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {r.enabled ? (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            ) : (
                              <PauseCircle className="h-3.5 w-3.5" />
                            )}
                            <span>{r.enabled ? tr('Enabled') : tr('Paused')}</span>
                          </button>

                          {canManageRules &&
                            (isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteRule(r)}
                                  className="h-8 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white"
                                >
                                  {tr('Confirm Delete')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-medium text-slate-600 dark:text-slate-300"
                                >
                                  {tr('Cancel')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(r.id)}
                                className="h-8 inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 text-xs font-medium text-rose-600 dark:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>{tr('Delete')}</span>
                              </button>
                            ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* MODAL: CREATE AUTOMATED ALERT RULE */}
      <FormModal
        open={showRuleModal && canManageRules}
        onClose={() => setShowRuleModal(false)}
        title={tr('Create Automated Alert Rule')}
        subtitle={tr('Trigger real-time Email, SMS, or Webhook escalations on corridor events.')}
        icon={<Bell className="h-4 w-4" />}
        size="md"
      >
        <form onSubmit={handleCreateRule} className="space-y-4">
          <div>
            <label
              htmlFor="alert-rule-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {tr('Rule Name')}
            </label>
            <input
              id="alert-rule-name"
              type="text"
              required
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              placeholder={tr('e.g. Cold-Chain Delay Escalation')}
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="alert-rule-trigger"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {tr('Trigger Event')}
            </label>
            <select
              id="alert-rule-trigger"
              value={triggerEvent}
              onChange={(e) => setTriggerEvent(e.target.value as AlertTriggerEvent)}
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none transition-colors"
            >
              {TRIGGER_EVENTS.map((ev) => (
                <option key={ev} value={ev}>
                  {tVal(ev)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {tr('Delivery Channels')}
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(['email', 'sms', 'webhook'] as NotificationChannel[]).map((ch) => {
                const selected = channels.includes(ch);
                return (
                  <button
                    key={ch}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleChannel(ch)}
                    className={`h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#0F4C81] dark:border-sky-500 bg-[#EFF6FC] dark:bg-[#0F4C81]/25 text-[#0F4C81] dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    {renderChannelIcon(ch)}
                    <span>{tr(CHANNEL_LABELS[ch])}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="alert-rule-recipient"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {tr('Recipient Email or SMS Phone')}
            </label>
            <input
              id="alert-rule-recipient"
              dir="ltr"
              type="text"
              required
              value={recipientTarget}
              onChange={(e) => setRecipientTarget(e.target.value)}
              placeholder="ops-desk@sahanxamuul.so"
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="alert-rule-webhook"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {tr('Outbound Webhook URL')}{' '}
              <span className="font-normal text-slate-400">{tr('(Public HTTP/HTTPS only)')}</span>
            </label>
            <input
              id="alert-rule-webhook"
              dir="ltr"
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://hooks.partner-erp.example/logistics"
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0F4C81] dark:focus:border-sky-500 focus:outline-none transition-colors"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowRuleModal(false)}
              className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {tr('Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-lg bg-[#0F4C81] px-5 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {busy ? tr('Saving...') : tr('Save Alert Rule')}
            </button>
          </div>
        </form>
      </FormModal>
    </div>
  );
};
