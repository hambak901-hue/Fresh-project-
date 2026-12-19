/**
 * @file src/pages/admin/hacos/HacosDepartmentWorkflowsPage.tsx
 * Phase K — Department Workflows & 40 Canonical Position Templates across live departments.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Workflow,
  Users,
  Play,
  FastForward,
  Plus,
  CheckCircle2,
  Building2,
  Pause,
  Archive,
  GitBranch,
  RotateCcw,
  XCircle,
  AlertTriangle,
  Trash2,
  Eye,
  Power,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosDepartmentWorkflow,
  HacosDepartmentWorkflowRun,
  HacosDepartmentWorkflowsOverviewResponse,
} from '../../../types/hacos';
import { HacosSummaryCards, HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosDepartmentWorkflowsPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

interface DraftStep {
  step_title: string;
  owner_template_code: string;
  actor_type: 'human' | 'ai_employee' | 'human_approval';
  requires_approval: boolean;
  approval_tier: number;
  sla_hours: string;
  instructions: string;
}

const DEFAULT_STEPS: DraftStep[] = [
  {
    step_title: 'Intake & Evidence Check',
    owner_template_code: '',
    actor_type: 'human',
    requires_approval: false,
    approval_tier: 1,
    sla_hours: '4',
    instructions: '',
  },
  {
    step_title: 'Supervisor Review & Approval Gate',
    owner_template_code: '',
    actor_type: 'human_approval',
    requires_approval: true,
    approval_tier: 3,
    sla_hours: '8',
    instructions: '',
  },
];

export function HacosDepartmentWorkflowsPage({
  actor,
  capabilities,
  refreshSignal,
}: HacosDepartmentWorkflowsPageProps) {
  const [data, setData] = useState<HacosDepartmentWorkflowsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [showInactiveTemplates, setShowInactiveTemplates] = useState(true);
  const [showArchivedWorkflows, setShowArchivedWorkflows] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Workflow builder form state
  const [editingWorkflowId, setEditingWorkflowId] = useState<string | null>(null);
  const [wfName, setWfName] = useState('');
  const [wfDept, setWfDept] = useState(actor.scoped_departments[0] || 'OPS');
  const [wfDesc, setWfDesc] = useState('');
  const [wfObjective, setWfObjective] = useState('');
  const [wfTrigger, setWfTrigger] = useState('manual');
  const [wfSlaHours, setWfSlaHours] = useState('24');
  const [wfSteps, setWfSteps] = useState<DraftStep[]>(DEFAULT_STEPS);

  // Run detail modal state
  const [selectedRun, setSelectedRun] = useState<HacosDepartmentWorkflowRun | null>(null);
  const [stepOutputNote, setStepOutputNote] = useState('');
  const [failReason, setFailReason] = useState('');
  const [createLinkedTask, setCreateLinkedTask] = useState(true);

  const canManageOrg = Boolean(capabilities.can_manage_org ?? hasHacosPermission(actor, 'hacos.org.manage'));
  const canManageWorkflows = Boolean(capabilities.can_manage_workflows ?? hasHacosPermission(actor, 'hacos.workflows.manage'));
  const canExecuteWorkflows = Boolean(capabilities.can_execute_workflows ?? hasHacosPermission(actor, 'hacos.workflows.execute'));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getWorkflowsOverview({
        include_inactive: showInactiveTemplates,
        include_archived: showArchivedWorkflows,
      });
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load Department Workflows & Role Templates.');
    } finally {
      setLoading(false);
    }
  }, [showInactiveTemplates, showArchivedWorkflows]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const openRunDetail = async (runId: string) => {
    setBusyId(runId);
    try {
      const res = await hacosApi.getWorkflowRun(runId);
      setSelectedRun(res.run);
      setStepOutputNote('');
      setFailReason('');
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to load run details.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleInstantiate = async (templateCode: string) => {
    setBusyId(templateCode);
    setFeedback(null);
    try {
      const res = await hacosApi.instantiatePositionTemplate(templateCode);
      const linkedMsg = res.reports_to_position_id ? ' Reporting line linked.' : '';
      setFeedback({
        type: 'success',
        text: `Instantiated position ${res.position_code} in ${res.department_code}.${linkedMsg}`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to instantiate position template.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleTemplate = async (templateCode: string, nextActive: boolean) => {
    setBusyId(`tpl_${templateCode}`);
    setFeedback(null);
    try {
      await hacosApi.togglePositionTemplateStatus(templateCode, nextActive);
      setFeedback({
        type: 'success',
        text: `Template ${templateCode} marked ${nextActive ? 'active' : 'inactive'}.`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to update template status.' });
    } finally {
      setBusyId(null);
    }
  };

  const resetBuilder = () => {
    setEditingWorkflowId(null);
    setWfName('');
    setWfDesc('');
    setWfObjective('');
    setWfTrigger('manual');
    setWfSlaHours('24');
    setWfSteps(DEFAULT_STEPS);
  };

  const startEditingWorkflow = (wf: HacosDepartmentWorkflow) => {
    setEditingWorkflowId(wf.id);
    setWfName(wf.name);
    setWfDept(wf.department_code);
    setWfDesc(wf.description || '');
    setWfObjective(wf.objective || '');
    setWfTrigger(wf.trigger_type || 'manual');
    setWfSlaHours(String(wf.sla_hours || 24));
    setWfSteps(
      (wf.steps || []).map(st => ({
        step_title: st.step_title,
        owner_template_code: st.owner_template_code || '',
        actor_type: st.actor_type,
        requires_approval: Boolean(st.requires_approval),
        approval_tier: st.approval_tier || 2,
        sla_hours: st.sla_hours ? String(st.sla_hours) : '',
        instructions: st.instructions || '',
      }))
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const addDraftStep = () => {
    setWfSteps(prev => [
      ...prev,
      {
        step_title: '',
        owner_template_code: '',
        actor_type: 'human',
        requires_approval: false,
        approval_tier: 1,
        sla_hours: '',
        instructions: '',
      },
    ]);
  };

  const updateDraftStep = (idx: number, patch: Partial<DraftStep>) => {
    setWfSteps(prev => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const removeDraftStep = (idx: number) => {
    setWfSteps(prev => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  };

  const handleSaveWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim()) return;
    const validSteps = wfSteps
      .filter(s => s.step_title.trim() !== '')
      .map(s => ({
        step_title: s.step_title.trim(),
        owner_template_code: s.owner_template_code.trim() || null,
        actor_type: s.requires_approval ? ('human_approval' as const) : s.actor_type,
        requires_approval: s.requires_approval,
        approval_tier: s.requires_approval ? s.approval_tier : 1,
        sla_hours: s.sla_hours ? Number(s.sla_hours) : null,
        instructions: s.instructions.trim() || undefined,
      }));
    if (validSteps.length === 0) {
      setFeedback({ type: 'error', text: 'Add at least one workflow step with a title.' });
      return;
    }

    setBusyId('save_wf');
    setFeedback(null);
    try {
      if (editingWorkflowId) {
        const res = await hacosApi.updateDepartmentWorkflow(editingWorkflowId, {
          name: wfName.trim(),
          description: wfDesc.trim(),
          objective: wfObjective.trim() || undefined,
          trigger_type: wfTrigger,
          sla_hours: Number(wfSlaHours) || 24,
          steps: validSteps,
        });
        setFeedback({ type: 'success', text: `Workflow ${res.workflow.workflow_code} updated.` });
      } else {
        const res = await hacosApi.createDepartmentWorkflow({
          department_code: wfDept,
          name: wfName.trim(),
          description: wfDesc.trim(),
          objective: wfObjective.trim() || undefined,
          trigger_type: wfTrigger,
          sla_hours: Number(wfSlaHours) || 24,
          steps: validSteps,
        });
        setFeedback({ type: 'success', text: `Workflow ${res.workflow.workflow_code} published.` });
      }
      resetBuilder();
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to save workflow.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleWorkflowStatus = async (wf: HacosDepartmentWorkflow, status: 'active' | 'paused' | 'archived') => {
    setBusyId(`wf_st_${wf.id}`);
    setFeedback(null);
    try {
      await hacosApi.setDepartmentWorkflowStatus(wf.id, status);
      setFeedback({ type: 'success', text: `${wf.workflow_code} is now ${status}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update workflow status.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleVersionWorkflow = async (wf: HacosDepartmentWorkflow) => {
    setBusyId(`wf_ver_${wf.id}`);
    setFeedback(null);
    try {
      const res = await hacosApi.versionDepartmentWorkflow(wf.id);
      setFeedback({ type: 'success', text: `Created version v${res.workflow.version} (${res.workflow.workflow_code}).` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to create workflow version.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleStartRun = async (wfId: string) => {
    setBusyId(wfId);
    setFeedback(null);
    try {
      const res = await hacosApi.startWorkflowRun(wfId, { create_linked_task: createLinkedTask });
      setFeedback({
        type: 'success',
        text: `Workflow run ${res.run.run_code} launched (${res.run.status.replace(/_/g, ' ')}).`,
      });
      setSelectedRun(res.run);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to launch workflow run.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAdvanceRun = async (runId: string) => {
    setBusyId(runId);
    setFeedback(null);
    try {
      const res = await hacosApi.advanceWorkflowRun(runId, { output_summary: stepOutputNote.trim() || 'Step completed' });
      setFeedback({ type: 'success', text: `Run ${res.run.run_code} updated to ${res.run.status.replace(/_/g, ' ')}.` });
      setSelectedRun(res.run);
      setStepOutputNote('');
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Run blocked pending approval.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleFailRun = async (runId: string) => {
    if (!failReason.trim()) {
      setFeedback({ type: 'error', text: 'Enter a failure reason before marking a step failed.' });
      return;
    }
    setBusyId(runId);
    setFeedback(null);
    try {
      const res = await hacosApi.failWorkflowRun(runId, { error_message: failReason.trim() });
      setFeedback({ type: 'error', text: `Run ${res.run.run_code} marked failed.` });
      setSelectedRun(res.run);
      setFailReason('');
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to record step failure.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryRun = async (runId: string) => {
    setBusyId(runId);
    setFeedback(null);
    try {
      const res = await hacosApi.retryWorkflowRun(runId);
      setFeedback({ type: 'success', text: `Retrying step on ${res.run.run_code}.` });
      setSelectedRun(res.run);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Retry limit exceeded or unable to retry.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelRun = async (runId: string) => {
    setBusyId(runId);
    setFeedback(null);
    try {
      const res = await hacosApi.cancelWorkflowRun(runId, { reason: failReason.trim() || 'Cancelled by operator' });
      setFeedback({ type: 'success', text: `Run ${res.run.run_code} cancelled.` });
      setSelectedRun(res.run);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to cancel run.' });
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <HacosLoadingState label="Loading Department Workflows & Canonical Position Templates..." />;
  if (error || !data) return <HacosErrorState message={error || 'Workflows overview unavailable.'} onRetry={loadOverview} />;

  const summary = data.summary;
  const liveDepts = (data.departments && data.departments.length > 0)
    ? data.departments.map(d => d.dept_code)
    : Object.keys(data.department_template_counts || {}).sort();
  const filterDepts = ['ALL', ...Array.from(new Set([...liveDepts, ...Object.keys(data.department_template_counts || {})]))];

  const templates = (data.position_templates || []).filter(t =>
    deptFilter === 'ALL' ? true : t.department_code === deptFilter
  );

  const cards: HacosSummaryCardItem[] = [
    {
      id: 'templates',
      label: 'Canonical Role Templates',
      value: summary.position_templates_count,
      helper: `${summary.templates_instantiated_count ?? 0} instantiated · ${summary.departments_covered} depts`,
      icon: Users,
      tone: 'indigo',
    },
    {
      id: 'workflows',
      label: 'Active Workflows',
      value: summary.active_workflows,
      helper: `${summary.workflows_count} total · ${summary.paused_workflows ?? 0} paused`,
      icon: Workflow,
      tone: 'emerald',
    },
    {
      id: 'runs',
      label: 'Workflow Executions',
      value: summary.workflow_runs_count,
      helper: `${summary.completed_runs ?? 0} completed · ${summary.failed_runs ?? 0} failed`,
      icon: Play,
      tone: 'default',
    },
    {
      id: 'pending',
      label: 'Awaiting Approval',
      value: summary.awaiting_approval_runs,
      helper: 'Approval-gated workflow steps',
      icon: CheckCircle2,
      tone: summary.awaiting_approval_runs > 0 ? 'amber' : 'default',
    },
  ];

  return (
    <div className="space-y-5">
      <HacosSummaryCards items={cards} />

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-[11px] underline">Dismiss</button>
        </div>
      )}

      {canManageWorkflows && (
        <HacosDataPanel
          title={editingWorkflowId ? 'Edit Department Workflow' : 'Define Department Standard Workflow'}
          description="Create multi-step operational playbooks with role owners, SLAs, and approval gates."
          actions={
            editingWorkflowId ? (
              <button
                type="button"
                onClick={resetBuilder}
                className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300"
              >
                Cancel Edit
              </button>
            ) : undefined
          }
        >
          <form onSubmit={handleSaveWorkflow} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <input
                type="text"
                value={wfName}
                onChange={e => setWfName(e.target.value)}
                placeholder="Workflow name (e.g. Daily DVA Check)"
                required
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <select
                value={wfDept}
                onChange={e => setWfDept(e.target.value)}
                disabled={Boolean(editingWorkflowId)}
                aria-label="Workflow department"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                {liveDepts.map(d => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
              <select
                value={wfTrigger}
                onChange={e => setWfTrigger(e.target.value)}
                aria-label="Workflow trigger type"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                <option value="manual">Manual launch</option>
                <option value="ticket_event">Support ticket event</option>
                <option value="discrepancy_event">Reconciliation discrepancy</option>
                <option value="scheduled_review">Scheduled review</option>
                <option value="project_milestone">Project milestone</option>
              </select>
              <input
                type="number"
                min={1}
                max={720}
                value={wfSlaHours}
                onChange={e => setWfSlaHours(e.target.value)}
                placeholder="SLA hours"
                aria-label="Workflow SLA hours"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                type="text"
                value={wfObjective}
                onChange={e => setWfObjective(e.target.value)}
                placeholder="Workflow objective (optional)"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={wfDesc}
                onChange={e => setWfDesc(e.target.value)}
                placeholder="Operational description & scope"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Workflow Steps ({wfSteps.length})</p>
                <button
                  type="button"
                  onClick={addDraftStep}
                  className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 flex items-center gap-1 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Step
                </button>
              </div>
              {wfSteps.map((st, idx) => (
                <div key={idx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                  <span className="md:col-span-1 text-[11px] font-mono font-bold text-slate-500">#{idx + 1}</span>
                  <input
                    type="text"
                    value={st.step_title}
                    onChange={e => updateDraftStep(idx, { step_title: e.target.value })}
                    placeholder="Step title"
                    className="md:col-span-3 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                  />
                  <select
                    value={st.owner_template_code}
                    onChange={e => updateDraftStep(idx, { owner_template_code: e.target.value })}
                    aria-label={`Step ${idx + 1} owner template`}
                    className="md:col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-900 dark:text-white"
                  >
                    <option value="">Any role</option>
                    {data.position_templates.filter(t => t.department_code === wfDept).map(t => (
                      <option key={t.template_code} value={t.template_code}>{t.template_code}</option>
                    ))}
                  </select>
                  <select
                    value={st.actor_type}
                    onChange={e => {
                      const val = e.target.value as DraftStep['actor_type'];
                      updateDraftStep(idx, { actor_type: val, requires_approval: val === 'human_approval' ? true : st.requires_approval });
                    }}
                    aria-label={`Step ${idx + 1} actor type`}
                    className="md:col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-900 dark:text-white"
                  >
                    <option value="human">Human</option>
                    <option value="ai_employee">AI Employee</option>
                    <option value="human_approval">Approval Gate</option>
                  </select>
                  <label className="md:col-span-2 flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={st.requires_approval}
                      onChange={e => updateDraftStep(idx, { requires_approval: e.target.checked })}
                    />
                    <span>Gate T{st.approval_tier}</span>
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={st.sla_hours}
                    onChange={e => updateDraftStep(idx, { sla_hours: e.target.value })}
                    placeholder="SLA h"
                    className="md:col-span-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => removeDraftStep(idx)}
                    disabled={wfSteps.length <= 1}
                    aria-label="Remove step"
                    className="md:col-span-1 p-1.5 rounded-lg text-slate-400 hover:text-red-500 disabled:opacity-30 flex justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busyId === 'save_wf'}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{editingWorkflowId ? 'Save Changes' : 'Publish Workflow'}</span>
              </button>
            </div>
          </form>
        </HacosDataPanel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel
          title="Department Workflows"
          description="Launch, pause, version, or archive SOP workflows within your department scope."
          actions={
            <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
              <input
                type="checkbox"
                checked={showArchivedWorkflows}
                onChange={e => setShowArchivedWorkflows(e.target.checked)}
              />
              <span>Show archived</span>
            </label>
          }
        >
          {data.workflows.length === 0 ? (
            <HacosEmptyState title="No workflows yet" description="Create a department workflow above to orchestrate multi-step tasks." />
          ) : (
            <div className="space-y-3">
              {canExecuteWorkflows && (
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={createLinkedTask}
                    onChange={e => setCreateLinkedTask(e.target.checked)}
                  />
                  <span>Create linked Tasks &amp; Projects ticket when launching runs</span>
                </label>
              )}
              {data.workflows.map(wf => (
                <div key={wf.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{wf.name}</p>
                        <HacosStatusBadge
                          label={wf.status}
                          tone={wf.status === 'active' ? 'emerald' : wf.status === 'paused' ? 'amber' : 'slate'}
                        />
                        <span className="text-[10px] font-mono text-slate-500">v{wf.version ?? 1}</span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-500">
                        {wf.workflow_code} · {wf.department_code} · {(wf.steps || []).length} step(s) · {wf.runs_count ?? 0} run(s) · SLA {wf.sla_hours}h
                      </p>
                      {wf.objective && <p className="text-[11px] text-slate-600 dark:text-slate-400">{wf.objective}</p>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {canExecuteWorkflows && wf.status === 'active' && (
                      <button
                        type="button"
                        disabled={busyId === wf.id}
                        onClick={() => handleStartRun(wf.id)}
                        className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Play className="w-3 h-3" /> Launch
                      </button>
                    )}
                    {canManageWorkflows && wf.status !== 'archived' && (
                      <>
                        <button
                          type="button"
                          onClick={() => startEditingWorkflow(wf)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busyId === `wf_ver_${wf.id}`}
                          onClick={() => handleVersionWorkflow(wf)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1"
                        >
                          <GitBranch className="w-3 h-3" /> Version
                        </button>
                        <button
                          type="button"
                          disabled={busyId === `wf_st_${wf.id}`}
                          onClick={() => handleWorkflowStatus(wf, wf.status === 'active' ? 'paused' : 'active')}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1"
                        >
                          {wf.status === 'active' ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                          {wf.status === 'active' ? 'Pause' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === `wf_st_${wf.id}`}
                          onClick={() => handleWorkflowStatus(wf, 'archived')}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-red-600 dark:text-red-400 flex items-center gap-1"
                        >
                          <Archive className="w-3 h-3" /> Archive
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>

        <HacosDataPanel title="Workflow Executions & Step Ledger" description="Approval-gated steps remain blocked until authorized sign-off completes.">
          {data.runs.length === 0 ? (
            <HacosEmptyState title="No workflow runs yet" description="Launch any active department workflow to begin step tracking." />
          ) : (
            <div className="space-y-3">
              {data.runs.map(run => (
                <div key={run.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">{run.run_code}</span>
                      <HacosStatusBadge
                        label={run.status.replace(/_/g, ' ')}
                        tone={run.status === 'completed' ? 'emerald' : run.status === 'awaiting_approval' ? 'amber' : run.status === 'failed' || run.status === 'cancelled' ? 'red' : 'indigo'}
                      />
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                      {run.workflow_name ? `${run.workflow_name} · ` : ''}{run.department_code} · Step {run.current_step_order}{run.total_steps ? `/${run.total_steps}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === run.id}
                      onClick={() => openRunDetail(run.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" /> Inspect
                    </button>
                    {canExecuteWorkflows && run.status === 'running' && (
                      <button
                        type="button"
                        disabled={busyId === run.id}
                        onClick={() => handleAdvanceRun(run.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-semibold flex items-center gap-1"
                      >
                        <FastForward className="w-3.5 h-3.5" /> Advance
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      </div>

      {selectedRun && (
        <HacosDataPanel
          title={`Execution Ledger: ${selectedRun.run_code}`}
          description={`${selectedRun.workflow_name || 'Workflow'} · Dept ${selectedRun.department_code} · Status: ${selectedRun.status.replace(/_/g, ' ')}`}
          actions={
            <button
              type="button"
              onClick={() => setSelectedRun(null)}
              className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300"
            >
              Close
            </button>
          }
        >
          <div className="space-y-3">
            {selectedRun.approval && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-800 dark:text-amber-300">
                Linked approval gate ({selectedRun.approval.status}, Tier {selectedRun.approval.tier}): {selectedRun.approval.reason}
              </div>
            )}
            <div className="space-y-2">
              {(selectedRun.steps || []).map(st => (
                <div key={st.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      Step {st.step_order}: {st.step_title}
                    </span>
                    <HacosStatusBadge
                      label={st.status.replace(/_/g, ' ')}
                      tone={st.status === 'completed' ? 'emerald' : st.status === 'awaiting_approval' ? 'amber' : st.status === 'failed' || st.status === 'cancelled' ? 'red' : 'indigo'}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {st.actor_type}{st.owner_template_code ? ` · ${st.owner_template_code}` : ''} · Attempts: {st.attempt_count}/{st.retry_limit + 1}
                    {st.sla_hours ? ` · SLA ${st.sla_hours}h` : ''}
                  </p>
                  {st.output_summary && <p className="text-[11px] text-emerald-700 dark:text-emerald-300">Output: {st.output_summary}</p>}
                  {st.error_message && <p className="text-[11px] text-red-600 dark:text-red-400">Error: {st.error_message}</p>}
                </div>
              ))}
            </div>
            {canExecuteWorkflows && !['completed', 'cancelled'].includes(selectedRun.status) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="space-y-2">
                  <input
                    type="text"
                    value={stepOutputNote}
                    onChange={e => setStepOutputNote(e.target.value)}
                    placeholder="Completion note / output summary"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                  <div className="flex gap-2">
                    {['running', 'awaiting_approval'].includes(selectedRun.status) && (
                      <button
                        type="button"
                        disabled={busyId === selectedRun.id}
                        onClick={() => handleAdvanceRun(selectedRun.id)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1"
                      >
                        <FastForward className="w-3.5 h-3.5" /> Complete &amp; Advance
                      </button>
                    )}
                    {selectedRun.status === 'failed' && (
                      <button
                        type="button"
                        disabled={busyId === selectedRun.id}
                        onClick={() => handleRetryRun(selectedRun.id)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Retry Step
                      </button>
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  <input
                    type="text"
                    value={failReason}
                    onChange={e => setFailReason(e.target.value)}
                    placeholder="Failure or cancellation reason"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                  <div className="flex gap-2">
                    {['running', 'awaiting_approval'].includes(selectedRun.status) && (
                      <button
                        type="button"
                        disabled={busyId === selectedRun.id}
                        onClick={() => handleFailRun(selectedRun.id)}
                        className="px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400 text-xs font-semibold flex items-center gap-1"
                      >
                        <AlertTriangle className="w-3.5 h-3.5" /> Mark Failed
                      </button>
                    )}
                    {canManageWorkflows && (
                      <button
                        type="button"
                        disabled={busyId === selectedRun.id}
                        onClick={() => handleCancelRun(selectedRun.id)}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Cancel Run
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </HacosDataPanel>
      )}

      <HacosDataPanel
        title={`Canonical Corporate Position Templates (${summary.position_templates_count} active / ${summary.departments_covered} departments)`}
        description="Standardized human and non-login AI role blueprints with duplicate prevention and automatic reporting-line linking."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400">
              <input
                type="checkbox"
                checked={showInactiveTemplates}
                onChange={e => setShowInactiveTemplates(e.target.checked)}
              />
              <span>Inactive</span>
            </label>
            <div className="flex flex-wrap gap-1">
              {filterDepts.map(d => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDeptFilter(d)}
                  className={`px-2 py-1 rounded-lg text-[10px] font-semibold transition whitespace-nowrap ${
                    deptFilter === d
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {templates.map(tpl => {
            const isActive = Number(tpl.is_active ?? 1) === 1;
            const instanceCount = tpl.active_instances_count ?? 0;
            return (
              <div
                key={tpl.template_code}
                className={`p-3.5 rounded-xl border space-y-2 flex flex-col justify-between ${
                  isActive
                    ? 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                    : 'bg-slate-100/70 dark:bg-slate-900/40 border-dashed border-slate-300 dark:border-slate-700 opacity-75'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                      <Building2 className="w-3.5 h-3.5" />
                      {tpl.template_code}
                    </span>
                    <div className="flex items-center gap-1">
                      {!isActive && <HacosStatusBadge label="Inactive" tone="slate" />}
                      <HacosStatusBadge
                        label={tpl.actor_class === 'ai_employee' ? 'AI Role' : 'Human Role'}
                        tone={tpl.actor_class === 'ai_employee' ? 'indigo' : 'emerald'}
                      />
                    </div>
                  </div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{tpl.title}</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                    {tpl.department_code} · L{tpl.hierarchy_level}
                    {tpl.reports_to_template_code ? ` · Reports to ${tpl.reports_to_template_code}` : ' · Top level'}
                  </p>
                  {instanceCount > 0 && (
                    <p className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                      Instantiated ({instanceCount} active){tpl.parent_position_id ? ' · Parent linked' : ''}
                    </p>
                  )}
                  {(tpl.responsibilities || []).length > 0 && (
                    <p className="text-[10px] text-slate-500 line-clamp-2">
                      {(tpl.responsibilities || []).slice(0, 2).join(' · ')}
                    </p>
                  )}
                </div>
                {canManageOrg && (
                  <div className="flex gap-1.5 pt-2">
                    <button
                      type="button"
                      disabled={busyId === tpl.template_code || !isActive || instanceCount > 0}
                      onClick={() => handleInstantiate(tpl.template_code)}
                      title={instanceCount > 0 ? 'Active position already instantiated' : undefined}
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 disabled:opacity-50 text-xs font-semibold text-slate-800 dark:text-slate-200 transition whitespace-nowrap"
                    >
                      {instanceCount > 0 ? 'Active Seat Exists' : 'Instantiate Position'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === `tpl_${tpl.template_code}`}
                      onClick={() => handleToggleTemplate(tpl.template_code, !isActive)}
                      title={isActive ? 'Deactivate template' : 'Reactivate template'}
                      aria-label={isActive ? 'Deactivate template' : 'Reactivate template'}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-amber-500"
                    >
                      <Power className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </HacosDataPanel>
    </div>
  );
}
