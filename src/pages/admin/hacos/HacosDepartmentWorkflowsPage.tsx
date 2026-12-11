/**
 * @file src/pages/admin/hacos/HacosDepartmentWorkflowsPage.tsx
 * Phase K — Department Workflows & 40 Canonical Position Templates across 12 Departments.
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
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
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

const DEPARTMENTS = ['ALL', 'EXEC', 'FIN', 'OPS', 'CS', 'TECH', 'DEV', 'MKT', 'SALES', 'HR', 'COMP', 'ACAD', 'API'];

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
  const [busyId, setBusyId] = useState<string | null>(null);

  const [wfName, setWfName] = useState('');
  const [wfDept, setWfDept] = useState(actor.scoped_departments[0] || 'OPS');
  const [wfDesc, setWfDesc] = useState('');
  const [wfStepTitle, setWfStepTitle] = useState('Human Review & Approval Gate');
  const [wfRequiresApproval, setWfRequiresApproval] = useState(true);

  const canManageOrg = Boolean(capabilities.can_manage_org ?? hasHacosPermission(actor, 'hacos.org.manage'));
  const canManageWorkflows = Boolean(capabilities.can_manage_workflows ?? hasHacosPermission(actor, 'hacos.workflows.manage'));
  const canExecuteWorkflows = Boolean(capabilities.can_execute_workflows ?? hasHacosPermission(actor, 'hacos.workflows.execute'));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getWorkflowsOverview();
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load Department Workflows & Role Templates.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleInstantiate = async (templateCode: string) => {
    setBusyId(templateCode);
    setFeedback(null);
    try {
      const res = await hacosApi.instantiatePositionTemplate(templateCode);
      setFeedback({ type: 'success', text: `Instantiated position ${res.position_code} in ${res.department_code}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to instantiate position template.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim()) return;
    setBusyId('create_wf');
    setFeedback(null);
    try {
      const res = await hacosApi.createDepartmentWorkflow({
        department_code: wfDept,
        name: wfName.trim(),
        description: wfDesc.trim(),
        trigger_type: 'manual',
        steps: [
          {
            step_title: wfStepTitle.trim() || 'Initial Gate',
            actor_type: wfRequiresApproval ? 'human_approval' : 'human',
            requires_approval: wfRequiresApproval,
            approval_tier: wfRequiresApproval ? 3 : 1,
          },
          {
            step_title: 'Department Verification Sign-off',
            actor_type: 'human',
            requires_approval: false,
            approval_tier: 1,
          },
        ],
      });
      setWfName('');
      setWfDesc('');
      setFeedback({ type: 'success', text: `Workflow ${res.workflow.workflow_code} published.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to create workflow.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleStartRun = async (wfId: string) => {
    setBusyId(wfId);
    setFeedback(null);
    try {
      const res = await hacosApi.startWorkflowRun(wfId);
      setFeedback({
        type: 'success',
        text: `Workflow run ${res.run.run_code} launched (${res.run.status}).`,
      });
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
      const res = await hacosApi.advanceWorkflowRun(runId);
      setFeedback({ type: 'success', text: `Run ${res.run.run_code} updated to ${res.run.status}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Run blocked pending approval.' });
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <HacosLoadingState label="Loading Department Workflows & 40 Canonical Position Templates..." />;
  if (error || !data) return <HacosErrorState message={error || 'Workflows overview unavailable.'} onRetry={loadOverview} />;

  const summary = data.summary;
  const templates = (data.position_templates || []).filter(t =>
    deptFilter === 'ALL' ? true : t.department_code === deptFilter
  );

  const cards: HacosSummaryCardItem[] = [
    { id: 'templates', label: 'Canonical Role Templates', value: summary.position_templates_count, helper: `Across ${summary.departments_covered} departments`, icon: Users, tone: 'indigo' },
    { id: 'workflows', label: 'Department Workflows', value: summary.active_workflows, helper: `${summary.workflows_count} total defined`, icon: Workflow, tone: 'emerald' },
    { id: 'runs', label: 'Workflow Executions', value: summary.workflow_runs_count, helper: 'Audited step execution trail', icon: Play, tone: 'default' },
    { id: 'pending', label: 'Awaiting Approval', value: summary.awaiting_approval_runs, helper: 'Governance gated workflow steps', icon: CheckCircle2, tone: summary.awaiting_approval_runs > 0 ? 'amber' : 'default' },
  ];

  return (
    <div className="space-y-5">
      <HacosSummaryCards items={cards} />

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

      {canManageWorkflows && (
        <HacosDataPanel
          title="Define Department Standard Workflow"
          description="Create repeatable operational playbooks with optional SHA-256 governance approval gates."
        >
          <form onSubmit={handleCreateWorkflow} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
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
              aria-label="Workflow department"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              {DEPARTMENTS.filter(d => d !== 'ALL').map(d => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <input
              type="text"
              value={wfStepTitle}
              onChange={e => setWfStepTitle(e.target.value)}
              placeholder="Step 1 gate title"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={wfRequiresApproval}
                  onChange={e => setWfRequiresApproval(e.target.checked)}
                />
                <span>Approval Gate</span>
              </label>
              <button
                type="submit"
                disabled={busyId === 'create_wf'}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create</span>
              </button>
            </div>
          </form>
        </HacosDataPanel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel title="Department Workflows" description="Launch active SOP workflows strictly within your department scope.">
          {data.workflows.length === 0 ? (
            <HacosEmptyState title="No custom workflows yet" description="Create a department workflow above to orchestrate multi-step tasks." />
          ) : (
            <div className="space-y-3">
              {data.workflows.map(wf => (
                <div key={wf.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{wf.name}</p>
                      <p className="text-[11px] font-mono text-slate-500">{wf.workflow_code} · {wf.department_code} · {(wf.steps || []).length} step(s)</p>
                    </div>
                    {canExecuteWorkflows && (
                      <button
                        type="button"
                        disabled={busyId === wf.id}
                        onClick={() => handleStartRun(wf.id)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Launch Run</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>

        <HacosDataPanel title="Active & Recent Workflow Runs" description="Approval-gated steps remain blocked until human/CEO sign-off completes.">
          {data.runs.length === 0 ? (
            <HacosEmptyState title="No workflow runs yet" description="Launch any active department workflow to begin step tracking." />
          ) : (
            <div className="space-y-3">
              {data.runs.map(run => (
                <div key={run.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">{run.run_code}</span>
                      <HacosStatusBadge
                        label={run.status.replace(/_/g, ' ')}
                        tone={run.status === 'completed' ? 'emerald' : run.status === 'awaiting_approval' ? 'amber' : 'indigo'}
                      />
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                      Dept {run.department_code} · Step {run.current_step_order}
                    </p>
                  </div>
                  {canExecuteWorkflows && !['completed', 'cancelled', 'failed'].includes(run.status) && (
                    <button
                      type="button"
                      disabled={busyId === run.id}
                      onClick={() => handleAdvanceRun(run.id)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <FastForward className="w-3.5 h-3.5" />
                      <span>Advance</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      </div>

      <HacosDataPanel
        title="40 Canonical Corporate Position Templates (12 Departments)"
        description="Standardized human and non-login AI role blueprints ready to instantiate into active department seats."
        actions={
          <div className="flex flex-wrap gap-1">
            {DEPARTMENTS.map(d => (
              <button
                key={d}
                type="button"
                onClick={() => setDeptFilter(d)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                  deptFilter === d
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {templates.map(tpl => (
            <div key={tpl.template_code} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 flex flex-col justify-between">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                    <Building2 className="w-3.5 h-3.5" />
                    {tpl.template_code}
                  </span>
                  <HacosStatusBadge
                    label={tpl.actor_class === 'ai_employee' ? 'AI Role' : 'Human Role'}
                    tone={tpl.actor_class === 'ai_employee' ? 'indigo' : 'emerald'}
                  />
                </div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">{tpl.title}</p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                  {tpl.department_code} · Level {tpl.hierarchy_level} {tpl.reports_to_template_code ? `· Reports to ${tpl.reports_to_template_code}` : ''}
                </p>
              </div>
              {canManageOrg && (
                <button
                  type="button"
                  disabled={busyId === tpl.template_code}
                  onClick={() => handleInstantiate(tpl.template_code)}
                  className="mt-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-semibold text-slate-800 dark:text-slate-200 transition whitespace-nowrap"
                >
                  Instantiate Position
                </button>
              )}
            </div>
          ))}
        </div>
      </HacosDataPanel>
    </div>
  );
}
