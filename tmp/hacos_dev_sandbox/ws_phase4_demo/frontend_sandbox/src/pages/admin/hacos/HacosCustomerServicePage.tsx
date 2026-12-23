/**
 * @file src/pages/admin/hacos/HacosCustomerServicePage.tsx
 * Phase M — Customer Service Intelligence, Strict PII Masking, Grounded Triage,
 * Human-Approved Reply Dispatch with Delivery Verification & Escalation Resolution.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Headset,
  SearchCheck,
  FileEdit,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Eye,
  Edit3,
  ShieldAlert,
  Search,
  Send,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosCsTicketContextResponse,
  HacosCustomerServiceOverviewResponse,
} from '../../../types/hacos';
import { HacosSummaryCards, HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosCustomerServicePageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

export function HacosCustomerServicePage({
  actor,
  capabilities,
  refreshSignal,
}: HacosCustomerServicePageProps) {
  const [data, setData] = useState<HacosCustomerServiceOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedTicketId, setSelectedTicketId] = useState('');
  const [triageSubject, setTriageSubject] = useState('');
  const [draftGuidance, setDraftGuidance] = useState('');
  const [escTargetDept, setEscTargetDept] = useState('OPS');
  const [escSeverity, setEscSeverity] = useState<'medium' | 'high' | 'critical'>('high');
  const [escReason, setEscReason] = useState('');

  // Draft editing state (for pending & rejected drafts)
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editingDraftText, setEditingDraftText] = useState('');

  // Ticket history drawer state
  const [ticketCtx, setTicketCtx] = useState<HacosCsTicketContextResponse | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});

  const canTriage = Boolean(capabilities.can_triage_cs ?? hasHacosPermission(actor, 'hacos.cs.triage'));
  const canApproveReply = Boolean(capabilities.can_approve_cs_reply ?? hasHacosPermission(actor, 'hacos.cs.approve_reply'));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getCustomerServiceOverview({
        search: searchTerm.trim() || undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
      });
      setData(res);
      if (res.tickets?.[0]) {
        setSelectedTicketId(prev => prev || res.tickets[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Customer Service Intelligence.');
    } finally {
      setLoading(false);
    }
  }, [searchTerm, statusFilter]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const openTicketContext = async (tid: string, revealPii = false) => {
    if (!tid) return;
    setBusyId(`ctx_${tid}`);
    setFeedback(null);
    try {
      const res = await hacosApi.getCsTicketContext(tid, revealPii);
      setTicketCtx(res);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to load ticket context.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleTriage = async (e: React.FormEvent) => {
    e.preventDefault();
    const tid = selectedTicketId.trim();
    if (!tid) {
      setFeedback({ type: 'error', text: 'Select or enter a ticket ID first.' });
      return;
    }
    setBusyId('triage');
    setFeedback(null);
    try {
      const res = await hacosApi.triageCustomerTicket({
        ticket_id: tid,
        subject: triageSubject.trim() || undefined,
      });
      setFeedback({
        type: 'success',
        text: `Triaged as ${res.analysis.intent_category} (${res.analysis.sla_risk} SLA risk → ${res.analysis.recommended_department || 'CS'}).`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Triage blocked.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    const tid = selectedTicketId.trim();
    if (!tid) {
      setFeedback({ type: 'error', text: 'Select or enter a ticket ID first.' });
      return;
    }
    setBusyId('draft');
    setFeedback(null);
    try {
      const res = await hacosApi.createCsReplyDraft({
        ticket_id: tid,
        subject: triageSubject.trim() || undefined,
        guidance: draftGuidance.trim() || undefined,
      });
      setDraftGuidance('');
      setFeedback({ type: 'success', text: `Reply draft ${res.reply_draft.draft_code} queued for human approval (PII scrubbed).` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to create reply draft.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEditedDraft = async (draftId: string) => {
    if (!editingDraftText.trim()) return;
    setBusyId(`edit_${draftId}`);
    setFeedback(null);
    try {
      await hacosApi.editCsReplyDraft(draftId, {
        draft_text: editingDraftText.trim(),
        resubmit: true,
        review_notes: 'Revised and resubmitted for human approval',
      });
      setEditingDraftId(null);
      setEditingDraftText('');
      setFeedback({ type: 'success', text: 'Draft updated and resubmitted for approval.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to update draft.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleReviewDraft = async (draftId: string, decision: 'approve' | 'reject') => {
    setBusyId(draftId);
    setFeedback(null);
    try {
      await hacosApi.approveCsReplyDraft(draftId, {
        decision,
        edited_text: editingDraftId === draftId ? editingDraftText.trim() || undefined : undefined,
        review_notes: decision === 'approve' ? 'Human CS review verified' : 'Returned for revision',
      });
      if (editingDraftId === draftId) {
        setEditingDraftId(null);
        setEditingDraftText('');
      }
      setFeedback({
        type: 'success',
        text: decision === 'approve' ? 'Reply approved, delivered, and recorded in ticket history.' : 'Reply draft rejected — edit & resubmit anytime.',
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to review or dispatch draft.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleEscalate = async (e: React.FormEvent) => {
    e.preventDefault();
    const tid = selectedTicketId.trim();
    if (!tid || !escReason.trim()) return;
    setBusyId('escalate');
    setFeedback(null);
    try {
      const res = await hacosApi.escalateCsTicket({
        ticket_id: tid,
        target_department_code: escTargetDept,
        severity: escSeverity,
        reason: escReason.trim(),
      });
      setEscReason('');
      setFeedback({ type: 'success', text: `Escalated (${res.escalation.escalation_code}) to ${escTargetDept} & Command Centre.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Escalation failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateEscalation = async (escId: string, status: 'acknowledged' | 'resolved') => {
    setBusyId(`esc_${escId}`);
    setFeedback(null);
    try {
      await hacosApi.updateCsEscalation(escId, {
        status,
        resolution_notes: resolutionNotes[escId]?.trim() || (status === 'resolved' ? 'Issue investigated and resolved.' : 'Acknowledged by owning department.'),
      });
      setFeedback({ type: 'success', text: `Escalation marked ${status}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update escalation.' });
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <HacosLoadingState label="Loading Customer Service Intelligence..." />;
  if (error || !data) return <HacosErrorState message={error || 'Customer Service overview unavailable.'} onRetry={loadOverview} />;

  const summary = data.summary;

  const cards: HacosSummaryCardItem[] = [
    {
      id: 'tickets',
      label: 'Open Support Tickets',
      value: summary.open_tickets_count,
      helper: 'PII scrubbed in queue & AI prompts',
      icon: Headset,
      tone: 'indigo',
    },
    {
      id: 'analyses',
      label: 'Grounded Triages',
      value: summary.analyses_count,
      helper: '10-category intent & KB citations',
      icon: SearchCheck,
      tone: 'default',
    },
    {
      id: 'pending',
      label: 'Drafts Awaiting Review',
      value: summary.pending_reply_drafts,
      helper: `${summary.approved_replies_sent} sent · ${summary.failed_dispatches ?? 0} failed`,
      icon: FileEdit,
      tone: (summary.failed_dispatches ?? 0) > 0 || summary.pending_reply_drafts > 0 ? 'amber' : 'emerald',
    },
    {
      id: 'escalations',
      label: 'Open Escalations',
      value: summary.open_escalations,
      helper: `${summary.resolved_escalations ?? 0} resolved`,
      icon: AlertTriangle,
      tone: summary.open_escalations > 0 ? 'amber' : 'emerald',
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

      {canTriage && (
        <HacosDataPanel
          title="Ticket Triage, Knowledge Draft Composer & Escalation"
          description="Personal data (emails, phone numbers, NIN/BVN, account numbers) is automatically scrubbed before AI processing. Human approval is required before any reply is sent."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  placeholder="Search tickets..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] text-slate-900 dark:text-white"
                />
              </div>
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
                aria-label="Filter tickets by status"
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] text-slate-900 dark:text-white"
              >
                <option value="all">All statuses</option>
                <option value="open">Open</option>
                <option value="pending">Pending</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
              </select>
            </div>
          }
        >
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <form onSubmit={handleTriage} className="space-y-2.5">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">Ticket Identifier &amp; Context</label>
              {data.tickets.length > 0 ? (
                <select
                  value={selectedTicketId}
                  onChange={e => setSelectedTicketId(e.target.value)}
                  aria-label="Select support ticket"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {data.tickets.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.masked_customer} · {t.subject}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={selectedTicketId}
                  onChange={e => setSelectedTicketId(e.target.value)}
                  placeholder="Ticket ID (e.g. TKT-101)"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              )}
              <input
                type="text"
                value={triageSubject}
                onChange={e => setTriageSubject(e.target.value)}
                placeholder="Optional focus note (PII scrubbed)"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={busyId === 'triage'}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold whitespace-nowrap"
                >
                  Run Grounded Triage
                </button>
                {selectedTicketId && (
                  <button
                    type="button"
                    disabled={busyId === `ctx_${selectedTicketId}`}
                    onClick={() => openTicketContext(selectedTicketId, false)}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                  >
                    <Eye className="w-3.5 h-3.5" /> View History
                  </button>
                )}
              </div>
            </form>

            <form onSubmit={handleCreateDraft} className="space-y-2.5">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">Knowledge-Cited Reply Draft</label>
              <textarea
                value={draftGuidance}
                onChange={e => setDraftGuidance(e.target.value)}
                rows={3}
                placeholder="Guidance or policy query for draft synthesis..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={busyId === 'draft'}
                className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold whitespace-nowrap"
              >
                Generate Review Draft
              </button>
            </form>

            <form onSubmit={handleEscalate} className="space-y-2.5">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">Escalate to Operations / Finance</label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={escTargetDept}
                  onChange={e => setEscTargetDept(e.target.value)}
                  aria-label="Target escalation department"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="OPS">OPS — Operations</option>
                  <option value="FIN">FIN — Finance</option>
                  <option value="TECH">TECH — Infrastructure</option>
                  <option value="COMP">COMP — Compliance</option>
                  <option value="ACAD">ACAD — Academy</option>
                </select>
                <select
                  value={escSeverity}
                  onChange={e => setEscSeverity(e.target.value as 'medium' | 'high' | 'critical')}
                  aria-label="Escalation severity"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="medium">Medium (24h SLA)</option>
                  <option value="high">High (8h SLA)</option>
                  <option value="critical">Critical (2h SLA)</option>
                </select>
              </div>
              <input
                type="text"
                value={escReason}
                onChange={e => setEscReason(e.target.value)}
                placeholder="Escalation reason"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={busyId === 'escalate' || !escReason.trim()}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
              >
                Escalate Ticket
              </button>
            </form>
          </div>
        </HacosDataPanel>
      )}

      {ticketCtx && (
        <HacosDataPanel
          title={`Ticket Context: ${ticketCtx.ticket.ticket_number || ticketCtx.ticket.id}`}
          description={`${ticketCtx.ticket.masked_customer} · Status: ${ticketCtx.ticket.status} · ${ticketCtx.ticket.pii_revealed ? 'Unmasked (audit logged)' : 'PII Masked'}`}
          actions={
            <div className="flex items-center gap-2">
              {canApproveReply && !ticketCtx.ticket.pii_revealed && (
                <button
                  type="button"
                  onClick={() => openTicketContext(ticketCtx.ticket.id, true)}
                  className="px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 text-[11px] font-semibold flex items-center gap-1"
                >
                  <ShieldAlert className="w-3.5 h-3.5" /> Reveal PII (Audited)
                </button>
              )}
              <button
                type="button"
                onClick={() => setTicketCtx(null)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300"
              >
                Close
              </button>
            </div>
          }
        >
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
              <p className="text-xs font-bold text-slate-900 dark:text-white">{ticketCtx.ticket.subject}</p>
              <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">{ticketCtx.ticket.description}</p>
            </div>
            {ticketCtx.replies.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Conversation History ({ticketCtx.replies.length})</p>
                {ticketCtx.replies.map(rep => (
                  <div
                    key={rep.id}
                    className={`p-2.5 rounded-xl border text-xs ${
                      rep.is_staff
                        ? 'bg-indigo-50/70 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <p className="text-[10px] font-mono text-slate-500 mb-1">
                      {rep.is_staff ? 'Support Staff' : ticketCtx.ticket.masked_customer} · {rep.created_at}
                    </p>
                    <p className="text-slate-800 dark:text-slate-200 whitespace-pre-line">{rep.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </HacosDataPanel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel title="Human-Approval Reply Queue" description="Replies only dispatch after explicit human staff verification. Rejected drafts can be edited and resubmitted.">
          {data.reply_drafts.length === 0 ? (
            <HacosEmptyState title="No reply drafts queued" description="Generate a reply draft above to review citations before dispatch." />
          ) : (
            <div className="space-y-3">
              {data.reply_drafts.map(d => {
                const isEditing = editingDraftId === d.id;
                const delivery = d.delivery_status || (d.status === 'approved_sent' ? 'sent' : d.status === 'rejected' ? 'rejected' : 'pending_approval');
                return (
                  <div key={d.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                        {d.draft_code} · Ticket {d.ticket_id}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {delivery === 'dispatch_failed' && (
                          <HacosStatusBadge label="Dispatch failed" tone="red" />
                        )}
                        <HacosStatusBadge
                          label={delivery === 'sent' ? 'Sent' : d.status.replace(/_/g, ' ')}
                          tone={delivery === 'sent' ? 'emerald' : d.status === 'rejected' || delivery === 'dispatch_failed' ? 'red' : 'amber'}
                        />
                      </div>
                    </div>

                    {d.delivery_error && (
                      <p className="text-[11px] text-red-600 dark:text-red-400">{d.delivery_error}</p>
                    )}

                    {isEditing ? (
                      <textarea
                        rows={4}
                        value={editingDraftText}
                        onChange={e => setEditingDraftText(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                      />
                    ) : (
                      <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">{d.draft_text}</p>
                    )}

                    {(d.citations || []).length > 0 && (
                      <p className="text-[10px] font-mono text-slate-500">
                        Sources: {(d.citations || []).map(c => c.doc_code || c.title || 'KB').join(', ')}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {(d.status === 'pending_approval' || d.status === 'rejected') && canTriage && (
                        isEditing ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === `edit_${d.id}`}
                              onClick={() => handleSaveEditedDraft(d.id)}
                              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center gap-1"
                            >
                              <Send className="w-3.5 h-3.5" /> Save &amp; Resubmit
                            </button>
                            <button
                              type="button"
                              onClick={() => { setEditingDraftId(null); setEditingDraftText(''); }}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => { setEditingDraftId(d.id); setEditingDraftText(d.draft_text); }}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Edit
                          </button>
                        )
                      )}
                      {canApproveReply && d.status === 'pending_approval' && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => handleReviewDraft(d.id, 'approve')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{delivery === 'dispatch_failed' ? 'Retry Dispatch' : 'Approve & Dispatch'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => handleReviewDraft(d.id, 'reject')}
                            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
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

        <HacosDataPanel title="PII-Masked Triage Analyses & Escalations" description="Customer identities and sensitive values inside ticket text are automatically scrubbed.">
          {data.analyses.length === 0 && data.escalations.length === 0 ? (
            <HacosEmptyState title="No triage logs yet" description="Run a ticket triage above to classify intent, SLA risk, and KB citations." />
          ) : (
            <div className="space-y-3">
              {data.analyses.map(a => (
                <div key={a.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs flex-wrap">
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {a.masked_customer_label} · {a.intent_category.replace(/_/g, ' ')}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {a.recommended_department && (
                        <HacosStatusBadge label={`→ ${a.recommended_department}`} tone="indigo" />
                      )}
                      <HacosStatusBadge label={`SLA ${a.sla_risk}`} tone={a.sla_risk === 'critical' || a.sla_risk === 'high' ? 'red' : 'amber'} />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">{a.grounded_summary}</p>
                  {a.suggested_next_action && (
                    <p className="text-[11px] text-slate-700 dark:text-slate-300">Next: {a.suggested_next_action}</p>
                  )}
                  {a.uncertainty_note && (
                    <p className="text-[10px] text-amber-600 dark:text-amber-400">{a.uncertainty_note}</p>
                  )}
                </div>
              ))}
              {data.escalations.map(esc => (
                <div key={esc.id} className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs flex-wrap">
                    <span className="font-mono font-bold text-amber-800 dark:text-amber-300">
                      {esc.escalation_code} → {esc.target_department_code}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <HacosStatusBadge label={esc.severity} tone={esc.severity === 'critical' ? 'red' : 'amber'} />
                      <HacosStatusBadge label={esc.status} tone={esc.status === 'resolved' ? 'emerald' : esc.status === 'acknowledged' ? 'indigo' : 'amber'} />
                    </div>
                  </div>
                  <p className="text-[11px] text-amber-900 dark:text-amber-200">{esc.reason}</p>
                  {esc.resolution_notes && (
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300">Resolution: {esc.resolution_notes}</p>
                  )}
                  {canTriage && esc.status !== 'resolved' && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <input
                        type="text"
                        value={resolutionNotes[esc.id] || ''}
                        onChange={e => setResolutionNotes(prev => ({ ...prev, [esc.id]: e.target.value }))}
                        placeholder="Resolution note..."
                        className="flex-1 min-w-[140px] px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-950 text-[11px] text-slate-900 dark:text-white"
                      />
                      {esc.status === 'open' && (
                        <button
                          type="button"
                          disabled={busyId === `esc_${esc.id}`}
                          onClick={() => handleUpdateEscalation(esc.id, 'acknowledged')}
                          className="px-2.5 py-1 rounded-lg border border-amber-400 text-[11px] font-semibold text-amber-800 dark:text-amber-200"
                        >
                          Acknowledge
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === `esc_${esc.id}`}
                        onClick={() => handleUpdateEscalation(esc.id, 'resolved')}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                      >
                        Resolve
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      </div>
    </div>
  );
}
