/**
 * @file src/components/hacos/HacosOpsMemoryPanel.tsx
 * HOCOS Operational Memory, 30 Developer Runbooks & AI-Independent Deterministic Workflows.
 * Operates fully in Mode A (AI-Independent) even when all external AI providers are unavailable.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardCopy,
  Database,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { hacosApi } from '../../lib/hacos/api';
import { hasHacosPermission } from '../../lib/hacos/permissions';
import type { HacosActorContext } from '../../types/hacos';
import { HacosDataPanel } from './HacosDataPanel';
import { HacosStatusBadge, type HacosBadgeTone } from './HacosStatusBadge';

type OpsTab = 'index' | 'runbooks' | 'workflows' | 'governance';

interface HacosOpsMemoryPanelProps {
  actor: HacosActorContext;
  refreshSignal?: number;
  initialTab?: OpsTab;
}

function verificationTone(status: string): HacosBadgeTone {
  switch ((status || '').toUpperCase()) {
    case 'VERIFIED':
    case 'PUBLISHED':
    case 'PASSED':
      return 'emerald';
    case 'APPROVED':
    case 'UNDER_REVIEW':
    case 'APPROVAL_REQUIRED':
      return 'indigo';
    case 'OUTDATED':
    case 'DRAFT':
      return 'amber';
    case 'BLOCKED':
    case 'FAILED':
    case 'ERROR':
    case 'SUPERSEDED':
      return 'red';
    default:
      return 'slate';
  }
}

function safeCopy(text: string, onDone: (key: string) => void, key: string): void {
  if (!navigator?.clipboard) return;
  navigator.clipboard.writeText(text).then(() => {
    onDone(key);
    window.setTimeout(() => onDone(''), 1600);
  }).catch(() => {});
}

export function HacosOpsMemoryPanel({
  actor,
  refreshSignal = 0,
  initialTab = 'index',
}: HacosOpsMemoryPanelProps) {
  const [activeTab, setActiveTab] = useState<OpsTab>(initialTab);
  const [overview, setOverview] = useState<any | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Technical Index search
  const [query, setQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchResult, setSearchResult] = useState<any | null>(null);
  const [searching, setSearching] = useState(false);

  // Runbooks
  const [runbooks, setRunbooks] = useState<any[]>([]);
  const [runbookSearch, setRunbookSearch] = useState('');
  const [runbookDept, setRunbookDept] = useState('');
  const [loadingRunbooks, setLoadingRunbooks] = useState(false);
  const [selectedRunbook, setSelectedRunbook] = useState<any | null>(null);
  const [loadingRunbookDetail, setLoadingRunbookDetail] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  // Workflows
  const [runningCode, setRunningCode] = useState<string | null>(null);
  const [lastWorkflowOutput, setLastWorkflowOutput] = useState<any | null>(null);
  const [workflowError, setWorkflowError] = useState<string | null>(null);
  const [executions, setExecutions] = useState<any[]>([]);

  // Governance actions
  const [stalenessResult, setStalenessResult] = useState<any | null>(null);
  const [syncResult, setSyncResult] = useState<any | null>(null);
  const [govBusy, setGovBusy] = useState<string | null>(null);
  const [govError, setGovError] = useState<string | null>(null);

  const canViewWorkflows =
    hasHacosPermission(actor, 'hacos.developer.view') || actor.is_ceo || Boolean(actor.is_primary_superadmin);
  const canSyncKnowledge =
    hasHacosPermission(actor, 'hacos.knowledge.approve') || actor.is_ceo || Boolean(actor.is_primary_superadmin);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    setOverviewError(null);
    try {
      const res = await hacosApi.getOpsMemoryOverview();
      setOverview(res);
      if (Array.isArray(res?.recent_executions)) {
        setExecutions(res.recent_executions);
      }
    } catch (err: any) {
      setOverviewError(err?.message || 'Unable to load HOCOS operational memory.');
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const runSearch = useCallback(async () => {
    setSearching(true);
    try {
      const res = await hacosApi.searchOpsMemory({
        q: query,
        department: deptFilter,
        status: statusFilter,
        limit: 40,
      });
      setSearchResult(res);
    } catch (err: any) {
      setSearchResult({ error: err?.message || 'Search failed.' });
    } finally {
      setSearching(false);
    }
  }, [query, deptFilter, statusFilter]);

  const loadRunbooks = useCallback(async () => {
    setLoadingRunbooks(true);
    try {
      const res = await hacosApi.listOpsRunbooks({
        q: runbookSearch,
        department: runbookDept,
      });
      setRunbooks(Array.isArray(res?.runbooks) ? res.runbooks : []);
    } catch {
      setRunbooks([]);
    } finally {
      setLoadingRunbooks(false);
    }
  }, [runbookSearch, runbookDept]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  useEffect(() => {
    if (activeTab === 'index' && !searchResult) {
      runSearch();
    }
  }, [activeTab, searchResult, runSearch]);

  useEffect(() => {
    if (activeTab === 'runbooks') {
      loadRunbooks();
    }
  }, [activeTab, loadRunbooks]);

  const openRunbook = async (code: string) => {
    setLoadingRunbookDetail(true);
    setSelectedRunbook({ runbook_code: code, loading: true });
    try {
      const res = await hacosApi.getOpsRunbook(code);
      setSelectedRunbook(res?.runbook || null);
    } catch {
      setSelectedRunbook(null);
    } finally {
      setLoadingRunbookDetail(false);
    }
  };

  const handleRunWorkflow = async (code: string) => {
    setRunningCode(code);
    setWorkflowError(null);
    try {
      const res = await hacosApi.executeOpsWorkflow(code, {
        mode: 'AI_INDEPENDENT',
        inputs: {},
      });
      setLastWorkflowOutput(res);
      const execRes = await hacosApi.getOpsWorkflowExecutions(25);
      if (Array.isArray(execRes?.executions)) {
        setExecutions(execRes.executions);
      }
      loadOverview();
    } catch (err: any) {
      setWorkflowError(err?.message || `Workflow ${code} could not be executed.`);
    } finally {
      setRunningCode(null);
    }
  };

  const handleStalenessScan = async () => {
    setGovBusy('scan');
    setGovError(null);
    try {
      const res = await hacosApi.scanOpsMemoryStaleness();
      setStalenessResult(res);
      loadOverview();
    } catch (err: any) {
      setGovError(err?.message || 'Staleness scan failed.');
    } finally {
      setGovBusy(null);
    }
  };

  const handleSync = async () => {
    setGovBusy('sync');
    setGovError(null);
    try {
      const res = await hacosApi.syncOpsMemory();
      setSyncResult(res);
      await loadOverview();
      if (activeTab === 'index') await runSearch();
      if (activeTab === 'runbooks') await loadRunbooks();
    } catch (err: any) {
      setGovError(err?.message || 'Authoritative sync failed.');
    } finally {
      setGovBusy(null);
    }
  };

  const modeA = overview?.mode_status?.mode_a_ai_independent;
  const modeB = overview?.mode_status?.mode_b_ai_assisted;
  const stats = overview?.stats || {};
  const workflows: any[] = Array.isArray(overview?.workflows) ? overview.workflows : [];
  const hierarchy: any[] = Array.isArray(overview?.mode_status?.source_of_truth_hierarchy)
    ? overview.mode_status.source_of_truth_hierarchy
    : [];

  return (
    <div className="space-y-4">
      <HacosDataPanel
        title="Operational Memory, Developer Runbooks & AI-Independent Execution"
        description="Permanent authoritative HAMBAK engineering memory. Mode A operates with zero dependency on OpenAI, Gemini, Runware, or any external AI provider."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <HacosStatusBadge
              label={modeA?.available !== false ? 'Mode A: AI-Independent Ready' : 'Mode A: Check'}
              tone="emerald"
            />
            <HacosStatusBadge
              label={modeB?.available ? 'Mode B: AI-Assisted Active' : 'Mode B: AI Offline'}
              tone={modeB?.available ? 'indigo' : 'amber'}
            />
            <button
              type="button"
              onClick={loadOverview}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        }
      >
        {overviewError && (
          <div className="mb-4 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{overviewError}</span>
          </div>
        )}

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-5">
          {[
            { label: 'Knowledge Docs', value: stats.knowledge_documents ?? '—' },
            { label: 'Indexed Chunks', value: stats.indexed_chunks ?? '—' },
            { label: 'Verified Records', value: stats.verified_records ?? '—' },
            { label: 'Runbooks', value: stats.runbooks_count ?? '—' },
            { label: 'Deterministic Workflows', value: stats.deterministic_workflows_count ?? '—' },
            { label: 'AI-Free Executions', value: stats.ai_independent_executions ?? '—' },
          ].map(card => (
            <div
              key={card.label}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3.5 py-2.5"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {card.label}
              </div>
              <div className="text-lg font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                {card.value}
              </div>
            </div>
          ))}
        </div>

        {/* Sub-Tabs */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3 mb-4">
          {[
            { id: 'index' as OpsTab, label: 'Technical Index', icon: Search },
            { id: 'runbooks' as OpsTab, label: `Runbooks (${stats.runbooks_count ?? 30})`, icon: BookOpen },
            { id: 'workflows' as OpsTab, label: 'Deterministic Workflows', icon: Terminal },
            { id: 'governance' as OpsTab, label: 'Freshness & Governance', icon: ShieldCheck },
          ].map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: TECHNICAL INDEX */}
        {activeTab === 'index' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') runSearch();
                  }}
                  placeholder="Offline search: 2sureverify, thegreendome, express, option pricing, routing, wallet..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <select
                value={deptFilter}
                onChange={e => setDeptFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">All Departments</option>
                {['DEV', 'API', 'OPS', 'FIN', 'TECH', 'COMP', 'EXEC', 'CS', 'ACAD'].map(d => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">All Statuses</option>
                {['VERIFIED', 'PUBLISHED', 'APPROVED', 'UNDER_REVIEW', 'OUTDATED', 'BLOCKED', 'DRAFT', 'SUPERSEDED'].map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={runSearch}
                disabled={searching}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
              >
                {searching ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                Search Offline
              </button>
            </div>

            {searchResult?.counts && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                <HacosStatusBadge label="AI Called: NO" tone="emerald" />
                <span>
                  Matched <strong>{searchResult.counts.documents}</strong> metadata docs,{' '}
                  <strong>{searchResult.counts.runbooks}</strong> runbooks,{' '}
                  <strong>{searchResult.counts.chunk_hits}</strong> content snippets.
                </span>
              </div>
            )}

            {searchResult?.error && (
              <div className="text-xs text-red-600 dark:text-red-400">{searchResult.error}</div>
            )}

            {Array.isArray(searchResult?.documents) && searchResult.documents.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide">
                  Authoritative Metadata Documents
                </h4>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {searchResult.documents.map((doc: any) => (
                    <div
                      key={doc.doc_code}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 bg-white dark:bg-slate-950/40"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                            {doc.doc_code} · Tier {doc.source_of_truth_rank ?? '?'}
                          </div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white mt-0.5">
                            {doc.title}
                          </div>
                        </div>
                        <HacosStatusBadge
                          label={doc.verification_status || 'PUBLISHED'}
                          tone={verificationTone(doc.verification_status)}
                        />
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-slate-600 dark:text-slate-400">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">{doc.department_code}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">{doc.technical_category}</span>
                        {doc.related_provider_id && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                            {doc.related_provider_id}
                          </span>
                        )}
                      </div>
                      {Array.isArray(doc.related_runbooks) && doc.related_runbooks.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {doc.related_runbooks.map((rb: string) => (
                            <button
                              key={rb}
                              type="button"
                              onClick={() => openRunbook(rb)}
                              className="px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-500/30 text-[10px] font-mono font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/10"
                            >
                              {rb}
                            </button>
                          ))}
                        </div>
                      )}
                      {doc.stale_reason && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-300">
                          Stale reason: {doc.stale_reason}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {Array.isArray(searchResult?.runbooks) && searchResult.runbooks.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide">
                  Matching Developer Runbooks
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {searchResult.runbooks.map((rb: any) => (
                    <button
                      key={rb.runbook_code}
                      type="button"
                      onClick={() => openRunbook(rb.runbook_code)}
                      className="text-left rounded-xl border border-slate-200 dark:border-slate-800 p-3 hover:border-emerald-400 dark:hover:border-emerald-500/50 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-white">
                          {rb.runbook_code}
                        </span>
                        <HacosStatusBadge label={rb.department_code} tone="slate" />
                      </div>
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-1">
                        {rb.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                        {rb.purpose}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {Array.isArray(searchResult?.chunk_hits) && searchResult.chunk_hits.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide">
                  Indexed Content Snippets
                </h4>
                <div className="space-y-2">
                  {searchResult.chunk_hits.map((hit: any, idx: number) => (
                    <div
                      key={`${hit.doc_code}-${idx}`}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/60 p-3"
                    >
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                          {hit.doc_code}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">v{hit.version_number}</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {hit.heading_path || hit.title}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono whitespace-pre-wrap">
                        {hit.snippet}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: RUNBOOKS (30) */}
        {activeTab === 'runbooks' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={runbookSearch}
                onChange={e => setRunbookSearch(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') loadRunbooks();
                }}
                placeholder="Filter 30 runbooks by code, title, file, or DB table..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
              <select
                value={runbookDept}
                onChange={e => setRunbookDept(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">All Departments</option>
                {['DEV', 'API', 'OPS', 'FIN', 'TECH', 'COMP', 'EXEC', 'CS'].map(d => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={loadRunbooks}
                className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950 text-xs font-semibold"
              >
                Filter
              </button>
            </div>

            {loadingRunbooks ? (
              <div className="text-xs text-slate-500 py-8 text-center">Loading runbooks...</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {runbooks.map((rb: any) => (
                  <button
                    key={rb.runbook_code}
                    type="button"
                    onClick={() => openRunbook(rb.runbook_code)}
                    className="text-left rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 hover:border-emerald-400 dark:hover:border-emerald-500/50 transition-colors flex flex-col justify-between gap-2 bg-white dark:bg-slate-950/40"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                          {rb.runbook_code} · {rb.version_label}
                        </span>
                        <HacosStatusBadge label={rb.department_code} tone="slate" />
                      </div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white mt-1">
                        {rb.title}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                        {rb.purpose}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                      <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {rb.technical_category}
                      </span>
                      <HacosStatusBadge
                        label={rb.verification_status || 'VERIFIED'}
                        tone={verificationTone(rb.verification_status)}
                      />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: DETERMINISTIC WORKFLOWS */}
        {activeTab === 'workflows' && (
          <div className="space-y-4">
            {!canViewWorkflows ? (
              <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>Requires `hacos.developer.view` permission to view or run deterministic workflows.</span>
              </div>
            ) : (
              <>
                {workflowError && (
                  <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
                    {workflowError}
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {workflows.map((wf: any) => (
                    <div
                      key={wf.code}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-white dark:bg-slate-950/40 flex flex-col justify-between gap-2.5"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-mono text-[11px] font-bold text-slate-900 dark:text-white">
                              {wf.code}
                            </div>
                            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mt-0.5">
                              {wf.title}
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1 shrink-0 justify-end">
                            <HacosStatusBadge
                              label={wf.approval_required ? 'Approval-Gated' : 'Non-Billable'}
                              tone={wf.approval_required ? 'amber' : 'emerald'}
                            />
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
                          {wf.description}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {wf.department} · {wf.required_permission}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRunWorkflow(wf.code)}
                          disabled={runningCode === wf.code}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-opacity disabled:opacity-60 ${
                            wf.approval_required
                              ? 'border border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10'
                              : 'bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950 hover:opacity-90'
                          }`}
                        >
                          {runningCode === wf.code ? (
                            <RefreshCw className="w-3 h-3 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3" />
                          )}
                          {wf.approval_required ? 'Check Gate' : 'Run Offline'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {lastWorkflowOutput && (
                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-slate-950 text-slate-100 p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold">
                        <Terminal className="w-4 h-4 text-emerald-400" />
                        <span>{lastWorkflowOutput.workflow_code}</span>
                        <HacosStatusBadge
                          label={lastWorkflowOutput.status || 'done'}
                          tone={verificationTone(lastWorkflowOutput.status)}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-300">
                        <span>ai_provider_called: {String(lastWorkflowOutput.ai_provider_called)}</span>
                        <span>paid_api: {String(lastWorkflowOutput.external_paid_api_called)}</span>
                        <span>{lastWorkflowOutput.duration_ms}ms</span>
                      </div>
                    </div>
                    <div className="text-xs text-emerald-300 font-medium">
                      {lastWorkflowOutput.exit_summary}
                    </div>
                    <pre className="text-[11px] font-mono text-slate-200 overflow-x-auto max-h-72 bg-slate-900/90 rounded-lg p-3 border border-slate-800">
                      {JSON.stringify(lastWorkflowOutput.result, null, 2)}
                    </pre>
                  </div>
                )}

                {executions.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide">
                      Recent Immutable Execution Log
                    </h4>
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="min-w-full text-[11px]">
                        <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300">
                          <tr>
                            <th className="px-3 py-2 text-left font-semibold">Workflow</th>
                            <th className="px-3 py-2 text-left font-semibold">Mode</th>
                            <th className="px-3 py-2 text-left font-semibold">Status</th>
                            <th className="px-3 py-2 text-left font-semibold">AI Used</th>
                            <th className="px-3 py-2 text-left font-semibold">Summary</th>
                            <th className="px-3 py-2 text-right font-semibold">Time</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                          {executions.map((ex: any) => (
                            <tr key={ex.id}>
                              <td className="px-3 py-2 font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                                {ex.workflow_code}
                              </td>
                              <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {ex.execution_mode}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <HacosStatusBadge
                                  label={ex.status}
                                  tone={verificationTone(ex.status)}
                                />
                              </td>
                              <td className="px-3 py-2 font-mono text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                {Number(ex.ai_provider_called) === 0 ? 'NO' : 'YES'}
                              </td>
                              <td className="px-3 py-2 text-slate-600 dark:text-slate-300 max-w-md truncate">
                                {ex.exit_summary}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-slate-500 whitespace-nowrap">
                                {ex.duration_ms}ms
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 4: FRESHNESS & GOVERNANCE */}
        {activeTab === 'governance' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleStalenessScan}
                disabled={govBusy !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
              >
                {govBusy === 'scan' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                Run Staleness Scan
              </button>
              {canSyncKnowledge && (
                <button
                  type="button"
                  onClick={handleSync}
                  disabled={govBusy !== null}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                >
                  {govBusy === 'sync' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
                  Sync Authoritative Docs & Runbooks
                </button>
              )}
            </div>

            {govError && (
              <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
                {govError}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                  <Sparkles className="w-4 h-4 text-emerald-500" />
                  Operating Modes
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-2">
                  <div>
                    <strong className="text-slate-900 dark:text-white">Mode A (AI-Independent):</strong>{' '}
                    {modeA?.description || 'Runs offline using MySQL metadata, FULLTEXT/keyword search, 30 runbooks, and deterministic workflows.'}
                  </div>
                  <div>
                    <strong className="text-slate-900 dark:text-white">Mode B (AI-Assisted):</strong>{' '}
                    {modeB?.description || 'Uses approved AI providers when configured over the same authoritative knowledge.'}
                  </div>
                  {Array.isArray(modeB?.providers) && modeB.providers.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {modeB.providers.map((p: any, i: number) => (
                        <HacosStatusBadge
                          key={`${p.provider_code || p.code || i}`}
                          label={`${p.provider_code || p.name}: ${p.usable ? 'ACTIVE' : 'OFFLINE'}`}
                          tone={p.usable ? 'emerald' : 'slate'}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                  <CheckCircle2 className="w-4 h-4 text-indigo-500" />
                  6-Tier Source-of-Truth Hierarchy
                </div>
                <ol className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                  {hierarchy.map((tier: any, idx: number) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="font-mono font-bold text-slate-900 dark:text-white shrink-0">
                        T{tier.rank ?? idx + 1}
                      </span>
                      <span>
                        <strong className="text-slate-800 dark:text-slate-200">{tier.label || tier.name || tier}</strong>
                        {tier.description ? ` — ${tier.description}` : ''}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>

            {stalenessResult && (
              <pre className="text-[11px] font-mono bg-slate-950 text-slate-100 rounded-xl p-3 overflow-x-auto">
                {JSON.stringify(stalenessResult, null, 2)}
              </pre>
            )}

            {syncResult && (
              <pre className="text-[11px] font-mono bg-slate-950 text-emerald-200 rounded-xl p-3 overflow-x-auto">
                {JSON.stringify(syncResult, null, 2)}
              </pre>
            )}
          </div>
        )}
      </HacosDataPanel>

      {/* Runbook 16-Section Detail Modal */}
      {selectedRunbook && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                    {selectedRunbook.runbook_code}
                  </span>
                  {selectedRunbook.version_label && (
                    <HacosStatusBadge label={selectedRunbook.version_label} tone="slate" />
                  )}
                  {selectedRunbook.verification_status && (
                    <HacosStatusBadge
                      label={selectedRunbook.verification_status}
                      tone={verificationTone(selectedRunbook.verification_status)}
                    />
                  )}
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                  {selectedRunbook.title || 'Loading runbook...'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRunbook(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {loadingRunbookDetail || selectedRunbook.loading ? (
                <div className="text-center py-8 text-slate-500">Loading 16-section runbook...</div>
              ) : (
                <>
                  {[
                    ['1. Purpose', selectedRunbook.purpose],
                    ['2. When to Use', selectedRunbook.when_to_use],
                    ['10. Expected Results', selectedRunbook.expected_results],
                    ['11. Validation Procedures', selectedRunbook.validation_procedures],
                    ['12. Rollback Procedures', selectedRunbook.rollback_procedures],
                    ['13. Security Requirements', selectedRunbook.security_requirements],
                    ['14. Financial Safeguards', selectedRunbook.financial_safeguards],
                    ['15. Troubleshooting', selectedRunbook.troubleshooting],
                    ['16. Evidence Required', selectedRunbook.evidence_required],
                  ].map(([label, val]) =>
                    val ? (
                      <div key={String(label)}>
                        <div className="font-bold text-slate-900 dark:text-white mb-1">{label}</div>
                        <p className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{String(val)}</p>
                      </div>
                    ) : null
                  )}

                  {[
                    ['3. Required Permissions', selectedRunbook.required_permissions],
                    ['4. Required Inputs', selectedRunbook.required_inputs],
                    ['5. Files Involved', selectedRunbook.files_involved],
                    ['6. Database Tables', selectedRunbook.db_tables],
                    ['7. Dependencies', selectedRunbook.dependencies],
                    ['8. Exact Steps', selectedRunbook.exact_steps],
                  ].map(([label, arr]) =>
                    Array.isArray(arr) && arr.length > 0 ? (
                      <div key={String(label)}>
                        <div className="font-bold text-slate-900 dark:text-white mb-1">{label}</div>
                        <ul className="list-disc pl-5 space-y-1 text-slate-600 dark:text-slate-300">
                          {arr.map((item: any, idx: number) => (
                            <li key={idx} className="font-mono text-[11px]">{typeof item === 'string' ? item : JSON.stringify(item)}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null
                  )}

                  {Array.isArray(selectedRunbook.commands) && selectedRunbook.commands.length > 0 && (
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white mb-1.5">
                        9. Executable / Verification Commands
                      </div>
                      <div className="space-y-2">
                        {selectedRunbook.commands.map((cmd: any, idx: number) => {
                          const text = typeof cmd === 'string' ? cmd : JSON.stringify(cmd);
                          const key = `cmd-${idx}`;
                          return (
                            <div
                              key={key}
                              className="flex items-start justify-between gap-2 rounded-lg bg-slate-950 text-emerald-200 px-3 py-2 font-mono text-[11px]"
                            >
                              <code className="break-all whitespace-pre-wrap">{text}</code>
                              <button
                                type="button"
                                onClick={() => safeCopy(text, setCopiedKey, key)}
                                className="shrink-0 p-1 rounded hover:bg-slate-800 text-slate-300"
                                title="Copy command"
                              >
                                {copiedKey === key ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                                ) : (
                                  <ClipboardCopy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {selectedRunbook.linked_workflow_code && canViewWorkflows && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                      <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                        Linked deterministic workflow: <strong>{selectedRunbook.linked_workflow_code}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const code = selectedRunbook.linked_workflow_code;
                          setSelectedRunbook(null);
                          setActiveTab('workflows');
                          handleRunWorkflow(code);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-500 text-white dark:text-slate-950 text-[11px] font-semibold"
                      >
                        <Play className="w-3 h-3" />
                        Run Workflow Offline
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default HacosOpsMemoryPanel;
