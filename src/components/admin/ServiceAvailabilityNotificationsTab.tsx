import React, { useState, useEffect, useCallback } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  Mail,
  MessageSquare,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  AvailabilityNotificationOverview,
  AvailabilityNotificationSettings,
} from '../../types';

interface ServiceAvailabilityNotificationsTabProps {
  onUnreadChange?: (count: number) => void;
}

export function ServiceAvailabilityNotificationsTab({
  onUnreadChange,
}: ServiceAvailabilityNotificationsTabProps) {
  const [overview, setOverview] = useState<AvailabilityNotificationOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<'incidents' | 'deliveries' | 'settings'>('incidents');
  const [viewFilter, setViewFilter] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [processingQueue, setProcessingQueue] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsForm, setSettingsForm] = useState<AvailabilityNotificationSettings | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAdminAvailabilityNotificationsOverview({
        view: viewFilter,
        search,
      });
      if (res && res.success) {
        setOverview(res);
        setSettingsForm(res.settings);
        if (onUnreadChange) {
          onUnreadChange(Number(res.counts?.unread_count ?? 0));
        }
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to load service incident notifications.' });
    } finally {
      setLoading(false);
    }
  }, [viewFilter, search, onUnreadChange]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const handleMarkRead = async (id: string) => {
    setBusyId(id);
    try {
      await api.markAdminAvailabilityIncidentRead(id);
      await loadData();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to mark incident read.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setBusyId('all');
    try {
      await api.markAllAdminAvailabilityIncidentsRead();
      await loadData();
      setFeedback({ type: 'success', text: 'All service availability incidents marked as read.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to mark all read.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleProcessQueue = async () => {
    setProcessingQueue(true);
    setFeedback(null);
    try {
      const res = await api.processAdminAvailabilityNotificationQueue();
      setFeedback({
        type: 'success',
        text: `Queue processed: ${res.reminders_sent ?? 0} reminders sent, ${res.retries_succeeded ?? 0}/${res.retries_attempted ?? 0} retries succeeded.`,
      });
      await loadData();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to process retry/reminder queue.' });
    } finally {
      setProcessingQueue(false);
    }
  };

  const handleRetryDelivery = async (id: string) => {
    setBusyId(id);
    try {
      const res = await api.retryAdminAvailabilityDelivery(id);
      setFeedback({
        type: res.status === 'sent' ? 'success' : 'error',
        text: res.message || `Retry finished with status: ${res.status}`,
      });
      await loadData();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to retry notification delivery.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    setSavingSettings(true);
    setFeedback(null);
    try {
      const res = await api.saveAdminAvailabilityNotificationSettings(settingsForm);
      if (res?.settings) {
        setSettingsForm(res.settings);
      }
      setFeedback({ type: 'success', text: res?.message || 'Availability alert settings updated.' });
      await loadData();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update settings.' });
    } finally {
      setSavingSettings(false);
    }
  };

  const counts = overview?.counts || {
    active_incidents: 0,
    newly_unavailable: 0,
    recovered: 0,
    pending_activation: 0,
    auth_failures: 0,
    repeated_errors: 0,
    unread_count: 0,
    total_incidents: 0,
    total_deliveries: 0,
    sent_deliveries: 0,
    failed_deliveries: 0,
  };

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Automatic Service Availability Incident &amp; Alert Engine
            </h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Transition-driven incident monitoring with deduplication, cooldown control, customer safety targeting, and delivery retry queues.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {counts.unread_count > 0 && (
            <button
              type="button"
              disabled={busyId === 'all'}
              onClick={() => void handleMarkAllRead()}
              className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5"
            >
              <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Mark All Read</span>
            </button>
          )}
          <button
            type="button"
            disabled={processingQueue}
            onClick={() => void handleProcessQueue()}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${processingQueue ? 'animate-spin' : ''}`} />
            <span>{processingQueue ? 'Processing...' : 'Process Queue & Retries'}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Summary Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        {[
          { label: 'Active Incidents', val: counts.active_incidents, cls: 'text-rose-700 dark:text-rose-400', filter: 'active' },
          { label: 'Newly Down (24h)', val: counts.newly_unavailable, cls: 'text-orange-700 dark:text-orange-400', filter: 'newly_unavailable' },
          { label: 'Pending Activation', val: counts.pending_activation, cls: 'text-amber-700 dark:text-amber-400', filter: 'pending_activation' },
          { label: 'Auth Failures', val: counts.auth_failures, cls: 'text-rose-700 dark:text-rose-400', filter: 'auth_failures' },
          { label: 'Repeated Errors', val: counts.repeated_errors, cls: 'text-indigo-700 dark:text-indigo-400', filter: 'repeated_errors' },
          { label: 'Unread', val: counts.unread_count, cls: 'text-slate-900 dark:text-white', filter: 'unread' },
          { label: 'Recovered (7d)', val: counts.recovered, cls: 'text-emerald-700 dark:text-emerald-400', filter: 'recovered' },
          { label: 'Failed Deliveries', val: counts.failed_deliveries, cls: 'text-rose-700 dark:text-rose-400', filter: 'all' },
        ].map(card => (
          <button
            key={card.label}
            type="button"
            onClick={() => {
              setSubTab('incidents');
              setViewFilter(card.filter);
            }}
            className="text-left p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-400 transition"
          >
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{card.label}</p>
            <p className={`text-lg font-bold font-mono mt-1 ${card.cls}`}>{card.val}</p>
          </button>
        ))}
      </div>

      {/* Inner View Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setSubTab('incidents')}
            className={`px-3.5 py-2 rounded-xl transition ${
              subTab === 'incidents'
                ? 'bg-indigo-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Service Incidents ({overview?.incidents?.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('deliveries')}
            className={`px-3.5 py-2 rounded-xl transition ${
              subTab === 'deliveries'
                ? 'bg-indigo-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Delivery Outbox ({counts.sent_deliveries}/{counts.total_deliveries})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('settings')}
            className={`px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 ${
              subTab === 'settings'
                ? 'bg-indigo-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Alert Rules &amp; Channels</span>
          </button>
        </div>

        {subTab === 'incidents' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search service or incident..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
              />
            </div>
            <select
              value={viewFilter}
              onChange={e => setViewFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
            >
              <option value="all">All Incidents</option>
              <option value="active">Open Outages</option>
              <option value="newly_unavailable">Newly Unavailable (24h)</option>
              <option value="pending_activation">Pending Activation</option>
              <option value="auth_failures">Provider Auth Errors</option>
              <option value="repeated_errors">Repeated Errors</option>
              <option value="recovered">Resolved / Recovered</option>
              <option value="unread">Unread Only</option>
            </select>
          </div>
        )}
      </div>

      {/* Incidents List */}
      {subTab === 'incidents' && (
        <div className="space-y-3">
          {loading && !overview ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-500">
              Loading service availability incidents...
            </div>
          ) : (overview?.incidents?.length || 0) === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-500 space-y-2">
              <CheckCircle2 className="w-7 h-7 mx-auto text-emerald-500" />
              <p className="font-semibold text-slate-800 dark:text-slate-200">No matching incidents</p>
              <p>All monitored routes are clear under this filter.</p>
            </div>
          ) : (
            overview?.incidents.map(inc => {
              const unread = !inc.is_read;
              return (
                <div
                  key={inc.id}
                  className={`bg-white dark:bg-slate-900 border rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                    unread
                      ? 'border-rose-300 dark:border-rose-500/40 bg-rose-50/20 dark:bg-slate-900'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          inc.incident_status === 'OPEN'
                            ? 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300'
                            : inc.incident_status === 'PENDING_ACTIVATION'
                              ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300'
                              : 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {inc.incident_status}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-mono">
                        {inc.incident_code}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">{inc.event_type}</span>
                      {unread && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">NEW</span>
                      )}
                    </div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                      {inc.service_name}{' '}
                      <span className="text-xs font-mono font-normal text-slate-500">({inc.service_key})</span>
                    </h4>
                    {inc.failure_summary && (
                      <p className="text-xs text-slate-700 dark:text-slate-300">{inc.failure_summary}</p>
                    )}
                    {inc.impact_note && (
                      <p className="text-[11px] text-slate-500">{inc.impact_note}</p>
                    )}
                    <div className="flex flex-wrap gap-3 pt-1 text-[11px] text-slate-500 font-mono">
                      <span>Affected Customers: {inc.affected_customers_count}</span>
                      <span>Admins Notified: {inc.admin_notified_count}</span>
                      <span>Customers Notified: {inc.customer_notified_count}</span>
                      {inc.last_event_at && <span>Updated: {new Date(inc.last_event_at).toLocaleString('en-NG')}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {unread && (
                      <button
                        type="button"
                        disabled={busyId === inc.id}
                        onClick={() => void handleMarkRead(inc.id)}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-800 dark:text-slate-200 text-xs font-semibold"
                      >
                        Acknowledge
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Delivery Outbox */}
      {subTab === 'deliveries' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 text-[11px] uppercase border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4">Title / Service</th>
                  <th className="py-3 px-3">Audience &amp; Recipient</th>
                  <th className="py-3 px-3">Channel</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Timestamp</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {(overview?.deliveries?.length || 0) === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      No availability notification deliveries logged yet.
                    </td>
                  </tr>
                ) : (
                  overview?.deliveries.map(del => (
                    <tr key={del.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900 dark:text-white">{del.title}</p>
                        <p className="text-[10px] font-mono text-slate-500">
                          {del.service_key} &bull; {del.event_type}
                        </p>
                        {del.error_message && (
                          <p className="text-[10px] text-rose-600 mt-0.5">{del.error_message}</p>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <p className="font-medium text-slate-800 dark:text-slate-200">
                          {del.recipient_name || del.audience}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500">{del.recipient_contact || del.audience}</p>
                      </td>
                      <td className="py-3 px-3 uppercase font-mono text-[10px]">{del.channel}</td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            del.status === 'sent'
                              ? 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : del.status === 'failed'
                                ? 'bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                : 'bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {del.status} ({del.attempts}/{del.max_attempts})
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-500">
                        {new Date(del.sent_at || del.created_at).toLocaleString('en-NG')}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {del.status === 'failed' && (
                          <button
                            type="button"
                            disabled={busyId === del.id}
                            onClick={() => void handleRetryDelivery(del.id)}
                            className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[11px] font-semibold"
                          >
                            Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Alert Rules & Channel Settings */}
      {subTab === 'settings' && settingsForm && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 text-xs"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-3">
              <h4 className="font-bold text-sm text-slate-900 dark:text-white">Notification Channels</h4>
              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-indigo-600" />
                  <span>In-App Incident Alerts</span>
                </div>
                <input
                  type="checkbox"
                  checked={settingsForm.channels.in_app}
                  onChange={e =>
                    setSettingsForm({
                      ...settingsForm,
                      channels: { ...settingsForm.channels, in_app: e.target.checked },
                    })
                  }
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-cyan-600" />
                  <span>Email (SMTP MailService)</span>
                </div>
                <input
                  type="checkbox"
                  checked={settingsForm.channels.email}
                  onChange={e =>
                    setSettingsForm({
                      ...settingsForm,
                      channels: { ...settingsForm.channels, email: e.target.checked },
                    })
                  }
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 opacity-60">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-slate-400" />
                  <span>WhatsApp / SMS (No External Gateway Configured)</span>
                </div>
                <input type="checkbox" disabled checked={false} />
              </label>
            </div>

            <div className="space-y-3">
              <h4 className="font-bold text-sm text-slate-900 dark:text-white">Targeting &amp; Email Policy</h4>
              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
                <span>Email Admins on Outages &amp; Recoveries</span>
                <input
                  type="checkbox"
                  checked={settingsForm.notify_admins_email}
                  onChange={e =>
                    setSettingsForm({ ...settingsForm, notify_admins_email: e.target.checked })
                  }
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
                <span>Notify Affected Customers on Outage</span>
                <input
                  type="checkbox"
                  checked={settingsForm.notify_customers_on_unavailable}
                  onChange={e =>
                    setSettingsForm({ ...settingsForm, notify_customers_on_unavailable: e.target.checked })
                  }
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
                <span>Notify Affected Customers on Explicit Restoration</span>
                <input
                  type="checkbox"
                  checked={settingsForm.notify_customers_on_restored}
                  onChange={e =>
                    setSettingsForm({ ...settingsForm, notify_customers_on_restored: e.target.checked })
                  }
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
                <span>Send Email to Affected Customers</span>
                <input
                  type="checkbox"
                  checked={settingsForm.notify_customers_email}
                  onChange={e =>
                    setSettingsForm({ ...settingsForm, notify_customers_email: e.target.checked })
                  }
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Deduplication Cooldown (mins)
              </label>
              <input
                type="number"
                min={5}
                max={1440}
                value={settingsForm.cooldown_minutes}
                onChange={e =>
                  setSettingsForm({ ...settingsForm, cooldown_minutes: Number(e.target.value) || 30 })
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Reminder Interval (mins)
              </label>
              <input
                type="number"
                min={15}
                max={4320}
                value={settingsForm.reminder_interval_minutes}
                onChange={e =>
                  setSettingsForm({
                    ...settingsForm,
                    reminder_interval_minutes: Number(e.target.value) || 180,
                  })
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Customer Lookback (days)
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={settingsForm.customer_lookback_days}
                onChange={e =>
                  setSettingsForm({
                    ...settingsForm,
                    customer_lookback_days: Number(e.target.value) || 60,
                  })
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Low Provider Balance Alert (₦)
              </label>
              <input
                type="number"
                min={0}
                value={settingsForm.low_balance_threshold}
                onChange={e =>
                  setSettingsForm({
                    ...settingsForm,
                    low_balance_threshold: Number(e.target.value) || 10000,
                  })
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingSettings ? 'Saving...' : 'Save Rules & Channels'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
