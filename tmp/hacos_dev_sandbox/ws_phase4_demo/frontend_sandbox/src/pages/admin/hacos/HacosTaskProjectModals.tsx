/**
 * @file src/pages/admin/hacos/HacosTaskProjectModals.tsx
 * Focused modals & detail drawers for HACOS Phase J Tasks & Projects.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  X,
  Plus,
  Trash2,
  CheckCircle2,
  MessageSquare,
  Paperclip,
  GitBranch,
  Bot,
  History,
  Archive,
  ExternalLink,
  AlertTriangle,
  Save,
  Lock,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import type {
  HacosDepartmentOption,
  HacosProject,
  HacosProjectDetailResponse,
  HacosProjectMilestone,
  HacosProjectTask,
  HacosTaskAttachment,
  HacosTaskDetailResponse,
} from '../../../types/hacos';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';

export function taskStatusTone(status: string): 'emerald' | 'amber' | 'red' | 'indigo' | 'slate' {
  if (status === 'verified' || status === 'active' || status === 'completed') return 'emerald';
  if (status === 'blocked' || status === 'failed' || status === 'cancelled' || status === 'rejected') return 'red';
  if (status === 'completed_pending_verify' || status === 'awaiting_approval' || status === 'revision_requested' || status === 'in_progress') return 'amber';
  if (status === 'assigned') return 'indigo';
  return 'slate';
}

function isSafeExternalHref(ref: string): boolean {
  const trimmed = (ref || '').trim();
  if (!trimmed || trimmed.includes('..') || trimmed.startsWith('//')) return false;
  if (trimmed.startsWith('/')) return true;
  const lower = trimmed.toLowerCase();
  return lower.startsWith('https://') || lower.startsWith('http://');
}

function fmtDateTime(val?: string | null): string {
  if (!val) return '—';
  const d = new Date(val.includes('T') ? val : val.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

interface TaskDetailDrawerProps {
  taskId: string;
  allTasks: HacosProjectTask[];
  projects: HacosProject[];
  milestones: HacosProjectMilestone[];
  departments: HacosDepartmentOption[];
  canManage: boolean;
  canVerify: boolean;
  canExecuteAi: boolean;
  onClose: () => void;
  onMutated: (msg?: string) => Promise<void>;
}

export function TaskDetailDrawer({
  taskId,
  allTasks,
  projects,
  milestones,
  departments,
  canManage,
  canVerify,
  canExecuteAi,
  onClose,
  onMutated,
}: TaskDetailDrawerProps) {
  const [detail, setDetail] = useState<HacosTaskDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [localMsg, setLocalMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [section, setSection] = useState<'overview' | 'comments' | 'evidence' | 'dependencies' | 'runs' | 'activity'>('overview');

  // Edit form
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editCriteria, setEditCriteria] = useState('');
  const [editDept, setEditDept] = useState('EXEC');
  const [editProjectId, setEditProjectId] = useState('');
  const [editMilestoneId, setEditMilestoneId] = useState('');
  const [editPriority, setEditPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [editDueAt, setEditDueAt] = useState('');
  const [editRequiresApproval, setEditRequiresApproval] = useState(false);
  const [editDeliverable, setEditDeliverable] = useState('');
  const [editEvidenceSummary, setEditEvidenceSummary] = useState('');

  // Comment / Attachment / Dep / Review forms
  const [commentText, setCommentText] = useState('');
  const [attName, setAttName] = useState('');
  const [attType, setAttType] = useState<HacosTaskAttachment['artifact_type']>('evidence');
  const [attRef, setAttRef] = useState('');
  const [depUpstreamId, setDepUpstreamId] = useState('');
  const [reviewNote, setReviewNote] = useState('');

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await hacosApi.getTaskDetail(taskId);
      setDetail(res);
      const t = res.task;
      setEditTitle(t.title || '');
      setEditDesc(t.description || '');
      setEditCriteria(t.acceptance_criteria || '');
      setEditDept(t.department_code || 'EXEC');
      setEditProjectId(t.project_id || '');
      setEditMilestoneId(t.milestone_id || '');
      setEditPriority((t.priority as any) || 'medium');
      setEditDueAt(t.due_at ? t.due_at.slice(0, 10) : '');
      setEditRequiresApproval(Boolean(t.requires_approval));
      setEditDeliverable(t.deliverable_summary || '');
      setEditEvidenceSummary(t.evidence_summary || '');
    } catch (e: any) {
      setErr(e?.message || 'Unable to load task details.');
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save');
    setLocalMsg(null);
    try {
      await hacosApi.updateProjectTask(taskId, {
        title: editTitle.trim(),
        description: editDesc.trim(),
        acceptance_criteria: editCriteria.trim(),
        department_code: editDept,
        project_id: editProjectId || null,
        milestone_id: editMilestoneId || null,
        priority: editPriority,
        due_at: editDueAt || null,
        requires_approval: editRequiresApproval,
        deliverable_summary: editDeliverable.trim(),
        evidence_summary: editEvidenceSummary.trim(),
      });
      setLocalMsg({ type: 'success', text: 'Task details saved.' });
      await loadDetail();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Failed to save task.' });
    } finally {
      setBusy(null);
    }
  };

  const handleArchive = async () => {
    setBusy('archive');
    setLocalMsg(null);
    try {
      await hacosApi.archiveProjectTask(taskId);
      await onMutated('Task archived.');
      onClose();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Unable to archive task.' });
      setBusy(null);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    setBusy('comment');
    setLocalMsg(null);
    try {
      await hacosApi.addProjectTaskComment(taskId, { comment_text: commentText.trim() });
      setCommentText('');
      setLocalMsg({ type: 'success', text: 'Comment posted.' });
      await loadDetail();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Failed to post comment.' });
    } finally {
      setBusy(null);
    }
  };

  const handleAddAttachment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attName.trim() || !attRef.trim()) return;
    setBusy('att');
    setLocalMsg(null);
    try {
      await hacosApi.addProjectTaskAttachment(taskId, {
        file_name: attName.trim(),
        artifact_type: attType,
        storage_ref: attRef.trim(),
      });
      setAttName('');
      setAttRef('');
      setLocalMsg({ type: 'success', text: 'Evidence attachment recorded.' });
      await loadDetail();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Invalid attachment reference.' });
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteAttachment = async (attId: string) => {
    setBusy(attId);
    setLocalMsg(null);
    try {
      await hacosApi.deleteProjectTaskAttachment(taskId, attId);
      await loadDetail();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Could not remove attachment.' });
    } finally {
      setBusy(null);
    }
  };

  const handleAddDep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depUpstreamId) return;
    setBusy('dep');
    setLocalMsg(null);
    try {
      await hacosApi.addTaskDependency(taskId, { depends_on_task_id: depUpstreamId });
      setDepUpstreamId('');
      setLocalMsg({ type: 'success', text: 'Upstream dependency added.' });
      await loadDetail();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Dependency rejected.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveDep = async (depId: string) => {
    setBusy(depId);
    setLocalMsg(null);
    try {
      await hacosApi.removeTaskDependency(taskId, depId);
      await loadDetail();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Could not remove dependency.' });
    } finally {
      setBusy(null);
    }
  };

  const handleStatus = async (next: HacosProjectTask['status']) => {
    if ((next === 'rejected' || next === 'revision_requested') && !reviewNote.trim()) {
      setLocalMsg({ type: 'error', text: `Enter a clear reason before selecting ${next.replace(/_/g, ' ')}.` });
      return;
    }
    setBusy('status');
    setLocalMsg(null);
    try {
      await hacosApi.transitionProjectTaskStatus(taskId, {
        status: next,
        ...(editDeliverable.trim() ? { deliverable_summary: editDeliverable.trim() } : {}),
        ...(editEvidenceSummary.trim() ? { evidence_summary: editEvidenceSummary.trim() } : {}),
        ...(reviewNote.trim() ? { verification_notes: reviewNote.trim() } : {}),
        ...(next === 'rejected' ? { rejection_reason: reviewNote.trim() } : {}),
      });
      setReviewNote('');
      setLocalMsg({ type: 'success', text: `Status updated to ${next.replace(/_/g, ' ')}.` });
      await loadDetail();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Transition blocked.' });
    } finally {
      setBusy(null);
    }
  };

  const handleAiRun = async () => {
    setBusy('ai');
    setLocalMsg(null);
    try {
      const res = await hacosApi.executeProjectTaskAiRun(taskId, {
        ai_employee_id: detail?.task.assignee_ai_employee_id || undefined,
        idempotency_key: `drawer-${taskId}-${Date.now()}`,
      });
      setLocalMsg({ type: 'success', text: `AI run completed (${res.model_name || 'gateway'} · ${res.tokens_used ?? 0} tokens). Task submitted for human verification.` });
      await loadDetail();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'AI execution failed.' });
    } finally {
      setBusy(null);
    }
  };

  const projectMilestones = milestones.filter(m => m.project_id === editProjectId);
  const task = detail?.task;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-xs">
      <div className="w-full max-w-3xl bg-white dark:bg-slate-900 h-full overflow-y-auto shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col">
        <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">{task?.task_code || 'Task'}</span>
              {task && <HacosStatusBadge label={task.status.replace(/_/g, ' ')} tone={taskStatusTone(task.status)} />}
              {task?.is_overdue && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-100 dark:bg-red-500/15 text-red-700 dark:text-red-300 text-[10px] font-bold">
                  <AlertTriangle className="w-3 h-3" /> OVERDUE
                </span>
              )}
              {task && (task.revision_count ?? 0) > 0 && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  Rev #{task.revision_count}
                </span>
              )}
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-1 truncate">{task?.title || 'Loading task...'}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close task drawer"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 overflow-x-auto">
          {[
            { id: 'overview', label: 'Details & Review' },
            { id: 'comments', label: `Comments (${detail?.comments.length ?? 0})` },
            { id: 'evidence', label: `Evidence (${detail?.attachments.length ?? 0})` },
            { id: 'dependencies', label: `Dependencies (${(detail?.upstream_dependencies.length ?? 0) + (detail?.downstream_dependencies.length ?? 0)})` },
            { id: 'runs', label: `AI Runs (${detail?.execution_runs.length ?? 0})` },
            { id: 'activity', label: `Audit Log (${detail?.activity.length ?? 0})` },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id as any)}
              className={`px-3 py-2 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors ${
                section === tab.id
                  ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-4 flex-1">
          {localMsg && (
            <div className={`p-3 rounded-xl border text-xs font-medium ${localMsg.type === 'success' ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300' : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'}`}>
              {localMsg.text}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500">Loading task record...</div>
          ) : err || !detail || !task ? (
            <div className="py-12 text-center text-xs text-red-600">{err || 'Task not found.'}</div>
          ) : (
            <>
              {section === 'overview' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px] bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                    <div>
                      <div className="text-slate-400">Assignee</div>
                      <div className="font-semibold text-slate-900 dark:text-white truncate">
                        {task.assignee_type === 'human' ? task.assignee_name || 'Human' : task.assignee_type === 'ai_employee' ? `AI: ${task.assignee_ai_name || 'Agent'}` : 'Unassigned'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Department</div>
                      <div className="font-semibold text-slate-900 dark:text-white">{task.department_code}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Verified By</div>
                      <div className="font-semibold text-slate-900 dark:text-white truncate">{task.verified_by_name || 'Pending'}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Due Date</div>
                      <div className="font-semibold text-slate-900 dark:text-white">{task.due_at ? task.due_at.slice(0, 10) : 'None'}</div>
                    </div>
                  </div>

                  {task.rejection_reason && (
                    <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-300">
                      <span className="font-bold">Rejection reason: </span>{task.rejection_reason}
                    </div>
                  )}

                  {task.verification_evidence && (
                    <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-[11px] font-mono text-emerald-800 dark:text-emerald-300 space-y-1">
                      <div className="font-sans font-bold">Verification Evidence Seal</div>
                      <div>Hash: {String(task.verification_evidence.evidence_sha256 || '').slice(0, 24)}...</div>
                      <div>Verified At: {fmtDateTime(task.verified_at)}</div>
                    </div>
                  )}

                  <form onSubmit={handleSave} className="space-y-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Task Title</label>
                      <input
                        type="text"
                        value={editTitle}
                        disabled={!canManage || task.status === 'archived'}
                        onChange={e => setEditTitle(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white disabled:opacity-60"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Department</label>
                        <select
                          value={editDept}
                          disabled={!canManage || task.status === 'archived'}
                          onChange={e => setEditDept(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        >
                          {departments.map(d => (
                            <option key={d.dept_code} value={d.dept_code}>{d.dept_code} · {d.name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Priority</label>
                        <select
                          value={editPriority}
                          disabled={!canManage || task.status === 'archived'}
                          onChange={e => setEditPriority(e.target.value as any)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        >
                          <option value="low">Low</option>
                          <option value="medium">Medium</option>
                          <option value="high">High</option>
                          <option value="critical">Critical</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Due Date</label>
                        <input
                          type="date"
                          value={editDueAt}
                          disabled={!canManage || task.status === 'archived'}
                          onChange={e => setEditDueAt(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Parent Project</label>
                        <select
                          value={editProjectId}
                          disabled={!canManage || task.status === 'archived'}
                          onChange={e => { setEditProjectId(e.target.value); setEditMilestoneId(''); }}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        >
                          <option value="">Standalone task</option>
                          {projects.map(p => (
                            <option key={p.id} value={p.id}>{p.project_code} · {p.title}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Milestone</label>
                        <select
                          value={editMilestoneId}
                          disabled={!canManage || !editProjectId || task.status === 'archived'}
                          onChange={e => setEditMilestoneId(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        >
                          <option value="">No milestone</option>
                          {projectMilestones.map(m => (
                            <option key={m.id} value={m.id}>{m.title}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Description / Instructions</label>
                      <textarea
                        rows={2}
                        value={editDesc}
                        disabled={!canManage || task.status === 'archived'}
                        onChange={e => setEditDesc(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Acceptance Criteria</label>
                      <textarea
                        rows={2}
                        value={editCriteria}
                        disabled={!canManage || task.status === 'archived'}
                        onChange={e => setEditCriteria(e.target.value)}
                        placeholder="Explicit checks required before human verification..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Deliverable Summary</label>
                      <textarea
                        rows={2}
                        value={editDeliverable}
                        disabled={!canManage || task.status === 'archived'}
                        onChange={e => setEditDeliverable(e.target.value)}
                        placeholder="Summary of completed output..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Evidence Summary</label>
                      <textarea
                        rows={2}
                        value={editEvidenceSummary}
                        disabled={!canManage || task.status === 'archived'}
                        onChange={e => setEditEvidenceSummary(e.target.value)}
                        placeholder="Logs, test results, or output references verifying completion..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={editRequiresApproval}
                        disabled={!canManage || task.status === 'archived'}
                        onChange={e => setEditRequiresApproval(e.target.checked)}
                      />
                      <span>Require explicit CEO/governance approval before AI execution</span>
                    </label>
                    {canManage && task.status !== 'archived' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="submit"
                          disabled={busy === 'save'}
                          className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
                        >
                          <Save className="w-3.5 h-3.5" /> Save Changes
                        </button>
                        <button
                          type="button"
                          disabled={busy === 'archive'}
                          onClick={handleArchive}
                          className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5"
                        >
                          <Archive className="w-3.5 h-3.5" /> Archive Task
                        </button>
                      </div>
                    )}
                  </form>

                  {/* Workflow Controls */}
                  {task.status !== 'archived' && (
                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">Workflow & Human Verification Gate</div>
                      <input
                        type="text"
                        value={reviewNote}
                        onChange={e => setReviewNote(e.target.value)}
                        placeholder="Reviewer notes (mandatory for Request Revisions or Reject)..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                      />
                      <div className="flex flex-wrap gap-2">
                        {canManage && ['queued', 'assigned', 'blocked', 'revision_requested', 'failed'].includes(task.status) && (
                          <button type="button" disabled={busy !== null} onClick={() => handleStatus('in_progress')} className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold">
                            {task.status === 'revision_requested' ? 'Resume Task' : 'Start Task'}
                          </button>
                        )}
                        {canExecuteAi && !['verified', 'rejected', 'cancelled', 'archived'].includes(task.status) && (
                          <button type="button" disabled={busy !== null} onClick={handleAiRun} className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1">
                            <Bot className="w-3.5 h-3.5" /> Run Grounded AI
                          </button>
                        )}
                        {canManage && task.status === 'in_progress' && (
                          <button type="button" disabled={busy !== null} onClick={() => handleStatus('completed_pending_verify')} className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold">
                            Submit for Verification
                          </button>
                        )}
                        {canVerify && task.status === 'completed_pending_verify' && (
                          <>
                            <button type="button" disabled={busy !== null} onClick={() => handleStatus('verified')} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Verify Deliverable
                            </button>
                            <button type="button" disabled={busy !== null} onClick={() => handleStatus('revision_requested')} className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold">
                              Request Revisions
                            </button>
                            <button type="button" disabled={busy !== null} onClick={() => handleStatus('rejected')} className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold">
                              Reject
                            </button>
                          </>
                        )}
                        {canManage && task.status === 'rejected' && (
                          <button type="button" disabled={busy !== null} onClick={() => handleStatus('revision_requested')} className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold">
                            Reopen for Revision
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {section === 'comments' && (
                <div className="space-y-4">
                  {canManage && (
                    <form onSubmit={handleAddComment} className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={commentText}
                        onChange={e => setCommentText(e.target.value)}
                        placeholder="Add progress update, review note, or blocker..."
                        className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      />
                      <button type="submit" disabled={busy === 'comment' || !commentText.trim()} className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50">
                        <MessageSquare className="w-3.5 h-3.5" /> Post
                      </button>
                    </form>
                  )}
                  <div className="space-y-2">
                    {detail.comments.length === 0 ? (
                      <p className="text-xs text-slate-500 py-6 text-center">No comments recorded on this task yet.</p>
                    ) : detail.comments.map(c => (
                      <div key={c.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {c.author_name || c.author_ai_name || c.author_type}
                          </span>
                          <span className="text-slate-400">{fmtDateTime(c.created_at)}</span>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{c.comment_text}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {section === 'evidence' && (
                <div className="space-y-4">
                  {canManage && (
                    <form onSubmit={handleAddAttachment} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={attName}
                          onChange={e => setAttName(e.target.value)}
                          placeholder="File / evidence label"
                          className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                        />
                        <select
                          value={attType}
                          onChange={e => setAttType(e.target.value as any)}
                          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                        >
                          <option value="evidence">Evidence</option>
                          <option value="report">Report</option>
                          <option value="screenshot">Screenshot</option>
                          <option value="specification">Specification</option>
                          <option value="document">Document</option>
                          <option value="log">Log</option>
                          <option value="link">Link</option>
                        </select>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={attRef}
                          onChange={e => setAttRef(e.target.value)}
                          placeholder="https://... or safe /path/to/file"
                          className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                        />
                        <button type="submit" disabled={busy === 'att' || !attName.trim() || !attRef.trim()} className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-50">
                          <Paperclip className="w-3.5 h-3.5" /> Add Evidence
                        </button>
                      </div>
                    </form>
                  )}
                  <div className="space-y-2">
                    {detail.attachments.length === 0 ? (
                      <p className="text-xs text-slate-500 py-6 text-center">No evidence or attachments linked yet.</p>
                    ) : detail.attachments.map(att => (
                      <div key={att.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">{att.file_name}</span>
                            <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">{att.artifact_type}</span>
                          </div>
                          {isSafeExternalHref(att.storage_ref) ? (
                            <a href={att.storage_ref} target="_blank" rel="noopener noreferrer" className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 truncate max-w-full">
                              {att.storage_ref} <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ) : (
                            <div className="text-[11px] text-slate-500 truncate">{att.storage_ref}</div>
                          )}
                          <div className="text-[10px] font-mono text-slate-400">SHA-256: {att.sha256_checksum.slice(0, 16)}... · {att.uploaded_by_name || 'Staff'}</div>
                        </div>
                        {canManage && (
                          <button type="button" onClick={() => handleDeleteAttachment(att.id)} aria-label={`Delete ${att.file_name}`} className="p-1.5 rounded-lg text-slate-400 hover:text-red-600">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {section === 'dependencies' && (
                <div className="space-y-4">
                  {canManage && (
                    <form onSubmit={handleAddDep} className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={depUpstreamId}
                        onChange={e => setDepUpstreamId(e.target.value)}
                        className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="">Select upstream prerequisite task...</option>
                        {allTasks.filter(t => t.id !== taskId).map(t => (
                          <option key={t.id} value={t.id}>{t.task_code} · {t.title} ({t.status})</option>
                        ))}
                      </select>
                      <button type="submit" disabled={busy === 'dep' || !depUpstreamId} className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-50">
                        <GitBranch className="w-3.5 h-3.5" /> Add Prerequisite
                      </button>
                    </form>
                  )}
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Upstream Prerequisites (Must Verify First)</div>
                    {detail.upstream_dependencies.length === 0 ? (
                      <p className="text-xs text-slate-400">No upstream prerequisites.</p>
                    ) : detail.upstream_dependencies.map(d => (
                      <div key={d.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{d.task_code}</span>
                          <span className="truncate text-slate-800 dark:text-slate-200">{d.title}</span>
                          <HacosStatusBadge label={d.status.replace(/_/g, ' ')} tone={taskStatusTone(d.status)} />
                        </div>
                        {canManage && (
                          <button type="button" onClick={() => handleRemoveDep(d.id)} aria-label="Remove dependency" className="p-1 text-slate-400 hover:text-red-600">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Downstream Dependents (Blocked Until This Verifies)</div>
                    {detail.downstream_dependencies.length === 0 ? (
                      <p className="text-xs text-slate-400">No downstream dependents.</p>
                    ) : detail.downstream_dependencies.map(d => (
                      <div key={d.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{d.task_code}</span>
                        <span className="truncate text-slate-800 dark:text-slate-200">{d.title}</span>
                        <HacosStatusBadge label={d.status.replace(/_/g, ' ')} tone={taskStatusTone(d.status)} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {section === 'runs' && (
                <div className="space-y-2.5">
                  {detail.execution_runs.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">No AI execution runs recorded for this task.</p>
                  ) : detail.execution_runs.map(r => (
                    <div key={r.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-slate-900 dark:text-white">{r.ai_employee_name || 'AI Gateway'} · {r.model_name || r.model_id || 'model'}</span>
                        <HacosStatusBadge label={r.status} tone={r.status === 'completed' ? 'emerald' : r.status === 'failed' ? 'red' : 'amber'} />
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        Tokens: {r.tokens_used ?? 0} · Cost: ${Number(r.actual_cost_usd ?? r.estimated_cost_usd ?? 0).toFixed(5)} · Latency: {r.latency_ms ?? 0}ms · {fmtDateTime(r.created_at)}
                      </div>
                      {r.error_message && <p className="text-[11px] text-red-600">{r.error_message}</p>}
                      {r.output_summary && <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{r.output_summary}</p>}
                    </div>
                  ))}
                </div>
              )}

              {section === 'activity' && (
                <div className="space-y-2">
                  {detail.activity.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">No audit events recorded yet.</p>
                  ) : detail.activity.map(ev => (
                    <div key={ev.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start gap-2.5 text-xs">
                      <History className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-white">{ev.action}</span>
                          <span className="text-[10px] text-slate-400">{fmtDateTime(ev.created_at_utc)}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {ev.actor_name || ev.actor_type} · {ev.result_status}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface ProjectDetailModalProps {
  projectId: string;
  allProjects: HacosProject[];
  departments: HacosDepartmentOption[];
  consoleUsers: Array<{ id: string; full_name: string; role: string }>;
  canManage: boolean;
  onClose: () => void;
  onMutated: (msg?: string) => Promise<void>;
}

export function ProjectDetailModal({
  projectId,
  allProjects,
  departments,
  consoleUsers,
  canManage,
  onClose,
  onMutated,
}: ProjectDetailModalProps) {
  const [detail, setDetail] = useState<HacosProjectDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [localMsg, setLocalMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [scope, setScope] = useState('');
  const [dept, setDept] = useState('EXEC');
  const [ownerId, setOwnerId] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [targetDate, setTargetDate] = useState('');
  const [budget, setBudget] = useState('0');
  const [resources, setResources] = useState('');

  const [msTitle, setMsTitle] = useState('');
  const [msDue, setMsDue] = useState('');
  const [depProjId, setDepProjId] = useState('');
  const [closureNotes, setClosureNotes] = useState('');
  const [closureApprovalId, setClosureApprovalId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await hacosApi.getProjectDetail(projectId);
      setDetail(res);
      const p = res.project;
      setTitle(p.title || '');
      setObjective(p.objective || '');
      setScope(p.scope || '');
      setDept(p.department_code || 'EXEC');
      setOwnerId(p.owner_user_id || '');
      setPriority((p.priority as any) || 'medium');
      setTargetDate(p.target_date ? p.target_date.slice(0, 10) : '');
      setBudget(String(p.budget_usd ?? 0));
      setResources(p.resource_allocation || '');
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Unable to load project.' });
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save');
    setLocalMsg(null);
    try {
      await hacosApi.updateProject(projectId, {
        title: title.trim(),
        objective: objective.trim(),
        scope: scope.trim(),
        department_code: dept,
        owner_user_id: ownerId || undefined,
        priority,
        target_date: targetDate || null,
        budget_usd: Number(budget) || 0,
        resource_allocation: resources.trim(),
      });
      setLocalMsg({ type: 'success', text: 'Project updated.' });
      await load();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Update failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleAddMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msTitle.trim()) return;
    setBusy('ms');
    setLocalMsg(null);
    try {
      await hacosApi.addProjectMilestone(projectId, { title: msTitle.trim(), due_date: msDue || undefined });
      setMsTitle('');
      setMsDue('');
      await load();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Failed to add milestone.' });
    } finally {
      setBusy(null);
    }
  };

  const handleToggleMs = async (m: HacosProjectMilestone) => {
    setBusy(m.id);
    try {
      await hacosApi.updateProjectMilestone(m.id, { status: m.status === 'completed' ? 'pending' : 'completed' });
      await load();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Failed to update milestone.' });
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteMs = async (id: string) => {
    setBusy(id);
    try {
      await hacosApi.deleteProjectMilestone(id);
      await load();
      await onMutated();
    } finally {
      setBusy(null);
    }
  };

  const handleAddProjDep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depProjId) return;
    setBusy('pdep');
    setLocalMsg(null);
    try {
      await hacosApi.addProjectDependency(projectId, { depends_on_project_id: depProjId });
      setDepProjId('');
      await load();
      await onMutated();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Project dependency rejected.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCloseProject = async () => {
    setBusy('close');
    setLocalMsg(null);
    try {
      await hacosApi.closeProject(projectId, {
        closure_notes: closureNotes.trim() || undefined,
        closure_approval_id: closureApprovalId.trim() || undefined,
      });
      await onMutated('Project closed and completed.');
      onClose();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Project closure blocked.' });
      setBusy(null);
    }
  };

  const handleArchiveProject = async () => {
    setBusy('archive');
    try {
      await hacosApi.archiveProject(projectId);
      await onMutated('Project archived.');
      onClose();
    } catch (e: any) {
      setLocalMsg({ type: 'error', text: e?.message || 'Unable to archive project.' });
      setBusy(null);
    }
  };

  const project = detail?.project;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60 backdrop-blur-xs">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800">
        <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">{project?.project_code || 'Project'}</span>
              {project && <HacosStatusBadge label={project.status} tone={taskStatusTone(project.status)} />}
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{project?.title || 'Loading...'}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close project modal" className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {localMsg && (
            <div className={`p-3 rounded-xl border text-xs font-medium ${localMsg.type === 'success' ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300' : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'}`}>
              {localMsg.text}
            </div>
          )}

          {loading || !detail || !project ? (
            <div className="py-10 text-center text-xs text-slate-500">Loading project workspace...</div>
          ) : (
            <>
              {/* Metadata edit */}
              <form onSubmit={handleSave} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Project Title</label>
                    <input type="text" value={title} disabled={!canManage || project.status === 'archived'} onChange={e => setTitle(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Department</label>
                    <select value={dept} disabled={!canManage || project.status === 'archived'} onChange={e => setDept(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                      {departments.map(d => <option key={d.dept_code} value={d.dept_code}>{d.dept_code} · {d.name}</option>)}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Owner</label>
                    <select value={ownerId} disabled={!canManage || project.status === 'archived'} onChange={e => setOwnerId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                      {consoleUsers.map(u => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Priority</label>
                    <select value={priority} disabled={!canManage || project.status === 'archived'} onChange={e => setPriority(e.target.value as any)} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white">
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Target Date</label>
                    <input type="date" value={targetDate} disabled={!canManage || project.status === 'archived'} onChange={e => setTargetDate(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Budget (USD)</label>
                    <input type="number" min="0" step="0.01" value={budget} disabled={!canManage || project.status === 'archived'} onChange={e => setBudget(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
                  </div>
                </div>
                <textarea rows={2} value={objective} disabled={!canManage || project.status === 'archived'} onChange={e => setObjective(e.target.value)} placeholder="Project objective..." className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input type="text" value={scope} disabled={!canManage || project.status === 'archived'} onChange={e => setScope(e.target.value)} placeholder="Scope boundaries..." className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
                  <input type="text" value={resources} disabled={!canManage || project.status === 'archived'} onChange={e => setResources(e.target.value)} placeholder="Resource allocation (staff / AI agents)..." className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white" />
                </div>
                {canManage && project.status !== 'archived' && (
                  <button type="submit" disabled={busy === 'save'} className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1.5">
                    <Save className="w-3.5 h-3.5" /> Save Project
                  </button>
                )}
              </form>

              {/* Milestones */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="text-xs font-bold text-slate-900 dark:text-white">Milestones ({detail.milestones.length})</div>
                {canManage && project.status !== 'archived' && (
                  <form onSubmit={handleAddMilestone} className="flex flex-col sm:flex-row gap-2">
                    <input type="text" value={msTitle} onChange={e => setMsTitle(e.target.value)} placeholder="New milestone title..." className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
                    <input type="date" value={msDue} onChange={e => setMsDue(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
                    <button type="submit" disabled={busy === 'ms' || !msTitle.trim()} className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-1">
                      <Plus className="w-3.5 h-3.5" /> Add
                    </button>
                  </form>
                )}
                <div className="space-y-1.5">
                  {detail.milestones.map(m => (
                    <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <button type="button" disabled={!canManage || busy === m.id} onClick={() => handleToggleMs(m)} className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${m.status === 'completed' ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}>
                          {m.status === 'completed' && <CheckCircle2 className="w-3 h-3" />}
                        </button>
                        <span className={`truncate ${m.status === 'completed' ? 'line-through text-slate-400' : 'text-slate-800 dark:text-slate-200'}`}>{m.title}</span>
                        {m.due_date && <span className="text-[10px] font-mono text-slate-400 shrink-0">{m.due_date.slice(0, 10)}</span>}
                      </div>
                      {canManage && (
                        <button type="button" onClick={() => handleDeleteMs(m.id)} aria-label="Delete milestone" className="text-slate-400 hover:text-red-600">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  {detail.milestones.length === 0 && <p className="text-xs text-slate-400">No milestones yet.</p>}
                </div>
              </div>

              {/* Project Dependencies */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="text-xs font-bold text-slate-900 dark:text-white">Upstream Project Dependencies</div>
                {canManage && project.status !== 'archived' && (
                  <form onSubmit={handleAddProjDep} className="flex flex-col sm:flex-row gap-2">
                    <select value={depProjId} onChange={e => setDepProjId(e.target.value)} className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white">
                      <option value="">Depends on project...</option>
                      {allProjects.filter(p => p.id !== projectId).map(p => (
                        <option key={p.id} value={p.id}>{p.project_code} · {p.title} ({p.status})</option>
                      ))}
                    </select>
                    <button type="submit" disabled={busy === 'pdep' || !depProjId} className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold">Link</button>
                  </form>
                )}
                {detail.upstream_dependencies.map(d => (
                  <div key={d.id} className="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <span><span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{d.project_code}</span> · {d.title}</span>
                    {canManage && (
                      <button type="button" onClick={async () => { await hacosApi.removeProjectDependency(d.id); await load(); await onMutated(); }} className="text-slate-400 hover:text-red-600">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* Closure Gate */}
              {canManage && !['completed', 'archived'].includes(project.status) && (
                <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-amber-600" /> Project Closure Gate
                    </div>
                    <HacosStatusBadge
                      label={detail.closure_readiness.ready ? 'Ready to Close' : `${detail.closure_readiness.unverified_task_count} Unverified Task(s)`}
                      tone={detail.closure_readiness.ready ? 'emerald' : 'amber'}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input type="text" value={closureNotes} onChange={e => setClosureNotes(e.target.value)} placeholder="Closure summary notes..." className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
                    <input type="text" value={closureApprovalId} onChange={e => setClosureApprovalId(e.target.value)} placeholder="CEO Approval ID (only if unverified tasks remain)" className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="button" disabled={busy !== null} onClick={handleCloseProject} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold">
                      Complete & Close Project
                    </button>
                    <button type="button" disabled={busy !== null} onClick={handleArchiveProject} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Archive Project
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
