/**
 * @file src/pages/admin/hacos/HacosTasksProjectsPage.tsx
 * Phase J — Enterprise Central Task & Project Execution Engine UI.
 */

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  FolderKanban,
  GitBranch,
  Plus,
  Bot,
  CheckCircle2,
  UserCheck,
  RefreshCw,
  MessageSquare,
  RotateCcw,
  XCircle,
  AlertTriangle,
  Ban,
  Paperclip,
  Eye,
  PlayCircle,
  Search,
  Trash2,
  Layers,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosProjectTask,
  HacosTasksProjectsOverviewResponse,
} from '../../../types/hacos';
import { HacosSummaryCards, HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';
import { ProjectDetailModal, TaskDetailDrawer, taskStatusTone } from './HacosTaskProjectModals';

interface HacosTasksProjectsPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

const FALLBACK_DEPTS = [
  { dept_code: 'EXEC', name: 'Executive & CEO Office', status: 'active' },
  { dept_code: 'FIN', name: 'Finance & Treasury', status: 'active' },
  { dept_code: 'OPS', name: 'Operations', status: 'active' },
  { dept_code: 'CS', name: 'Customer Support', status: 'active' },
  { dept_code: 'TECH', name: 'Technology & Infra', status: 'active' },
  { dept_code: 'DEV', name: 'Software Engineering', status: 'active' },
  { dept_code: 'MKT', name: 'Marketing', status: 'active' },
  { dept_code: 'SALES', name: 'Sales & Partnerships', status: 'active' },
  { dept_code: 'HR', name: 'People & HR', status: 'active' },
  { dept_code: 'COMP', name: 'Compliance & Legal', status: 'active' },
  { dept_code: 'ACAD', name: 'Academy', status: 'active' },
  { dept_code: 'API', name: 'API Platform', status: 'active' },
  { dept_code: 'DES', name: 'Design & Media', status: 'active' },
];

export function HacosTasksProjectsPage({
  actor,
  capabilities,
  refreshSignal,
}: HacosTasksProjectsPageProps) {
  const [data, setData] = useState<HacosTasksProjectsOverviewResponse | null>(null);
  const [aiEmployees, setAiEmployees] = useState<Array<{ id: string; display_name: string; department_code: string; status: string }>>([]);
  const [consoleUsers, setConsoleUsers] = useState<Array<{ id: string; full_name: string; role: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Navigation & Filters
  const [activeTab, setActiveTab] = useState<'tasks' | 'projects' | 'workload'>('tasks');
  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [includeArchived, setIncludeArchived] = useState(false);

  // Create forms
  const [showCreateProject, setShowCreateProject] = useState(false);
  const [projTitle, setProjTitle] = useState('');
  const [projDept, setProjDept] = useState(actor.scoped_departments[0] || 'EXEC');
  const [projPriority, setProjPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [projOwner, setProjOwner] = useState(actor.user_id || '');
  const [projTargetDate, setProjTargetDate] = useState('');
  const [projBudget, setProjBudget] = useState('0');
  const [projResources, setProjResources] = useState('');
  const [projScope, setProjScope] = useState('');
  const [projObjective, setProjObjective] = useState('');

  const [showCreateTask, setShowCreateTask] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskProjectId, setTaskProjectId] = useState('');
  const [taskMilestoneId, setTaskMilestoneId] = useState('');
  const [taskDept, setTaskDept] = useState(actor.scoped_departments[0] || 'EXEC');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [taskDueAt, setTaskDueAt] = useState('');
  const [taskAssigneeValue, setTaskAssigneeValue] = useState(''); // "human:id" | "ai:id" | ""
  const [taskRequiresApproval, setTaskRequiresApproval] = useState(false);
  const [taskDesc, setTaskDesc] = useState('');
  const [taskCriteria, setTaskCriteria] = useState('');

  // Dependency form (in workload tab)
  const [depTaskId, setDepTaskId] = useState('');
  const [depUpstreamId, setDepUpstreamId] = useState('');
  const [projDepDownId, setProjDepDownId] = useState('');
  const [projDepUpId, setProjDepUpId] = useState('');

  // Inline review & drawers
  const [reviewNotesByTask, setReviewNotesByTask] = useState<Record<string, string>>({});
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const canManageProjects = Boolean(capabilities.can_manage_projects ?? hasHacosPermission(actor, 'hacos.projects.manage'));
  const canAssignTasks = Boolean(capabilities.can_assign_tasks ?? hasHacosPermission(actor, 'hacos.tasks.assign'));
  const canVerifyTasks = Boolean(capabilities.can_verify_tasks ?? hasHacosPermission(actor, 'hacos.tasks.verify'));
  const canExecuteAi = Boolean(capabilities.can_execute_tools ?? hasHacosPermission(actor, 'hacos.tools.execute'));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, org, aiRes] = await Promise.all([
        hacosApi.getProjectsOverview({
          q: searchQuery.trim() || undefined,
          department_code: deptFilter !== 'all' ? deptFilter : undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          priority: priorityFilter !== 'all' ? priorityFilter : undefined,
          project_id: projectFilter !== 'all' ? projectFilter : undefined,
          include_archived: includeArchived,
        }),
        hacosApi.getOrganization().catch(() => null),
        hacosApi.getAiEmployees({ status: 'active' }).catch(() => null),
      ]);
      setData(ov);
      if (org?.eligible_console_users) setConsoleUsers(org.eligible_console_users);
      if (aiRes?.ai_employees) setAiEmployees(aiRes.ai_employees);
    } catch (err: any) {
      setError(err?.message || 'Failed to load Projects & Tasks Engine.');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, deptFilter, statusFilter, priorityFilter, projectFilter, includeArchived]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const departments = useMemo(() => {
    if (data?.departments && data.departments.length > 0) return data.departments;
    return FALLBACK_DEPTS;
  }, [data?.departments]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projTitle.trim()) return;
    setBusyId('create_project');
    setFeedback(null);
    try {
      const res = await hacosApi.createProject({
        title: projTitle.trim(),
        department_code: projDept,
        priority: projPriority,
        owner_user_id: projOwner || undefined,
        target_date: projTargetDate || undefined,
        budget_usd: Number(projBudget) || 0,
        resource_allocation: projResources.trim() || undefined,
        scope: projScope.trim() || undefined,
        objective: projObjective.trim(),
      });
      setProjTitle('');
      setProjObjective('');
      setProjScope('');
      setProjResources('');
      setProjTargetDate('');
      setProjBudget('0');
      setShowCreateProject(false);
      setFeedback({ type: 'success', text: `Project ${res.project.project_code} created.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to create project.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    setBusyId('create_task');
    setFeedback(null);
    try {
      let assignee_type: 'human' | 'ai_employee' | 'unassigned' = 'unassigned';
      let assignee_user_id: string | null = null;
      let assignee_ai_employee_id: string | null = null;
      if (taskAssigneeValue.startsWith('human:')) {
        assignee_type = 'human';
        assignee_user_id = taskAssigneeValue.slice(6);
      } else if (taskAssigneeValue.startsWith('ai:')) {
        assignee_type = 'ai_employee';
        assignee_ai_employee_id = taskAssigneeValue.slice(3);
      }

      const res = await hacosApi.createProjectTask({
        project_id: taskProjectId || null,
        milestone_id: taskMilestoneId || null,
        title: taskTitle.trim(),
        department_code: taskDept,
        priority: taskPriority,
        due_at: taskDueAt || undefined,
        assignee_type,
        assignee_user_id,
        assignee_ai_employee_id,
        requires_approval: taskRequiresApproval,
        description: taskDesc.trim(),
        acceptance_criteria: taskCriteria.trim() || undefined,
      });
      setTaskTitle('');
      setTaskDesc('');
      setTaskCriteria('');
      setTaskDueAt('');
      setTaskAssigneeValue('');
      setTaskRequiresApproval(false);
      setShowCreateTask(false);
      setFeedback({ type: 'success', text: `Task ${res.task.task_code} queued.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to create project task.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAssignTask = async (task: HacosProjectTask, assigneeType: 'human' | 'ai_employee', assigneeId: string) => {
    if (!assigneeId) return;
    setBusyId(task.id);
    setFeedback(null);
    try {
      await hacosApi.assignProjectTask(task.id, {
        assignee_type: assigneeType,
        assignee_user_id: assigneeType === 'human' ? assigneeId : null,
        assignee_ai_employee_id: assigneeType === 'ai_employee' ? assigneeId : null,
      });
      setFeedback({ type: 'success', text: `Task ${task.task_code} assigned.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Task assignment failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleTransition = async (task: HacosProjectTask, nextStatus: HacosProjectTask['status']) => {
    const notes = (reviewNotesByTask[task.id] || '').trim();
    if ((nextStatus === 'rejected' || nextStatus === 'revision_requested') && !notes) {
      setFeedback({ type: 'error', text: `Reviewer note is required before selecting ${nextStatus.replace(/_/g, ' ')}.` });
      return;
    }
    setBusyId(task.id);
    setFeedback(null);
    try {
      await hacosApi.transitionProjectTaskStatus(task.id, {
        status: nextStatus,
        ...(notes ? { verification_notes: notes } : {}),
        ...(nextStatus === 'rejected' ? { rejection_reason: notes } : {}),
      });
      setReviewNotesByTask(prev => {
        const next = { ...prev };
        delete next[task.id];
        return next;
      });
      setFeedback({ type: 'success', text: `Task ${task.task_code} transitioned to ${nextStatus.replace(/_/g, ' ')}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Transition blocked.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleExecuteAi = async (task: HacosProjectTask) => {
    setBusyId(task.id);
    setFeedback(null);
    try {
      const res = await hacosApi.executeProjectTaskAiRun(task.id, {
        ai_employee_id: task.assignee_ai_employee_id || undefined,
        idempotency_key: `ui-${task.id}-${Date.now()}`,
      });
      const costStr = res.actual_cost_usd != null ? `$${Number(res.actual_cost_usd).toFixed(4)}` : `$${Number(res.estimated_cost_usd ?? 0).toFixed(4)}`;
      setFeedback({ type: 'success', text: `AI run completed on ${task.task_code} (${res.model_name || 'gateway'} · ${res.tokens_used ?? 0} tokens · ${costStr}). Pending human verification.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'AI execution failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleRunOrchestrator = async () => {
    setBusyId('orchestrate');
    setFeedback(null);
    try {
      const res = await hacosApi.orchestrateProjectTasks({
        department_code: deptFilter !== 'all' ? deptFilter : undefined,
      });
      setFeedback({
        type: 'success',
        text: `Orchestration cycle complete: ${res.unblocked_tasks.length} unblocked · ${res.ready_for_dispatch.length} ready for dispatch · ${res.halted_by_guardrails.length} held by guardrails.`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Orchestration blocked or failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAddTaskDep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depTaskId || !depUpstreamId) return;
    setBusyId('add_dep');
    setFeedback(null);
    try {
      await hacosApi.addTaskDependency(depTaskId, { depends_on_task_id: depUpstreamId });
      setDepTaskId('');
      setDepUpstreamId('');
      setFeedback({ type: 'success', text: 'Task DAG dependency registered.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Dependency rejected.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAddProjDep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projDepDownId || !projDepUpId) return;
    setBusyId('add_pdep');
    setFeedback(null);
    try {
      await hacosApi.addProjectDependency(projDepDownId, { depends_on_project_id: projDepUpId });
      setProjDepDownId('');
      setProjDepUpId('');
      setFeedback({ type: 'success', text: 'Project dependency registered.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Project dependency rejected.' });
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) return <HacosLoadingState label="Loading Central Task & Project Engine..." />;
  if (error || !data) return <HacosErrorState message={error || 'Unable to load projects overview.'} onRetry={loadOverview} />;

  const summary = data.summary;
  const cards: HacosSummaryCardItem[] = [
    { id: 'projects', label: 'Active Projects', value: `${summary.active_projects} / ${summary.total_projects}`, helper: `${summary.completed_projects} completed`, icon: FolderKanban, tone: 'indigo' },
    { id: 'in_progress', label: 'In Progress', value: summary.in_progress_tasks, helper: `${summary.queued_tasks} queued · ${summary.assigned_tasks} assigned`, icon: GitBranch, tone: 'default' },
    { id: 'pending_verify', label: 'Pending Verify', value: summary.pending_verify_tasks, helper: `${summary.revision_requested_tasks} revision requested`, icon: UserCheck, tone: summary.pending_verify_tasks > 0 ? 'amber' : 'default' },
    { id: 'verified', label: 'Verified', value: summary.verified_tasks, helper: `of ${summary.total_tasks} total tasks`, icon: CheckCircle2, tone: 'emerald' },
    { id: 'blocked', label: 'Blocked Tasks', value: summary.blocked_tasks, helper: 'DAG or project gated', icon: Ban, tone: summary.blocked_tasks > 0 ? 'amber' : 'default' },
    { id: 'overdue', label: 'Overdue Tasks', value: summary.overdue_tasks, helper: 'Past target due date', icon: AlertTriangle, tone: summary.overdue_tasks > 0 ? 'amber' : 'default' },
    { id: 'rejected', label: 'Rejected', value: summary.rejected_tasks, helper: 'Returned with reason', icon: XCircle, tone: summary.rejected_tasks > 0 ? 'amber' : 'default' },
    { id: 'ai_runs', label: 'AI Runs & Spend', value: summary.execution_runs_count, helper: `${summary.total_ai_tokens.toLocaleString()} tok · $${Number(summary.total_ai_cost_usd ?? 0).toFixed(4)}`, icon: Bot, tone: 'indigo' },
  ];

  const availableTaskMilestones = (data.milestones || []).filter(m => m.project_id === taskProjectId);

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
          <button type="button" onClick={() => setFeedback(null)} className="text-current opacity-70 hover:opacity-100">Dismiss</button>
        </div>
      )}

      {/* Workspace Tabs & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-1 overflow-x-auto">
          {[
            { id: 'tasks', label: `Task Board (${data.tasks.length})` },
            { id: 'projects', label: `Corporate Projects (${data.projects.length})` },
            { id: 'workload', label: `Workload & Dependencies` },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageProjects && (
            <>
              <button
                type="button"
                onClick={() => { setShowCreateProject(v => !v); setShowCreateTask(false); }}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
              >
                <FolderKanban className="w-3.5 h-3.5" /> New Project
              </button>
              <button
                type="button"
                onClick={() => { setShowCreateTask(v => !v); setShowCreateProject(false); }}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" /> New Task
              </button>
              <button
                type="button"
                disabled={busyId === 'orchestrate'}
                onClick={handleRunOrchestrator}
                className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                <PlayCircle className="w-3.5 h-3.5" /> Run Orchestrator
              </button>
            </>
          )}
          <button
            type="button"
            onClick={loadOverview}
            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Expandable Create Project Form */}
      {showCreateProject && canManageProjects && (
        <HacosDataPanel title="Create Corporate Project" description="Initiate a department-scoped governance project with budget, owner, and target date.">
          <form onSubmit={handleCreateProject} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input type="text" value={projTitle} onChange={e => setProjTitle(e.target.value)} placeholder="Project title *" required className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
              <select value={projDept} onChange={e => setProjDept(e.target.value)} aria-label="Project department" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                {departments.map(d => <option key={d.dept_code} value={d.dept_code}>{d.dept_code} · {d.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <select value={projOwner} onChange={e => setProjOwner(e.target.value)} aria-label="Project owner" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                <option value="">Default Owner (Me)</option>
                {consoleUsers.map(u => <option key={u.id} value={u.id}>{u.full_name} ({u.role})</option>)}
              </select>
              <select value={projPriority} onChange={e => setProjPriority(e.target.value as any)} aria-label="Project priority" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                <option value="low">Low Priority</option>
                <option value="medium">Medium Priority</option>
                <option value="high">High Priority</option>
                <option value="critical">Critical Priority</option>
              </select>
              <input type="date" value={projTargetDate} onChange={e => setProjTargetDate(e.target.value)} aria-label="Target completion date" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
              <input type="number" min="0" step="0.01" value={projBudget} onChange={e => setProjBudget(e.target.value)} placeholder="Budget USD" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input type="text" value={projScope} onChange={e => setProjScope(e.target.value)} placeholder="Scope & boundaries" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
              <input type="text" value={projResources} onChange={e => setProjResources(e.target.value)} placeholder="Resource allocation (staff / AI employees)" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
            </div>
            <textarea rows={2} value={projObjective} onChange={e => setProjObjective(e.target.value)} placeholder="Objective & measurable executive outcome" className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
            <div className="flex items-center gap-2">
              <button type="submit" disabled={busyId === 'create_project'} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60">
                <Plus className="w-3.5 h-3.5" /> Create Project
              </button>
              <button type="button" onClick={() => setShowCreateProject(false)} className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white">Cancel</button>
            </div>
          </form>
        </HacosDataPanel>
      )}

      {/* Expandable Create Task Form */}
      {showCreateTask && canManageProjects && (
        <HacosDataPanel title="Create Corporate Task" description="Queue a standalone or project-linked task with explicit acceptance criteria and verification gates.">
          <form onSubmit={handleCreateTask} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input type="text" value={taskTitle} onChange={e => setTaskTitle(e.target.value)} placeholder="Task title *" required className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
              <select value={taskDept} onChange={e => setTaskDept(e.target.value)} aria-label="Task department" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                {departments.map(d => <option key={d.dept_code} value={d.dept_code}>{d.dept_code} · {d.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <select value={taskProjectId} onChange={e => { setTaskProjectId(e.target.value); setTaskMilestoneId(''); }} aria-label="Parent project" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                <option value="">Standalone task</option>
                {data.projects.map(p => <option key={p.id} value={p.id}>{p.project_code} · {p.title}</option>)}
              </select>
              <select value={taskMilestoneId} disabled={!taskProjectId} onChange={e => setTaskMilestoneId(e.target.value)} aria-label="Milestone" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white disabled:opacity-50">
                <option value="">No milestone</option>
                {availableTaskMilestones.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
              <select value={taskPriority} onChange={e => setTaskPriority(e.target.value as any)} aria-label="Task priority" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                <option value="low">Low Priority</option>
                <option value="medium">Medium Priority</option>
                <option value="high">High Priority</option>
                <option value="critical">Critical Priority</option>
              </select>
              <input type="date" value={taskDueAt} onChange={e => setTaskDueAt(e.target.value)} aria-label="Task due date" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select value={taskAssigneeValue} onChange={e => setTaskAssigneeValue(e.target.value)} aria-label="Initial assignee" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                <option value="">Leave unassigned (queued)</option>
                <optgroup label="Human Console Staff">
                  {consoleUsers.map(u => <option key={u.id} value={`human:${u.id}`}>{u.full_name} ({u.role})</option>)}
                </optgroup>
                <optgroup label="Active AI Employees">
                  {aiEmployees.map(ai => <option key={ai.id} value={`ai:${ai.id}`}>{ai.display_name} ({ai.department_code})</option>)}
                </optgroup>
              </select>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 px-2">
                <input type="checkbox" checked={taskRequiresApproval} onChange={e => setTaskRequiresApproval(e.target.checked)} />
                <span>Require governance approval before AI execution</span>
              </label>
            </div>
            <input type="text" value={taskDesc} onChange={e => setTaskDesc(e.target.value)} placeholder="Instructions & deliverable overview" className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
            <input type="text" value={taskCriteria} onChange={e => setTaskCriteria(e.target.value)} placeholder="Acceptance criteria required before human verification" className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
            <div className="flex items-center gap-2">
              <button type="submit" disabled={busyId === 'create_task'} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60">
                <Plus className="w-3.5 h-3.5" /> Create Task
              </button>
              <button type="button" onClick={() => setShowCreateTask(false)} className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white">Cancel</button>
            </div>
          </form>
        </HacosDataPanel>
      )}

      {/* TAB 1: TASK BOARD */}
      {activeTab === 'tasks' && (
        <HacosDataPanel
          title="Task Board & Deliverable Verification Queue"
          description="Upstream DAG gating blocks dependent tasks until prerequisites verify. AI employees cannot self-verify deliverables."
        >
          {/* Server-Side Filter Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 mb-4">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search code, title, description..."
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <select value={deptFilter} onChange={e => setDeptFilter(e.target.value)} aria-label="Filter by department" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
              <option value="all">All Departments</option>
              {departments.map(d => <option key={d.dept_code} value={d.dept_code}>{d.dept_code}</option>)}
            </select>
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} aria-label="Filter by status" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
              <option value="all">All Statuses</option>
              <option value="queued">Queued</option>
              <option value="assigned">Assigned</option>
              <option value="blocked">Blocked</option>
              <option value="in_progress">In Progress</option>
              <option value="awaiting_approval">Awaiting Approval</option>
              <option value="completed_pending_verify">Pending Verify</option>
              <option value="revision_requested">Revision Requested</option>
              <option value="verified">Verified</option>
              <option value="rejected">Rejected</option>
              <option value="failed">Failed</option>
              <option value="archived">Archived</option>
            </select>
            <select value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)} aria-label="Filter by priority" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
              <option value="all">All Priorities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <select value={projectFilter} onChange={e => setProjectFilter(e.target.value)} aria-label="Filter by project" className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
              <option value="all">All Projects</option>
              {data.projects.map(p => <option key={p.id} value={p.id}>{p.project_code}</option>)}
            </select>
          </div>
          <label className="inline-flex items-center gap-2 text-[11px] text-slate-500 mb-3">
            <input type="checkbox" checked={includeArchived} onChange={e => setIncludeArchived(e.target.checked)} />
            <span>Include archived projects & tasks</span>
          </label>

          {data.tasks.length === 0 ? (
            <HacosEmptyState title="No tasks matching filters" description="Create a corporate task or clear your active filters to view queued work." />
          ) : (
            <div className="space-y-3">
              {data.tasks.map(task => {
                const taskDeps = (data.dependencies || []).filter(d => d.task_id === task.id);
                const latestRun = (data.execution_runs || []).find(r => r.task_id === task.id);
                return (
                  <div
                    key={task.id}
                    className={`p-4 rounded-xl border space-y-2.5 ${
                      task.is_overdue
                        ? 'bg-red-50/40 dark:bg-red-500/5 border-red-200 dark:border-red-500/30'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">{task.task_code}</span>
                          <span className="text-xs font-bold text-slate-900 dark:text-white">{task.title}</span>
                          {task.is_overdue && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300 text-[10px] font-bold">
                              <AlertTriangle className="w-3 h-3" /> OVERDUE
                            </span>
                          )}
                          {(task.revision_count ?? 0) > 0 && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300">
                              Rev #{task.revision_count}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          <span>{task.department_code} · {task.priority}</span>
                          {task.project_code && <span className="font-mono text-indigo-600 dark:text-indigo-400">{task.project_code}</span>}
                          {task.milestone_title && <span>Milestone: {task.milestone_title}</span>}
                          <span>
                            Assignee: {task.assignee_type === 'human' ? task.assignee_name || 'Human' : task.assignee_type === 'ai_employee' ? `AI: ${task.assignee_ai_name || 'Agent'}` : 'Unassigned'}
                          </span>
                          {task.due_at && <span>Due: {task.due_at.slice(0, 10)}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <HacosStatusBadge label={task.status.replace(/_/g, ' ')} tone={taskStatusTone(task.status)} />
                        <button
                          type="button"
                          onClick={() => setSelectedTaskId(task.id)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                        >
                          <Eye className="w-3 h-3" /> Details
                        </button>
                      </div>
                    </div>

                    {task.description && <p className="text-xs text-slate-600 dark:text-slate-400">{task.description}</p>}
                    {task.deliverable_summary && (
                      <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 px-3 py-2 rounded-lg">
                        {task.deliverable_summary}
                      </p>
                    )}
                    {task.rejection_reason && (
                      <p className="text-[11px] text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/10 px-3 py-1.5 rounded-lg">
                        Rejection reason: {task.rejection_reason}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 font-mono">
                      <span className="inline-flex items-center gap-1"><MessageSquare className="w-3 h-3" /> {task.comments_count ?? 0}</span>
                      <span className="inline-flex items-center gap-1"><Paperclip className="w-3 h-3" /> {task.attachments_count ?? 0}</span>
                      {taskDeps.length > 0 && <span>Upstream: {taskDeps.length} dep(s)</span>}
                      {latestRun && (
                        <span>
                          AI: {latestRun.model_name || latestRun.model_id || 'gateway'} · {latestRun.tokens_used ?? 0} tok · ${Number(latestRun.actual_cost_usd ?? latestRun.estimated_cost_usd ?? 0).toFixed(4)}
                        </span>
                      )}
                    </div>

                    {task.status !== 'archived' && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {canAssignTasks && (
                          <>
                            <select
                              defaultValue=""
                              aria-label={`Assign human to ${task.task_code}`}
                              onChange={e => { if (e.target.value) { handleAssignTask(task, 'human', e.target.value); e.target.value = ''; } }}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-800 dark:text-slate-200"
                            >
                              <option value="">Assign Human...</option>
                              {consoleUsers.map(u => <option key={u.id} value={u.id}>{u.full_name} ({u.role})</option>)}
                            </select>
                            <select
                              defaultValue=""
                              aria-label={`Assign AI employee to ${task.task_code}`}
                              onChange={e => { if (e.target.value) { handleAssignTask(task, 'ai_employee', e.target.value); e.target.value = ''; } }}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-800 dark:text-slate-200"
                            >
                              <option value="">Assign AI...</option>
                              {aiEmployees.map(ai => <option key={ai.id} value={ai.id}>{ai.display_name} ({ai.department_code})</option>)}
                            </select>
                          </>
                        )}

                        {canManageProjects && ['queued', 'assigned', 'blocked', 'revision_requested'].includes(task.status) && (
                          <button type="button" disabled={busyId === task.id} onClick={() => handleTransition(task, 'in_progress')} className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-semibold whitespace-nowrap disabled:opacity-50">
                            {task.status === 'revision_requested' ? 'Resume Task' : 'Start Task'}
                          </button>
                        )}
                        {canExecuteAi && !['verified', 'rejected', 'cancelled', 'archived'].includes(task.status) && (
                          <button type="button" disabled={busyId === task.id} onClick={() => handleExecuteAi(task)} className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50">
                            <Bot className="w-3.5 h-3.5" /> Run AI
                          </button>
                        )}
                        {canManageProjects && task.status === 'in_progress' && (
                          <button type="button" disabled={busyId === task.id} onClick={() => handleTransition(task, 'completed_pending_verify')} className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold whitespace-nowrap disabled:opacity-50">
                            Submit Deliverable
                          </button>
                        )}
                        {canVerifyTasks && task.status === 'completed_pending_verify' && (
                          <>
                            <input
                              type="text"
                              value={reviewNotesByTask[task.id] || ''}
                              onChange={e => setReviewNotesByTask(prev => ({ ...prev, [task.id]: e.target.value }))}
                              placeholder="Reviewer note (required to reject/revise)..."
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-900 dark:text-white min-w-[200px]"
                            />
                            <button type="button" disabled={busyId === task.id} onClick={() => handleTransition(task, 'verified')} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Verify
                            </button>
                            <button type="button" disabled={busyId === task.id} onClick={() => handleTransition(task, 'revision_requested')} className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50">
                              <RotateCcw className="w-3.5 h-3.5" /> Revise
                            </button>
                            <button type="button" disabled={busyId === task.id} onClick={() => handleTransition(task, 'rejected')} className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50">
                              <XCircle className="w-3.5 h-3.5" /> Reject
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </HacosDataPanel>
      )}

      {/* TAB 2: CORPORATE PROJECTS */}
      {activeTab === 'projects' && (
        <HacosDataPanel
          title="Corporate Projects"
          description="Live progress rollup computed from verified deliverables. Closure requires all active tasks verified or a CEO approval ID."
        >
          {data.projects.length === 0 ? (
            <HacosEmptyState title="No corporate projects yet" description="Use 'New Project' to initiate a department-scoped initiative with milestones and budgets." />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {data.projects.map(p => {
                const pct = Math.min(100, Math.max(0, Number(p.progress_pct ?? 0)));
                return (
                  <div key={p.id} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 flex flex-col justify-between">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">{p.project_code}</span>
                            <span className="text-[11px] text-slate-500">{p.department_code} · {p.priority || 'medium'}</span>
                          </div>
                          <h4 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5 truncate">{p.title}</h4>
                        </div>
                        <HacosStatusBadge label={p.status} tone={taskStatusTone(p.status)} />
                      </div>
                      {p.objective && <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">{p.objective}</p>}
                      <div>
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span className="text-slate-500">Progress ({p.task_stats?.verified ?? 0}/{p.task_stats?.total ?? 0} verified)</span>
                          <span className="font-mono font-bold text-slate-900 dark:text-white">{pct}%</span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div className={`h-full rounded-full transition-all ${pct === 100 ? 'bg-emerald-500' : 'bg-indigo-600'}`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-500">
                        <div>Owner: <span className="text-slate-800 dark:text-slate-200 font-medium">{p.owner_name || 'Staff'}</span></div>
                        <div>Milestones: <span className="font-mono text-slate-800 dark:text-slate-200">{p.milestone_stats?.completed ?? 0}/{p.milestone_stats?.total ?? 0}</span></div>
                        <div>Budget: <span className="font-mono text-slate-800 dark:text-slate-200">${Number(p.budget_usd ?? 0).toFixed(2)}</span></div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                      <span className="text-[11px] text-slate-400">{p.target_date ? `Target: ${p.target_date.slice(0, 10)}` : 'No target date'}</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => { setProjectFilter(p.id); setActiveTab('tasks'); }}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                        >
                          View Tasks
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedProjectId(p.id)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold flex items-center gap-1"
                        >
                          <Layers className="w-3 h-3" /> Manage
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </HacosDataPanel>
      )}

      {/* TAB 3: WORKLOAD & DEPENDENCIES */}
      {activeTab === 'workload' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Live Department Workload Breakdown"
            description="Real-time metrics across all active HACOS departments (including Design & Media)."
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 uppercase">
                    <th className="py-2 pr-3">Department</th>
                    <th className="py-2 px-2 text-right">Projects</th>
                    <th className="py-2 px-2 text-right">Tasks</th>
                    <th className="py-2 px-2 text-right">In Prog</th>
                    <th className="py-2 px-2 text-right">Pending Ver</th>
                    <th className="py-2 px-2 text-right">Blocked</th>
                    <th className="py-2 px-2 text-right">Overdue</th>
                    <th className="py-2 px-2 text-right">Verified</th>
                    <th className="py-2 pl-2 text-right">AI Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(data.department_workload || []).map(w => (
                    <tr key={w.department_code} className="hover:bg-slate-50 dark:hover:bg-slate-950/60">
                      <td className="py-2 pr-3 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 mr-2">{w.department_code}</span>
                        <span className="text-slate-600 dark:text-slate-400">{w.department_name}</span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono">{w.active_projects}</td>
                      <td className="py-2 px-2 text-right font-mono font-semibold">{w.total_tasks}</td>
                      <td className="py-2 px-2 text-right font-mono">{w.in_progress}</td>
                      <td className={`py-2 px-2 text-right font-mono ${w.pending_verify > 0 ? 'text-amber-600 font-bold' : ''}`}>{w.pending_verify}</td>
                      <td className={`py-2 px-2 text-right font-mono ${w.blocked > 0 ? 'text-red-600 font-bold' : ''}`}>{w.blocked}</td>
                      <td className={`py-2 px-2 text-right font-mono ${w.overdue > 0 ? 'text-red-600 font-bold' : ''}`}>{w.overdue}</td>
                      <td className="py-2 px-2 text-right font-mono text-emerald-600">{w.verified}</td>
                      <td className="py-2 pl-2 text-right font-mono">${Number(w.ai_cost_usd ?? 0).toFixed(4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </HacosDataPanel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <HacosDataPanel title="Task DAG Dependencies" description="Cycle-checked finish-to-start links between tasks.">
              {canManageProjects && data.tasks.length >= 2 && (
                <form onSubmit={handleAddTaskDep} className="space-y-2 mb-3">
                  <select value={depTaskId} onChange={e => setDepTaskId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                    <option value="">Select downstream task...</option>
                    {data.tasks.map(t => <option key={t.id} value={t.id}>{t.task_code} · {t.title}</option>)}
                  </select>
                  <div className="flex gap-2">
                    <select value={depUpstreamId} onChange={e => setDepUpstreamId(e.target.value)} className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                      <option value="">Depends on upstream task...</option>
                      {data.tasks.map(t => <option key={t.id} value={t.id}>{t.task_code} · {t.title}</option>)}
                    </select>
                    <button type="submit" disabled={busyId === 'add_dep' || !depTaskId || !depUpstreamId} className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50">Link</button>
                  </div>
                </form>
              )}
              <div className="space-y-2">
                {data.dependencies.length === 0 ? (
                  <p className="text-xs text-slate-500">No task dependency edges registered.</p>
                ) : data.dependencies.map(d => (
                  <div key={d.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono truncate">
                      <span className="font-bold text-indigo-600 dark:text-indigo-400">{d.task_code || d.task_id.slice(0, 8)}</span>
                      <span className="text-slate-400 mx-1.5">→ requires →</span>
                      <span className="font-bold text-slate-900 dark:text-white">{d.depends_on_task_code || d.depends_on_task_id.slice(0, 8)}</span>
                    </span>
                    {canManageProjects && (
                      <button type="button" onClick={async () => { await hacosApi.removeTaskDependency(d.task_id, d.id); await loadOverview(); }} aria-label="Remove task dependency" className="text-slate-400 hover:text-red-600">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </HacosDataPanel>

            <HacosDataPanel title="Project DAG Dependencies" description="Cross-project prerequisite gates.">
              {canManageProjects && data.projects.length >= 2 && (
                <form onSubmit={handleAddProjDep} className="space-y-2 mb-3">
                  <select value={projDepDownId} onChange={e => setProjDepDownId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                    <option value="">Select downstream project...</option>
                    {data.projects.map(p => <option key={p.id} value={p.id}>{p.project_code} · {p.title}</option>)}
                  </select>
                  <div className="flex gap-2">
                    <select value={projDepUpId} onChange={e => setProjDepUpId(e.target.value)} className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                      <option value="">Depends on upstream project...</option>
                      {data.projects.map(p => <option key={p.id} value={p.id}>{p.project_code} · {p.title}</option>)}
                    </select>
                    <button type="submit" disabled={busyId === 'add_pdep' || !projDepDownId || !projDepUpId} className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50">Link</button>
                  </div>
                </form>
              )}
              <div className="space-y-2">
                {(data.project_dependencies || []).length === 0 ? (
                  <p className="text-xs text-slate-500">No project dependency edges registered.</p>
                ) : (data.project_dependencies || []).map(d => (
                  <div key={d.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono truncate">
                      <span className="font-bold text-indigo-600 dark:text-indigo-400">{d.project_code || d.project_id.slice(0, 8)}</span>
                      <span className="text-slate-400 mx-1.5">→ requires →</span>
                      <span className="font-bold text-slate-900 dark:text-white">{d.depends_on_project_code || d.depends_on_project_id.slice(0, 8)}</span>
                    </span>
                    {canManageProjects && (
                      <button type="button" onClick={async () => { await hacosApi.removeProjectDependency(d.id); await loadOverview(); }} aria-label="Remove project dependency" className="text-slate-400 hover:text-red-600">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </HacosDataPanel>
          </div>
        </div>
      )}

      {selectedTaskId && (
        <TaskDetailDrawer
          taskId={selectedTaskId}
          allTasks={data.tasks}
          projects={data.projects}
          milestones={data.milestones || []}
          departments={departments}
          canManage={canManageProjects}
          canVerify={canVerifyTasks}
          canExecuteAi={canExecuteAi}
          onClose={() => setSelectedTaskId(null)}
          onMutated={async msg => {
            if (msg) setFeedback({ type: 'success', text: msg });
            await loadOverview();
          }}
        />
      )}

      {selectedProjectId && (
        <ProjectDetailModal
          projectId={selectedProjectId}
          allProjects={data.projects}
          departments={departments}
          consoleUsers={consoleUsers}
          canManage={canManageProjects}
          onClose={() => setSelectedProjectId(null)}
          onMutated={async msg => {
            if (msg) setFeedback({ type: 'success', text: msg });
            await loadOverview();
          }}
        />
      )}
    </div>
  );
}
