/**
 * @file src/pages/admin/hacos/HacosAiToolsPage.tsx
 * Phase E — Central AI Tool Registry, Hard-Blocked Safety Locks & Tool Execution Audit Logs.
 */

import React, { useEffect, useState, useCallback } from 'react';
import { Wrench, ShieldAlert, Lock, Plus, Activity, X, Loader2 } from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosAiTool,
  HacosAiToolExecutionLog,
  HacosDepartment,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosAiToolsPageProps {
  actor: HacosActorContext;
  refreshSignal: number;
}

export function HacosAiToolsPage({ actor, refreshSignal }: HacosAiToolsPageProps) {
  const [tools, setTools] = useState<HacosAiTool[]>([]);
  const [logs, setLogs] = useState<HacosAiToolExecutionLog[]>([]);
  const [departments, setDepartments] = useState<HacosDepartment[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [toolFilter, setToolFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canManageTools = hasHacosPermission(actor, 'hacos.tools.manage');

  // Tool Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTool, setEditingTool] = useState<HacosAiTool | null>(null);
  const [tKey, setTKey] = useState('');
  const [tName, setTName] = useState('');
  const [tCategory, setTCategory] = useState('analytics');
  const [tDesc, setTDesc] = useState('');
  const [tReqPerm, setTReqPerm] = useState('hacos.data.read');
  const [tDepts, setTDepts] = useState('');
  const [tRisk, setTRisk] = useState<HacosAiTool['risk_classification']>('low');
  const [tReqApproval, setTReqApproval] = useState(false);
  const [tTier, setTTier] = useState(1);
  const [tRateLimit, setTRateLimit] = useState(60);
  const [tAvail, setTAvail] = useState<HacosAiTool['availability_status']>('available');
  const [tStatus, setTStatus] = useState<HacosAiTool['status']>('active');
  const [tSaving, setTSaving] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [toolRes, logRes, orgRes] = await Promise.all([
        hacosApi.getTools(),
        hacosApi.getToolLogs({
          tool_key: toolFilter || undefined,
          result_status: statusFilter || undefined,
        }),
        hacosApi.getOrganization().catch(() => null),
      ]);
      setTools(toolRes.tools || []);
      setLogs(logRes.tool_logs || []);
      if (orgRes?.departments) {
        setDepartments(orgRes.departments);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load AI Tool Registry.');
    } finally {
      setLoading(false);
    }
  }, [toolFilter, statusFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshSignal]);

  const openToolModal = (tool?: HacosAiTool) => {
    if (tool) {
      setEditingTool(tool);
      setTKey(tool.tool_key);
      setTName(tool.display_name);
      setTCategory(tool.category);
      setTDesc(tool.description || '');
      setTReqPerm(tool.required_permission_key);
      setTDepts((tool.permitted_departments || []).join(', '));
      setTRisk(tool.risk_classification);
      setTReqApproval(tool.requires_human_approval);
      setTTier(tool.approval_tier);
      setTRateLimit(tool.rate_limit_per_hour);
      setTAvail(tool.availability_status);
      setTStatus(tool.status);
    } else {
      setEditingTool(null);
      setTKey('');
      setTName('');
      setTCategory('analytics');
      setTDesc('');
      setTReqPerm('hacos.data.read');
      setTDepts(departments.map(d => d.dept_code).slice(0, 3).join(', '));
      setTRisk('low');
      setTReqApproval(false);
      setTTier(1);
      setTRateLimit(60);
      setTAvail('available');
      setTStatus('active');
    }
    setModalOpen(true);
  };

  const handleSaveTool = async (e: React.FormEvent) => {
    e.preventDefault();
    setTSaving(true);
    setFeedback(null);
    try {
      await hacosApi.saveTool(
        {
          tool_key: tKey.trim().toLowerCase(),
          display_name: tName.trim(),
          category: tCategory.trim().toLowerCase(),
          description: tDesc.trim(),
          required_permission_key: tReqPerm.trim(),
          permitted_departments: tDepts.split(',').map(s => s.trim().toUpperCase()).filter(Boolean),
          risk_classification: tRisk,
          requires_human_approval: tReqApproval,
          approval_tier: Number(tTier),
          rate_limit_per_hour: Number(tRateLimit),
          availability_status: tAvail,
          status: tStatus,
        },
        editingTool?.id
      );
      setModalOpen(false);
      setFeedback({ type: 'success', text: `Tool '${tKey.trim().toLowerCase()}' saved.` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save AI tool.' });
    } finally {
      setTSaving(false);
    }
  };

  if (loading) return <HacosLoadingState label="Loading central AI tool registry and audit logs..." />;
  if (error) return <HacosErrorState message={error} onRetry={loadAll} />;

  return (
    <div className="space-y-5">
      <div className="p-3.5 rounded-xl bg-slate-900 dark:bg-slate-950 border border-slate-800 text-slate-200 text-xs flex items-center gap-2.5">
        <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
        <span>
          <strong>Hard-Blocked Safety Locks:</strong> Financial, wallet mutation, credential rotation, DDL migration, and CEO override tools are permanently locked (`is_hard_blocked = true`) and rejected on both assignment and execution.
        </span>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <HacosDataPanel
        title={`Central AI Tool Registry (${tools.length})`}
        description="Department-allowlisted, risk-classified tools available for controlled AI employee invocation."
        actions={
          canManageTools ? (
            <button
              type="button"
              onClick={() => openToolModal()}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Register Tool</span>
            </button>
          ) : undefined
        }
      >
        {tools.length === 0 ? (
          <HacosEmptyState title="No Tools Registered" description="Register controlled read/draft tools for AI employees." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 pr-4">Tool</th>
                  <th className="py-2.5 pr-4">Permitted Depts</th>
                  <th className="py-2.5 pr-4">Risk &amp; Approval</th>
                  <th className="py-2.5 pr-4">Rate &amp; Assigned</th>
                  <th className="py-2.5 pr-4">Safety / Status</th>
                  {canManageTools && <th className="py-2.5 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {tools.map(t => (
                  <tr key={t.id}>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2">
                        <Wrench className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">{t.display_name}</p>
                          <p className="text-[10px] font-mono text-slate-500">{t.tool_key} &bull; req `{t.required_permission_key}`</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-4 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {t.is_hard_blocked ? 'NONE (Hard-Blocked)' : t.permitted_departments.join(', ') || 'All Scoped'}
                    </td>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-1.5">
                        <HacosStatusBadge
                          label={t.risk_classification}
                          tone={t.risk_classification === 'critical' || t.risk_classification === 'high' ? 'red' : t.risk_classification === 'medium' ? 'amber' : 'emerald'}
                        />
                        {t.requires_human_approval && <HacosStatusBadge label={`Tier ${t.approval_tier}`} tone="indigo" />}
                      </div>
                    </td>
                    <td className="py-3 pr-4 font-mono text-[11px]">
                      {t.rate_limit_per_hour}/hr &bull; {t.assigned_ai_count || 0} agents
                    </td>
                    <td className="py-3 pr-4">
                      {t.is_hard_blocked ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 text-[10px] font-bold">
                          <Lock className="w-3 h-3" /> Hard-Blocked Safety Lock
                        </span>
                      ) : (
                        <HacosStatusBadge label={t.status} tone={t.status === 'active' ? 'emerald' : 'amber'} />
                      )}
                    </td>
                    {canManageTools && (
                      <td className="py-3 text-right">
                        {t.is_hard_blocked ? (
                          <span className="text-[11px] text-slate-400 font-mono">Immutable</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openToolModal(t)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold"
                          >
                            Edit
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </HacosDataPanel>

      <HacosDataPanel
        title="AI Tool Execution Audit Logs"
        description="Every tool call—including denied, rate-limited, and hard-blocked attempts—is recorded with latency and error codes."
        actions={
          <div className="flex flex-wrap gap-2 text-xs">
            <input
              type="text"
              value={toolFilter}
              onChange={e => setToolFilter(e.target.value)}
              placeholder="Filter tool_key..."
              className="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
            />
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="">All Outcomes</option>
              <option value="success">Success</option>
              <option value="denied">Denied</option>
              <option value="blocked">Blocked</option>
              <option value="pending_approval">Pending Approval</option>
              <option value="failed">Failed</option>
            </select>
          </div>
        }
      >
        {logs.length === 0 ? (
          <HacosEmptyState title="No Tool Execution Logs" description="Tool invocations from supervised AI runs will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-4">AI Employee</th>
                  <th className="py-2 pr-4">Tool Key</th>
                  <th className="py-2 pr-4">Department</th>
                  <th className="py-2 pr-4">Result</th>
                  <th className="py-2 pr-4">Detail</th>
                  <th className="py-2 text-right">Executed At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {logs.map(lg => (
                  <tr key={lg.id}>
                    <td className="py-2.5 pr-4">
                      <span className="font-semibold text-slate-900 dark:text-white">{lg.ai_employee_name || lg.ai_employee_id}</span>
                      {lg.employee_code && <span className="ml-1 font-mono text-[10px] text-slate-500">({lg.employee_code})</span>}
                    </td>
                    <td className="py-2.5 pr-4 font-mono">{lg.tool_key}</td>
                    <td className="py-2.5 pr-4 font-mono text-indigo-700 dark:text-indigo-400">{lg.department_code}</td>
                    <td className="py-2.5 pr-4">
                      <HacosStatusBadge
                        label={lg.result_status}
                        tone={lg.result_status === 'success' ? 'emerald' : lg.result_status === 'pending_approval' ? 'amber' : 'red'}
                      />
                    </td>
                    <td className="py-2.5 pr-4 text-[11px] text-slate-600 dark:text-slate-400">
                      {lg.error_message || `${lg.duration_ms}ms`}
                    </td>
                    <td className="py-2.5 text-right font-mono text-[11px] text-slate-500">
                      {new Date(lg.executed_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </HacosDataPanel>

      {modalOpen && canManageTools && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveTool}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingTool ? `Edit AI Tool: ${editingTool.tool_key}` : 'Register Safe AI Tool'}
              </h4>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Tool Key</label>
                <input type="text" required disabled={Boolean(editingTool)} value={tKey} onChange={e => setTKey(e.target.value)} placeholder="e.g. read_dept_metrics" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono disabled:opacity-60" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Display Name</label>
                <input type="text" required value={tName} onChange={e => setTName(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Category</label>
                <input type="text" value={tCategory} onChange={e => setTCategory(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Required Permission Key</label>
                <input type="text" value={tReqPerm} onChange={e => setTReqPerm(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Permitted Departments (comma-separated)</label>
              <input type="text" value={tDepts} onChange={e => setTDepts(e.target.value)} placeholder="OPS, FIN, CS_SUP" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Risk Level</label>
                <select value={tRisk} onChange={e => setTRisk(e.target.value as HacosAiTool['risk_classification'])} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Approval Tier</label>
                <input type="number" min={1} max={4} value={tTier} onChange={e => setTTier(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Rate Limit / Hr</label>
                <input type="number" min={1} value={tRateLimit} onChange={e => setTRateLimit(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Availability</label>
                <select value={tAvail} onChange={e => setTAvail(e.target.value as HacosAiTool['availability_status'])} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="available">Available</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Status</label>
                <select value={tStatus} onChange={e => setTStatus(e.target.value as HacosAiTool['status'])} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={tReqApproval} onChange={e => setTReqApproval(e.target.checked)} className="accent-indigo-600 rounded" />
              <span>Requires Human / CEO Approval Before Invocation</span>
            </label>
            <div>
              <label className="block font-semibold mb-1">Description</label>
              <textarea rows={2} value={tDesc} onChange={e => setTDesc(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button type="submit" disabled={tSaving} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5">
                {tSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Tool</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
