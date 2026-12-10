/**
 * @file src/pages/admin/hacos/HacosDeveloperWorkforcePage.tsx
 * HACOS Developer Workforce — Grounded System Knowledge, Source Intelligence,
 * Staging/Production Topology, 16-Step Workflow, Escalations & Quality Audit.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Code2,
  FileSearch,
  GitBranch,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosDeveloperOverviewResponse,
  HacosDeveloperSourceSearchResponse,
  HacosDeveloperTask,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosDeveloperWorkforcePageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

type DevTab = 'knowledge' | 'source' | 'environments' | 'tasks' | 'escalations' | 'audit';

export function HacosDeveloperWorkforcePage({
  actor,
  capabilities,
  refreshSignal,
}: HacosDeveloperWorkforcePageProps) {
  const [activeTab, setActiveTab] = useState<DevTab>('knowledge');
  const [data, setData] = useState<HacosDeveloperOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Source Intelligence state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchRoot, setSearchRoot] = useState('');
  const [searchRes, setSearchRes] = useState<HacosDeveloperSourceSearchResponse | null>(null);
  const [searching, setSearching] = useState(false);

  // Task workflow state
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskObjective, setTaskObjective] = useState('');
  const [taskArea, setTaskArea] = useState('platform');
  const [taskEnv, setTaskEnv] = useState<'local' | 'staging' | 'production_plan_only'>('staging');
  const [taskRisk, setTaskRisk] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [taskFilesRaw, setTaskFilesRaw] = useState('');
  const [stepNote, setStepNote] = useState('');
  const [submittingTask, setSubmittingTask] = useState(false);

  // Escalations state
  const [showEscForm, setShowEscForm] = useState(false);
  const [escTitle, setEscTitle] = useState('');
  const [escSummary, setEscSummary] = useState('');
  const [escSeverity, setEscSeverity] = useState<'low' | 'medium' | 'high' | 'critical'>('high');
  const [escCategory, setEscCategory] = useState('security_risk');
  const [escRecommended, setEscRecommended] = useState('');
  const [submittingEsc, setSubmittingEsc] = useState(false);

  // Audit state
  const [runningAudit, setRunningAudit] = useState(false);

  const canAudit = Boolean(capabilities.can_audit_developer || hasHacosPermission(actor, 'hacos.developer.audit'));
  const canExecute = Boolean(capabilities.can_execute_developer || hasHacosPermission(actor, 'hacos.developer.execute'));
  const canEscalate = Boolean(capabilities.can_escalate_developer || hasHacosPermission(actor, 'hacos.developer.escalate'));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getDeveloperOverview();
      setData(res);
      if (res.tasks.length > 0 && !selectedTaskId) {
        setSelectedTaskId(res.tasks[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load Developer Workforce workspace.');
    } finally {
      setLoading(false);
    }
  }, [selectedTaskId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleSourceSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSearching(true);
    try {
      const res = await hacosApi.searchDeveloperSource(searchQuery, searchRoot);
      setSearchRes(res);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Source search failed.' });
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'source' && !searchRes && !searching) {
      handleSourceSearch();
    }
  }, [activeTab]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canExecute || submittingTask) return;
    setSubmittingTask(true);
    setFeedback(null);
    try {
      const affected = taskFilesRaw
        .split(/[\n,]/)
        .map(s => s.trim())
        .filter(Boolean);
      const res = await hacosApi.createDeveloperTask({
        title: taskTitle.trim(),
        objective: taskObjective.trim(),
        target_area: taskArea.trim() || 'platform',
        target_environment: taskEnv,
        risk_level: taskRisk,
        affected_files: affected,
      });
      setFeedback({ type: 'success', text: `Created developer workflow task ${res.task.task_code}.` });
      setTaskTitle('');
      setTaskObjective('');
      setTaskFilesRaw('');
      setShowTaskForm(false);
      setSelectedTaskId(res.task.id);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to create developer task.' });
    } finally {
      setSubmittingTask(false);
    }
  };

  const handleStepAction = async (
    task: HacosDeveloperTask,
    step: number,
    stepStatus: 'done' | 'blocked' | 'in_progress'
  ) => {
    if (!canExecute || submittingTask) return;
    setSubmittingTask(true);
    setFeedback(null);
    try {
      await hacosApi.advanceDeveloperTaskStep(task.id, {
        step,
        step_status: stepStatus,
        notes: stepNote.trim() || undefined,
      });
      setStepNote('');
      setFeedback({ type: 'success', text: `${task.task_code} Step ${step} updated to ${stepStatus}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to update workflow step.' });
    } finally {
      setSubmittingTask(false);
    }
  };

  const handleCreateEscalation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEscalate || submittingEsc) return;
    setSubmittingEsc(true);
    setFeedback(null);
    try {
      await hacosApi.createDeveloperEscalation({
        title: escTitle.trim(),
        summary: escSummary.trim(),
        severity: escSeverity,
        category: escCategory,
        task_id: selectedTaskId || undefined,
        recommended_action: escRecommended.trim() || undefined,
      });
      setEscTitle('');
      setEscSummary('');
      setEscRecommended('');
      setShowEscForm(false);
      setFeedback({ type: 'success', text: 'Technical escalation logged and routed to Super Admin.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to submit escalation.' });
    } finally {
      setSubmittingEsc(false);
    }
  };

  const handleEscalationDecision = async (
    escId: string,
    status: 'acknowledged' | 'resolved' | 'rejected'
  ) => {
    setFeedback(null);
    try {
      await hacosApi.updateDeveloperEscalation(escId, { status });
      setFeedback({ type: 'success', text: `Escalation marked ${status}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Escalation update rejected.' });
    }
  };

  const handleRunAudit = async () => {
    if (!canAudit || runningAudit) return;
    setRunningAudit(true);
    setFeedback(null);
    try {
      const res = await hacosApi.runDeveloperAudit();
      setFeedback({
        type: 'success',
        text: `Quality audit completed: ${res.snapshot.total_files_scanned} files scanned, ${res.snapshot.secrets_excluded_count} sensitive artifacts excluded (${res.snapshot.coverage_score}% score).`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to execute knowledge quality audit.' });
    } finally {
      setRunningAudit(false);
    }
  };

  if (loading) {
    return <HacosLoadingState label="Indexing live architecture knowledge and developer workspace..." />;
  }

  if (error || !data) {
    return <HacosErrorState message={error || 'Developer Workforce unavailable.'} onRetry={loadOverview} />;
  }

  const sys = data.system_knowledge;
  const proj = data.project_knowledge;
  const envData = data.environments;
  const selectedTask = data.tasks.find(t => t.id === selectedTaskId) || data.tasks[0] || null;
  const latestAudit = data.audit_snapshots[0] || null;

  const tabs: Array<{ id: DevTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'knowledge', label: 'System & Project Knowledge', icon: Layers },
    { id: 'source', label: 'Source Intelligence', icon: FileSearch },
    { id: 'environments', label: 'Environments & Topology', icon: Server },
    { id: 'tasks', label: `16-Step Workflow (${data.tasks.length})`, icon: GitBranch },
    { id: 'escalations', label: `Escalations (${data.escalations.filter(e => e.status === 'open').length})`, icon: ShieldAlert },
    { id: 'audit', label: 'Quality Audit', icon: ClipboardCheck },
  ];

  return (
    <div className="space-y-5">
      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-mono text-[10px] underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Top Engineering Telemetry Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">API Endpoints</div>
          <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
            {sys.live_metrics.registered_api_routes ?? 0}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Live MySQL Tables</div>
          <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
            {sys.live_metrics.live_mysql_tables_count ?? 0}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Safe Files Indexed</div>
          <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
            {proj.indexed_files_total}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Secrets Excluded</div>
          <div className="mt-1 text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {proj.excluded_sensitive_files_count}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Active Dev Tasks</div>
          <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
            {data.tasks.filter(t => ['open', 'in_progress', 'escalated'].includes(t.status)).length}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Last Audit Score</div>
          <div className="mt-1 text-xl font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
            {latestAudit ? `${latestAudit.coverage_score}%` : 'Not Run'}
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-1.5">
        {tabs.map(t => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                active
                  ? 'bg-slate-900 dark:bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: SYSTEM & PROJECT KNOWLEDGE */}
      {activeTab === 'knowledge' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Authoritative Platform Stack & Domain Architecture"
            description={proj.truthfulness_rule}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 mb-5">
              {Object.entries(sys.architecture_stack).map(([k, val]) => (
                <div key={k} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
                  <div className="text-[10px] font-mono uppercase text-slate-500">{k.replace(/_/g, ' ')}</div>
                  <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100">{val}</div>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-500 uppercase">
                    <th className="py-2 pr-4">Platform Domain</th>
                    <th className="py-2 pr-4">Authoritative Components</th>
                    <th className="py-2 pr-4">Key Tables</th>
                    <th className="py-2">Security Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {sys.domains.map(dom => (
                    <tr key={dom.domain}>
                      <td className="py-2.5 pr-4 font-semibold text-slate-900 dark:text-white align-top">{dom.domain}</td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-600 dark:text-slate-300 align-top">{dom.stack}</td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-indigo-600 dark:text-indigo-400 align-top">
                        {dom.key_tables.join(', ')}
                      </td>
                      <td className="py-2.5 text-slate-600 dark:text-slate-300 align-top">{dom.security_controls}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </HacosDataPanel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <HacosDataPanel
              title="SQL Migrations & Rollback Parity"
              description={`${proj.migrations_inventory.length} upgrade migration(s) verified on disk`}
            >
              {proj.migrations_inventory.length === 0 ? (
                <p className="text-xs text-slate-500">No migration files detected in current runtime.</p>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {proj.migrations_inventory.map(m => (
                    <div key={m.migration_key} className="py-2 flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate">{m.upgrade_file}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold shrink-0 ${
                          m.has_rollback
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {m.has_rollback ? 'Rollback Paired' : 'No Rollback'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>

            <HacosDataPanel
              title="Live Database Table Inventory"
              description={`${sys.database_tables.length} tables currently active in schema`}
            >
              <div className="max-h-72 overflow-y-auto overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono text-slate-500 uppercase">
                      <th className="py-1.5 pr-3">Table</th>
                      <th className="py-1.5 pr-3">Engine</th>
                      <th className="py-1.5 text-right">Approx Rows</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {sys.database_tables.map(t => (
                      <tr key={t.table}>
                        <td className="py-1.5 pr-3 font-mono text-[11px] text-slate-800 dark:text-slate-200">{t.table}</td>
                        <td className="py-1.5 pr-3 font-mono text-[10px] text-slate-500">{t.engine}</td>
                        <td className="py-1.5 text-right font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300">
                          {t.approx_rows.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </HacosDataPanel>
          </div>
        </div>
      )}

      {/* TAB 2: SOURCE CODE INTELLIGENCE */}
      {activeTab === 'source' && (
        <HacosDataPanel
          title="Secure Source Code & Docs Intelligence"
          description="Scans codebase and documentation while excluding .env*, DatabaseConfig, private configs, error_log, uploads, and node_modules."
        >
          <form onSubmit={handleSourceSearch} className="flex flex-wrap items-center gap-2 mb-4">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search file path, controller, table, or symbol (e.g. AuthController, verifyOtp)..."
              className="flex-1 min-w-[220px] px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
            />
            <select
              value={searchRoot}
              onChange={e => setSearchRoot(e.target.value)}
              className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-white"
            >
              <option value="">All Scanned Trees</option>
              <option value="backend">backend / api</option>
              <option value="src">src (React/TS)</option>
              <option value="server">server (Express Preview)</option>
              <option value="docs">docs</option>
            </select>
            <button
              type="submit"
              disabled={searching}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
            >
              {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSearch className="w-3.5 h-3.5" />}
              <span>Search Index</span>
            </button>
          </form>

          {searchRes && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 pb-2 border-b border-slate-200 dark:border-slate-800">
                <span>
                  Roots: {searchRes.scanned_roots.join(', ')} &bull; Safe Files: {searchRes.total_safe_files_indexed}
                </span>
                <span className="text-emerald-600 dark:text-emerald-400">
                  Sensitive Artifacts Excluded: {searchRes.excluded_sensitive_files_count}
                </span>
              </div>
              {searchRes.results.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No matching non-secret source files found.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[480px] overflow-y-auto">
                  {searchRes.results.map(item => (
                    <div key={item.path} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-indigo-700 dark:text-indigo-400 flex items-center gap-1.5">
                          <Code2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{item.path}</span>
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                          {(item.size_bytes / 1024).toFixed(1)} KB
                        </span>
                      </div>
                      {item.line_hits.length > 0 && (
                        <div className="pl-5 space-y-0.5">
                          {item.line_hits.map((hit, idx) => (
                            <div key={idx} className="font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate">
                              <span className="text-slate-400 mr-2">L{hit.line}:</span>
                              <span>{hit.preview}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </HacosDataPanel>
      )}

      {/* TAB 3: PRODUCTION & STAGING ARCHITECTURE */}
      {activeTab === 'environments' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Live Runtime Posture (Zero Secrets / Zero PII)"
            description="Inspect environment isolation and delivery configuration status safely."
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] font-mono text-slate-500 uppercase">APP_ENV</div>
                <div className="mt-1 text-xs font-bold font-mono text-slate-900 dark:text-white">
                  {String(envData.current_runtime.app_env || 'unknown')}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] font-mono text-slate-500 uppercase">PHP Runtime</div>
                <div className="mt-1 text-xs font-bold font-mono text-slate-900 dark:text-white">
                  {String(envData.current_runtime.php_version || 'unknown')}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] font-mono text-slate-500 uppercase">MySQL Engine</div>
                <div className="mt-1 text-xs font-bold font-mono text-slate-900 dark:text-white">
                  {String(envData.current_runtime.mysql_version || 'unknown')}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] font-mono text-slate-500 uppercase">SMTP Auth Ready</div>
                <div className={`mt-1 text-xs font-bold font-mono ${envData.current_runtime.smtp_configured ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {envData.current_runtime.smtp_configured ? 'CONFIGURED' : 'UNCONFIGURED'}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] font-mono text-slate-500 uppercase">Termii SMS Ready</div>
                <div className={`mt-1 text-xs font-bold font-mono ${envData.current_runtime.sms_configured ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {envData.current_runtime.sms_configured ? 'CONFIGURED' : 'UNCONFIGURED'}
                </div>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-[10px] font-mono text-slate-500 uppercase">OTP Fallback</div>
                <div className="mt-1 text-xs font-bold font-mono text-slate-900 dark:text-white">Fail-Closed 503</div>
              </div>
            </div>
          </HacosDataPanel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {envData.environments.map(env => (
              <HacosDataPanel key={env.name} title={`${env.name} Environment`} description={env.domain}>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800">
                    <dt className="text-slate-500">Web Docroot</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">{env.web_docroot}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-1 border-b border-slate-100 dark:border-slate-800">
                    <dt className="text-slate-500">API Controller Path</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">{env.api_path}</dd>
                  </div>
                  <div className="py-1 border-b border-slate-100 dark:border-slate-800">
                    <dt className="text-slate-500 mb-0.5">Isolation Boundary</dt>
                    <dd className="text-slate-800 dark:text-slate-200">{env.env_isolation}</dd>
                  </div>
                  <div className="py-1">
                    <dt className="text-slate-500 mb-0.5">Governance Policy</dt>
                    <dd className="font-medium text-indigo-700 dark:text-indigo-400">{env.developer_policy}</dd>
                  </div>
                </dl>
              </HacosDataPanel>
            ))}
          </div>

          <HacosDataPanel title="Authoritative Deploy, Backup & Rollback Protocols">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {Object.entries(envData.deployment_checklists).map(([phase, steps]) => (
                <div key={phase} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30">
                  <h4 className="text-xs font-bold uppercase font-mono text-slate-800 dark:text-slate-200 mb-2">
                    {phase.replace(/_/g, ' ')}
                  </h4>
                  <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                    {steps.map((s, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{s}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </HacosDataPanel>
        </div>
      )}

      {/* TAB 4: 16-STEP DEVELOPER TASK EXECUTION WORKFLOW */}
      {activeTab === 'tasks' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">16-Step Verified Engineering Lifecycle</h3>
              <p className="text-xs text-slate-500">Every change follows Discovery, Design, Build, Verify, Staging Deploy, QA, and Sign-Off sequentially.</p>
            </div>
            {canExecute && (
              <button
                type="button"
                onClick={() => setShowTaskForm(v => !v)}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showTaskForm ? 'Close Form' : 'New 16-Step Task'}</span>
              </button>
            )}
          </div>

          {showTaskForm && canExecute && (
            <HacosDataPanel title="Initialize New 16-Step Developer Task">
              <form onSubmit={handleCreateTask} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Task Title</label>
                  <input
                    type="text"
                    required
                    value={taskTitle}
                    onChange={e => setTaskTitle(e.target.value)}
                    placeholder="e.g. Harden staging OTP verification & session revocation"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Engineering Objective</label>
                  <textarea
                    required
                    rows={2}
                    value={taskObjective}
                    onChange={e => setTaskObjective(e.target.value)}
                    placeholder="Describe scope, verification targets, and isolation constraints..."
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Target Module / Area</label>
                  <input
                    type="text"
                    value={taskArea}
                    onChange={e => setTaskArea(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Environment</label>
                    <select
                      value={taskEnv}
                      onChange={e => setTaskEnv(e.target.value as any)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      <option value="staging">staging</option>
                      <option value="local">local</option>
                      <option value="production_plan_only">production_plan_only</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Risk Level</label>
                    <select
                      value={taskRisk}
                      onChange={e => setTaskRisk(e.target.value as any)}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      <option value="low">low</option>
                      <option value="medium">medium</option>
                      <option value="high">high</option>
                      <option value="critical">critical</option>
                    </select>
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Affected Files (comma or newline separated)</label>
                  <input
                    type="text"
                    value={taskFilesRaw}
                    onChange={e => setTaskFilesRaw(e.target.value)}
                    placeholder="backend/controllers/AuthController.php, src/components/public/AuthModal.tsx"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono"
                  />
                </div>
                <div className="md:col-span-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={submittingTask}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold rounded-lg"
                  >
                    {submittingTask ? 'Initializing...' : 'Create Task'}
                  </button>
                </div>
              </form>
            </HacosDataPanel>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <HacosDataPanel title="Tracked Tasks">
              {data.tasks.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No developer workflow tasks recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {data.tasks.map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTaskId(t.id)}
                      className={`w-full text-left p-3 rounded-xl border transition ${
                        selectedTask?.id === t.id
                          ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-500/10'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="font-bold text-indigo-700 dark:text-indigo-400">{t.task_code}</span>
                        <span className="uppercase text-slate-500">Step {t.current_step}/16 &bull; {t.status}</span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-white line-clamp-1">{t.title}</div>
                      <div className="mt-0.5 text-[10px] font-mono text-slate-500">{t.target_area} &bull; {t.target_environment}</div>
                    </button>
                  ))}
                </div>
              )}
            </HacosDataPanel>

            <div className="lg:col-span-2">
              <HacosDataPanel
                title={selectedTask ? `${selectedTask.task_code}: ${selectedTask.title}` : 'Select a Task'}
                description={selectedTask ? selectedTask.objective : 'Select or create a developer task to inspect the 16-step execution sequence.'}
              >
                {selectedTask ? (
                  <div className="space-y-4">
                    {canExecute && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={stepNote}
                          onChange={e => setStepNote(e.target.value)}
                          placeholder="Optional verification evidence / note before advancing a step..."
                          className="flex-1 min-w-[200px] px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs"
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {selectedTask.step_states.map(st => {
                        const done = st.status === 'done';
                        const blocked = st.status === 'blocked';
                        const active = st.status === 'in_progress';
                        return (
                          <div
                            key={st.step}
                            className={`p-3 rounded-xl border text-xs ${
                              done
                                ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-500/5'
                                : blocked
                                  ? 'border-red-200 dark:border-red-500/30 bg-red-50/40 dark:bg-red-500/5'
                                  : active
                                    ? 'border-indigo-300 dark:border-indigo-500/40 bg-indigo-50/40 dark:bg-indigo-500/10'
                                    : 'border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[10px] font-bold uppercase text-slate-500">
                                Step {st.step} &bull; {st.phase}
                              </span>
                              <span className="font-mono text-[10px] uppercase font-semibold">
                                {st.status}
                              </span>
                            </div>
                            <div className="mt-1 font-semibold text-slate-900 dark:text-white">{st.title}</div>
                            {st.notes && <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">{st.notes}</div>}
                            {canExecute && !done && (
                              <div className="mt-2 flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={submittingTask}
                                  onClick={() => handleStepAction(selectedTask, st.step, 'done')}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[10px] font-semibold rounded"
                                >
                                  Complete Step
                                </button>
                                {!blocked && (
                                  <button
                                    type="button"
                                    disabled={submittingTask}
                                    onClick={() => handleStepAction(selectedTask, st.step, 'blocked')}
                                    className="px-2.5 py-1 bg-slate-200 dark:bg-slate-800 hover:bg-red-600 hover:text-white text-[10px] font-semibold rounded transition"
                                  >
                                    Flag Blocked
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 py-4">No active task selected.</p>
                )}
              </HacosDataPanel>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: ESCALATIONS & GOVERNANCE RULES */}
      {activeTab === 'escalations' && (
        <div className="space-y-5">
          <HacosDataPanel title="Mandatory Developer Escalation Matrix">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase text-slate-500">
                    <th className="py-2 pr-3">Severity</th>
                    <th className="py-2 pr-3">Trigger Condition</th>
                    <th className="py-2 pr-3">Escalates To</th>
                    <th className="py-2">Mandatory Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {data.escalation_rules.map(r => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3 font-mono uppercase font-bold text-red-600 dark:text-red-400 align-top">{r.severity}</td>
                      <td className="py-2 pr-3 text-slate-900 dark:text-slate-100 align-top">{r.trigger}</td>
                      <td className="py-2 pr-3 font-semibold text-indigo-700 dark:text-indigo-400 align-top">{r.escalates_to}</td>
                      <td className="py-2 text-slate-600 dark:text-slate-300 align-top">{r.mandatory_action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </HacosDataPanel>

          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Logged Technical Escalations</h3>
            {canEscalate && (
              <button
                type="button"
                onClick={() => setShowEscForm(v => !v)}
                className="px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{showEscForm ? 'Cancel' : 'Raise Escalation'}</span>
              </button>
            )}
          </div>

          {showEscForm && canEscalate && (
            <HacosDataPanel title="Submit Technical Escalation">
              <form onSubmit={handleCreateEscalation} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <input
                  type="text"
                  required
                  value={escTitle}
                  onChange={e => setEscTitle(e.target.value)}
                  placeholder="Escalation title (e.g. Staging SMTP password missing)"
                  className="md:col-span-2 px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <select
                  value={escCategory}
                  onChange={e => setEscCategory(e.target.value)}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <option value="security_risk">security_risk</option>
                  <option value="credential_missing">credential_missing</option>
                  <option value="production_change">production_change</option>
                  <option value="schema_migration">schema_migration</option>
                  <option value="approval_required">approval_required</option>
                  <option value="failed_verification">failed_verification</option>
                </select>
                <select
                  value={escSeverity}
                  onChange={e => setEscSeverity(e.target.value as any)}
                  className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <option value="critical">critical</option>
                  <option value="high">high</option>
                  <option value="medium">medium</option>
                  <option value="low">low</option>
                </select>
                <textarea
                  required
                  rows={2}
                  value={escSummary}
                  onChange={e => setEscSummary(e.target.value)}
                  placeholder="Technical summary and impact..."
                  className="md:col-span-2 px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <input
                  type="text"
                  value={escRecommended}
                  onChange={e => setEscRecommended(e.target.value)}
                  placeholder="Recommended remediation action..."
                  className="md:col-span-2 px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <div className="md:col-span-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={submittingEsc}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-semibold rounded-lg"
                  >
                    {submittingEsc ? 'Submitting...' : 'Log Escalation'}
                  </button>
                </div>
              </form>
            </HacosDataPanel>
          )}

          <HacosDataPanel title="Escalation Queue">
            {data.escalations.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">No open or historical developer escalations logged.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {data.escalations.map(esc => (
                  <div key={esc.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 max-w-2xl">
                      <div className="flex items-center gap-2 font-mono text-[10px]">
                        <span className="uppercase font-bold text-red-600 dark:text-red-400">{esc.severity}</span>
                        <span className="text-slate-400">&bull;</span>
                        <span className="text-slate-600 dark:text-slate-300">{esc.category}</span>
                        <span className="text-slate-400">&bull;</span>
                        <span className="uppercase font-semibold">{esc.status}</span>
                      </div>
                      <div className="font-semibold text-slate-900 dark:text-white">{esc.title}</div>
                      <p className="text-slate-600 dark:text-slate-300">{esc.summary}</p>
                      {esc.recommended_action && (
                        <p className="text-[11px] text-indigo-700 dark:text-indigo-400">Recommended: {esc.recommended_action}</p>
                      )}
                    </div>
                    {esc.status === 'open' && (
                      <div className="flex items-center gap-2">
                        {canEscalate && (
                          <button
                            type="button"
                            onClick={() => handleEscalationDecision(esc.id, 'acknowledged')}
                            className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 rounded text-[11px] font-semibold"
                          >
                            Acknowledge
                          </button>
                        )}
                        {actor.is_ceo && (
                          <button
                            type="button"
                            onClick={() => handleEscalationDecision(esc.id, 'resolved')}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-semibold"
                          >
                            Resolve (CEO)
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* TAB 6: KNOWLEDGE QUALITY & COVERAGE AUDIT */}
      {activeTab === 'audit' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Automated Knowledge Quality & Coverage Audit</h3>
              <p className="text-xs text-slate-500">Computes real index coverage, secret-exclusion enforcement, controller integrity, migration rollback parity, and doc drift.</p>
            </div>
            {canAudit && (
              <button
                type="button"
                onClick={handleRunAudit}
                disabled={runningAudit}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                {runningAudit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                <span>Run Live Quality Audit</span>
              </button>
            )}
          </div>

          {data.audit_snapshots.length === 0 ? (
            <HacosDataPanel title="Audit History">
              <p className="text-xs text-slate-500 py-4">No automated audit snapshots captured yet. Click &ldquo;Run Live Quality Audit&rdquo; to inspect live runtime posture.</p>
            </HacosDataPanel>
          ) : (
            data.audit_snapshots.map(snap => (
              <HacosDataPanel
                key={snap.id}
                title={`Audit Snapshot (${snap.coverage_score}% Checks Passed)`}
                description={`${snap.total_files_scanned} files scanned • ${snap.secrets_excluded_count} sensitive artifacts excluded • ${snap.created_at}`}
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {snap.findings.map((f, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-start gap-2.5 text-xs"
                    >
                      {f.status === 'pass' ? (
                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : f.status === 'fail' ? (
                        <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      ) : (
                        <Terminal className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-mono text-[10px] font-bold uppercase text-slate-500">
                          {f.check} &bull; {f.status}
                        </div>
                        <div className="mt-0.5 text-slate-800 dark:text-slate-200">{f.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </HacosDataPanel>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export default HacosDeveloperWorkforcePage;
