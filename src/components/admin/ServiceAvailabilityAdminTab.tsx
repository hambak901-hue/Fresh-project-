import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  History,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  ServiceAvailabilityEventItem,
  ServiceAvailabilityItem,
  ServiceAvailabilityOverview,
} from '../../types';

const BUCKET_META: Array<{
  id: 'all' | ServiceAvailabilityItem['bucket'];
  label: string;
  colorClass: string;
}> = [
  { id: 'all', label: 'All Services', colorClass: 'text-slate-900 dark:text-white' },
  { id: 'available', label: 'Available', colorClass: 'text-emerald-700 dark:text-emerald-400' },
  { id: 'provider_error', label: 'Provider Error', colorClass: 'text-rose-700 dark:text-rose-400' },
  { id: 'pending_activation', label: 'Pending Activation', colorClass: 'text-amber-700 dark:text-amber-400' },
  { id: 'suspended', label: 'Suspended', colorClass: 'text-orange-700 dark:text-orange-400' },
  { id: 'unavailable', label: 'Unavailable', colorClass: 'text-slate-700 dark:text-slate-300' },
  { id: 'discontinued', label: 'Discontinued', colorClass: 'text-slate-500 dark:text-slate-400' },
];

export function ServiceAvailabilityAdminTab() {
  const [overview, setOverview] = useState<ServiceAvailabilityOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [bucket, setBucket] = useState<string>('all');
  const [domain, setDomain] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [syncingUlamadata, setSyncingUlamadata] = useState(false);
  const [healthReport, setHealthReport] = useState<any>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Reason modal state for manual status updates
  const [statusModal, setStatusModal] = useState<{
    item: ServiceAvailabilityItem;
    targetStatus: string;
    actionType: 'status' | 'recover';
  } | null>(null);
  const [statusReason, setStatusReason] = useState('');

  // Event history modal state
  const [eventsModal, setEventsModal] = useState<{
    item: ServiceAvailabilityItem;
    events: ServiceAvailabilityEventItem[];
    loading: boolean;
  } | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAdminAvailabilityOverview({ bucket, domain, search });
      if (res && res.success) {
        setOverview(res);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to load service availability matrix.' });
    } finally {
      setLoading(false);
    }
  }, [bucket, domain, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOverview();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadOverview]);

  const handleRunHealthCheck = async () => {
    setCheckingHealth(true);
    setFeedback(null);
    try {
      const res = await api.runAdminProviderHealthCheck();
      setHealthReport(res);
      setFeedback({
        type: 'success',
        text: 'Provider health check completed. Recovered routes remain in Pending Activation until explicitly activated.',
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Provider health check failed.' });
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleSyncUlamadataMonitor = async () => {
    setSyncingUlamadata(true);
    setFeedback(null);
    try {
      const res = await api.syncAdminUlamadataMonitor();
      setFeedback({
        type: res?.provider_health === 'AVAILABLE' ? 'success' : 'error',
        text:
          res?.last_error && res?.provider_health !== 'AVAILABLE'
            ? `Monitor completed with warning (${res.provider_health}): ${res.last_error}`
            : `Ulamadata sync complete: +${res.newly_discovered ?? 0} new, ${res.updated_prices ?? 0} price changes, ${res.auto_disabled ?? 0} disabled, ${res.auto_reactivated ?? 0} reactivated.`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Ulamadata monitor sync failed.' });
    } finally {
      setSyncingUlamadata(false);
    }
  };

  const openStatusAction = (
    item: ServiceAvailabilityItem,
    targetStatus: string,
    actionType: 'status' | 'recover' = 'status'
  ) => {
    setStatusModal({ item, targetStatus, actionType });
    setStatusReason(
      actionType === 'recover'
        ? 'Provider route verified recovered; staged for administrator review.'
        : targetStatus === 'ACTIVE'
          ? 'Verified healthy and approved for customer visibility.'
          : ''
    );
  };

  const handleConfirmStatusAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusModal) return;
    const { item, targetStatus, actionType } = statusModal;
    const rowKey = `${item.service_domain}:${item.service_key}`;
    setBusyKey(rowKey);
    setFeedback(null);
    try {
      if (actionType === 'recover') {
        const res = await api.markAdminServiceRecovered({
          service_domain: item.service_domain,
          service_key: item.service_key,
          note: statusReason.trim() || undefined,
        });
        setFeedback({ type: 'success', text: res.message || 'Marked recovered (Pending Activation).' });
      } else {
        const res = await api.updateAdminServiceAvailability({
          service_domain: item.service_domain,
          service_key: item.service_key,
          admin_status: targetStatus,
          reason: statusReason.trim() || undefined,
        });
        setFeedback({ type: 'success', text: res.message || `Status updated to ${targetStatus}.` });
      }
      setStatusModal(null);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update service availability.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenHistory = async (item: ServiceAvailabilityItem) => {
    setEventsModal({ item, events: [], loading: true });
    try {
      const res = await api.getAdminAvailabilityEvents(item.service_domain, item.service_key, 40);
      setEventsModal({
        item,
        events: Array.isArray(res?.events) ? res.events : [],
        loading: false,
      });
    } catch {
      setEventsModal({ item, events: [], loading: false });
    }
  };

  const counts = overview?.counts || {
    total: 0,
    available: 0,
    unavailable: 0,
    suspended: 0,
    provider_error: 0,
    pending_activation: 0,
    discontinued: 0,
  };

  const getBucketBadge = (b: ServiceAvailabilityItem['bucket'], statusLabel: string) => {
    switch (b) {
      case 'available':
        return (
          <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 text-[10px] font-bold">
            {statusLabel}
          </span>
        );
      case 'provider_error':
        return (
          <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 text-[10px] font-bold">
            {statusLabel}
          </span>
        );
      case 'pending_activation':
        return (
          <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 text-[10px] font-bold">
            {statusLabel}
          </span>
        );
      case 'suspended':
        return (
          <span className="px-2 py-0.5 rounded bg-orange-100 dark:bg-orange-500/15 text-orange-800 dark:text-orange-300 border border-orange-200 dark:border-orange-500/30 text-[10px] font-bold">
            {statusLabel}
          </span>
        );
      default:
        return (
          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[10px] font-bold">
            {statusLabel}
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Health Check Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Service Availability &amp; Visibility Engine
            </h2>
            {overview?.catalog_version && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                v{overview.catalog_version}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            5-gate customer visibility control: Admin status, Provider route health, Configuration validity, Positive price, and Margin safeguard. Failed services never auto-reactivate without explicit approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={syncingUlamadata}
            onClick={() => void handleSyncUlamadataMonitor()}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingUlamadata ? 'animate-spin' : ''}`} />
            <span>{syncingUlamadata ? 'Syncing Ulamadata...' : 'Sync & Monitor Ulamadata'}</span>
          </button>
          <button
            type="button"
            disabled={checkingHealth}
            onClick={() => void handleRunHealthCheck()}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <Server className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-pulse' : ''}`} />
            <span>{checkingHealth ? 'Checking Providers...' : 'Run Provider Health Check'}</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadOverview()}
            className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {(overview as any)?.monitor_status && (() => {
        const ms = (overview as any).monitor_status;
        return (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                <Clock className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Automated Ulamadata Monitor (24/7 Cron)</span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                  ms.provider_health === 'AVAILABLE'
                    ? 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : ms.provider_health === 'DEGRADED'
                    ? 'bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                }`}>
                  {ms.provider_health || 'UNKNOWN'}
                </span>
                {ms.cron_stale && (
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300">
                    SYNC STALE (&gt;30m)
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                Last: {ms.last_synced_at ? new Date(ms.last_synced_at).toLocaleString() : 'Never'}
                {ms.next_scheduled_at ? ` · Next: ${new Date(ms.next_scheduled_at).toLocaleTimeString()}` : ''}
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500">New Discovered</p>
                <p className="font-mono font-bold text-slate-900 dark:text-white">{ms.newly_discovered ?? 0}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500">Price Changes</p>
                <p className="font-mono font-bold text-amber-600 dark:text-amber-400">{ms.updated_prices ?? 0}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500">Auto-Disabled</p>
                <p className="font-mono font-bold text-rose-600 dark:text-rose-400">{ms.auto_disabled ?? 0}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500">Auto-Reactivated</p>
                <p className="font-mono font-bold text-emerald-600 dark:text-emerald-400">{ms.auto_reactivated ?? 0}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500">Pending Reconcile</p>
                <p className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{ms.pending_reconciliation ?? 0}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500">Ulamadata Wallet</p>
                <p className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                  {ms.wallet_balance !== null && ms.wallet_balance !== undefined ? `₦${Number(ms.wallet_balance).toLocaleString()}` : '—'}
                </p>
              </div>
            </div>
            {ms.last_error && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400 font-mono truncate">
                Last error: {String(ms.last_error)}
              </p>
            )}
          </div>
        );
      })()}

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {healthReport && (
        <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {Object.entries(healthReport.providers || {}).map(([provName, provInfo]: [string, any]) => (
            <div
              key={provName}
              className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
            >
              <div>
                <p className="font-bold uppercase text-slate-900 dark:text-white">{provName}</p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {provInfo?.reason ||
                    provInfo?.error ||
                    (provInfo?.online
                      ? `Online (${provInfo.latency_ms ?? 0}ms)`
                      : 'Standby / Offline')}
                </p>
              </div>
              <div className="text-right font-mono">
                {provInfo?.wallet_balance !== null && provInfo?.wallet_balance !== undefined && (
                  <p className="font-bold text-emerald-700 dark:text-emerald-400">
                    ₦{Number(provInfo.wallet_balance).toLocaleString()}
                  </p>
                )}
                <span
                  className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                    provInfo?.online
                      ? 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {provInfo?.online ? 'ONLINE' : 'STANDBY / CHECK'}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 7 Clickable Bucket Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {BUCKET_META.map(b => {
          const val = b.id === 'all' ? counts.total : counts[b.id];
          const isSelected = bucket === b.id;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => setBucket(b.id)}
              className={`text-left p-3.5 rounded-xl border transition ${
                isSelected
                  ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-500 ring-1 ring-indigo-500'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">{b.label}</p>
              <p className={`text-xl font-bold mt-1 font-mono ${b.colorClass}`}>{val}</p>
            </button>
          );
        })}
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search service name, key, provider, or block reason..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={domain}
          onChange={e => setDomain(e.target.value)}
          className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
        >
          <option value="all">All Domains</option>
          <option value="telecom_category">Telecom Categories</option>
          <option value="airtime">Airtime Networks</option>
          <option value="telecom_plan">Data Plans</option>
          <option value="cable">Cable TV Packages</option>
          <option value="electricity">Electricity Discos</option>
          <option value="exam">Exam PINs</option>
          <option value="verification">NIN / BVN / Identity Services</option>
        </select>
      </div>

      {/* Inventory Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
          <span className="font-bold text-slate-900 dark:text-white">
            Catalog Visibility Matrix ({overview?.total_filtered ?? 0} matching)
          </span>
          <span className="text-slate-500">Showing up to 250 items</span>
        </div>

        {loading && !overview ? (
          <div className="p-12 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin" />
            <span>Evaluating 5-gate availability status...</span>
          </div>
        ) : (overview?.items?.length || 0) === 0 ? (
          <div className="p-12 text-center text-xs text-slate-500">
            No services match your current availability filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 text-[11px] font-semibold uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4">Service</th>
                  <th className="py-3 px-3">Pricing / Margin</th>
                  <th className="py-3 px-3">Status Gates</th>
                  <th className="py-3 px-3">Customer Visible</th>
                  <th className="py-3 px-3">Block / Incident Details</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {overview?.items.map(item => {
                  const rowKey = `${item.service_domain}:${item.service_key}`;
                  const isBusy = busyKey === rowKey;
                  return (
                    <tr key={rowKey} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35 align-top">
                      <td className="py-3 px-4">
                        <p className="font-bold text-slate-900 dark:text-white">{item.service_name}</p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-mono text-slate-500">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">{item.service_domain}</span>
                          <span>{item.service_key}</span>
                          {item.provider_id && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
                              {item.provider_id}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 font-mono whitespace-nowrap">
                        {item.customer_price !== null && item.customer_price !== undefined ? (
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">
                              ₦{Number(item.customer_price).toLocaleString()}
                            </p>
                            {item.provider_cost !== null && item.provider_cost !== undefined && (
                              <p className="text-[10px] text-slate-500">
                                Cost: ₦{Number(item.provider_cost).toLocaleString()}
                                {item.margin !== null && item.margin !== undefined && (
                                  <span
                                    className={
                                      item.margin < 0
                                        ? ' text-rose-600 font-bold'
                                        : ' text-emerald-600 font-semibold'
                                    }
                                  >
                                    {' '}
                                    ({item.margin >= 0 ? '+' : ''}₦{Number(item.margin).toLocaleString()})
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">Category / Config</span>
                        )}
                      </td>

                      <td className="py-3 px-3 space-y-1">
                        <div>{getBucketBadge(item.bucket, item.effective_status)}</div>
                        <div className="text-[10px] font-mono text-slate-500 space-y-0.5">
                          <div>Admin: {item.admin_status}</div>
                          <div>Provider: {item.provider_status}</div>
                          {item.consecutive_failures > 0 && (
                            <div className="text-rose-600 dark:text-rose-400 font-semibold">
                              Failures: {item.consecutive_failures}/{item.failure_threshold}
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        {item.customer_visible ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                            <Eye className="w-3 h-3" /> Visible
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[10px] font-semibold">
                            <EyeOff className="w-3 h-3" /> Hidden
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3 max-w-xs">
                        {item.block_reasons.length > 0 ? (
                          <ul className="space-y-0.5 text-[11px] text-rose-700 dark:text-rose-300 list-disc list-inside">
                            {item.block_reasons.map((r, i) => (
                              <li key={i}>{r}</li>
                            ))}
                          </ul>
                        ) : item.admin_reason ? (
                          <p className="text-[11px] text-slate-600 dark:text-slate-400">{item.admin_reason}</p>
                        ) : (
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-400">All 5 gates healthy</span>
                        )}
                        {item.last_failure_reason && (
                          <p className="text-[10px] text-slate-500 mt-1 line-clamp-2">
                            Last error: {item.last_failure_reason}
                          </p>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {item.provider_status === 'PROVIDER_ERROR' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openStatusAction(item, 'PENDING_ACTIVATION', 'recover')}
                              className="px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 text-amber-800 dark:text-amber-300 text-[11px] font-semibold flex items-center gap-1"
                              title="Mark recovered and move to Pending Activation"
                            >
                              <Clock className="w-3 h-3" />
                              <span>Recovered</span>
                            </button>
                          )}
                          {item.effective_status !== 'ACTIVE' && (
                            <button
                              type="button"
                              disabled={isBusy || !item.can_activate}
                              onClick={() => openStatusAction(item, 'ACTIVE', 'status')}
                              className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-[11px] font-semibold flex items-center gap-1"
                              title={
                                item.can_activate
                                  ? 'Activate for customers'
                                  : 'Blocked by provider, config, or margin safeguard'
                              }
                            >
                              <PlayCircle className="w-3 h-3" />
                              <span>Activate</span>
                            </button>
                          )}
                          {item.admin_status !== 'SUSPENDED' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openStatusAction(item, 'SUSPENDED', 'status')}
                              className="px-2 py-1 rounded-lg bg-orange-50 dark:bg-orange-500/15 hover:bg-orange-100 text-orange-800 dark:text-orange-300 text-[11px] font-semibold flex items-center gap-1"
                            >
                              <PauseCircle className="w-3 h-3" />
                              <span>Suspend</span>
                            </button>
                          )}
                          {item.admin_status !== 'UNAVAILABLE' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openStatusAction(item, 'UNAVAILABLE', 'status')}
                              className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-300 text-[11px] font-semibold"
                            >
                              Hide
                            </button>
                          )}
                          {item.admin_status !== 'DISCONTINUED' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openStatusAction(item, 'DISCONTINUED', 'status')}
                              className="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 text-rose-700 dark:text-rose-300 text-[11px] font-semibold flex items-center gap-1"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Discontinue</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleOpenHistory(item)}
                            className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-600 dark:text-slate-300"
                            title="Audit event history"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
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

      {/* Status Confirmation Modal */}
      {statusModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {statusModal.actionType === 'recover'
                  ? 'Mark Provider Route Recovered'
                  : `Set Status to ${statusModal.targetStatus}`}
              </h3>
              <button type="button" onClick={() => setStatusModal(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleConfirmStatusAction} className="space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="font-bold text-slate-900 dark:text-white">{statusModal.item.service_name}</p>
                <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                  {statusModal.item.service_domain} &bull; {statusModal.item.service_key}
                </p>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Administrator Note / Reason
                </label>
                <textarea
                  rows={3}
                  value={statusReason}
                  onChange={e => setStatusReason(e.target.value)}
                  placeholder="Provide audit reason for this availability state transition..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStatusModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyKey !== null}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                >
                  {busyKey ? 'Saving...' : 'Confirm Change'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Event Audit Modal */}
      {eventsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Availability Audit Log — {eventsModal.item.service_name}
                </h3>
                <p className="text-[11px] font-mono text-slate-500">{eventsModal.item.service_key}</p>
              </div>
              <button type="button" onClick={() => setEventsModal(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 max-h-[65vh] overflow-y-auto space-y-2.5 text-xs">
              {eventsModal.loading ? (
                <div className="py-8 text-center text-slate-500">Loading history...</div>
              ) : eventsModal.events.length === 0 ? (
                <div className="py-8 text-center text-slate-500">No availability events recorded yet.</div>
              ) : (
                eventsModal.events.map(ev => (
                  <div
                    key={ev.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">{ev.event_type}</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {new Date(ev.created_at).toLocaleString('en-NG')}
                      </span>
                    </div>
                    {(ev.previous_status || ev.new_status) && (
                      <p className="text-[11px] font-mono text-indigo-700 dark:text-indigo-300">
                        {ev.previous_status || '—'} &rarr; {ev.new_status || '—'}
                        {ev.failure_code ? ` (${ev.failure_code})` : ''}
                      </p>
                    )}
                    {ev.summary && <p className="text-slate-700 dark:text-slate-300">{ev.summary}</p>}
                    {ev.actor_name && (
                      <p className="text-[10px] text-slate-500">Actor: {ev.actor_name}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
