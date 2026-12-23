/**
 * @file src/pages/admin/hacos/HacosAiEmployeesPage.tsx
 * Phase E — Non-Login AI Employees Registry, Lifecycle State Machine, Permissions, Tool Allowlist & Supervised Runs.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Bot,
  Plus,
  Search,
  ShieldAlert,
  Play,
  Wrench,
  KeyRound,
  Activity,
  X,
  Loader2,
  Lock,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosAiEmployee,
  HacosAiEmployeePermission,
  HacosAiEmployeeStatus,
  HacosAiModel,
  HacosAiProvider,
  HacosAiTaskRun,
  HacosAiTool,
  HacosDepartment,
  HacosEligibleConsoleUser,
  HacosPosition,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosAiEmployeesPageProps {
  actor: HacosActorContext;
  refreshSignal: number;
}

type InspectorTab = 'charter' | 'lifecycle' | 'permissions' | 'tools' | 'run_task';

const SAFE_AI_ASSIGNABLE_PERMS = [
  'hacos.data.read',
  'hacos.overview.view',
  'hacos.organization.view',
  'hacos.usage.view',
  'reports',
  'support',
];

export function HacosAiEmployeesPage({ actor, refreshSignal }: HacosAiEmployeesPageProps) {
  const [aiEmployees, setAiEmployees] = useState<HacosAiEmployee[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [departments, setDepartments] = useState<HacosDepartment[]>([]);
  const [consoleUsers, setConsoleUsers] = useState<HacosEligibleConsoleUser[]>([]);
  const [positions, setPositions] = useState<HacosPosition[]>([]);
  const [providers, setProviders] = useState<HacosAiProvider[]>([]);
  const [models, setModels] = useState<HacosAiModel[]>([]);
  const [allTools, setAllTools] = useState<HacosAiTool[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canManageAi = hasHacosPermission(actor, 'hacos.ai_employees.manage');
  const canManageTools = hasHacosPermission(actor, 'hacos.tools.manage');
  const canExecute = hasHacosPermission(actor, 'hacos.tools.execute');
  const canReadAudit = hasHacosPermission(actor, 'hacos.audit.read');
  const [showRunTechnical, setShowRunTechnical] = useState(false);

  // Create / Edit Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAi, setEditingAi] = useState<HacosAiEmployee | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [formDept, setFormDept] = useState('OPS');
  const [formPos, setFormPos] = useState('');
  const [formSup, setFormSup] = useState('');
  const [formProvider, setFormProvider] = useState('');
  const [formPrimaryModel, setFormPrimaryModel] = useState('');
  const [formFallbackModel, setFormFallbackModel] = useState('');
  const [formInstructions, setFormInstructions] = useState('');
  const [formResponsibilities, setFormResponsibilities] = useState('');
  const [formDataScopes, setFormDataScopes] = useState('department_readonly');
  const [formCeiling, setFormCeiling] = useState('hacos.data.read');
  const [formDailyBudget, setFormDailyBudget] = useState(5);
  const [formMonthlyBudget, setFormMonthlyBudget] = useState(100);
  const [formDailyReqLimit, setFormDailyReqLimit] = useState('');
  const [formMonthlyReqLimit, setFormMonthlyReqLimit] = useState('');
  const [formMaxTokens, setFormMaxTokens] = useState(8000);
  const [formMaxSteps, setFormMaxSteps] = useState(8);
  const [formMaxConc, setFormMaxConc] = useState(2);
  const [formTimeout, setFormTimeout] = useState(45);
  const [formRetry, setFormRetry] = useState(1);
  const [formRiskLevel, setFormRiskLevel] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [savingAi, setSavingAi] = useState(false);

  // Inspector Drawer/Panel state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('lifecycle');
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailAi, setDetailAi] = useState<HacosAiEmployee | null>(null);
  const [detailPerms, setDetailPerms] = useState<HacosAiEmployeePermission[]>([]);
  const [detailTools, setDetailTools] = useState<Array<Record<string, any>>>([]);
  const [detailRuns, setDetailRuns] = useState<HacosAiTaskRun[]>([]);
  const [allowedTransitions, setAllowedTransitions] = useState<HacosAiEmployeeStatus[]>([]);

  // Lifecycle transition
  const [transitionReason, setTransitionReason] = useState('');
  const [transitioning, setTransitioning] = useState(false);

  // Permission grant/deny form
  const [permKeyInput, setPermKeyInput] = useState('hacos.data.read');
  const [permEffect, setPermEffect] = useState<'allow' | 'deny'>('allow');
  const [permSaving, setPermSaving] = useState(false);

  // Assign tool form
  const [assignToolId, setAssignToolId] = useState('');
  const [assignMaxCalls, setAssignMaxCalls] = useState(3);
  const [assigningTool, setAssigningTool] = useState(false);

  // Supervised task runner
  const [runTitle, setRunTitle] = useState('');
  const [runPrompt, setRunPrompt] = useState('');
  const [runToolKey, setRunToolKey] = useState('');
  const [runApprovalId, setRunApprovalId] = useState('');
  const [runningTask, setRunningTask] = useState(false);

  const loadReferenceData = useCallback(async () => {
    try {
      const [orgRes, posRes, provRes, mdlRes, toolRes] = await Promise.all([
        hacosApi.getOrganization().catch(() => null),
        hacosApi.getPositions().catch(() => null),
        hacosApi.getProviders().catch(() => null),
        hacosApi.getModels().catch(() => null),
        hacosApi.getTools().catch(() => null),
      ]);
      if (orgRes) {
        setDepartments(orgRes.departments || []);
        setConsoleUsers(orgRes.eligible_console_users || []);
      }
      if (posRes) setPositions(posRes.positions || []);
      if (provRes) setProviders(provRes.providers || []);
      if (mdlRes) setModels(mdlRes.models || []);
      if (toolRes) setAllTools(toolRes.tools || []);
    } catch {
      // Optional reference catalogs fail silently if role lacks model/tool permissions
    }
  }, []);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getAiEmployees({
        q: q || undefined,
        department: deptFilter || undefined,
        status: statusFilter || undefined,
        page,
      });
      setAiEmployees(res.ai_employees || []);
      setTotal(res.total || 0);
    } catch (err: any) {
      setError(err?.message || 'Failed to load AI employees.');
    } finally {
      setLoading(false);
    }
  }, [q, deptFilter, statusFilter, page]);

  const loadDetail = useCallback(async (aiId: string) => {
    setDetailLoading(true);
    try {
      const res = await hacosApi.getAiEmployeeDetail(aiId);
      setDetailAi(res.ai_employee);
      setDetailPerms(res.permissions || []);
      setDetailTools(res.assigned_tools || []);
      setDetailRuns(res.recent_runs || []);
      setAllowedTransitions(res.allowed_transitions || []);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to inspect AI employee.' });
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReferenceData();
  }, [loadReferenceData, refreshSignal]);

  useEffect(() => {
    loadList();
  }, [loadList, refreshSignal]);

  useEffect(() => {
    if (selectedId) {
      loadDetail(selectedId);
    }
  }, [selectedId, loadDetail, refreshSignal]);

  const openModal = (emp?: HacosAiEmployee) => {
    if (emp) {
      setEditingAi(emp);
      setFormCode(emp.employee_code);
      setFormName(emp.display_name);
      setFormTitle(emp.job_title);
      setFormDept(emp.department_code);
      setFormPos(emp.position_id || '');
      setFormSup(emp.supervisor_user_id || '');
      setFormProvider(emp.provider_id || '');
      setFormPrimaryModel(emp.primary_model_id || '');
      setFormFallbackModel(emp.fallback_model_id || '');
      setFormInstructions(emp.system_instructions || '');
      setFormResponsibilities((emp.responsibilities || []).join(', '));
      setFormDataScopes((emp.data_access_scopes || ['department_readonly']).join(', '));
      setFormCeiling((emp.permission_ceiling || ['hacos.data.read']).join(', '));
      setFormDailyBudget(emp.budget_daily_usd || 5);
      setFormMonthlyBudget(emp.budget_monthly_usd || 100);
      setFormDailyReqLimit(emp.daily_request_limit !== null && emp.daily_request_limit !== undefined ? String(emp.daily_request_limit) : '');
      setFormMonthlyReqLimit(emp.monthly_request_limit !== null && emp.monthly_request_limit !== undefined ? String(emp.monthly_request_limit) : '');
      setFormMaxTokens(emp.max_tokens_per_run || 8000);
      setFormMaxSteps(emp.max_steps_per_run || 8);
      setFormMaxConc(emp.max_concurrent_tasks || 2);
      setFormTimeout(emp.timeout_sec || 45);
      setFormRetry(emp.retry_limit ?? 1);
      setFormRiskLevel(emp.approval_required_risk_level || 'medium');
    } else {
      setEditingAi(null);
      setFormCode('');
      setFormName('');
      setFormTitle('');
      setFormDept(departments[0]?.dept_code || 'OPS');
      setFormPos('');
      setFormSup('');
      setFormProvider('');
      setFormPrimaryModel('');
      setFormFallbackModel('');
      setFormInstructions('');
      setFormResponsibilities('');
      setFormDataScopes('department_readonly');
      setFormCeiling('hacos.data.read');
      setFormDailyBudget(5);
      setFormMonthlyBudget(100);
      setFormDailyReqLimit('');
      setFormMonthlyReqLimit('');
      setFormMaxTokens(8000);
      setFormMaxSteps(8);
      setFormMaxConc(2);
      setFormTimeout(45);
      setFormRetry(1);
      setFormRiskLevel('medium');
    }
    setModalOpen(true);
  };

  const handleSaveAiEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAi(true);
    setFeedback(null);
    try {
      const splitCsv = (v: string) =>
        v.split(',').map(s => s.trim()).filter(Boolean);
      const res = await hacosApi.saveAiEmployee(
        {
          employee_code: formCode.trim() || undefined,
          display_name: formName.trim(),
          job_title: formTitle.trim(),
          department_code: formDept,
          position_id: formPos || null,
          supervisor_user_id: formSup || null,
          provider_id: formProvider || null,
          primary_model_id: formPrimaryModel || null,
          fallback_model_id: formFallbackModel || null,
          system_instructions: formInstructions.trim(),
          responsibilities: splitCsv(formResponsibilities),
          data_access_scopes: splitCsv(formDataScopes),
          permission_ceiling: splitCsv(formCeiling),
          budget_daily_usd: Number(formDailyBudget),
          budget_monthly_usd: Number(formMonthlyBudget),
          daily_request_limit: formDailyReqLimit.trim() !== '' ? Number(formDailyReqLimit) : null,
          monthly_request_limit: formMonthlyReqLimit.trim() !== '' ? Number(formMonthlyReqLimit) : null,
          max_tokens_per_run: Number(formMaxTokens),
          max_steps_per_run: Number(formMaxSteps),
          max_concurrent_tasks: Number(formMaxConc),
          timeout_sec: Number(formTimeout),
          retry_limit: Number(formRetry),
          approval_required_risk_level: formRiskLevel,
        },
        editingAi?.id
      );
      setFeedback({ type: 'success', text: `AI Employee ${res.ai_employee.employee_code} saved (login permanently blocked).` });
      setModalOpen(false);
      await loadList();
      if (selectedId === res.ai_employee.id) {
        await loadDetail(res.ai_employee.id);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save AI employee.' });
    } finally {
      setSavingAi(false);
    }
  };

  const handleTransition = async (nextStatus: HacosAiEmployeeStatus) => {
    if (!detailAi) return;
    setTransitioning(true);
    setFeedback(null);
    try {
      await hacosApi.transitionAiEmployeeStatus(detailAi.id, {
        status: nextStatus,
        reason: transitionReason.trim() || `Lifecycle change to ${nextStatus}`,
      });
      setTransitionReason('');
      setFeedback({ type: 'success', text: `AI Employee ${detailAi.employee_code} transitioned to ${nextStatus}.` });
      await Promise.all([loadList(), loadDetail(detailAi.id)]);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Transition failed.' });
    } finally {
      setTransitioning(false);
    }
  };

  const handleSetPermission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailAi) return;
    setPermSaving(true);
    setFeedback(null);
    try {
      await hacosApi.setAiEmployeePermission(detailAi.id, {
        permission_key: permKeyInput.trim(),
        effect: permEffect,
        status: 'active',
      });
      setFeedback({ type: 'success', text: `Updated permission '${permKeyInput.trim()}' (${permEffect}).` });
      await loadDetail(detailAi.id);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update AI permission.' });
    } finally {
      setPermSaving(false);
    }
  };

  const handleRevokePermission = async (permKey: string, effect: 'allow' | 'deny') => {
    if (!detailAi) return;
    setFeedback(null);
    try {
      await hacosApi.setAiEmployeePermission(detailAi.id, {
        permission_key: permKey,
        effect,
        status: 'revoked',
      });
      await loadDetail(detailAi.id);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to revoke AI permission.' });
    }
  };

  const handleAssignTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailAi || !assignToolId) return;
    setAssigningTool(true);
    setFeedback(null);
    try {
      await hacosApi.assignEmployeeTool(detailAi.id, {
        tool_id: assignToolId,
        status: 'active',
        max_calls_per_run: Number(assignMaxCalls) || 3,
      });
      setFeedback({ type: 'success', text: 'Tool assigned to AI Employee allowlist.' });
      await loadDetail(detailAi.id);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to assign tool.' });
    } finally {
      setAssigningTool(false);
    }
  };

  const handleRevokeTool = async (toolId: string) => {
    if (!detailAi) return;
    try {
      await hacosApi.assignEmployeeTool(detailAi.id, {
        tool_id: toolId,
        status: 'revoked',
      });
      await loadDetail(detailAi.id);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to revoke tool assignment.' });
    }
  };

  const handleRunControlledTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailAi) return;
    setRunningTask(true);
    setFeedback(null);
    try {
      const res = await hacosApi.runAiControlledTask(detailAi.id, {
        task_title: runTitle.trim(),
        input_summary: runPrompt.trim(),
        tool_key: runToolKey || undefined,
        approval_id: runApprovalId.trim() || undefined,
      });
      setFeedback({
        type: res.task_run.status === 'completed' ? 'success' : 'error',
        text: `Run ${res.task_run.run_code} finished with status '${res.task_run.status}'.`,
      });
      setRunTitle('');
      setRunPrompt('');
      await Promise.all([loadList(), loadDetail(detailAi.id)]);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Controlled task run failed.' });
    } finally {
      setRunningTask(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Hard Non-Login Security Notice */}
      <div className="p-3.5 rounded-xl bg-slate-900 dark:bg-slate-950 border border-slate-800 text-slate-200 text-xs flex items-center gap-2.5">
        <Lock className="w-4 h-4 text-amber-400 shrink-0" />
        <span>
          <strong>Non-Human Identity Boundary:</strong> AI Employees NEVER hold interactive console logins (`login_blocked = true`),
          cannot access `.env`/SFTP/shell, and cannot execute direct wallet or financial mutations.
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
        title={`Managed AI Employees (${total})`}
        description="Governed department AI agents bound to encrypted providers, model policies, tool allowlists, and USD spend caps."
        actions={
          canManageAi ? (
            <button
              type="button"
              onClick={() => openModal()}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Provision AI Employee</span>
            </button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={q}
                onChange={e => { setPage(1); setQ(e.target.value); }}
                placeholder="Search AI code, name, title..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>
            <select
              value={deptFilter}
              onChange={e => { setPage(1); setDeptFilter(e.target.value); }}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="">All Departments</option>
              {departments.map(d => (
                <option key={d.dept_code} value={d.dept_code}>{d.dept_code} — {d.name}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={e => { setPage(1); setStatusFilter(e.target.value); }}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="">All Lifecycle States</option>
              <option value="draft">Draft</option>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="suspended">Suspended</option>
              <option value="disabled">Disabled</option>
              <option value="archived">Archived</option>
            </select>
          </div>

          {loading ? (
            <HacosLoadingState label="Loading managed AI workforce..." />
          ) : error ? (
            <HacosErrorState message={error} onRetry={loadList} />
          ) : aiEmployees.length === 0 ? (
            <HacosEmptyState
              title="No AI Employees Provisioned"
              description="Provision a department AI Employee in Draft state, bind an encrypted provider & model, assign safe tools, and activate."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-4">AI Agent</th>
                    <th className="py-2.5 pr-4">Dept &amp; Supervisor</th>
                    <th className="py-2.5 pr-4">Model &amp; Provider</th>
                    <th className="py-2.5 pr-4">Budgets &amp; Spend</th>
                    <th className="py-2.5 pr-4">Boundary &amp; State</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                  {aiEmployees.map(ai => (
                    <tr
                      key={ai.id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/30 transition ${
                        selectedId === ai.id ? 'bg-indigo-50/40 dark:bg-indigo-500/10' : ''
                      }`}
                    >
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-2">
                          <Bot className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                          <div>
                            <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                              <span>{ai.display_name}</span>
                              {ai.is_department_head && (
                                <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300">
                                  Head
                                </span>
                              )}
                              {ai.employee_code === 'AIDEV' && (
                                <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                                  Retained
                                </span>
                              )}
                            </p>
                            <p className="text-[10px] font-mono text-slate-500">
                              {ai.employee_code} &bull; {ai.job_title}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <p className="font-mono font-bold text-indigo-700 dark:text-indigo-400">{ai.department_code}</p>
                        <p className="text-[11px] text-slate-500 truncate max-w-[190px]">
                          Reports: {ai.reports_to_label || ai.supervisor_name || 'Unassigned'}
                        </p>
                        {ai.assigned_dashboard_label && (
                          <p className="text-[10px] text-slate-400 truncate max-w-[190px]">{ai.assigned_dashboard_label}</p>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          {ai.primary_model_name || 'Dept Policy Fallback'}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500">
                          {ai.provider_code || 'No Live Text Model'} &bull; {ai.assigned_tools_count ?? (ai.assigned_tools?.length || 0)} tools
                        </p>
                      </td>
                      <td className="py-3 pr-4 font-mono text-[11px]">
                        <p>${Number(ai.budget_daily_usd).toFixed(2)}/d &bull; ${Number(ai.budget_monthly_usd).toFixed(2)}/mo</p>
                        <p className="text-slate-500">
                          {ai.total_runs_count || 0} runs &bull; ${Number(ai.total_spend_usd || 0).toFixed(4)}
                        </p>
                        {(ai.daily_request_limit || ai.monthly_request_limit) && (
                          <p className="text-[10px] text-indigo-600 dark:text-indigo-400">
                            Req cap: {ai.daily_request_limit ?? '∞'}/d &bull; {ai.monthly_request_limit ?? '∞'}/mo
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex flex-col gap-1 items-start">
                          <HacosStatusBadge
                            label={ai.status}
                            tone={ai.status === 'active' ? 'emerald' : ai.status === 'suspended' || ai.status === 'disabled' ? 'red' : 'amber'}
                          />
                          {(() => {
                            const boundModel = ai.primary_model_id
                              ? models.find(m => m.id === ai.primary_model_id)
                              : null;
                            const modelBlocked =
                              !ai.primary_model_id ||
                              Boolean(boundModel?.blocked_by_provider) ||
                              (boundModel && (boundModel.effective_availability_status || boundModel.availability_status) === 'unavailable') ||
                              ai.operational_readiness !== 'operational';
                            return modelBlocked ? (
                              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200">
                                {!ai.primary_model_id
                                  ? 'Model Blocked (No LLM)'
                                  : boundModel?.blocked_by_provider
                                  ? 'Model Blocked (Provider)'
                                  : 'Tool+KB (No Live LLM)'}
                              </span>
                            ) : null;
                          })()}
                          <span className="text-[10px] font-mono text-slate-500 flex items-center gap-1">
                            <Lock className="w-2.5 h-2.5" /> Login Blocked
                          </span>
                        </div>
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedId(ai.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold"
                          >
                            Inspect
                          </button>
                          {canManageAi && (
                            <button
                              type="button"
                              onClick={() => openModal(ai)}
                              className="px-2.5 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold"
                            >
                              Configure
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </HacosDataPanel>

      {/* INSPECTOR PANEL */}
      {selectedId && (
        <HacosDataPanel
          title={detailAi ? `AI Agent Inspector: ${detailAi.display_name} (${detailAi.employee_code})` : 'Loading AI Inspector...'}
          description={detailAi ? `${detailAi.department_code} • ${detailAi.job_title} • Non-Login AI Actor` : ''}
          actions={
            <button type="button" onClick={() => setSelectedId(null)} className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white">
              <X className="w-4 h-4" />
            </button>
          }
        >
          {detailLoading || !detailAi ? (
            <HacosLoadingState label="Loading AI employee controls..." />
          ) : (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                {[
                  { id: 'charter' as const, label: 'Workforce Charter', icon: ShieldAlert },
                  { id: 'lifecycle' as const, label: 'Lifecycle & Limits', icon: Activity },
                  { id: 'permissions' as const, label: 'AI Permissions Matrix', icon: KeyRound },
                  { id: 'tools' as const, label: `Assigned Tools (${detailTools.length})`, icon: Wrench },
                  { id: 'run_task' as const, label: 'Supervised Run & History', icon: Play },
                ].map(tab => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setInspectorTab(tab.id)}
                      className={`px-3 py-1.5 rounded-xl font-semibold flex items-center gap-1.5 transition ${
                        inspectorTab === tab.id
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {inspectorTab === 'charter' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                    <div>
                      <p className="text-[10px] font-mono uppercase text-slate-500">Reporting Manager</p>
                      <p className="font-bold text-slate-900 dark:text-white mt-0.5">{detailAi.reports_to_label || detailAi.supervisor_name || 'CEO: Bakar Hambak'}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-mono uppercase text-slate-500">Working Location (Dashboard)</p>
                      <p className="font-semibold text-indigo-700 dark:text-indigo-300 mt-0.5">{detailAi.assigned_dashboard_label || detailAi.department_code}</p>
                      {(detailAi.assigned_modules || []).length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {(detailAi.assigned_modules || []).map(mod => (
                            <span key={mod} className="text-[10px] font-mono px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                              {mod}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="text-[10px] font-mono uppercase text-slate-500">Honest Operational Readiness</p>
                      <div className="mt-1 flex items-center gap-2 flex-wrap">
                        <HacosStatusBadge
                          label={detailAi.operational_readiness === 'operational' ? 'Full LLM Operational' : 'Tool & KB Ready (No Live Text Model)'}
                          tone={detailAi.operational_readiness === 'operational' ? 'emerald' : 'amber'}
                        />
                        <span className="text-[10px] font-mono text-slate-500">login_blocked = true</span>
                      </div>
                    </div>
                    <div>
                      <p className="text-[10px] font-mono uppercase text-slate-500">Core Responsibilities</p>
                      <ul className="list-disc pl-4 mt-1 space-y-1 text-slate-700 dark:text-slate-300">
                        {(detailAi.responsibilities || []).map((r, idx) => <li key={idx}>{r}</li>)}
                        {(detailAi.responsibilities || []).length === 0 && <li className="italic text-slate-500">Standard department responsibilities.</li>}
                      </ul>
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                    <div>
                      <p className="text-[10px] font-mono uppercase text-slate-500">Measurable KPIs</p>
                      <ul className="list-disc pl-4 mt-1 space-y-1 text-slate-700 dark:text-slate-300">
                        {(detailAi.measurable_kpis || []).map((k, idx) => <li key={idx}>{k}</li>)}
                        {(detailAi.measurable_kpis || []).length === 0 && <li className="italic text-slate-500">Defined at department level.</li>}
                      </ul>
                    </div>
                    <div>
                      <p className="text-[10px] font-mono uppercase text-slate-500">Knowledge Domains</p>
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        {(detailAi.knowledge_domains || []).map(dom => (
                          <span key={dom} className="text-[10px] font-mono px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                            {dom}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="text-[10px] font-mono uppercase text-slate-500">Governance &amp; Approval Boundaries</p>
                      <ul className="list-disc pl-4 mt-1 space-y-1 text-amber-800 dark:text-amber-300">
                        {(detailAi.approval_boundaries || []).map((b, idx) => <li key={idx}>{b}</li>)}
                        {(detailAi.approval_boundaries || []).length === 0 && (
                          <li>No financial, wallet, KYC, security, credential, or production mutations without CEO/Tier 4 approval.</li>
                        )}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {inspectorTab === 'lifecycle' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">Current State</span>
                      <HacosStatusBadge label={detailAi.status} tone={detailAi.status === 'active' ? 'emerald' : 'amber'} />
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">
                      Activating requires an active department and an active model or department model policy.
                    </p>
                    {canManageAi && (
                      <div className="space-y-2 pt-2">
                        <input
                          type="text"
                          value={transitionReason}
                          onChange={e => setTransitionReason(e.target.value)}
                          placeholder="Reason for state transition..."
                          className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                        />
                        <div className="flex flex-wrap gap-2">
                          {allowedTransitions.map(st => (
                            <button
                              key={st}
                              type="button"
                              disabled={transitioning}
                              onClick={() => handleTransition(st)}
                              className={`px-3 py-1.5 rounded-xl font-semibold capitalize text-white transition ${
                                st === 'active'
                                  ? 'bg-emerald-600 hover:bg-emerald-500'
                                  : st === 'disabled' || st === 'suspended'
                                  ? 'bg-red-600 hover:bg-red-500'
                                  : 'bg-slate-700 hover:bg-slate-600'
                              }`}
                            >
                              Set {st}
                            </button>
                          ))}
                          {allowedTransitions.length === 0 && (
                            <span className="text-slate-500 italic">Terminal archived state.</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 font-mono text-[11px]">
                    <p>Daily / Monthly Req Limits: <strong>{detailAi.daily_request_limit ?? 'Unlimited'}/d &bull; {detailAi.monthly_request_limit ?? 'Unlimited'}/mo</strong></p>
                    <p>Max Tokens/Run: <strong>{detailAi.max_tokens_per_run}</strong></p>
                    <p>Max Steps/Run: <strong>{detailAi.max_steps_per_run}</strong></p>
                    <p>Max Concurrent Tasks: <strong>{detailAi.max_concurrent_tasks}</strong></p>
                    <p>Timeout / Retries: <strong>{detailAi.timeout_sec}s / {detailAi.retry_limit}</strong></p>
                    <p>Approval Threshold: <strong className="uppercase">{detailAi.approval_required_risk_level}</strong></p>
                    <p>Permission Ceiling: <strong>{(detailAi.permission_ceiling || []).join(', ')}</strong></p>
                  </div>
                </div>
              )}

              {inspectorTab === 'permissions' && (
                <div className="space-y-4">
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>Forbidden permissions (`wallet`, `withdrawals`, `hacos.ceo.governance`, `staff`, etc.) are hard-blocked server-side.</span>
                  </div>
                  {canManageAi && (
                    <form onSubmit={handleSetPermission} className="flex flex-wrap gap-2 items-end">
                      <div>
                        <label className="block font-semibold mb-1">Permission Key</label>
                        <select
                          value={permKeyInput}
                          onChange={e => setPermKeyInput(e.target.value)}
                          className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
                        >
                          {SAFE_AI_ASSIGNABLE_PERMS.map(pk => (
                            <option key={pk} value={pk}>{pk}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Effect</label>
                        <select
                          value={permEffect}
                          onChange={e => setPermEffect(e.target.value as 'allow' | 'deny')}
                          className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                        >
                          <option value="allow">Allow</option>
                          <option value="deny">Deny (Overrides Allow)</option>
                        </select>
                      </div>
                      <button
                        type="submit"
                        disabled={permSaving}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
                      >
                        {permSaving ? 'Saving...' : 'Apply Rule'}
                      </button>
                    </form>
                  )}
                  <div className="space-y-2">
                    {detailPerms.length === 0 ? (
                      <p className="text-slate-500 italic">No explicit AI permission rules assigned yet.</p>
                    ) : (
                      detailPerms.map(p => (
                        <div key={p.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                          <span className="font-mono font-semibold">{p.permission_key}</span>
                          <div className="flex items-center gap-2">
                            <HacosStatusBadge label={p.effect} tone={p.effect === 'allow' ? 'emerald' : 'red'} />
                            {canManageAi && (
                              <button
                                type="button"
                                onClick={() => handleRevokePermission(p.permission_key, p.effect)}
                                className="text-[11px] text-red-600 hover:underline"
                              >
                                Revoke
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {inspectorTab === 'tools' && (
                <div className="space-y-4">
                  {canManageTools && (
                    <form onSubmit={handleAssignTool} className="flex flex-wrap gap-2 items-end">
                      <div>
                        <label className="block font-semibold mb-1">Safe Tool to Assign</label>
                        <select
                          value={assignToolId}
                          onChange={e => setAssignToolId(e.target.value)}
                          required
                          className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                        >
                          <option value="">Select safe tool...</option>
                          {allTools
                            .filter(t => !t.is_hard_blocked && t.status === 'active')
                            .map(t => (
                              <option key={t.id} value={t.id}>
                                {t.display_name} ({t.tool_key}) — {t.risk_classification}
                              </option>
                            ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Max Calls/Run</label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={assignMaxCalls}
                          onChange={e => setAssignMaxCalls(Number(e.target.value))}
                          className="w-24 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                        />
                      </div>
                      <button type="submit" disabled={assigningTool} className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold">
                        {assigningTool ? 'Assigning...' : 'Assign Tool'}
                      </button>
                    </form>
                  )}
                  <div className="space-y-2">
                    {detailTools.length === 0 ? (
                      <p className="text-slate-500 italic">No tools assigned to this AI employee.</p>
                    ) : (
                      detailTools.map((t: any) => (
                        <div key={String(t.id)} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-bold text-slate-900 dark:text-white">{t.display_name} <span className="font-mono text-slate-500">({t.tool_key})</span></p>
                            <p className="text-[11px] text-slate-500">Risk: {t.risk_classification} &bull; Max Calls/Run: {t.max_calls_per_run}</p>
                          </div>
                          {canManageTools && (
                            <button
                              type="button"
                              onClick={() => handleRevokeTool(String(t.tool_id))}
                              className="px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-500/10 text-red-600 text-[11px] font-semibold"
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {inspectorTab === 'run_task' && (
                <div className="space-y-4">
                  {canExecute && (
                    <form onSubmit={handleRunControlledTask} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                      <p className="font-bold text-slate-900 dark:text-white">Execute Governed Supervised Task Run</p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <input
                          type="text"
                          required
                          value={runTitle}
                          onChange={e => setRunTitle(e.target.value)}
                          placeholder="Task title (e.g. Daily Ops Digest)"
                          className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                        />
                        <select
                          value={runToolKey}
                          onChange={e => setRunToolKey(e.target.value)}
                          className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                        >
                          <option value="">No Tool (Model Summary Only)</option>
                          {detailTools.map((t: any) => (
                            <option key={String(t.tool_key)} value={String(t.tool_key)}>
                              {t.display_name} ({t.tool_key})
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={runApprovalId}
                          onChange={e => setRunApprovalId(e.target.value)}
                          placeholder="Approval ID (if required by tool)"
                          className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono"
                        />
                      </div>
                      <textarea
                        rows={2}
                        value={runPrompt}
                        onChange={e => setRunPrompt(e.target.value)}
                        placeholder="Supervised instruction prompt..."
                        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                      />
                      <button
                        type="submit"
                        disabled={runningTask || detailAi.status !== 'active'}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                      >
                        {runningTask ? 'Dispatching...' : detailAi.status !== 'active' ? 'Activate AI Employee First' : 'Dispatch Supervised Run'}
                      </button>
                    </form>
                  )}

                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold uppercase text-slate-500">Recent Task Reports ({detailRuns.length})</p>
                      {canReadAudit && (
                        <button
                          type="button"
                          onClick={() => setShowRunTechnical(v => !v)}
                          className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          {showRunTechnical ? 'Hide Technical Details' : 'Technical Details'}
                        </button>
                      )}
                    </div>
                    {detailRuns.length === 0 ? (
                      <p className="text-slate-500 italic">No task runs executed yet.</p>
                    ) : (
                      detailRuns.map(run => (
                        <div key={run.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 dark:text-white">
                              {run.task_title} <span className="font-mono text-slate-500">({run.run_code})</span>
                            </span>
                            <HacosStatusBadge
                              label={run.status.replace(/_/g, ' ')}
                              tone={run.status === 'completed' ? 'emerald' : run.status === 'failed' || run.status === 'blocked' ? 'red' : 'amber'}
                            />
                          </div>

                          {run.human_report ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px]">
                              <div>
                                <span className="font-semibold text-slate-500 block">1. What Was Requested</span>
                                <span className="text-slate-800 dark:text-slate-200">{run.human_report.requested}</span>
                              </div>
                              <div>
                                <span className="font-semibold text-emerald-600 block">2. What Was Completed</span>
                                <span className="text-slate-800 dark:text-slate-200">{run.human_report.completed}</span>
                              </div>
                              <div>
                                <span className="font-semibold text-amber-600 block">3. Still Unfinished</span>
                                <span className="text-slate-800 dark:text-slate-200">{run.human_report.unfinished}</span>
                              </div>
                              <div>
                                <span className="font-semibold text-red-600 block">4. Blockers / Limits</span>
                                <span className="text-slate-800 dark:text-slate-200">{run.human_report.blockers}</span>
                              </div>
                              <div>
                                <span className="font-semibold text-indigo-600 block">5. Estimated vs Actual Cost</span>
                                <span className="text-slate-800 dark:text-slate-200">{run.human_report.cost_comparison}</span>
                              </div>
                              <div>
                                <span className="font-semibold text-slate-600 dark:text-slate-400 block">6. Needs Human Review</span>
                                <span className="text-slate-800 dark:text-slate-200">{run.human_report.needs_human_review}</span>
                              </div>
                            </div>
                          ) : (
                            run.output_summary && (
                              <p className="text-[11px] text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-800">
                                {run.output_summary}
                              </p>
                            )
                          )}

                          {showRunTechnical && canReadAudit && (
                            <div className="space-y-1 pt-1 border-t border-slate-200 dark:border-slate-800 text-[10px] font-mono text-slate-500">
                              {run.error_message && (
                                <p className="text-red-600 dark:text-red-400">{run.error_code}: {run.error_message}</p>
                              )}
                              <p>
                                Tokens: {run.tokens_used} &bull; Est: ${Number(run.estimated_cost_usd).toFixed(4)} &bull; {run.duration_ms}ms
                              </p>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </HacosDataPanel>
      )}

      {/* PROVISION / EDIT AI EMPLOYEE MODAL */}
      {modalOpen && canManageAi && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveAiEmployee}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-4 text-xs shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingAi ? `Configure AI Employee: ${editingAi.employee_code}` : 'Provision Non-Login AI Employee'}
              </h4>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Display Name</label>
                <input type="text" required value={formName} onChange={e => setFormName(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Job Title</label>
                <input type="text" required value={formTitle} onChange={e => setFormTitle(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Agent Code (optional)</label>
                <input type="text" value={formCode} onChange={e => setFormCode(e.target.value.toUpperCase())} placeholder="AI-OPS-..." className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Department</label>
                <select value={formDept} onChange={e => setFormDept(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  {departments.map(d => (
                    <option key={d.dept_code} value={d.dept_code}>{d.dept_code} — {d.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Position</label>
                <select value={formPos} onChange={e => setFormPos(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="">Unassigned</option>
                  {positions.map(p => (
                    <option key={p.id} value={p.id}>{p.title} ({p.department_code})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Human Supervisor</label>
                <select value={formSup} onChange={e => setFormSup(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="">Unassigned</option>
                  {consoleUsers.map(u => (
                    <option key={u.id} value={u.id}>{u.full_name} ({u.role})</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Provider</label>
                <select value={formProvider} onChange={e => setFormProvider(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="">Resolve via Model / Dept Policy</option>
                  {providers.map(pr => (
                    <option key={pr.id} value={pr.id}>{pr.display_name} ({pr.provider_code})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Primary Model</label>
                <select value={formPrimaryModel} onChange={e => setFormPrimaryModel(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="">Use Dept Policy</option>
                  {models.map(m => (
                    <option key={m.id} value={m.id}>{m.display_name} ({m.provider_code})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Fallback Model</label>
                <select value={formFallbackModel} onChange={e => setFormFallbackModel(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="">None</option>
                  {models.map(m => (
                    <option key={m.id} value={m.id}>{m.display_name} ({m.provider_code})</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold mb-1">Daily Budget Cap ($)</label>
                <input type="number" step="0.01" min={0.05} value={formDailyBudget} onChange={e => setFormDailyBudget(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Monthly Budget Cap ($)</label>
                <input type="number" step="0.01" min={0.05} value={formMonthlyBudget} onChange={e => setFormMonthlyBudget(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Daily Req Limit (opt.)</label>
                <input type="number" min={1} placeholder="Unlimited" value={formDailyReqLimit} onChange={e => setFormDailyReqLimit(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Monthly Req Limit (opt.)</label>
                <input type="number" min={1} placeholder="Unlimited" value={formMonthlyReqLimit} onChange={e => setFormMonthlyReqLimit(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Max Tokens / Run</label>
                <input type="number" min={256} value={formMaxTokens} onChange={e => setFormMaxTokens(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Max Steps / Run</label>
                <input type="number" min={1} max={25} value={formMaxSteps} onChange={e => setFormMaxSteps(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Max Concurrent Tasks</label>
                <input type="number" min={1} max={10} value={formMaxConc} onChange={e => setFormMaxConc(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Timeout (sec)</label>
                <input type="number" min={5} max={120} value={formTimeout} onChange={e => setFormTimeout(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Retries</label>
                <input type="number" min={0} max={3} value={formRetry} onChange={e => setFormRetry(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Approval Risk Threshold</label>
                <select value={formRiskLevel} onChange={e => setFormRiskLevel(e.target.value as 'low' | 'medium' | 'high' | 'critical')} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Data Scopes (comma-separated)</label>
                <input type="text" value={formDataScopes} onChange={e => setFormDataScopes(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Permission Ceiling (comma-separated)</label>
                <input type="text" value={formCeiling} onChange={e => setFormCeiling(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Responsibilities (comma-separated)</label>
              <input type="text" value={formResponsibilities} onChange={e => setFormResponsibilities(e.target.value)} placeholder="Daily operations digest, KPI anomaly triage" className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
            </div>

            <div>
              <label className="block font-semibold mb-1">System Instructions</label>
              <textarea rows={3} value={formInstructions} onChange={e => setFormInstructions(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">
                Cancel
              </button>
              <button type="submit" disabled={savingAi} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5">
                {savingAi && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save AI Employee</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
