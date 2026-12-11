/**
 * @file src/pages/admin/hacos/HacosCustomerServicePage.tsx
 * Phase M — Customer Service Intelligence, Grounded Triage & Human-Approved Reply Dispatch.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Headset,
  SearchCheck,
  FileEdit,
  CheckCircle2,
  XCircle,
  AlertTriangle,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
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

  const [selectedTicketId, setSelectedTicketId] = useState('');
  const [triageSubject, setTriageSubject] = useState('');
  const [draftGuidance, setDraftGuidance] = useState('');
  const [escTargetDept, setEscTargetDept] = useState('OPS');
  const [escReason, setEscReason] = useState('');

  const canTriage = Boolean(capabilities.can_triage_cs ?? hasHacosPermission(actor, 'hacos.cs.triage'));
  const canApproveReply = Boolean(capabilities.can_approve_cs_reply ?? hasHacosPermission(actor, 'hacos.cs.approve_reply'));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getCustomerServiceOverview();
      setData(res);
      if (res.tickets?.[0]) {
        setSelectedTicketId(prev => prev || res.tickets[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Customer Service Intelligence.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleTriage = async (e: React.FormEvent) => {
    e.preventDefault();
    const tid = selectedTicketId.trim() || 'manual-ticket';
    setBusyId('triage');
    setFeedback(null);
    try {
      await hacosApi.triageCustomerTicket({
        ticket_id: tid,
        subject: triageSubject.trim() || undefined,
      });
      setFeedback({ type: 'success', text: `Ticket ${tid} triaged with PII masking & Phase H citations.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Triage blocked.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    const tid = selectedTicketId.trim() || 'manual-ticket';
    setBusyId('draft');
    setFeedback(null);
    try {
      const res = await hacosApi.createCsReplyDraft({
        ticket_id: tid,
        subject: triageSubject.trim() || undefined,
        guidance: draftGuidance.trim() || undefined,
      });
      setDraftGuidance('');
      setFeedback({ type: 'success', text: `Reply draft ${res.reply_draft.draft_code} queued for human approval.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to create reply draft.' });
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
        review_notes: decision === 'approve' ? 'Human CS review verified' : 'Returned for revision',
      });
      setFeedback({ type: 'success', text: decision === 'approve' ? 'Reply approved and dispatched.' : 'Reply draft rejected.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to review draft.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleEscalate = async (e: React.FormEvent) => {
    e.preventDefault();
    const tid = selectedTicketId.trim() || 'manual-ticket';
    if (!escReason.trim()) return;
    setBusyId('escalate');
    setFeedback(null);
    try {
      const res = await hacosApi.escalateCsTicket({
        ticket_id: tid,
        target_department_code: escTargetDept,
        severity: 'high',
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

  if (loading) return <HacosLoadingState label="Loading Customer Service Intelligence..." />;
  if (error || !data) return <HacosErrorState message={error || 'Customer Service overview unavailable.'} onRetry={loadOverview} />;

  const summary = data.summary;

  const cards: HacosSummaryCardItem[] = [
    { id: 'tickets', label: 'Open Support Tickets', value: summary.open_tickets_count, helper: 'Live customer queue (PII masked)', icon: Headset, tone: 'indigo' },
    { id: 'analyses', label: 'Grounded Triages', value: summary.analyses_count, helper: 'Phase H cited classifications', icon: SearchCheck, tone: 'default' },
    { id: 'pending', label: 'Drafts Awaiting Approval', value: summary.pending_reply_drafts, helper: `${summary.approved_replies_sent} human-approved sent`, icon: FileEdit, tone: summary.pending_reply_drafts > 0 ? 'amber' : 'emerald' },
    { id: 'escalations', label: 'Open Escalations', value: summary.open_escalations, helper: 'Linked to Phase I alerts', icon: AlertTriangle, tone: summary.open_escalations > 0 ? 'amber' : 'emerald' },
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

      {canTriage && (
        <HacosDataPanel
          title="Ticket Triage, Knowledge Draft Composer & Escalation"
          description="All AI drafts enforce requires_human_review=true; AI cannot auto-dispatch replies or execute wallet refunds."
        >
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <form onSubmit={handleTriage} className="space-y-2.5">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">Ticket Identifier & Context</label>
              {data.tickets.length > 0 ? (
                <select
                  value={selectedTicketId}
                  onChange={e => setSelectedTicketId(e.target.value)}
                  aria-label="Select support ticket"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {data.tickets.map(t => (
                    <option key={t.id} value={t.id}>{t.masked_customer} · {t.subject}</option>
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
                placeholder="Optional topic / inquiry focus"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={busyId === 'triage'}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold whitespace-nowrap"
              >
                Run Grounded Triage
              </button>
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
                className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap"
              >
                Generate Review Draft
              </button>
            </form>

            <form onSubmit={handleEscalate} className="space-y-2.5">
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">Escalate to Operations / Finance</label>
              <select
                value={escTargetDept}
                onChange={e => setEscTargetDept(e.target.value)}
                aria-label="Target escalation department"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                <option value="OPS">OPS — Fulfilment & Operations</option>
                <option value="FIN">FIN — Finance & Treasury</option>
                <option value="TECH">TECH — Infrastructure</option>
                <option value="COMP">COMP — Compliance</option>
              </select>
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel title="Human-Approval Reply Queue" description="Replies only dispatch after explicit human staff verification.">
          {data.reply_drafts.length === 0 ? (
            <HacosEmptyState title="No reply drafts queued" description="Generate a reply draft above to review citations before dispatch." />
          ) : (
            <div className="space-y-3">
              {data.reply_drafts.map(d => (
                <div key={d.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">{d.draft_code} · Ticket {d.ticket_id}</span>
                    <HacosStatusBadge
                      label={d.status.replace(/_/g, ' ')}
                      tone={d.status === 'approved_sent' ? 'emerald' : d.status === 'rejected' ? 'red' : 'amber'}
                    />
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">{d.draft_text}</p>
                  {canApproveReply && d.status === 'pending_approval' && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyId === d.id}
                        onClick={() => handleReviewDraft(d.id, 'approve')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve & Dispatch</span>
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
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>

        <HacosDataPanel title="PII-Masked Triage Analyses & Escalations" description="Customer identities are cryptographically masked in all CS records.">
          {data.analyses.length === 0 && data.escalations.length === 0 ? (
            <HacosEmptyState title="No triage logs yet" description="Run a ticket triage above to classify intent, SLA risk, and KB citations." />
          ) : (
            <div className="space-y-3">
              {data.analyses.map(a => (
                <div key={a.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{a.masked_customer_label} · {a.intent_category}</span>
                    <HacosStatusBadge label={`SLA ${a.sla_risk}`} tone={a.sla_risk === 'high' ? 'red' : 'amber'} />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">{a.grounded_summary}</p>
                </div>
              ))}
              {data.escalations.map(esc => (
                <div key={esc.id} className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-amber-800 dark:text-amber-300">{esc.escalation_code} → {esc.target_department_code}</span>
                    <HacosStatusBadge label={esc.severity} tone="red" />
                  </div>
                  <p className="text-[11px] text-amber-900 dark:text-amber-200">{esc.reason}</p>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      </div>
    </div>
  );
}
