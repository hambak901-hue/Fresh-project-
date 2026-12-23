import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../lib/api';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  History,
  Loader2,
  PauseCircle,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';

interface AvailabilityItem {
  service_domain: string;
  service_key: string;
  service_name: string;
  provider_id: string | null;
  customer_price: number | null;
  provider_cost: number | null;
  margin: number | null;
  db_active: boolean;
  admin_status: string;
  provider_status: string;
  effective_status: string;
  bucket: string;
  customer_visible: boolean;
  can_activate: boolean;
  pricing_allowed: boolean;
  config_valid: boolean;
  block_reasons: string[];
  consecutive_failures: number;
  failure_threshold: number;
  total_failures: number;
  total_successes: number;
  last_failure_at: string | null;
  last_failure_code: string | null;
  last_failure_reason: string | null;
  last_success_at: string | null;
  last_health_check_at: string | null;
  recovery_detected_at: string | null;
  admin_reason: string | null;
  updated_by_name: string | null;
  updated_at: string | null;
  provider_plan_id?: string | number | null;
  network?: string | null;
}

interface AvailabilityEvent {
  id: string;
  service_domain: string;
  service_key: string;
  event_type: string;
  previous_status: string | null;
  new_status: string | null;
  provider_id: string | null;
  error_code: string | null;
  reason: string | null;
  actor_name: string | null;
  created_at: string;
}

interface BucketCounts {
  total: number;
  available: number;
  unavailable: number;
  suspended: number;
  provider_error: number;
  pending_activation: number;
  discontinued: number;
}

interface ServiceAvailabilityPanelProps {
  onUpdated?: () => void;
}

const BUCKET_CARDS: Array<{
  id: string;
  label: string;
  countKey: keyof BucketCounts;
  tone: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'available', label: 'Available Services', countKey: 'available', tone: 'text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10', icon: CheckCircle2 },
  { id: 'unavailable', label: 'Unavailable', countKey: 'unavailable', tone: 'text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70', icon: EyeOff },
  { id: 'suspended', label: 'Suspended / Maint.', countKey: 'suspended', tone: 'text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10', icon: PauseCircle },
  { id: 'provider_error', label: 'Provider Errors', countKey: 'provider_error', tone: 'text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10', icon: AlertTriangle },
  { id: 'pending_activation', label: 'Pending Activation', countKey: 'pending_activation', tone: 'text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-500/10', icon: Clock },
  { id: 'discontinued', label: 'Discontinued', countKey: 'discontinued', tone: 'text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900', icon: XCircle },
];

const STATUS_BADGE: Record<string, string> = {
  ACTIVE: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300',
  AVAILABLE: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300',
  DEGRADED: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300',
  SUSPENDED: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300',
  MAINTENANCE: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300',
  PROVIDER_ERROR: 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300',
  INSUFFICIENT_BALANCE: 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300',
  UNSUPPORTED: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200',
  UNAVAILABLE: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200',
  PENDING_ACTIVATION: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-300',
  DISCONTINUED: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400',
  UNKNOWN: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
};

export const ServiceAvailabilityPanel: React.FC<ServiceAvailabilityPanelProps> = ({ onUpdated }) => {
  const [bucket, setBucket] = useState<string>('all');
  const [domain, setDomain] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [counts, setCounts] = useState<BucketCounts>({
    total: 0,
    available: 0,
    unavailable: 0,
    suspended: 0,
    provider_error: 0,
    pending_activation: 0,
    discontinued: 0,
  });
  const [catalogVersion, setCatalogVersion] = useState<string>('');
  const [items, setItems] = useState<AvailabilityItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Provider health check result
  const [checkingHealth, setCheckingHealth] = useState<boolean>(false);
  const [healthResult, setHealthResult] = useState<any | null>(null);

  // Action modal (reason prompt)
  const [actionModal, setActionModal] = useState<{
    item: AvailabilityItem;
    mode: 'status' | 'recover';
    targetStatus: string;
    label: string;
  } | null>(null);
  const [actionReason, setActionReason] = useState<string>('');

  // History modal
  const [historyItem, setHistoryItem] = useState<AvailabilityItem | null>(null);
  const [historyEvents, setHistoryEvents] = useState<AvailabilityEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res: any = await api.getAdminAvailabilityOverview({
        bucket,
        domain,
        search: search.trim(),
      });
      const payload = res?.data ?? res;
      if (payload?.counts) setCounts(payload.counts);
      if (payload?.catalog_version) setCatalogVersion(String(payload.catalog_version));
      setItems(Array.isArray(payload?.items) ? payload.items : []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load service availability overview.');
    } finally {
      setLoading(false);
    }
  }, [bucket, domain, search]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadOverview();
    }, 180);
    return () => clearTimeout(t);
  }, [loadOverview]);

  const handleHealthCheck = async () => {
    setCheckingHealth(true);
    setError(null);
    setNotice(null);
    try {
      const res: any = await api.runAdminAvailabilityHealthCheck();
      const data = res?.data ?? res;
      setHealthResult(data);
      setNotice('Read-only provider health check completed. Failed services are never auto-activated without admin approval.');
      await loadOverview();
    } catch (e: any) {
      setError(e?.message || 'Provider health check failed.');
    } finally {
      setCheckingHealth(false);
    }
  };

  const openHistory = async (item: AvailabilityItem) => {
    setHistoryItem(item);
    setHistoryEvents([]);
    setHistoryLoading(true);
    try {
      const res: any = await api.getAdminAvailabilityEvents(item.service_domain, item.service_key);
      const payload = res?.data ?? res;
      setHistoryEvents(Array.isArray(payload?.events) ? payload.events : []);
    } catch {
      setHistoryEvents([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const submitAction = async () => {
    if (!actionModal) return;
    const { item, mode, targetStatus } = actionModal;
    const k = `${item.service_domain}::${item.service_key}`;
    setBusyKey(k);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'recover') {
        await api.markAdminServiceRecovered({
          service_domain: item.service_domain,
          service_key: item.service_key,
          note: actionReason.trim() || 'Provider confirmed route recovery; pending admin activation.',
        });
        setNotice(`${item.service_name} moved to Pending Activation. Review and click Activate to make it customer-visible.`);
      } else {
        await api.updateAdminServiceAvailability({
          service_domain: item.service_domain,
          service_key: item.service_key,
          admin_status: targetStatus,
          reason: actionReason.trim() || `Status updated to ${targetStatus} by administrator.`,
        });
        setNotice(`${item.service_name} updated to ${targetStatus}. Customer catalogue version refreshed automatically.`);
      }
      setActionModal(null);
      setActionReason('');
      await loadOverview();
      onUpdated?.();
    } catch (e: any) {
      setError(e?.message || 'Failed to update service availability.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Activity className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <span>Centralized Service Availability &amp; Visibility Control</span>
          </h2>
          <p className="text-slate-600 dark:text-slate-400 mt-1 max-w-3xl leading-relaxed">
            Every unavailable, unpriced, out-of-stock, or repeatedly failing service is automatically removed from customer dashboards, public APIs, and direct purchase endpoints — while remaining preserved here for inspection and controlled reactivation.
          </p>
          {catalogVersion && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono">
              Live Catalogue Version: v{catalogVersion} · Total Preserved Records: {counts.total}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleHealthCheck}
            disabled={checkingHealth}
            className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-xl font-semibold flex items-center gap-1.5 transition"
          >
            {checkingHealth ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
            <span>Run Provider Health Check</span>
          </button>
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl font-semibold flex items-center gap-1.5 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Live Health Check Banner */}
      {healthResult?.providers && (
        <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
          {healthResult.providers.ulamadata && (
            <div className="flex items-center justify-between bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
              <div>
                <div className="font-bold text-slate-900 dark:text-white">Ulamadata (Primary Telecom)</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {healthResult.providers.ulamadata.online
                    ? `HTTP ${healthResult.providers.ulamadata.http_status} · ${healthResult.providers.ulamadata.latency_ms}ms`
                    : healthResult.providers.ulamadata.error || 'Offline'}
                </div>
              </div>
              <div className="text-right">
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${healthResult.providers.ulamadata.online ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300' : 'bg-rose-100 text-rose-800'}`}>
                  {healthResult.providers.ulamadata.online ? 'ONLINE' : 'OFFLINE'}
                </span>
                {typeof healthResult.providers.ulamadata.wallet_balance === 'number' && (
                  <div className={`font-mono text-[11px] mt-0.5 font-semibold ${healthResult.providers.ulamadata.low_balance_warning ? 'text-amber-600 dark:text-amber-400' : 'text-slate-700 dark:text-slate-300'}`}>
                    Float: ₦{healthResult.providers.ulamadata.wallet_balance.toLocaleString()}
                  </div>
                )}
              </div>
            </div>
          )}
          {healthResult.providers.vtpass && (
            <div className="flex items-center justify-between bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
              <div>
                <div className="font-bold text-slate-900 dark:text-white">VTpass (Secondary Failover)</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{healthResult.providers.vtpass.reason}</div>
              </div>
              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${healthResult.providers.vtpass.configured ? 'bg-indigo-100 text-indigo-800' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'}`}>
                {healthResult.providers.vtpass.configured ? 'STANDBY' : 'NO API KEY'}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Alerts */}
      {error && (
        <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-300 rounded-xl px-4 py-3 flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)}><X className="w-4 h-4" /></button>
        </div>
      )}
      {notice && (
        <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 rounded-xl px-4 py-3 flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* 6 Status Bucket Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {BUCKET_CARDS.map((card) => {
          const Icon = card.icon;
          const active = bucket === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setBucket(active ? 'all' : card.id)}
              className={`text-left border rounded-xl p-3 transition ${card.tone} ${active ? 'ring-2 ring-indigo-500' : 'hover:opacity-90'}`}
            >
              <div className="flex items-center justify-between">
                <Icon className="w-4 h-4" />
                <span className="text-lg font-extrabold font-mono">{counts[card.countKey]}</span>
              </div>
              <div className="text-[11px] font-semibold mt-1 truncate">{card.label}</div>
            </button>
          );
        })}
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search service name, ID (e.g. plan_ud_247, plan_ud_181), reason..."
            className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
          >
            <option value="all">All Domains</option>
            <option value="telecom_category">Telecom Categories</option>
            <option value="airtime">Airtime Networks</option>
            <option value="telecom_plan">Data Plans</option>
            <option value="cable">Cable TV</option>
            <option value="electricity">Electricity</option>
            <option value="exam">Exam PINs</option>
            <option value="verification">NIN / BVN / Identity</option>
          </select>
          {bucket !== 'all' && (
            <button
              type="button"
              onClick={() => setBucket('all')}
              className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg font-medium"
            >
              Show All ({counts.total})
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider">
                <th className="py-3 px-4">Service / ID</th>
                <th className="py-3 px-3">Provider</th>
                <th className="py-3 px-3 text-right">Price / Margin</th>
                <th className="py-3 px-3 text-center">Admin / Provider</th>
                <th className="py-3 px-3 text-center">Customer</th>
                <th className="py-3 px-3">Health &amp; Reason</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
                    Loading centralized service inventory...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No services match the selected filter.
                  </td>
                </tr>
              ) : (
                items.map((it) => {
                  const rowKey = `${it.service_domain}::${it.service_key}`;
                  const isBusy = busyKey === rowKey;
                  return (
                    <tr key={rowKey} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{it.service_name}</div>
                        <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {it.service_key} · <span className="uppercase">{it.service_domain}</span>
                          {it.provider_plan_id ? ` · PID #${it.provider_plan_id}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                        {it.provider_id || '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono">
                        {it.customer_price !== null ? (
                          <>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              ₦{it.customer_price.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </div>
                            {it.margin !== null && (
                              <div className={`text-[10px] ${it.margin < 0 ? 'text-rose-600 dark:text-rose-400 font-bold' : it.margin === 0 ? 'text-slate-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                {it.margin >= 0 ? '+' : ''}₦{it.margin.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center space-y-1">
                        <div>
                          <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${STATUS_BADGE[it.admin_status] || STATUS_BADGE.UNKNOWN}`}>
                            A: {it.admin_status}
                          </span>
                        </div>
                        <div>
                          <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${STATUS_BADGE[it.provider_status] || STATUS_BADGE.UNKNOWN}`}>
                            P: {it.provider_status}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center">
                        {it.customer_visible ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                            <Eye className="w-3.5 h-3.5" /> Visible
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold">
                            <EyeOff className="w-3.5 h-3.5" /> Hidden
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 max-w-xs">
                        {it.block_reasons.length > 0 ? (
                          <div className="text-[11px] text-rose-700 dark:text-rose-300 space-y-0.5">
                            {it.block_reasons.slice(0, 2).map((r, i) => (
                              <div key={i}>{r}</div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-400">All 5 eligibility gates passed</span>
                        )}
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 space-x-2">
                          {it.total_failures > 0 && (
                            <span>Fails: {it.consecutive_failures}/{it.failure_threshold} (tot {it.total_failures})</span>
                          )}
                          {it.last_success_at && <span>Last OK: {it.last_success_at.slice(0, 16)}</span>}
                        </div>
                        {it.admin_reason && (
                          <div className="text-[10px] text-slate-500 italic mt-0.5 truncate" title={it.admin_reason}>
                            Note: {it.admin_reason}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1 flex-wrap">
                          {it.provider_status === 'PROVIDER_ERROR' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setActionReason('');
                                setActionModal({ item: it, mode: 'recover', targetStatus: 'PENDING_ACTIVATION', label: 'Mark Provider Recovered' });
                              }}
                              className="px-2 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-md text-[10px] font-semibold"
                            >
                              Recovered
                            </button>
                          )}
                          {it.admin_status !== 'ACTIVE' ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setActionReason('');
                                setActionModal({ item: it, mode: 'status', targetStatus: 'ACTIVE', label: 'Activate Service' });
                              }}
                              title={it.can_activate ? 'Activate and restore customer visibility' : 'Will verify 5-gate eligibility before activating'}
                              className={`px-2 py-1 rounded-md text-[10px] font-semibold flex items-center gap-1 ${
                                it.can_activate
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                  : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <Power className="w-3 h-3" /> Activate
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setActionReason('');
                                  setActionModal({ item: it, mode: 'status', targetStatus: 'UNAVAILABLE', label: 'Deactivate Service' });
                                }}
                                className="px-2 py-1 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-white rounded-md text-[10px] font-semibold"
                              >
                                Deactivate
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setActionReason('');
                                  setActionModal({ item: it, mode: 'status', targetStatus: 'SUSPENDED', label: 'Suspend Service' });
                                }}
                                className="px-2 py-1 bg-amber-100 dark:bg-amber-500/20 hover:bg-amber-200 text-amber-800 dark:text-amber-300 rounded-md text-[10px] font-semibold"
                              >
                                Suspend
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => void openHistory(it)}
                            title="View failure & audit history"
                            className="p-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-md"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Action Reason Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{actionModal.label}</h3>
              <button type="button" onClick={() => setActionModal(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="text-slate-600 dark:text-slate-300">
              <div className="font-semibold text-slate-900 dark:text-white">{actionModal.item.service_name}</div>
              <div className="font-mono text-[11px] text-slate-500">{actionModal.item.service_domain} · {actionModal.item.service_key}</div>
              {actionModal.mode === 'recover' && (
                <p className="mt-2 text-[11px] bg-indigo-50 dark:bg-indigo-500/10 text-indigo-800 dark:text-indigo-300 p-2.5 rounded-lg">
                  This sets provider status back to AVAILABLE and moves the service to <strong>PENDING_ACTIVATION</strong>. It will stay hidden from customers until you explicitly click Activate.
                </p>
              )}
              {actionModal.targetStatus === 'ACTIVE' && !actionModal.item.can_activate && (
                <p className="mt-2 text-[11px] bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-300 p-2.5 rounded-lg">
                  Note: Backend eligibility checks will reject activation if provider, config, or pricing safeguards are still failing.
                </p>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Internal Administrative Reason
              </label>
              <textarea
                rows={3}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="Document why this availability change is being made..."
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void submitAction()}
                className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-semibold flex items-center gap-1.5"
              >
                {busyKey !== null && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyItem && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-2xl w-full p-5 space-y-4 shadow-xl max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Availability &amp; Failure History</h3>
                <div className="text-[11px] text-slate-500 font-mono">{historyItem.service_name} ({historyItem.service_key})</div>
              </div>
              <button type="button" onClick={() => setHistoryItem(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="overflow-y-auto flex-1 space-y-2">
              {historyLoading ? (
                <div className="py-8 text-center text-slate-500"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading events...</div>
              ) : historyEvents.length === 0 ? (
                <div className="py-8 text-center text-slate-500">No availability events recorded yet for this service.</div>
              ) : (
                historyEvents.map((ev) => (
                  <div key={ev.id} className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 bg-slate-50/70 dark:bg-slate-800/40">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">{ev.event_type}</span>
                      <span className="font-mono text-[10px] text-slate-500">{ev.created_at}</span>
                    </div>
                    {(ev.previous_status || ev.new_status) && (
                      <div className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400 mt-0.5">
                        {ev.previous_status || '—'} → {ev.new_status || '—'}
                        {ev.error_code ? ` · ${ev.error_code}` : ''}
                      </div>
                    )}
                    {ev.reason && <div className="text-[11px] text-slate-700 dark:text-slate-300 mt-1">{ev.reason}</div>}
                    {ev.actor_name && <div className="text-[10px] text-slate-500 mt-0.5">By: {ev.actor_name}</div>}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
