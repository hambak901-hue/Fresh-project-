import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  Eye,
  KeyRound,
  Loader2,
  Mail,
  MessageSquare,
  Power,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';

interface IncidentRow {
  id: string;
  incident_code: string;
  service_domain: string;
  service_key: string;
  service_name: string;
  network_or_category: string | null;
  provider_id: string | null;
  event_type: string;
  severity: 'info' | 'warning' | 'critical';
  incident_status: 'OPEN' | 'PENDING_ACTIVATION' | 'RESOLVED';
  current_availability_status: string;
  affected_attempts: number;
  failure_code: string | null;
  failure_summary: string | null;
  recommended_action: string | null;
  admin_dashboard_link: string;
  is_read: number | boolean;
  reminder_count: number;
  opened_at: string;
  last_event_at: string;
  recovered_at: string | null;
  resolved_at: string | null;
  resolved_by_name: string | null;
}

interface DeliveryRow {
  id: string;
  incident_id: string | null;
  audience: 'admin' | 'customer';
  recipient_name: string | null;
  recipient_contact: string | null;
  channel: 'in_app' | 'email' | 'whatsapp' | 'sms';
  event_type: string;
  service_domain: string;
  service_key: string;
  title: string;
  status: 'sent' | 'failed' | 'skipped' | 'retrying';
  attempts: number;
  max_attempts: number;
  error_message: string | null;
  next_retry_at: string | null;
  sent_at: string | null;
  created_at: string;
}

interface Counts {
  active_incidents: number;
  newly_unavailable: number;
  recovered: number;
  pending_activation: number;
  auth_failures: number;
  repeated_errors: number;
  unread_count: number;
  total_incidents: number;
  total_deliveries: number;
  sent_deliveries: number;
  failed_deliveries: number;
}

interface ChannelSettings {
  channels: { in_app: boolean; email: boolean; whatsapp: boolean; sms: boolean };
  channel_capabilities?: Record<string, { configured: boolean; label: string; note: string }>;
  notify_admins_email: boolean;
  notify_customers_on_unavailable: boolean;
  notify_customers_on_restored: boolean;
  notify_customers_email: boolean;
  cooldown_minutes: number;
  reminder_interval_minutes: number;
  customer_lookback_days: number;
  low_balance_threshold: number;
}

interface Props {
  onUnreadCountChange?: (count: number) => void;
}

export const AvailabilityNotificationCentre: React.FC<Props> = ({ onUnreadCountChange }) => {
  const [section, setSection] = useState<'incidents' | 'deliveries' | 'settings'>('incidents');
  const [view, setView] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sweeping, setSweeping] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [counts, setCounts] = useState<Counts>({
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
  });
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [settings, setSettings] = useState<ChannelSettings | null>(null);
  const [selectedIncident, setSelectedIncident] = useState<IncidentRow | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res: any = await api.getAdminAvailabilityNotificationsOverview({
        view,
        search: search.trim(),
      });
      const data = res?.data ?? res;
      if (data?.counts) {
        setCounts(data.counts);
        onUnreadCountChange?.(Number(data.counts.unread_count || 0));
      }
      setIncidents(Array.isArray(data?.incidents) ? data.incidents : []);
      setDeliveries(Array.isArray(data?.deliveries) ? data.deliveries : []);
      if (data?.settings) setSettings(data.settings);
    } catch (e: any) {
      setError(e?.message || 'Failed to load service availability notifications.');
    } finally {
      setLoading(false);
    }
  }, [view, search, onUnreadCountChange]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadOverview();
    }, 150);
    return () => clearTimeout(t);
  }, [loadOverview]);

  const handleMarkRead = async (id: string) => {
    setBusyId(id);
    try {
      await api.markAdminAvailabilityIncidentRead(id);
      await loadOverview();
    } catch (e: any) {
      setError(e?.message || 'Unable to mark incident as read.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setBusyId('all_read');
    try {
      await api.markAllAdminAvailabilityIncidentsRead();
      setNotice('All service incident alerts marked as read.');
      await loadOverview();
    } catch (e: any) {
      setError(e?.message || 'Unable to mark all as read.');
    } finally {
      setBusyId(null);
    }
  };

  const handleServiceAction = async (inc: IncidentRow, action: 'recover' | 'activate' | 'deactivate') => {
    setBusyId(inc.id);
    setError(null);
    setNotice(null);
    try {
      if (action === 'recover') {
        await api.markAdminServiceRecovered({
          service_domain: inc.service_domain,
          service_key: inc.service_key,
          note: `Marked provider-recovered from Notification Centre (${inc.incident_code}).`,
        });
        setNotice(`${inc.service_name} moved to Pending Activation. Review and click Activate to notify customers and restore visibility.`);
      } else if (action === 'activate') {
        await api.updateAdminServiceAvailability({
          service_domain: inc.service_domain,
          service_key: inc.service_key,
          admin_status: 'ACTIVE',
          reason: `Activated from Notification Centre (${inc.incident_code}).`,
        });
        setNotice(`${inc.service_name} activated! Customer catalogue refreshed and relevant customers notified.`);
      } else {
        await api.updateAdminServiceAvailability({
          service_domain: inc.service_domain,
          service_key: inc.service_key,
          admin_status: 'UNAVAILABLE',
          reason: `Deactivated from Notification Centre (${inc.incident_code}).`,
        });
        setNotice(`${inc.service_name} deactivated and hidden from customers.`);
      }
      setSelectedIncident(null);
      await loadOverview();
    } catch (e: any) {
      setError(e?.message || 'Action rejected by availability eligibility safeguard.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryDelivery = async (deliveryId: string) => {
    setBusyId(deliveryId);
    setError(null);
    setNotice(null);
    try {
      const res: any = await api.retryAdminAvailabilityDelivery(deliveryId);
      const data = res?.data ?? res;
      if (data?.status === 'sent') {
        setNotice('Notification delivery retried and marked sent.');
      } else {
        setNotice(`Retry attempted — status: ${data?.status || 'failed'}${data?.error ? ` (${data.error})` : ''}`);
      }
      await loadOverview();
    } catch (e: any) {
      setError(e?.message || 'Retry failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRunQueue = async () => {
    setSweeping(true);
    setError(null);
    setNotice(null);
    try {
      const res: any = await api.processAdminAvailabilityNotificationQueue();
      const d = res?.data ?? res;
      setNotice(`Queue sweep completed: ${d?.reminders_sent ?? 0} reminder(s) sent, ${d?.retries_attempted ?? 0} retry attempt(s) (${d?.retries_succeeded ?? 0} succeeded).`);
      await loadOverview();
    } catch (e: any) {
      setError(e?.message || 'Queue sweep failed.');
    } finally {
      setSweeping(false);
    }
  };

  const handleProviderHealthCheck = async () => {
    setCheckingHealth(true);
    setError(null);
    setNotice(null);
    try {
      await api.runAdminAvailabilityHealthCheck();
      setNotice('Read-only provider health check completed. Any outages or low-balance alerts have been logged automatically.');
      await loadOverview();
    } catch (e: any) {
      setError(e?.message || 'Provider health check failed.');
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateAdminAvailabilityNotificationSettings(settings);
      setNotice('Automatic notification channel & cooldown settings saved.');
      await loadOverview();
    } catch (e: any) {
      setError(e?.message || 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const isActionableDomain = (dom: string) =>
    !['provider', 'provider_balance', 'system'].includes(dom.toLowerCase());

  const statusBadge = (st: string) => {
    switch (st) {
      case 'PENDING_ACTIVATION':
        return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-300';
      case 'RESOLVED':
      case 'ACTIVE':
      case 'sent':
        return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300';
      case 'OPEN':
      case 'PROVIDER_ERROR':
      case 'failed':
        return 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300';
      default:
        return 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300';
    }
  };

  return (
    <div className="space-y-5 text-xs">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <span>Automatic Service Availability Incident &amp; Alert Centre</span>
            {counts.unread_count > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold">
                {counts.unread_count} unread
              </span>
            )}
          </h3>
          <p className="text-slate-600 dark:text-slate-400 mt-0.5">
            Transition-driven alerts for provider outages, repeated errors, recoveries awaiting activation, and relevant customer announcements.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleProviderHealthCheck}
            disabled={checkingHealth}
            className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold flex items-center gap-1.5"
          >
            {checkingHealth ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
            <span>Check Providers</span>
          </button>
          <button
            type="button"
            onClick={handleRunQueue}
            disabled={sweeping}
            className="px-3 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-semibold flex items-center gap-1.5"
          >
            {sweeping ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            <span>Run Reminders &amp; Retries</span>
          </button>
          {counts.unread_count > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={busyId === 'all_read'}
              className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold flex items-center gap-1.5"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Mark All Read</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={() => setError(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* 6 Summary Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { id: 'active', label: 'Active Incidents', val: counts.active_incidents, icon: AlertTriangle, cls: 'text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-500/30' },
          { id: 'newly_unavailable', label: 'Newly Unavailable (24h)', val: counts.newly_unavailable, icon: PowerOff, cls: 'text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30' },
          { id: 'pending_activation', label: 'Awaiting Activation', val: counts.pending_activation, icon: Clock, cls: 'text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-500/30' },
          { id: 'recovered', label: 'Recovered (7d)', val: counts.recovered, icon: CheckCircle2, cls: 'text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30' },
          { id: 'auth_failures', label: 'Provider Auth Errors', val: counts.auth_failures, icon: KeyRound, cls: 'text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-500/30' },
          { id: 'repeated_errors', label: 'Repeated Errors', val: counts.repeated_errors, icon: ShieldAlert, cls: 'text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30' },
        ].map(card => {
          const Icon = card.icon;
          const active = section === 'incidents' && view === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => { setSection('incidents'); setView(view === card.id ? 'all' : card.id); }}
              className={`text-left p-3.5 rounded-2xl bg-white dark:bg-slate-900 border transition ${card.cls} ${active ? 'ring-2 ring-indigo-500' : 'hover:shadow-sm'}`}
            >
              <div className="flex items-center justify-between mb-1">
                <Icon className="w-4 h-4" />
                <span className="text-lg font-extrabold">{card.val}</span>
              </div>
              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">{card.label}</div>
            </button>
          );
        })}
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSection('incidents')}
            className={`px-3.5 py-2 rounded-xl font-semibold flex items-center gap-1.5 ${
              section === 'incidents' ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Incidents ({counts.total_incidents})</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('deliveries')}
            className={`px-3.5 py-2 rounded-xl font-semibold flex items-center gap-1.5 ${
              section === 'deliveries' ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Delivery History ({counts.total_deliveries}{counts.failed_deliveries > 0 ? ` • ${counts.failed_deliveries} failed` : ''})</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('settings')}
            className={`px-3.5 py-2 rounded-xl font-semibold flex items-center gap-1.5 ${
              section === 'settings' ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Channels &amp; Smart Rules</span>
          </button>
        </div>

        {section === 'incidents' && (
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search service, ID, code..."
              className="w-full pl-8 pr-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
            />
          </div>
        )}
      </div>

      {/* SECTION 1: INCIDENTS */}
      {section === 'incidents' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading incidents...
            </div>
          ) : incidents.length === 0 ? (
            <div className="p-10 text-center text-slate-500">
              No incidents match this filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Incident / Service</th>
                    <th className="px-4 py-3">Category / Provider</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Attempts</th>
                    <th className="px-4 py-3">Summary</th>
                    <th className="px-4 py-3">Updated</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {incidents.map(inc => {
                    const unread = !inc.is_read && inc.incident_status !== 'RESOLVED';
                    return (
                      <tr key={inc.id} className={unread ? 'bg-indigo-50/40 dark:bg-indigo-500/5' : ''}>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                            {unread && <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" />}
                            <span>{inc.service_name}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">{inc.incident_code} &bull; {inc.service_key}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-800 dark:text-slate-200">{inc.network_or_category || inc.service_domain}</div>
                          <div className="text-[11px] text-slate-500">{inc.provider_id || 'system'}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadge(inc.incident_status)}`}>
                            {inc.incident_status}
                          </span>
                          <div className="text-[10px] text-slate-500 mt-0.5">{inc.event_type}</div>
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-slate-800 dark:text-slate-200">
                          {inc.affected_attempts}
                          {inc.reminder_count > 0 && (
                            <div className="text-[10px] text-slate-500 font-normal">{inc.reminder_count} rem.</div>
                          )}
                        </td>
                        <td className="px-4 py-3 max-w-xs">
                          <div className="line-clamp-2 text-slate-700 dark:text-slate-300">{inc.failure_summary}</div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-500">
                          {inc.last_event_at}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedIncident(inc)}
                              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
                              title="View Incident Details"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {unread && (
                              <button
                                type="button"
                                onClick={() => void handleMarkRead(inc.id)}
                                disabled={busyId === inc.id}
                                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-400"
                                title="Mark Read"
                              >
                                <CheckCheck className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {isActionableDomain(inc.service_domain) && inc.incident_status === 'OPEN' && (
                              <button
                                type="button"
                                onClick={() => void handleServiceAction(inc, 'recover')}
                                disabled={busyId === inc.id}
                                className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 font-semibold flex items-center gap-1"
                              >
                                <Wrench className="w-3 h-3" /> Recover
                              </button>
                            )}
                            {isActionableDomain(inc.service_domain) && inc.incident_status === 'PENDING_ACTIVATION' && (
                              <button
                                type="button"
                                onClick={() => void handleServiceAction(inc, 'activate')}
                                disabled={busyId === inc.id}
                                className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1"
                              >
                                <Power className="w-3 h-3" /> Activate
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
      )}

      {/* SECTION 2: DELIVERY HISTORY */}
      {section === 'deliveries' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          {deliveries.length === 0 ? (
            <div className="p-10 text-center text-slate-500">No automatic notification deliveries logged yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3">Audience / Recipient</th>
                    <th className="px-4 py-3">Channel</th>
                    <th className="px-4 py-3">Event / Title</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Attempts</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {deliveries.map(d => (
                    <tr key={d.id}>
                      <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-500">{d.created_at}</td>
                      <td className="px-4 py-3">
                        <span className="uppercase text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 mr-1.5">
                          {d.audience}
                        </span>
                        <span className="font-medium text-slate-900 dark:text-white">{d.recipient_name || 'User'}</span>
                      </td>
                      <td className="px-4 py-3 uppercase text-[10px] font-bold text-slate-600 dark:text-slate-300">
                        {d.channel}
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">{d.title}</div>
                        <div className="text-[10px] text-slate-500">{d.event_type} &bull; {d.service_key}</div>
                        {d.error_message && (
                          <div className="text-[10px] text-rose-600 dark:text-rose-400 mt-0.5">{d.error_message}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadge(d.status)}`}>
                          {d.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        {d.attempts}/{d.max_attempts}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {d.status === 'failed' && (
                          <button
                            type="button"
                            onClick={() => void handleRetryDelivery(d.id)}
                            disabled={busyId === d.id}
                            className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-500/20 hover:bg-amber-200 text-amber-800 dark:text-amber-300 font-semibold inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" /> Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: CHANNELS & SMART RULES */}
      {section === 'settings' && settings && (
        <form onSubmit={handleSaveSettings} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Notification Channels</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(['in_app', 'email', 'whatsapp', 'sms'] as const).map(ch => {
                const cap = settings.channel_capabilities?.[ch];
                const configured = cap ? cap.configured : ch === 'in_app' || ch === 'email';
                return (
                  <label
                    key={ch}
                    className={`flex items-start justify-between gap-3 p-4 rounded-xl border ${
                      configured
                        ? 'border-slate-200 dark:border-slate-700 cursor-pointer'
                        : 'border-slate-200/60 dark:border-slate-800 opacity-60 cursor-not-allowed'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        {ch === 'email' ? <Mail className="w-3.5 h-3.5" /> : ch === 'in_app' ? <Bell className="w-3.5 h-3.5" /> : <MessageSquare className="w-3.5 h-3.5" />}
                        <span>{cap?.label || ch.toUpperCase()}</span>
                        {!configured && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            Not configured
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">{cap?.note}</p>
                    </div>
                    <input
                      type="checkbox"
                      disabled={!configured}
                      checked={Boolean(settings.channels[ch])}
                      onChange={e => setSettings({ ...settings, channels: { ...settings.channels, [ch]: e.target.checked } })}
                      className="mt-1 rounded border-slate-300"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Audience &amp; Anti-Spam Rules</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
              <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={settings.notify_admins_email}
                  onChange={e => setSettings({ ...settings, notify_admins_email: e.target.checked })}
                />
                <span className="font-medium text-slate-800 dark:text-slate-200">Email administrators on service incidents &amp; recoveries</span>
              </label>
              <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={settings.notify_customers_on_unavailable}
                  onChange={e => setSettings({ ...settings, notify_customers_on_unavailable: e.target.checked })}
                />
                <span className="font-medium text-slate-800 dark:text-slate-200">Notify relevant customers when a service becomes unavailable</span>
              </label>
              <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={settings.notify_customers_on_restored}
                  onChange={e => setSettings({ ...settings, notify_customers_on_restored: e.target.checked })}
                />
                <span className="font-medium text-slate-800 dark:text-slate-200">Notify relevant customers after explicit admin restoration</span>
              </label>
              <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={settings.notify_customers_email}
                  onChange={e => setSettings({ ...settings, notify_customers_email: e.target.checked })}
                />
                <span className="font-medium text-slate-800 dark:text-slate-200">Also send email for customer outage/restoration announcements</span>
              </label>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">Cooldown (minutes)</label>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={settings.cooldown_minutes}
                  onChange={e => setSettings({ ...settings, cooldown_minutes: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">Reminder Interval (min)</label>
                <input
                  type="number"
                  min={15}
                  max={4320}
                  value={settings.reminder_interval_minutes}
                  onChange={e => setSettings({ ...settings, reminder_interval_minutes: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">Customer Lookback (days)</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={settings.customer_lookback_days}
                  onChange={e => setSettings({ ...settings, customer_lookback_days: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">Low Balance Alert (₦)</label>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={settings.low_balance_threshold}
                  onChange={e => setSettings({ ...settings, low_balance_threshold: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-2"
            >
              {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Save Notification Settings</span>
            </button>
          </div>
        </form>
      )}

      {/* INCIDENT DETAIL MODAL */}
      {selectedIncident && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-mono text-slate-500">{selectedIncident.incident_code}</div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white">{selectedIncident.service_name}</h4>
              </div>
              <button type="button" onClick={() => setSelectedIncident(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800">
              <div><span className="text-slate-500">Service ID:</span> <span className="font-mono font-semibold">{selectedIncident.service_key}</span></div>
              <div><span className="text-slate-500">Provider:</span> <span className="font-semibold">{selectedIncident.provider_id || 'system'}</span></div>
              <div><span className="text-slate-500">Category:</span> <span className="font-semibold">{selectedIncident.network_or_category || selectedIncident.service_domain}</span></div>
              <div><span className="text-slate-500">Status:</span> <span className="font-bold">{selectedIncident.current_availability_status}</span></div>
              <div><span className="text-slate-500">Opened:</span> <span>{selectedIncident.opened_at}</span></div>
              <div><span className="text-slate-500">Affected Attempts:</span> <span className="font-mono font-bold">{selectedIncident.affected_attempts}</span></div>
            </div>
            <div>
              <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Failure Summary</div>
              <p className="text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                {selectedIncident.failure_summary}
              </p>
            </div>
            <div>
              <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Recommended Action</div>
              <p className="text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-500/10 p-3 rounded-xl border border-indigo-200 dark:border-indigo-500/20">
                {selectedIncident.recommended_action}
              </p>
            </div>
            {selectedIncident.resolved_at && (
              <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                Resolved on {selectedIncident.resolved_at} by {selectedIncident.resolved_by_name || 'Administrator'}.
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              {isActionableDomain(selectedIncident.service_domain) && selectedIncident.incident_status === 'OPEN' && (
                <button
                  type="button"
                  onClick={() => void handleServiceAction(selectedIncident, 'recover')}
                  disabled={busyId === selectedIncident.id}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
                >
                  Mark Provider Recovered
                </button>
              )}
              {isActionableDomain(selectedIncident.service_domain) && selectedIncident.incident_status === 'PENDING_ACTIVATION' && (
                <button
                  type="button"
                  onClick={() => void handleServiceAction(selectedIncident, 'activate')}
                  disabled={busyId === selectedIncident.id}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                >
                  Activate &amp; Notify Customers
                </button>
              )}
              {isActionableDomain(selectedIncident.service_domain) && selectedIncident.incident_status !== 'OPEN' && (
                <button
                  type="button"
                  onClick={() => void handleServiceAction(selectedIncident, 'deactivate')}
                  disabled={busyId === selectedIncident.id}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold"
                >
                  Deactivate Service
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedIncident(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
