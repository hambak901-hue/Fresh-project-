/**
 * @file src/pages/admin/hacos/HacosTasksProjectsPage.tsx
 * Phase J — Central Task & Project Execution Engine UI.
 */

import React, { useEffect, useState, useCallback } from 'react';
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

interface HacosTasksProjectsPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

const DEPARTMENTS = ['EXEC', 'FIN', 'OPS', 'CS', 'TECH', 'DEV', 'MKT', 'SALES', 'HR', 'COMP', 'ACAD', 'API'];

function taskTone(status: string): 'emerald' | 'amber' | 'red' | 'indigo' | 'slate' {
  if (status === 'verified' || status === 'active' || status === 'completed') return 'emerald';
  if (status === 'blocked' || status === 'failed' || status === 'cancelled' || status === 'rejected') return 'red';
  if (status === 'completed_pending_verify' || status === 'awaiting_approval' || status === 'revision_requested') return 'amber';
  if (status === 'in_progress' || status === 'assigned') return 'indigo';
  return 'slate';
}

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
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [projTitle, setProjTitle] = useState('');
  const [projDept, setProjDept] = useState(actor.scoped_departments[0] || 'EXEC');
  const [projObjective, setProjObjective] = useState('');

  const [taskTitle, setTaskTitle] = useState('');
  const [taskProjectId, setTaskProjectId] = useState('');
  const [taskDept, setTaskDept] = useState(actor.scoped_departments[0] || 'EXEC');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [taskDesc, setTaskDesc] = useState('');

  const [depTaskId, setDepTaskId] = useState('');
  const [depUpstreamId, setDepUpstreamId] = useState('');
  const [commentTaskId, setCommentTaskId] = useState('');
  const [commentText, setCommentText] = useState('');
  const [reviewNotesByTask, setReviewNotesByTask] = useState<Record<string, string>>({});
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
        hacosApi.getProjectsOverview(),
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
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projTitle.trim()) return;
    setBusyId('create_project');
    setFeedback(null);
    try {
      const res = await hacosApi.createProject({
        title: projTitle.trim(),
        department_code: projDept,
        objective: projObjective.trim(),
      });
      setProjTitle('');
      setProjObjective('');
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
      const res = await hacosApi.createProjectTask({
        project_id: taskProjectId || null,
        title: taskTitle.trim(),
        department_code: taskDept,
        priority: taskPriority,
        description: taskDesc.trim(),
      });
      setTaskTitle('');
      setTaskDesc('');
      setFeedback({ type: 'success', text: `Task ${res.task.task_code} queued.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to create project task.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAddDependency = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depTaskId || !depUpstreamId) return;
    setBusyId('add_dep');
    setFeedback(null);
    try {
      await hacosApi.addTaskDependency(depTaskId, { depends_on_task_id: depUpstreamId });
      setFeedback({ type: 'success', text: 'DAG dependency registered.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Dependency rejected.' });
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
    setBusyId(task.id);
    setFeedback(null);
    try {
      const notes = (reviewNotesByTask[task.id] || '').trim();
      await hacosApi.transitionProjectTaskStatus(task.id, {
        status: nextStatus,
        ...(notes ? { verification_notes: notes } : {}),
      });
      setReviewNotesByTask(prev => {
        const next = { ...prev };
        delete next[task.id];
        return next;
      });
      setFeedback({ type: 'success', text: `Task ${task.task_code} transitioned to ${nextStatus}.` });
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
      const idempotencyKey = `ui-${task.id}-${Date.now()}`;
      const res = await hacosApi.executeProjectTaskAiRun(task.id, {
        ai_employee_id: task.assignee_ai_employee_id || undefined,
        idempotency_key: idempotencyKey,
      });
      const costStr = res.actual_cost_usd != null ? `$${Number(res.actual_cost_usd).toFixed(4)}` : `$${Number(res.estimated_cost_usd ?? 0).toFixed(4)}`;
      const metaStr = res.model_name ? ` [${res.model_name} · ${res.tokens_used ?? 0} tokens · ${costStr}]` : '';
      setFeedback({ type: 'success', text: `${res.output_summary}${metaStr}` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'AI execution failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentTaskId || !commentText.trim()) return;
    setBusyId('comment');
    setFeedback(null);
    try {
      await hacosApi.addProjectTaskComment(commentTaskId, { comment_text: commentText.trim() });
      setCommentText('');
      setFeedback({ type: 'success', text: 'Task comment recorded.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to add comment.' });
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <HacosLoadingState label="Loading Central Task & Project Engine..." />;
  if (error || !data) return <HacosErrorState message={error || 'Unable to load projects overview.'} onRetry={loadOverview} />;

  const summary = data.summary;
  const visibleTasks = (data.tasks || []).filter(t => (statusFilter === 'all' ? true : t.status === statusFilter));

  const cards: HacosSummaryCardItem[] = [
    { id: 'projects', label: 'Active Projects', value: `${summary.active_projects} / ${summary.total_projects}`, helper: 'Scoped corporate initiatives', icon: FolderKanban, tone: 'indigo' },
    { id: 'in_progress', label: 'In Progress Tasks', value: summary.in_progress_tasks, helper: `${summary.total_tasks} total tracked tasks`, icon: GitBranch, tone: 'default' },
    { id: 'pending_verify', label: 'Pending Verification', value: summary.pending_verify_tasks, helper: 'Human sign-off required', icon: UserCheck, tone: summary.pending_verify_tasks > 0 ? 'amber' : 'default' },
    { id: 'verified', label: 'Verified Deliverables', value: summary.verified_tasks, helper: `${summary.execution_runs_count} AI runs · ${summary.blocked_tasks} blocked`, icon: CheckCircle2, tone: 'emerald' },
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

      {canManageProjects && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <HacosDataPanel title="Create Corporate Project" description="Initiate a department-scoped governance project.">
            <form onSubmit={handleCreateProject} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={projTitle}
                  onChange={e => setProjTitle(e.target.value)}
                  placeholder="Project title"
                  required
                  className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                <select
                  value={projDept}
                  onChange={e => setProjDept(e.target.value)}
                  aria-label="Project department"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {DEPARTMENTS.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <textarea
                value={projObjective}
                onChange={e => setProjObjective(e.target.value)}
                rows={2}
                placeholder="Objective & measurable acceptance deliverable"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={busyId === 'create_project'}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Project</span>
              </button>
            </form>
          </HacosDataPanel>

          <HacosDataPanel title="Create DAG Project Task" description="Queue deliverables with explicit verification gates.">
            <form onSubmit={handleCreateTask} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={taskTitle}
                  onChange={e => setTaskTitle(e.target.value)}
                  placeholder="Task title"
                  required
                  className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                <select
                  value={taskDept}
                  onChange={e => setTaskDept(e.target.value)}
                  aria-label="Task department"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {DEPARTMENTS.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={taskProjectId}
                  onChange={e => setTaskProjectId(e.target.value)}
                  aria-label="Parent project"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Standalone task (no parent project)</option>
                  {data.projects.map(p => (
                    <option key={p.id} value={p.id}>{p.project_code} · {p.title}</option>
                  ))}
                </select>
                <select
                  value={taskPriority}
                  onChange={e => setTaskPriority(e.target.value as any)}
                  aria-label="Task priority"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="low">Low Priority</option>
                  <option value="medium">Medium Priority</option>
                  <option value="high">High Priority</option>
                  <option value="critical">Critical Priority</option>
                </select>
              </div>
              <input
                type="text"
                value={taskDesc}
                onChange={e => setTaskDesc(e.target.value)}
                placeholder="Instructions or verification criteria"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={busyId === 'create_task'}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Task</span>
              </button>
            </form>
          </HacosDataPanel>
        </div>
      )}

      {canManageProjects && data.tasks.length >= 2 && (
        <HacosDataPanel
          title="DAG Dependency & Task Discussion Controls"
          description="Cycle-checked finish-to-start links prevent downstream execution until upstream tasks verify."
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <form onSubmit={handleAddDependency} className="flex flex-wrap items-center gap-2">
              <select
                value={depTaskId}
                onChange={e => setDepTaskId(e.target.value)}
                aria-label="Downstream task"
                className="flex-1 min-w-[160px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                <option value="">Select downstream task...</option>
                {data.tasks.map(t => (
                  <option key={t.id} value={t.id}>{t.task_code} · {t.title}</option>
                ))}
              </select>
              <span className="text-[11px] text-slate-500">depends on</span>
              <select
                value={depUpstreamId}
                onChange={e => setDepUpstreamId(e.target.value)}
                aria-label="Upstream dependency task"
                className="flex-1 min-w-[160px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                <option value="">Select upstream prerequisite...</option>
                {data.tasks.map(t => (
                  <option key={t.id} value={t.id}>{t.task_code} · {t.title}</option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busyId === 'add_dep' || !depTaskId || !depUpstreamId}
                className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
              >
                Link Dependency
              </button>
            </form>

            <form onSubmit={handleAddComment} className="flex flex-wrap items-center gap-2">
              <select
                value={commentTaskId}
                onChange={e => setCommentTaskId(e.target.value)}
                aria-label="Comment task"
                className="min-w-[160px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                <option value="">Select task to comment...</option>
                {data.tasks.map(t => (
                  <option key={t.id} value={t.id}>{t.task_code}</option>
                ))}
              </select>
              <input
                type="text"
                value={commentText}
                onChange={e => setCommentText(e.target.value)}
                placeholder="Review or progress note..."
                className="flex-1 min-w-[160px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={busyId === 'comment' || !commentTaskId || !commentText.trim()}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Post Note</span>
              </button>
            </form>
          </div>
        </HacosDataPanel>
      )}

      <HacosDataPanel
        title="Task Board & Deliverable Verification Queue"
        description="Upstream DAG gating prevents starting blocked tasks; AI employees cannot self-verify deliverables."
        actions={
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              aria-label="Filter tasks by status"
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              <option value="all">All Statuses</option>
              <option value="queued">Queued</option>
              <option value="assigned">Assigned</option>
              <option value="blocked">Blocked</option>
              <option value="in_progress">In Progress</option>
              <option value="completed_pending_verify">Pending Verify</option>
              <option value="revision_requested">Revision Requested</option>
              <option value="verified">Verified</option>
              <option value="rejected">Rejected</option>
            </select>
            <button
              type="button"
              onClick={loadOverview}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
        }
      >
        {visibleTasks.length === 0 ? (
          <HacosEmptyState title="No tasks in queue" description="Create a corporate project or task above to begin execution tracking." />
        ) : (
          <div className="space-y-3">
            {visibleTasks.map(task => {
              const taskDeps = (data.dependencies || []).filter(d => d.task_id === task.id);
              const latestRun = (data.execution_runs || []).find(r => r.task_id === task.id);
              return (
                <div
                  key={task.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">{task.task_code}</span>
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{task.title}</span>
                      <span className="text-[11px] text-slate-500">
                        {task.department_code} · {task.priority}
                      </span>
                    </div>
                    <HacosStatusBadge label={task.status.replace(/_/g, ' ')} tone={taskTone(task.status)} />
                  </div>

                  {task.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400">{task.description}</p>
                  )}

                  {task.deliverable_summary && (
                    <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 px-3 py-2 rounded-lg">
                      {task.deliverable_summary}
                    </p>
                  )}

                  {task.verification_notes && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-900 px-3 py-1.5 rounded-lg">
                      Review note: {task.verification_notes}
                    </p>
                  )}

                  {latestRun && (
                    <p className="text-[11px] font-mono text-slate-500">
                      Latest AI run: {latestRun.model_name || latestRun.model_id || 'gateway'} · {latestRun.status}
                      {typeof latestRun.tokens_used === 'number' && latestRun.tokens_used > 0 ? ` · ${latestRun.tokens_used} tokens` : ''}
                      {` · $${Number(latestRun.actual_cost_usd ?? latestRun.estimated_cost_usd ?? 0).toFixed(4)}`}
                      {latestRun.latency_ms ? ` · ${latestRun.latency_ms}ms` : ''}
                    </p>
                  )}

                  {taskDeps.length > 0 && (
                    <p className="text-[11px] font-mono text-slate-500">
                      Upstream dependencies: {taskDeps.length} edge(s)
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {canAssignTasks && (
                      <>
                        <select
                          defaultValue=""
                          aria-label={`Assign human to ${task.task_code}`}
                          onChange={e => e.target.value && handleAssignTask(task, 'human', e.target.value)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-800 dark:text-slate-200"
                        >
                          <option value="">Assign Human Staff...</option>
                          {consoleUsers.map(u => (
                            <option key={u.id} value={u.id}>{u.full_name} ({u.role})</option>
                          ))}
                        </select>
                        <select
                          defaultValue=""
                          aria-label={`Assign AI employee to ${task.task_code}`}
                          onChange={e => e.target.value && handleAssignTask(task, 'ai_employee', e.target.value)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-800 dark:text-slate-200"
                        >
                          <option value="">Assign AI Employee...</option>
                          {aiEmployees.map(ai => (
                            <option key={ai.id} value={ai.id}>{ai.display_name} ({ai.department_code})</option>
                          ))}
                        </select>
                      </>
                    )}

                    {canManageProjects && ['queued', 'assigned', 'blocked', 'revision_requested'].includes(task.status) && (
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() => handleTransition(task, 'in_progress')}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
                      >
                        {task.status === 'revision_requested' ? 'Resume Task' : 'Start Task'}
                      </button>
                    )}

                    {canExecuteAi && !['verified', 'rejected', 'cancelled', 'archived'].includes(task.status) && (
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() => handleExecuteAi(task)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                      >
                        <Bot className="w-3.5 h-3.5" />
                        <span>Run Grounded AI</span>
                      </button>
                    )}

                    {canManageProjects && task.status === 'in_progress' && (
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() => handleTransition(task, 'completed_pending_verify')}
                        className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold whitespace-nowrap disabled:opacity-50"
                      >
                        Submit for Verification
                      </button>
                    )}

                    {canVerifyTasks && task.status === 'completed_pending_verify' && (
                      <>
                        <input
                          type="text"
                          value={reviewNotesByTask[task.id] || ''}
                          onChange={e => setReviewNotesByTask(prev => ({ ...prev, [task.id]: e.target.value }))}
                          placeholder="Reviewer notes..."
                          aria-label={`Review notes for ${task.task_code}`}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-900 dark:text-white min-w-[160px]"
                        />
                        <button
                          type="button"
                          disabled={busyId === task.id}
                          onClick={() => handleTransition(task, 'verified')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Verify Deliverable</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === task.id}
                          onClick={() => handleTransition(task, 'revision_requested')}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Request Revisions</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === task.id}
                          onClick={() => handleTransition(task, 'rejected')}
                          className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </HacosDataPanel>
    </div>
  );
}
