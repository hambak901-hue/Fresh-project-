/**
 * @file src/pages/admin/hacos/HacosApprovalsPage.tsx
 * Phase E — Human / CEO Approval Workflows:
 * Tier 1–4 Queue, Anti-Self-Approval Enforcement, SHA-256 Tamper Lock, Required Rejection Note,
 * Approved Execution & Full Audit History Drawer.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  CheckCircle2,
  XCircle,
  Play,
  History,
  Plus,
  ShieldAlert,
  Lock,
  X,
  Loader2,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosApproval,
  HacosApprovalHistoryEntry,
  HacosDepartment,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosApprovalsPageProps {
  actor: HacosActorContext;
  refreshSignal: number;
}

export function HacosApprovalsPage({ actor, refreshSignal }: HacosApprovalsPageProps) {
  const [approvals, setApprovals] = useState<HacosApproval[]>([]);
  const [total, setTotal] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [hardBlockedActions, setHardBlockedActions] = useState<string[]>([]);
  const [departments, setDepartments] = useState<HacosDepartment[]>([]);

  const [statusFilter, setStatusFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canDecide = hasHacosPermission(actor, 'hacos.approvals.decide');

  // New Request modal
  const [newOpen, setNewOpen] = useState(false);
  const [reqActionType, setReqActionType] = useState('ai_employee_activate');
  const [reqResourceType, setReqResourceType] = useState('ai_employee');
  const [reqResourceId, setReqResourceId] = useState('');
  const [reqDept, setReqDept] = useState('OPS');
  const [reqTier, setReqTier] = useState(2);
  const [reqRisk, setReqRisk] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [reqReason, setReqReason] = useState('');
  const [reqSubmitting, setReqSubmitting] = useState(false);

  // Decision modal (Approve / Reject with note)
  const [decidingApproval, setDecidingApproval] = useState<HacosApproval | null>(null);
  const [decisionType, setDecisionType] = useState<'approved' | 'rejected'>('approved');
  const [decisionNote, setDecisionNote] = useState('');
  const [deciding, setDeciding] = useState(false);

  // History drawer
  const [historyApproval, setHistoryApproval] = useState<HacosApproval | null>(null);
  const [historyEntries, setHistoryEntries] = useState<HacosApprovalHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [executingId, setExecutingId] = useState<string | null>(null);

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, orgRes] = await Promise.all([
        hacosApi.getApprovals({
          status: statusFilter || undefined,
          department: deptFilter || undefined,
          tier: tierFilter ? Number(tierFilter) : undefined,
          page,
        }),
        hacosApi.getOrganization().catch(() => null),
      ]);
      setApprovals(res.approvals || []);
      setTotal(res.total || 0);
      setPendingCount(res.pending_count || 0);
      setHardBlockedActions(res.hard_blocked_ai_actions || []);
      if (orgRes?.departments) {
        setDepartments(orgRes.departments);
        if (orgRes.departments.length > 0) {
          setReqDept(prev => (orgRes.departments.some(d => d.dept_code === prev) ? prev : orgRes.departments[0].dept_code));
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load governance approvals queue.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, deptFilter, tierFilter, page]);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals, refreshSignal]);

  const handleCreateApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    setReqSubmitting(true);
    setFeedback(null);
    try {
      const res = await hacosApi.createApproval({
        action_type: reqActionType.trim(),
        resource_type: reqResourceType.trim(),
        resource_id: reqResourceId.trim() || undefined,
        department_code: reqDept,
        tier: Number(reqTier),
        risk_level: reqRisk,
        reason: reqReason.trim(),
        payload_snapshot: {
          submitted_from: 'hacos_approvals_console',
          resource_id: reqResourceId.trim() || null,
        },
      });
      setNewOpen(false);
      setReqReason('');
      setReqResourceId('');
      setFeedback({ type: 'success', text: `Submitted approval ${res.approval.approval_code} (SHA-256 locked).` });
      await loadApprovals();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to submit approval request.' });
    } finally {
      setReqSubmitting(false);
    }
  };

  const openDecisionModal = (app: HacosApproval, decision: 'approved' | 'rejected') => {
    setDecidingApproval(app);
    setDecisionType(decision);
    setDecisionNote('');
  };

  const handleSubmitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decidingApproval) return;
    setDeciding(true);
    setFeedback(null);
    try {
      await hacosApi.decideApproval(decidingApproval.id, {
        decision: decisionType,
        note: decisionNote.trim() || undefined,
      });
      setFeedback({
        type: 'success',
        text: `${decidingApproval.approval_code} marked as ${decisionType}.`,
      });
      setDecidingApproval(null);
      await loadApprovals();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Decision failed.' });
    } finally {
      setDeciding(false);
    }
  };

  const handleCancel = async (app: HacosApproval) => {
    setFeedback(null);
    try {
      await hacosApi.cancelApproval(app.id, 'Cancelled by governance reviewer');
      setFeedback({ type: 'success', text: `Cancelled ${app.approval_code}.` });
      await loadApprovals();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to cancel approval.' });
    }
  };

  const handleExecute = async (app: HacosApproval) => {
    setExecutingId(app.id);
    setFeedback(null);
    try {
      const res = await hacosApi.executeApproval(app.id);
      setFeedback({
        type: 'success',
        text: `Executed ${res.approval.approval_code} after SHA-256 payload verification.`,
      });
      await loadApprovals();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Execution blocked or failed.' });
    } finally {
      setExecutingId(null);
    }
  };

  const openHistory = async (app: HacosApproval) => {
    setHistoryApproval(app);
    setHistoryLoading(true);
    try {
      const res = await hacosApi.getApprovalHistory(app.id);
      setHistoryApproval(res.approval);
      setHistoryEntries(res.history || []);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to load approval history.' });
    } finally {
      setHistoryLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Hard-Blocked AI Actions Banner */}
      <div className="p-4 rounded-xl bg-slate-900 dark:bg-slate-950 border border-slate-800 text-slate-200 text-xs space-y-2">
        <div className="flex items-center gap-2 font-bold text-amber-300">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>Hard-Blocked AI Actions &amp; Anti-Self-Approval Policy</span>
        </div>
        <p className="text-slate-300">
          Requesters can never approve or execute their own submissions. Tier 4 &amp; critical approvals require verified CEO authority.
          All approved payloads are sealed with SHA-256 and verified before execution.
        </p>
        {hardBlockedActions.length > 0 && (
          <p className="text-[11px] font-mono text-slate-400">
            AI Hard-Blocked Actions: {hardBlockedActions.join(', ')}
          </p>
        )}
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
        title={`Governance Approval Workflows (${total}) — ${pendingCount} Pending`}
        description="Tier 1–4 human & CEO review queue protecting high-risk operations, budget exceptions, and supervised AI actions."
        actions={
          <button
            type="button"
            onClick={() => setNewOpen(true)}
            className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Request</span>
          </button>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <select
              value={statusFilter}
              onChange={e => { setPage(1); setStatusFilter(e.target.value); }}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved (Ready to Execute)</option>
              <option value="executed">Executed</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
              <option value="expired">Expired</option>
            </select>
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
              value={tierFilter}
              onChange={e => { setPage(1); setTierFilter(e.target.value); }}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="">All Approval Tiers</option>
              <option value="1">Tier 1 — Operational</option>
              <option value="2">Tier 2 — Department Head</option>
              <option value="3">Tier 3 — Chief of Staff / Executive</option>
              <option value="4">Tier 4 — CEO Authority Only</option>
            </select>
          </div>

          {loading ? (
            <HacosLoadingState label="Loading approval queue..." />
          ) : error ? (
            <HacosErrorState message={error} onRetry={loadApprovals} />
          ) : approvals.length === 0 ? (
            <HacosEmptyState
              title="No Approval Requests Found"
              description="Submit a Tier 1–4 governance approval request or trigger a budget increase exception."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-4">Request</th>
                    <th className="py-2.5 pr-4">Tier &amp; Risk</th>
                    <th className="py-2.5 pr-4">Requester</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                  {approvals.map(app => {
                    const isSelfRequest = app.requested_by_user_id === actor.user_id;
                    const needsCeo = app.tier >= 4 || app.risk_level === 'critical' || app.required_role === 'ceo';
                    const blockedByCeoLock = needsCeo && !actor.is_ceo;
                    const canAct = canDecide && !isSelfRequest && !blockedByCeoLock;

                    return (
                      <tr key={app.id}>
                        <td className="py-3 pr-4">
                          <p className="font-bold text-slate-900 dark:text-white">
                            <span className="font-mono text-indigo-700 dark:text-indigo-400 mr-1.5">{app.approval_code}</span>
                            {app.action_type}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-1 max-w-md">
                            {app.department_code} &bull; {app.reason}
                          </p>
                        </td>
                        <td className="py-3 pr-4">
                          <div className="flex items-center gap-1.5">
                            <HacosStatusBadge label={`Tier ${app.tier}`} tone={app.tier >= 4 ? 'red' : 'indigo'} />
                            <HacosStatusBadge
                              label={app.risk_level}
                              tone={app.risk_level === 'critical' || app.risk_level === 'high' ? 'red' : 'amber'}
                            />
                          </div>
                        </td>
                        <td className="py-3 pr-4 text-[11px]">
                          <p className="font-semibold text-slate-800 dark:text-slate-200">
                            {app.requested_by_user_name || app.requested_by_ai_name || app.requested_by_type}
                          </p>
                          <p className="font-mono text-[10px] text-slate-500">
                            {isSelfRequest ? 'Your Submission (Self-Approval Blocked)' : `Req role: ${app.required_role}`}
                          </p>
                        </td>
                        <td className="py-3 pr-4">
                          <HacosStatusBadge
                            label={app.status}
                            tone={
                              app.status === 'executed' || app.status === 'approved'
                                ? 'emerald'
                                : app.status === 'rejected' || app.status === 'failed'
                                ? 'red'
                                : 'amber'
                            }
                          />
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                            {app.status === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  disabled={!canAct}
                                  title={
                                    isSelfRequest
                                      ? 'Anti-self-approval: requester cannot approve own submission'
                                      : blockedByCeoLock
                                      ? 'Tier 4 / Critical requests require CEO authority'
                                      : 'Approve request'
                                  }
                                  onClick={() => openDecisionModal(app, 'approved')}
                                  className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Approve</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={!canAct}
                                  onClick={() => openDecisionModal(app, 'rejected')}
                                  className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>Reject</span>
                                </button>
                                {(isSelfRequest || actor.is_ceo) && (
                                  <button
                                    type="button"
                                    onClick={() => handleCancel(app)}
                                    className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold"
                                  >
                                    Cancel
                                  </button>
                                )}
                              </>
                            )}
                            {app.status === 'approved' && (
                              <button
                                type="button"
                                disabled={!canAct || executingId === app.id}
                                title={
                                  isSelfRequest
                                    ? 'Anti-self-execution: requester cannot execute own approval'
                                    : blockedByCeoLock
                                    ? 'CEO required for execution'
                                    : 'Verify SHA-256 & Execute'
                                }
                                onClick={() => handleExecute(app)}
                                className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                              >
                                {executingId === app.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                                <span>Execute Approved</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openHistory(app)}
                              className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <History className="w-3 h-3" />
                              <span>History</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </HacosDataPanel>

      {/* NEW REQUEST MODAL */}
      {newOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateApproval}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Submit Governance Approval Request</h4>
              <button type="button" onClick={() => setNewOpen(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Action Type</label>
                <input
                  type="text"
                  required
                  value={reqActionType}
                  onChange={e => setReqActionType(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Department</label>
                <select value={reqDept} onChange={e => setReqDept(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  {departments.map(d => (
                    <option key={d.dept_code} value={d.dept_code}>{d.dept_code} — {d.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Resource Type</label>
                <input type="text" required value={reqResourceType} onChange={e => setReqResourceType(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Resource ID (optional)</label>
                <input type="text" value={reqResourceId} onChange={e => setReqResourceId(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Approval Tier</label>
                <select value={reqTier} onChange={e => setReqTier(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value={1}>Tier 1 — Operational</option>
                  <option value={2}>Tier 2 — Department Head</option>
                  <option value={3}>Tier 3 — Chief of Staff</option>
                  <option value={4}>Tier 4 — CEO Required</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Risk Level</label>
                <select value={reqRisk} onChange={e => setReqRisk(e.target.value as 'low' | 'medium' | 'high' | 'critical')} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical (CEO Only)</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">Business Justification / Reason</label>
              <textarea
                rows={3}
                required
                value={reqReason}
                onChange={e => setReqReason(e.target.value)}
                placeholder="Explain action scope, safeguards, and operational necessity..."
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setNewOpen(false)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button type="submit" disabled={reqSubmitting} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5">
                {reqSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Submit Request</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* APPROVE / REJECT MODAL */}
      {decidingApproval && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitDecision}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {decisionType === 'approved' ? 'Approve Request' : 'Reject Request'}: {decidingApproval.approval_code}
              </h4>
              <button type="button" onClick={() => setDecidingApproval(null)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Action: <strong>{decidingApproval.action_type}</strong> ({decidingApproval.department_code})
            </p>
            <div>
              <label className="block font-semibold mb-1">
                {decisionType === 'rejected' ? 'Rejection Reason (Required)' : 'Approval Note (Optional)'}
              </label>
              <textarea
                rows={3}
                required={decisionType === 'rejected'}
                value={decisionNote}
                onChange={e => setDecisionNote(e.target.value)}
                placeholder={decisionType === 'rejected' ? 'State why this request is denied...' : 'Reviewed safeguards and budget impact.'}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDecidingApproval(null)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button
                type="submit"
                disabled={deciding}
                className={`px-4 py-2 rounded-xl text-white font-semibold flex items-center gap-1.5 ${
                  decisionType === 'approved' ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-red-600 hover:bg-red-500'
                }`}
              >
                {deciding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm {decisionType === 'approved' ? 'Approval' : 'Rejection'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* HISTORY & SHA-256 TAMPER INSPECTOR MODAL */}
      {historyApproval && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-xl w-full p-6 space-y-4 text-xs shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Audit History &amp; Payload Integrity: {historyApproval.approval_code}
              </h4>
              <button type="button" onClick={() => setHistoryApproval(null)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 font-mono text-[11px]">
              <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-semibold">
                <Lock className="w-3.5 h-3.5" />
                <span>Payload SHA-256 Seal</span>
              </div>
              <p className="break-all text-slate-600 dark:text-slate-400">{historyApproval.payload_sha256}</p>
            </div>

            <div>
              <p className="text-[11px] font-mono uppercase text-slate-500 mb-1">Locked Payload Snapshot</p>
              <pre className="p-3 rounded-xl bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto">
                {JSON.stringify(historyApproval.payload_snapshot, null, 2)}
              </pre>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-mono uppercase text-slate-500">State Transition Log</p>
              {historyLoading ? (
                <HacosLoadingState label="Loading approval audit timeline..." />
              ) : historyEntries.length === 0 ? (
                <p className="text-slate-500 italic">No transitions logged yet.</p>
              ) : (
                historyEntries.map(h => (
                  <div key={h.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {h.from_status || 'init'} &rarr; {h.to_status}
                      </p>
                      <p className="text-[11px] text-slate-500">{h.actor_name || h.actor_type} {h.note ? `• ${h.note}` : ''}</p>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500">{new Date(h.created_at).toLocaleString()}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
