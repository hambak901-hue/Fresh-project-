import React, { useState, useEffect, useCallback } from 'react';
import {
  FileText,
  Search,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Activity,
  Download,
  AlertCircle,
  Calendar,
} from 'lucide-react';
import { api } from '../../lib/api';
import { AuditLogItem } from '../../types';

const FALLBACK_ACTIONS = [
  'PRICE_CHANGE',
  'ADMIN_CATALOG_SERVICE_CREATED',
  'ADMIN_CATALOG_SERVICE_UPDATED',
  'ADMIN_CATALOG_SERVICE_DELETED',
  'ADMIN_SERVICE_CATEGORY_SAVED',
  'ADMIN_SERVICE_PRICE_UPDATED',
  'ADMIN_VERIFICATION_SERVICE_UPDATED',
  'ADMIN_MODIFICATION_UPDATED',
  'ADMIN_MODIFICATION_RESULT_UPLOADED',
  'ADMIN_ENROLMENT_ORDER_UPDATED',
  'ADMIN_ENROLMENT_RESULT_UPLOADED',
  'ADMIN_PROVIDER_SAVED',
  'ADMIN_PROVIDER_TESTED',
  'ADMIN_WHOLESALE_PRICES_SYNCED',
  'ADMIN_TRANSACTION_REVERSED',
  'ADMIN_KYC_SUBMISSION_REVIEWED',
  'ADMIN_KYC_AUTO_VERIFIED',
  'ADMIN_KYC_AUTO_VERIFY_FAILED',
  'ADMIN_KYC_PROVIDER_CHANGED',
  'ADMIN_SERVICE_SECURITY_RULE_UPDATED',
  'ADMIN_FOOTPRINTS_EXPORTED',
  'ADMIN_AUDIT_LOGS_EXPORTED',
  'WALLET_ADJUSTMENT',
  'ACCOUNT_STATUS_CHANGED',
  'MANUAL_FUNDING_APPROVED',
  'MANUAL_FUNDING_REJECTED',
  'IDENTITY_WEBHOOK_SECRET_UNCONFIGURED',
  'IDENTITY_WEBHOOK_INVALID_SIGNATURE',
  'USER_LOGIN',
];

export function AuditLogsViewer() {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [availableActions, setAvailableActions] = useState<string[]>(FALLBACK_ACTIONS);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [outcomeFilter, setOutcomeFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [overallTotal, setOverallTotal] = useState<number | null>(null);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const limit = 50;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.getAdminAuditLogs({
        action: actionFilter,
        search: debouncedSearch || undefined,
        outcome: outcomeFilter,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        page,
        limit,
      });
      setLogs(res.logs || []);
      const pg = res.pagination;
      setTotalPages(Math.max(1, Number(pg?.pages ?? res.pages ?? 1)));
      setTotalCount(Number(pg?.total ?? res.total ?? (res.logs || []).length));
      if (typeof res.overall_total === 'number') setOverallTotal(res.overall_total);
      if (Array.isArray(res.actions) && res.actions.length > 0) {
        setAvailableActions(res.actions);
      }
    } catch (e: any) {
      setErrorMsg(e?.message || 'Failed to load administrative audit logs.');
    } finally {
      setLoading(false);
    }
  }, [actionFilter, debouncedSearch, outcomeFilter, startDate, endDate, page]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  const handleExport = async () => {
    setExporting(true);
    setErrorMsg(null);
    try {
      const { blob, filename } = await api.downloadAuditLogsCsv({
        action: actionFilter,
        search: debouncedSearch || undefined,
        outcome: outcomeFilter,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
      });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch (e: any) {
      setErrorMsg(e?.message || 'Failed to export audit logs CSV.');
    } finally {
      setExporting(false);
    }
  };

  const getActionBadgeColor = (action: string) => {
    if (action.includes('PRICE') || action.includes('WALLET')) return 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/20';
    if (action.includes('SUSPEND') || action.includes('REJECT') || action.includes('DELETE') || action.includes('FAILED') || action.includes('UNCONFIGURED')) return 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/20';
    if (action.includes('APPROVE') || action.includes('CREATED') || action.includes('RESTORE') || action.includes('VERIFIED')) return 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20';
    return 'text-indigo-700 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/20';
  };

  const getOutcomeBadge = (outcome?: string | null) => {
    const norm = String(outcome || '').toLowerCase();
    if (!norm) {
      return <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">Legacy</span>;
    }
    if (norm === 'success' || norm === 'received') {
      return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20">{norm}</span>;
    }
    if (norm === 'failed' || norm === 'rejected' || norm === 'error' || norm === 'denied') {
      return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/20">{norm}</span>;
    }
    return <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/20">{norm}</span>;
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-white dark:from-slate-900 via-slate-50 dark:via-slate-900 to-indigo-50/70 dark:to-indigo-950/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 text-indigo-700 dark:text-indigo-400 text-xs font-semibold rounded-full mb-3">
              <FileText className="w-3.5 h-3.5" />
              <span>Immutable System Audit Trail</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Administrative Audit Logs
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-xl">
              Chronological append-only ledger tracking sensitive administrative adjustments, KYC reviews, security events, and staff operations.
              {overallTotal !== null ? ` (${overallTotal.toLocaleString()} total records)` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              onClick={() => void fetchLogs()}
              disabled={loading}
              className="p-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl transition flex items-center gap-2 text-xs font-semibold disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              onClick={() => void handleExport()}
              disabled={exporting}
              className="p-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-xl transition flex items-center gap-2 text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="font-bold px-1.5">✕</button>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 text-xs">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="relative md:col-span-5">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search actor email, action, IP, entity ID, ref, or details..."
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <select
            value={actionFilter}
            onChange={e => {
              setActionFilter(e.target.value);
              setPage(1);
            }}
            className="md:col-span-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 text-slate-700 dark:text-slate-300 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Action Types ({availableActions.length})</option>
            {availableActions.map(act => (
              <option key={act} value={act}>
                {act}
              </option>
            ))}
          </select>

          <select
            value={outcomeFilter}
            onChange={e => {
              setOutcomeFilter(e.target.value);
              setPage(1);
            }}
            className="md:col-span-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 text-slate-700 dark:text-slate-300 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Outcomes</option>
            <option value="success">Success</option>
            <option value="failed">Failed</option>
            <option value="rejected">Rejected</option>
            <option value="received">Received</option>
            <option value="legacy">Legacy (Pre-7E)</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setSearch('');
              setActionFilter('all');
              setOutcomeFilter('all');
              setStartDate('');
              setEndDate('');
              setPage(1);
            }}
            className="md:col-span-2 px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold transition"
          >
            Clear Filters
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Calendar className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="date"
              value={startDate}
              aria-label="Audit log start date"
              onChange={e => {
                setStartDate(e.target.value);
                setPage(1);
              }}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-9 pr-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div className="relative">
            <Calendar className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="date"
              value={endDate}
              aria-label="Audit log end date"
              onChange={e => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-9 pr-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>
      </div>

      {/* Audit Log Entries List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden text-xs">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-slate-600 dark:text-slate-400">
          <span>Showing {logs.length} of {totalCount.toLocaleString()} matching records</span>
          <span>Page {page} of {totalPages}</span>
        </div>

        {loading ? (
          <div className="p-12 text-center text-slate-600 dark:text-slate-400 flex flex-col items-center gap-2">
            <RefreshCw className="w-6 h-6 animate-spin text-indigo-600 dark:text-indigo-400" />
            <p>Loading audit log records...</p>
          </div>
        ) : logs.length === 0 ? (
          <div className="p-12 text-center text-slate-600 dark:text-slate-400">
            <Activity className="w-8 h-8 mx-auto text-slate-500 mb-2" />
            <p className="font-semibold text-slate-700 dark:text-slate-300">No audit log records match filter</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800/60 font-sans">
            {logs.map(log => {
              const isExpanded = expandedLogId === log.id;
              return (
                <div
                  key={log.id}
                  className="p-4 hover:bg-slate-100/80 dark:hover:bg-slate-800/30 transition cursor-pointer"
                  onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                      <span className={`px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold border ${getActionBadgeColor(log.action)}`}>
                        {log.action}
                      </span>
                      {getOutcomeBadge(log.outcome)}
                      <p className="text-slate-900 dark:text-white font-medium text-xs truncate">
                        Actor: <span className="font-mono text-indigo-700 dark:text-indigo-300">{log.user_email || 'System Internal'}</span>
                        {log.actor_role && (
                          <span className="ml-1.5 text-[10px] text-slate-500 dark:text-slate-400 uppercase font-semibold">({log.actor_role})</span>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono text-slate-600 dark:text-slate-500 text-[11px] whitespace-nowrap">
                        {new Date(log.created_at).toLocaleString('en-NG', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4 text-slate-600 dark:text-slate-400" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-600 dark:text-slate-400" />
                      )}
                    </div>
                  </div>

                  {(log.entity_type || log.entity_id || log.request_reference || log.ip_address || log.ip) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {log.entity_type && <span>Entity: {log.entity_type}{log.entity_id ? `/${log.entity_id}` : ''}</span>}
                      {log.request_reference && <span>Ref: {log.request_reference}</span>}
                      {(log.ip_address || log.ip) && <span>IP: {log.ip_address || log.ip}</span>}
                    </div>
                  )}

                  {/* Expanded JSON details */}
                  {isExpanded && (
                    <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 font-semibold uppercase tracking-wider">Operation Details Payload (Redacted)</p>
                      <pre className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 font-mono text-[11px] text-emerald-700 dark:text-emerald-400 overflow-x-auto leading-relaxed">
                        {JSON.stringify(log.details, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <button
            onClick={() => setPage(p => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium transition disabled:opacity-40"
          >
            <ChevronLeft className="w-4 h-4" />
            Previous
          </button>
          <span className="text-xs text-slate-600 dark:text-slate-400">
            Page {page} of {totalPages}
          </span>
          <button
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium transition disabled:opacity-40"
          >
            Next
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
