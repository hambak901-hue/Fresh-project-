import React, { useEffect, useState, useCallback } from 'react';
import {
  ShieldAlert,
  Wrench,
  Clock,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Terminal,
  Lock,
  ArrowRight,
  History,
  FileText,
} from 'lucide-react';
import { api, type CeoActionRegisterItem, type CeoActionRegisterResponse } from '../../lib/api';

type RegisterFilter = 'all' | 'ceo_decisions' | 'developer_defects' | 'external_blockers';

const PRIVATE_AI_E2E_CHECKLIST = [
  '1. Register node in Private AI Studio (llama_cpp, ollama, or vllm) with its HTTPS endpoint URL and optional outbound bearer token.',
  '2. Verify health check reports status=online, bearer_sent=true (if configured), and discovered model IDs from /v1/models or /api/tags.',
  '3. Verify wrong/missing bearer token reports status=auth_failed (HTTP 401/403) and revoked node returns status=revoked with bearer cleared.',
  '4. Send a single controlled Private AI Studio chat prompt and confirm real non-mock output with measured latency and token count.',
  '5. Trigger one HACOS text task while external OpenAI/Runware circuits are open and confirm provider_code=PRIVATE_AI_STUDIO, failover_used=true.',
].join('\n');

function formatNgn(amount: number): string {
  if (!Number.isFinite(amount) || amount === 0) return '₦0.00';
  return `₦${amount.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function RiskBadge({ risk }: { risk: string }) {
  const r = risk.toLowerCase();
  const cls =
    r === 'critical' || r === 'high'
      ? 'bg-red-100 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30'
      : r === 'medium'
      ? 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
      : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide ${cls}`}>
      {r} risk
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const s = status.toUpperCase();
  let cls = 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  if (s === 'PASS') {
    cls = 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
  } else if (s === 'FAIL') {
    cls = 'bg-red-100 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30';
  } else if (s === 'BLOCKED') {
    cls = 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30';
  } else if (s.includes('CEO APPROVAL')) {
    cls = 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30';
  } else if (s.includes('RECONCILE')) {
    cls = 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30';
  }
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-semibold tracking-wide ${cls}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function CeoActionRegister() {
  const [data, setData] = useState<CeoActionRegisterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RegisterFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedChecklist, setCopiedChecklist] = useState(false);

  const loadRegister = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getCeoActionRegister();
      setData(res);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to load CEO Action Register.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRegister();
  }, [loadRegister]);

  const handleCopyChecklist = async () => {
    try {
      await navigator.clipboard.writeText(PRIVATE_AI_E2E_CHECKLIST);
      setCopiedChecklist(true);
      setTimeout(() => setCopiedChecklist(false), 2000);
    } catch {
      // Clipboard unavailable inside restricted context
    }
  };

  const renderSection = (
    title: string,
    subtitle: string,
    icon: React.ReactNode,
    items: CeoActionRegisterItem[],
    emptyLabel: string,
    accentBorder: string
  ) => (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {icon}
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
          </div>
        </div>
        <span className="text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded">
          {items.length}
        </span>
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          <span>{emptyLabel}</span>
        </div>
      ) : (
        <div className="space-y-2">
          {items.map(item => {
            const isOpen = expandedId === item.id;
            return (
              <div
                key={item.id}
                className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 border-l-4 ${accentBorder} overflow-hidden transition-colors`}
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : item.id)}
                  className="w-full text-left px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{item.id}</span>
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">· {item.owner}</span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">{item.title}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-6 sm:pl-0 shrink-0">
                    {typeof item.amount_ngn === 'number' && item.amount_ngn > 0 && (
                      <span className="text-xs font-bold tabular-nums text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded">
                        {formatNgn(item.amount_ngn)}
                      </span>
                    )}
                    <RiskBadge risk={item.risk} />
                    <StatusBadge status={item.status} />
                  </div>
                </button>

                {isOpen && (
                  <div className="px-4 pb-4 pt-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-3 text-xs">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                        Reason
                      </p>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{item.reason}</p>
                    </div>

                    {item.evidence && item.evidence.length > 0 && (
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1 flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5" /> Supporting Evidence ({item.evidence.length})
                        </p>
                        <ul className="space-y-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {item.evidence.map((ev, idx) => (
                            <li key={`${item.id}-ev-${idx}`} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800 pb-1 last:pb-0">
                              {ev}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="rounded-lg border border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-500/10 p-2.5 flex items-start gap-2">
                      <ArrowRight className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wide text-blue-800 dark:text-blue-300">
                          Safe Next Action
                        </p>
                        <p className="text-blue-900 dark:text-blue-200 mt-0.5">{item.safe_next_action}</p>
                      </div>
                    </div>

                    {item.approval_history && item.approval_history.length > 0 && (
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1 flex items-center gap-1.5">
                          <History className="w-3.5 h-3.5" /> Recent Approval History
                        </p>
                        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                          <table className="w-full text-[11px]">
                            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                              <tr>
                                <th className="text-left px-2.5 py-1.5 font-semibold">Code</th>
                                <th className="text-left px-2.5 py-1.5 font-semibold">Dept</th>
                                <th className="text-left px-2.5 py-1.5 font-semibold">Decision</th>
                                <th className="text-left px-2.5 py-1.5 font-semibold">Decided By</th>
                                <th className="text-left px-2.5 py-1.5 font-semibold">Date</th>
                              </tr>
                            </thead>
                            <tbody>
                              {item.approval_history.map((h, hIdx) => (
                                <tr key={`${h.approval_code}-${hIdx}`} className="border-t border-slate-100 dark:border-slate-800">
                                  <td className="px-2.5 py-1.5 font-mono text-slate-700 dark:text-slate-300">{h.approval_code}</td>
                                  <td className="px-2.5 py-1.5 text-slate-600 dark:text-slate-400">{h.department_code}</td>
                                  <td className="px-2.5 py-1.5 uppercase font-semibold text-slate-700 dark:text-slate-300">{h.status}</td>
                                  <td className="px-2.5 py-1.5 text-slate-600 dark:text-slate-400">{h.decided_by || '—'}</td>
                                  <td className="px-2.5 py-1.5 tabular-nums text-slate-500 dark:text-slate-400">
                                    {(h.decided_at || '').slice(0, 10) || '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  const summary = data?.summary;

  return (
    <div className="space-y-5 max-w-6xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">CEO Action Register</h1>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-[10px] font-semibold uppercase tracking-wide">
              <Lock className="w-3 h-3" /> Super Admin · Read-Only
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Separates CEO-controlled financial and approval decisions from developer-fixable defects and external blockers. No action is auto-approved or executed here.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadRegister()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Register
        </button>
      </div>

      {/* Error State */}
      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-4 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Unable to load CEO Action Register</p>
            <p className="mt-0.5 opacity-90">{error}</p>
          </div>
        </div>
      )}

      {/* Compact Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">CEO Decisions</p>
          <p className="text-2xl font-bold tabular-nums text-indigo-700 dark:text-indigo-400 mt-1">
            {loading ? '—' : (summary?.ceo_decisions ?? 0)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {summary?.open_awaiting_approval_tasks ?? 0} HACOS tasks awaiting approval
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Exposure Under Review</p>
          <p className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-1">
            {loading ? '—' : formatNgn(summary?.total_amount_at_risk_ngn ?? 0)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {summary?.unreconciled_funding_entries ?? 0} unreconciled · {summary?.delayed_orders_24h ?? 0} delayed &gt;24h
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Developer Items</p>
          <p className="text-2xl font-bold tabular-nums text-blue-700 dark:text-blue-400 mt-1">
            {loading ? '—' : (summary?.developer_defects ?? 0)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {summary?.open_escalations_on_closed_tickets ?? 0} stale escalations · {summary?.stuck_running_tasks ?? 0} stuck runs
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">External Blockers</p>
          <p className="text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400 mt-1">
            {loading ? '—' : (summary?.external_blockers ?? 0)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {summary?.online_private_ai_nodes ?? 0} online Private AI node(s)
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3">
        {(
          [
            { key: 'all', label: 'All Items' },
            { key: 'ceo_decisions', label: `CEO Decisions (${data?.ceo_decisions.length ?? 0})` },
            { key: 'developer_defects', label: `Developer Defects (${data?.developer_defects.length ?? 0})` },
            { key: 'external_blockers', label: `External Blockers (${data?.external_blockers.length ?? 0})` },
          ] as Array<{ key: RegisterFilter; label: string }>
        ).map(tab => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilter(tab.key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              filter === tab.key
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
        {data?.generated_at_utc && (
          <span className="ml-auto text-[11px] text-slate-400 tabular-nums">
            Updated {data.generated_at_utc.replace('T', ' ').slice(0, 16)} UTC
          </span>
        )}
      </div>

      {/* Sections */}
      {loading && !data ? (
        <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
          Loading CEO Action Register...
        </div>
      ) : (
        <div className="space-y-6">
          {(filter === 'all' || filter === 'ceo_decisions') &&
            renderSection(
              'CEO-Controlled Decisions',
              'Financial reconciliation, below-cost exceptions, delayed orders, HACOS approvals, knowledge authority, and funding.',
              <ShieldAlert className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />,
              data?.ceo_decisions ?? [],
              'No pending CEO-controlled decisions detected.',
              'border-l-indigo-500'
            )}

          {(filter === 'all' || filter === 'developer_defects') &&
            renderSection(
              'Developer-Fixable Technical Items',
              'Operational bugs, record reconciliation, stale runs, and pending archive delivery handled by engineering.',
              <Wrench className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />,
              data?.developer_defects ?? [],
              'No open developer-fixable technical defects detected.',
              'border-l-blue-500'
            )}

          {(filter === 'all' || filter === 'external_blockers') &&
            renderSection(
              'External & Hosting Blockers',
              'Dependencies requiring external providers, funded model credits, an online Private AI node, or cPanel cron verification.',
              <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />,
              data?.external_blockers ?? [],
              'No external blockers reported.',
              'border-l-amber-500'
            )}
        </div>
      )}

      {/* Copyable Private AI Studio E2E Test Checklist */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-slate-600 dark:text-slate-400 shrink-0" />
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                Private AI Studio — End-to-End Verification Checklist
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Run these 5 checks once a real llama.cpp, Ollama, or vLLM node is connected.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyChecklist()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition shrink-0"
          >
            {copiedChecklist ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedChecklist ? 'Copied' : 'Copy'}
          </button>
        </div>
        <pre className="rounded-lg bg-slate-950 text-slate-200 p-3 text-[11px] leading-relaxed overflow-x-auto font-mono whitespace-pre-wrap">
          {PRIVATE_AI_E2E_CHECKLIST}
        </pre>
      </div>
    </div>
  );
}

export default CeoActionRegister;
