/**
 * @file src/pages/admin/hacos/HacosApprovalsPage.tsx
 * Phase E — Human / CEO Approval Workflows:
 * Tier 1–4 Queue, Anti-Self-Approval Enforcement, SHA-256 Tamper Lock, Required Rejection Note,
 * Approved Execution & Full Audit History Drawer.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  History,
  Lock,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  Send,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosApproval,
  HacosApprovalDecisionInterpretation,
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
  const canReadAudit = hasHacosPermission(actor, 'hacos.audit.read');

  // Natural-language command bar state
  const [nlPhrase, setNlPhrase] = useState('');
  const [nlNote, setNlNote] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlResult, setNlResult] = useState<HacosApprovalDecisionInterpretation | null>(null);

  // Expanded 8-point summaries
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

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

  // Clarification Ask / Reply modals
  const [clarifyingApproval, setClarifyingApproval] = useState<HacosApproval | null>(null);
  const [clarifyQuestion, setClarifyQuestion] = useState('');
  const [clarifySubmitting, setClarifySubmitting] = useState(false);

  const [replyingApproval, setReplyingApproval] = useState<HacosApproval | null>(null);
  const [clarifyAnswer, setClarifyAnswer] = useState('');
  const [replySubmitting, setReplySubmitting] = useState(false);

  // History drawer
  const [historyApproval, setHistoryApproval] = useState<HacosApproval | null>(null);
  const [historyEntries, setHistoryEntries] = useState<HacosApprovalHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showTechVerify, setShowTechVerify] = useState(false);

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
    setShowTechVerify(false);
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

  const handleInterpretDecision = async (
    e?: React.FormEvent,
    override?: { phrase?: string; approval_id?: string; confirm?: boolean; note?: string }
  ) => {
    if (e) e.preventDefault();
    const phraseToSend = (override?.phrase ?? nlPhrase).trim();
    if (!phraseToSend) return;
    setNlLoading(true);
    setFeedback(null);
    try {
      const res = await hacosApi.interpretApprovalDecision({
        phrase: phraseToSend,
        approval_id: override?.approval_id,
        confirm: override?.confirm,
        note: (override?.note ?? nlNote).trim() || undefined,
        decision_channel: 'natural_language',
      });
      setNlResult(res);
      if (res.executed) {
        setFeedback({ type: 'success', text: res.reply });
        setNlPhrase('');
        setNlNote('');
        await loadApprovals();
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to process natural-language instruction.' });
    } finally {
      setNlLoading(false);
    }
  };

  const handleAskClarification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clarifyingApproval || !clarifyQuestion.trim()) return;
    setClarifySubmitting(true);
    setFeedback(null);
    try {
      const res = await hacosApi.clarifyApproval(clarifyingApproval.id, {
        question: clarifyQuestion.trim(),
        decision_channel: 'queue_ui',
      });
      setFeedback({ type: 'success', text: `Clarification requested for ${res.approval.approval_code}.` });
      setClarifyingApproval(null);
      setClarifyQuestion('');
      await loadApprovals();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to send clarification question.' });
    } finally {
      setClarifySubmitting(false);
    }
  };

  const handleReplyClarification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyingApproval || !clarifyAnswer.trim()) return;
    setReplySubmitting(true);
    setFeedback(null);
    try {
      const res = await hacosApi.respondApprovalClarification(replyingApproval.id, {
        response: clarifyAnswer.trim(),
      });
      setFeedback({ type: 'success', text: `Submitted reply for ${res.approval.approval_code}. Returned to pending review.` });
      setReplyingApproval(null);
      setClarifyAnswer('');
      await loadApprovals();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to submit clarification response.' });
    } finally {
      setReplySubmitting(false);
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds(prev => ({ ...prev, [id]: !prev[id] }));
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

      {/* Natural-Language Decision Command Bar */}
      {canDecide && (
        <HacosDataPanel
          title="Natural-Language Approval Bar"
          description="Type decisions in ordinary English or supported languages (e.g., 'Approve APR-...' or 'Decline APR-... because cost is too high'). Sensitive items always pause for confirmation."
        >
          <form onSubmit={handleInterpretDecision} className="space-y-3 text-xs">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={nlPhrase}
                onChange={e => setNlPhrase(e.target.value)}
                placeholder="Type an instruction, e.g. 'Approve APR-...' or 'Ask for clarification on APR-...'"
                className="flex-1 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
              <button
                type="submit"
                disabled={nlLoading || !nlPhrase.trim()}
                className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                {nlLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>Review Instruction</span>
              </button>
            </div>

            {nlResult && !nlResult.executed && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 space-y-2.5">
                <p className="font-semibold text-amber-900 dark:text-amber-200">{nlResult.reply}</p>
                {nlResult.confirmation_required && nlResult.candidates && nlResult.candidates.length > 0 && (
                  <div className="space-y-2">
                    {nlResult.intent === 'rejected' && (
                      <input
                        type="text"
                        value={nlNote}
                        onChange={e => setNlNote(e.target.value)}
                        placeholder="Required reason for declining..."
                        className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30"
                      />
                    )}
                    {nlResult.candidates.map(cand => (
                      <div key={cand.id} className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">
                            {cand.approval_code} — {cand.plain_summary?.proposed_action || cand.action_type}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400">
                            {cand.plain_summary?.estimated_cost} &bull; {cand.plain_summary?.why_needed || cand.reason}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={nlLoading}
                            onClick={() =>
                              handleInterpretDecision(undefined, {
                                phrase: nlPhrase || `Approve ${cand.approval_code}`,
                                approval_id: cand.id,
                                confirm: true,
                              })
                            }
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                          >
                            Confirm Decision
                          </button>
                          <button
                            type="button"
                            onClick={() => setNlResult(null)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </form>
        </HacosDataPanel>
      )}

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
        description="Plain-English 8-point review queue protecting company spending limits, AI actions, and sensitive releases."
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
              <option value="clarification_requested">Clarification Requested</option>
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
                    const isExpanded = Boolean(expandedIds[app.id]) || app.status === 'pending' || app.status === 'clarification_requested';

                    return (
                      <React.Fragment key={app.id}>
                        <tr>
                          <td className="py-3 pr-4">
                            <div className="flex items-start gap-2">
                              <button
                                type="button"
                                onClick={() => toggleExpand(app.id)}
                                className="mt-0.5 text-slate-500 hover:text-indigo-600"
                                title={isExpanded ? 'Hide 8-point summary' : 'Show 8-point summary'}
                              >
                                {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                              </button>
                              <div>
                                <p className="font-bold text-slate-900 dark:text-white">
                                  <span className="font-mono text-indigo-700 dark:text-indigo-400 mr-1.5">{app.approval_code}</span>
                                  {app.plain_summary?.proposed_action || app.action_type}
                                </p>
                                <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-1 max-w-md">
                                  {app.department_code} &bull; {app.plain_summary?.why_needed || app.reason}
                                </p>
                                {app.decision_channel && app.decision_channel !== 'queue_ui' && (
                                  <p className="text-[10px] text-indigo-600 dark:text-indigo-400 mt-0.5">
                                    Decided via {app.decision_channel.replace(/_/g, ' ')} ({app.decision_language || 'en'})
                                    {app.original_phrase ? ` — "${app.original_phrase}"` : ''}
                                  </p>
                                )}
                              </div>
                            </div>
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
                              {app.plain_summary?.requester || app.requested_by_user_name || app.requested_by_ai_name || app.requested_by_type}
                            </p>
                            <p className="font-mono text-[10px] text-slate-500">
                              {isSelfRequest ? 'Your Submission (Self-Approval Blocked)' : `Req role: ${app.required_role}`}
                            </p>
                          </td>
                          <td className="py-3 pr-4">
                            <HacosStatusBadge
                              label={app.status.replace(/_/g, ' ')}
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
                              {(app.status === 'pending' || app.status === 'clarification_requested') && (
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
                                  {canAct && app.status === 'pending' && (
                                    <button
                                      type="button"
                                      onClick={() => { setClarifyingApproval(app); setClarifyQuestion(''); }}
                                      className="px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                                    >
                                      <HelpCircle className="w-3 h-3" />
                                      <span>Ask Question</span>
                                    </button>
                                  )}
                                  {app.status === 'clarification_requested' && (
                                    <button
                                      type="button"
                                      onClick={() => { setReplyingApproval(app); setClarifyAnswer(''); }}
                                      className="px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                                    >
                                      <MessageSquare className="w-3 h-3" />
                                      <span>Reply to Question</span>
                                    </button>
                                  )}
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
                        {isExpanded && app.plain_summary && (
                          <tr className="bg-slate-50/70 dark:bg-slate-950/60">
                            <td colSpan={5} className="px-4 py-3">
                              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-[11px]">
                                <div>
                                  <span className="font-semibold text-slate-500 block">1. Who Asked</span>
                                  <span className="text-slate-800 dark:text-slate-200">{app.plain_summary.requester}</span>
                                </div>
                                <div>
                                  <span className="font-semibold text-slate-500 block">2. Proposed Action</span>
                                  <span className="text-slate-800 dark:text-slate-200">{app.plain_summary.proposed_action}</span>
                                </div>
                                <div>
                                  <span className="font-semibold text-slate-500 block">3. Why Needed</span>
                                  <span className="text-slate-800 dark:text-slate-200">{app.plain_summary.why_needed}</span>
                                </div>
                                <div>
                                  <span className="font-semibold text-slate-500 block">4. Cost Estimate</span>
                                  <span className="text-slate-800 dark:text-slate-200">{app.plain_summary.estimated_cost}</span>
                                </div>
                                <div>
                                  <span className="font-semibold text-amber-600 block">5. Risks</span>
                                  <span className="text-slate-800 dark:text-slate-200">{app.plain_summary.risks}</span>
                                </div>
                                <div>
                                  <span className="font-semibold text-emerald-600 block">6. If Approved</span>
                                  <span className="text-slate-800 dark:text-slate-200">{app.plain_summary.impact_if_approved}</span>
                                </div>
                                <div>
                                  <span className="font-semibold text-red-600 block">7. If Rejected</span>
                                  <span className="text-slate-800 dark:text-slate-200">{app.plain_summary.impact_if_rejected}</span>
                                </div>
                                <div>
                                  <span className="font-semibold text-indigo-600 block">8. Reversibility</span>
                                  <span className="text-slate-800 dark:text-slate-200">{app.plain_summary.reversibility}</span>
                                </div>
                              </div>
                              {(app.clarification_question || app.clarification_response) && (
                                <div className="mt-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-1 text-[11px]">
                                  {app.clarification_question && (
                                    <p className="text-amber-900 dark:text-amber-200">
                                      <strong>Reviewer Question:</strong> {app.clarification_question}
                                    </p>
                                  )}
                                  {app.clarification_response && (
                                    <p className="text-emerald-800 dark:text-emerald-300">
                                      <strong>Requester Answer:</strong> {app.clarification_response}
                                    </p>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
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

      {/* ASK CLARIFICATION MODAL */}
      {clarifyingApproval && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleAskClarification}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Ask Question: {clarifyingApproval.approval_code}
              </h4>
              <button type="button" onClick={() => setClarifyingApproval(null)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              {clarifyingApproval.plain_summary?.proposed_action || clarifyingApproval.action_type}
            </p>
            <div>
              <label className="block font-semibold mb-1">Question for Requester</label>
              <textarea
                rows={3}
                required
                value={clarifyQuestion}
                onChange={e => setClarifyQuestion(e.target.value)}
                placeholder="Ask what is needed before you decide..."
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setClarifyingApproval(null)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button type="submit" disabled={clarifySubmitting} className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold flex items-center gap-1.5">
                {clarifySubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Send Question</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REPLY TO CLARIFICATION MODAL */}
      {replyingApproval && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleReplyClarification}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Reply to Question: {replyingApproval.approval_code}
              </h4>
              <button type="button" onClick={() => setReplyingApproval(null)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            {replyingApproval.clarification_question && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200">
                <strong>Reviewer asked:</strong> {replyingApproval.clarification_question}
              </div>
            )}
            <div>
              <label className="block font-semibold mb-1">Your Explanation</label>
              <textarea
                rows={3}
                required
                value={clarifyAnswer}
                onChange={e => setClarifyAnswer(e.target.value)}
                placeholder="Provide clear context so the reviewer can finalize their decision..."
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setReplyingApproval(null)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button type="submit" disabled={replySubmitting} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5">
                {replySubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Submit Reply</span>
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
                Decision Timeline: {historyApproval.approval_code}
              </h4>
              <button type="button" onClick={() => setHistoryApproval(null)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            {historyApproval.plain_summary && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px]">
                <p><strong>Proposed Action:</strong> {historyApproval.plain_summary.proposed_action}</p>
                <p><strong>Cost:</strong> {historyApproval.plain_summary.estimated_cost}</p>
                <p><strong>Reversibility:</strong> {historyApproval.plain_summary.reversibility}</p>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase text-slate-500">Activity Timeline</p>
              {historyLoading ? (
                <HacosLoadingState label="Loading approval audit timeline..." />
              ) : historyEntries.length === 0 ? (
                <p className="text-slate-500 italic">No transitions logged yet.</p>
              ) : (
                historyEntries.map(h => (
                  <div key={h.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {(h.from_status || 'submitted').replace(/_/g, ' ')} &rarr; {h.to_status.replace(/_/g, ' ')}
                      </p>
                      <p className="text-[11px] text-slate-500">{h.actor_name || h.actor_type} {h.note ? `• ${h.note}` : ''}</p>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500">{new Date(h.created_at).toLocaleString()}</span>
                  </div>
                ))
              )}
            </div>

            {canReadAudit && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowTechVerify(v => !v)}
                  className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{showTechVerify ? 'Hide Technical Verification Details' : 'Show Technical Verification Details'}</span>
                </button>

                {showTechVerify && (
                  <>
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
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
