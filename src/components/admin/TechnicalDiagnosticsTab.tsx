import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronRight,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

interface DiagnosticItem {
  id: string;
  reference: string | null;
  user_id: string | null;
  service_key: string | null;
  provider_id: string | null;
  endpoint_path: string | null;
  http_status: number;
  error_code: string | null;
  failure_origin: string;
  request_outcome: string;
  debit_status: string;
  refund_status: string;
  final_outcome: string;
  customer_message: string;
  original_error: string | null;
  redacted_provider_response: string | null;
  failover_trace?: Array<{
    attempt?: number;
    original_provider?: string;
    provider_id?: string;
    attempt_reference?: string;
    attempt_status?: string;
    reason?: string;
  }>;
  providers_attempted: string | null;
  severity: string;
  created_at: string;
}

interface DiagnosticSummary {
  window_hours: number;
  total: number;
  failed_count: number;
  uncertain_count: number;
  refunded_count: number;
  refund_pending_count: number;
  critical_count: number;
  by_origin: Array<{ failure_origin: string; cnt: number }>;
  by_provider: Array<{ provider_id: string; cnt: number }>;
}

const ORIGIN_OPTIONS = [
  'all',
  'provider_api',
  'hambak_internal',
  'network_timeout',
  'configuration',
  'insufficient_balance',
  'validation',
];

const OUTCOME_OPTIONS = ['all', 'failed', 'uncertain', 'pending', 'accepted'];

const PROVIDER_OPTIONS = [
  'all',
  '2sureverify',
  'thegreendome',
  'veripine',
  'ulamadata',
  'vtpass',
  'hambak_manual',
];

const badgeTone = (val: string): string => {
  const s = (val || '').toLowerCase();
  if (['refunded', 'accepted', 'completed'].includes(s)) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/20';
  }
  if (['uncertain', 'refund_pending', 'pending', 'warning'].includes(s)) {
    return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/20';
  }
  if (['critical', 'failed', 'non_refundable'].includes(s)) {
    return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-500/10 dark:text-red-300 dark:border-red-500/20';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
};

export const TechnicalDiagnosticsTab: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  const [items, setItems] = useState<DiagnosticItem[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<DiagnosticSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [originFilter, setOriginFilter] = useState('all');
  const [outcomeFilter, setOutcomeFilter] = useState('all');
  const [selected, setSelected] = useState<DiagnosticItem | null>(null);

  const loadData = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const [listRes, sumRes] = await Promise.all([
        api.getAdminDiagnosticErrors({
          q: q.trim() || undefined,
          provider_id: providerFilter !== 'all' ? providerFilter : undefined,
          failure_origin: originFilter !== 'all' ? originFilter : undefined,
          request_outcome: outcomeFilter !== 'all' ? outcomeFilter : undefined,
          limit: 60,
          offset: 0,
        }),
        api.getAdminDiagnosticSummary(24),
      ]);
      setItems(Array.isArray(listRes?.items) ? listRes.items : []);
      setTotal(Number(listRes?.total ?? 0));
      setSummary(sumRes?.data || sumRes || null);
    } catch (e: any) {
      setError(e?.message || 'Unable to load technical diagnostics.');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, q, providerFilter, originFilter, outcomeFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!isSuperAdmin) {
    return (
      <div className="p-10 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
        <ShieldAlert className="w-8 h-8 mx-auto text-red-500 mb-2" />
        <p className="text-sm font-semibold text-slate-900 dark:text-white">Super Admin Access Required</p>
        <p className="text-xs text-slate-500 mt-1">Technical diagnostics are restricted to authorized Super Admins.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">Technical Error Diagnostics</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Redacted internal failures, provider responses, failover attempts, and refund outcomes. Secrets are automatically stripped.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Last 24h Total', val: summary?.total ?? 0, tone: 'text-slate-900 dark:text-white' },
          { label: 'Critical', val: summary?.critical_count ?? 0, tone: 'text-red-600 dark:text-red-400' },
          { label: 'Uncertain', val: summary?.uncertain_count ?? 0, tone: 'text-amber-600 dark:text-amber-400' },
          { label: 'Refunded', val: summary?.refunded_count ?? 0, tone: 'text-emerald-600 dark:text-emerald-400' },
          { label: 'Refund Pending', val: summary?.refund_pending_count ?? 0, tone: 'text-amber-700 dark:text-amber-300' },
        ].map(k => (
          <div
            key={k.label}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{k.label}</div>
            <div className={`text-lg font-bold mt-0.5 tabular-nums ${k.tone}`}>{k.val}</div>
          </div>
        ))}
      </div>

      {/* Search & Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Search reference, error, service..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
        <select
          value={providerFilter}
          onChange={e => setProviderFilter(e.target.value)}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
        >
          {PROVIDER_OPTIONS.map(p => (
            <option key={p} value={p}>{p === 'all' ? 'All Providers' : p}</option>
          ))}
        </select>
        <select
          value={originFilter}
          onChange={e => setOriginFilter(e.target.value)}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
        >
          {ORIGIN_OPTIONS.map(o => (
            <option key={o} value={o}>{o === 'all' ? 'All Origins' : o.replace(/_/g, ' ')}</option>
          ))}
        </select>
        <select
          value={outcomeFilter}
          onChange={e => setOutcomeFilter(e.target.value)}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
        >
          {OUTCOME_OPTIONS.map(o => (
            <option key={o} value={o}>{o === 'all' ? 'All Outcomes' : o}</option>
          ))}
        </select>
      </div>

      {error && (
        <div className="p-3 rounded-xl border border-red-200 bg-red-50 dark:bg-red-500/10 dark:border-red-500/20 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Results Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
          <span>Showing {items.length} of {total} diagnostic record(s)</span>
        </div>
        {loading ? (
          <div className="py-12 text-center text-xs text-slate-500">
            <RefreshCw className="w-5 h-5 animate-spin mx-auto text-indigo-600 mb-2" />
            Loading technical diagnostics...
          </div>
        ) : items.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            <AlertTriangle className="w-6 h-6 mx-auto text-slate-400 mb-2" />
            No diagnostic events match the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold">Time</th>
                  <th className="px-3.5 py-2.5 font-semibold">Reference / Service</th>
                  <th className="px-3.5 py-2.5 font-semibold">Provider</th>
                  <th className="px-3.5 py-2.5 font-semibold">Origin</th>
                  <th className="px-3.5 py-2.5 font-semibold">Outcome / Refund</th>
                  <th className="px-3.5 py-2.5 font-semibold">Technical Error</th>
                  <th className="px-2 py-2.5"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {items.map(row => (
                  <tr
                    key={row.id}
                    onClick={() => setSelected(row)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition"
                  >
                    <td className="px-3.5 py-2.5 whitespace-nowrap text-slate-500 tabular-nums">
                      {row.created_at}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div className="font-mono font-semibold text-slate-900 dark:text-white">
                        {row.reference || '—'}
                      </div>
                      <div className="text-[11px] text-slate-500">{row.service_key || row.endpoint_path || 'general'}</div>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap text-slate-700 dark:text-slate-300 font-medium">
                      {row.providers_attempted || row.provider_id || 'hambak_internal'}
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${badgeTone(row.severity)}`}>
                        {row.failure_origin.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badgeTone(row.request_outcome)}`}>
                          {row.request_outcome}
                        </span>
                        {row.refund_status && row.refund_status !== 'none' && (
                          <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badgeTone(row.refund_status)}`}>
                            {row.refund_status.replace(/_/g, ' ')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 max-w-xs truncate text-slate-700 dark:text-slate-300">
                      {row.original_error || row.customer_message}
                    </td>
                    <td className="px-2 py-2.5 text-slate-400">
                      <ChevronRight className="w-4 h-4" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Detail Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] overflow-y-auto">
            <div className="sticky top-0 bg-white dark:bg-slate-900 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Diagnostic Detail — {selected.reference || selected.id}
                </h4>
                <p className="text-[11px] text-slate-500">{selected.created_at} • HTTP {selected.http_status} • {selected.error_code || 'ERROR'}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  ['Origin', selected.failure_origin.replace(/_/g, ' ')],
                  ['Outcome', selected.request_outcome],
                  ['Debit Status', selected.debit_status.replace(/_/g, ' ')],
                  ['Refund Status', selected.refund_status.replace(/_/g, ' ')],
                  ['Final Outcome', selected.final_outcome.replace(/_/g, ' ')],
                  ['Provider(s)', selected.providers_attempted || selected.provider_id || 'hambak_internal'],
                  ['Service', selected.service_key || '—'],
                  ['Endpoint', selected.endpoint_path || '—'],
                ].map(([label, val]) => (
                  <div key={label} className="bg-slate-50 dark:bg-slate-800/70 rounded-lg p-2.5 border border-slate-200/70 dark:border-slate-700/70">
                    <div className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">{label}</div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-0.5 break-all">{val}</div>
                  </div>
                ))}
              </div>

              <div>
                <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Customer-Facing Message Shown</div>
                <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 text-emerald-900 dark:text-emerald-200">
                  {selected.customer_message}
                </div>
              </div>

              <div>
                <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Original Error (Redacted)</div>
                <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 text-[11px] whitespace-pre-wrap break-all overflow-x-auto">
                  {selected.original_error || 'No raw error captured.'}
                </pre>
              </div>

              {selected.failover_trace && selected.failover_trace.length > 0 && (
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Providers Attempted & Failover Trace</div>
                  <div className="space-y-1.5">
                    {selected.failover_trace.map((step, idx) => (
                      <div key={idx} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60">
                        <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-white">
                          <span>Attempt #{step.attempt ?? idx + 1}: {step.provider_id}</span>
                          <span className="text-[10px] font-mono text-slate-500">{step.attempt_status}</span>
                        </div>
                        {step.reason && <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">{step.reason}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selected.redacted_provider_response && (
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Redacted Provider / Payload Response</div>
                  <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 text-[11px] whitespace-pre-wrap break-all overflow-x-auto max-h-60">
                    {selected.redacted_provider_response}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
