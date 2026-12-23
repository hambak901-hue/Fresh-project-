/**
 * @file src/components/hacos/HacosGovernanceOpsTab.tsx
 * Structured Audit Issues (Phase 2), Mandatory 13-Field Task Handovers (Phase 4),
 * and CEO-Reviewable Proactive Recommendations (Phase 6).
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Lightbulb,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { hacosApi } from '../../lib/hacos/api';
import type {
  HacosAuditIssue,
  HacosAuditIssueStatus,
  HacosAuditIssuesSummary,
  HacosRecommendation,
  HacosTaskHandover,
} from '../../types/hacos';
import { HacosDataPanel } from './HacosDataPanel';
import { HacosStatusBadge } from './HacosStatusBadge';
import { HacosEmptyState, HacosLoadingState } from './HacosStateViews';

interface HacosGovernanceOpsTabProps {
  canManage: boolean;
  canDecideApprovals: boolean;
  refreshSignal: number;
}

type GovSubView = 'issues' | 'recommendations' | 'handovers';

const ISSUE_STATUS_OPTIONS: HacosAuditIssueStatus[] = [
  'open',
  'investigating',
  'awaiting_approval',
  'in_progress',
  'blocked',
  'pending_verification',
  'verified',
  'closed',
  'wont_fix',
];

function sevTone(sev: string): 'red' | 'amber' | 'indigo' | 'slate' {
  if (sev === 'P0' || sev === 'critical') return 'red';
  if (sev === 'P1' || sev === 'high') return 'amber';
  if (sev === 'P2' || sev === 'medium') return 'indigo';
  return 'slate';
}

function stTone(st: string): 'emerald' | 'amber' | 'red' | 'indigo' | 'slate' {
  if (['verified', 'closed', 'approved', 'implemented'].includes(st)) return 'emerald';
  if (['blocked', 'rejected', 'wont_fix'].includes(st)) return 'red';
  if (['awaiting_approval', 'pending_verification', 'in_progress', 'investigating', 'under_review', 'submitted'].includes(st)) return 'amber';
  if (st === 'proposed') return 'indigo';
  return 'slate';
}

export function HacosGovernanceOpsTab({
  canManage,
  canDecideApprovals,
  refreshSignal,
}: HacosGovernanceOpsTabProps) {
  const [subView, setSubView] = useState<GovSubView>('issues');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Audit issues
  const [issues, setIssues] = useState<HacosAuditIssue[]>([]);
  const [summary, setSummary] = useState<HacosAuditIssuesSummary | null>(null);
  const [filterPart, setFilterPart] = useState('');
  const [filterSev, setFilterSev] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterQ, setFilterQ] = useState('');
  const [editingIssueId, setEditingIssueId] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState<HacosAuditIssueStatus>('open');
  const [editEvidence, setEditEvidence] = useState('');
  const [savingIssue, setSavingIssue] = useState(false);

  // Recommendations & handovers
  const [recs, setRecs] = useState<HacosRecommendation[]>([]);
  const [handovers, setHandovers] = useState<HacosTaskHandover[]>([]);
  const [decidingRecId, setDecidingRecId] = useState<string | null>(null);
  const [recNote, setRecNote] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [issRes, recRes, hndRes] = await Promise.all([
        hacosApi.getAuditIssues({
          audit_part: filterPart || undefined,
          severity: filterSev || undefined,
          status: filterStatus || undefined,
          q: filterQ.trim() || undefined,
        }),
        hacosApi.getRecommendations().catch(() => ({ recommendations: [] as HacosRecommendation[] })),
        hacosApi.getHandovers().catch(() => ({ handovers: [] as HacosTaskHandover[] })),
      ]);
      setIssues(issRes.issues || []);
      setSummary(issRes.summary || null);
      setRecs(recRes.recommendations || []);
      setHandovers(hndRes.handovers || []);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to load governance tracker.' });
    } finally {
      setLoading(false);
    }
  }, [filterPart, filterSev, filterStatus, filterQ]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshSignal]);

  const startEditIssue = (iss: HacosAuditIssue) => {
    setEditingIssueId(iss.id);
    setEditStatus(iss.status);
    setEditEvidence(iss.verification_evidence || '');
    setFeedback(null);
  };

  const handleSaveIssue = async (iss: HacosAuditIssue) => {
    if (['verified', 'closed'].includes(editStatus) && editEvidence.trim().length < 12) {
      setFeedback({
        type: 'error',
        text: 'Evidence gate: provide at least 12 characters of verification evidence before marking verified or closed.',
      });
      return;
    }
    setSavingIssue(true);
    setFeedback(null);
    try {
      await hacosApi.updateAuditIssueStatus(iss.id, {
        status: editStatus,
        verification_evidence: editEvidence.trim() || undefined,
      });
      setEditingIssueId(null);
      setFeedback({ type: 'success', text: `Updated ${iss.issue_code} to ${editStatus}.` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update audit issue.' });
    } finally {
      setSavingIssue(false);
    }
  };

  const handleDecideRec = async (rec: HacosRecommendation, status: 'under_review' | 'approved' | 'rejected') => {
    setDecidingRecId(rec.id);
    setFeedback(null);
    try {
      await hacosApi.decideRecommendation(rec.id, {
        status,
        decision_note: recNote.trim() || `Marked ${status} by executive review.`,
      });
      setRecNote('');
      setFeedback({ type: 'success', text: `Recommendation ${rec.rec_code} marked ${status}.` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to record recommendation decision.' });
    } finally {
      setDecidingRecId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { key: 'issues' as const, label: `Audit Issues (${summary?.total ?? issues.length})`, icon: AlertTriangle },
            { key: 'recommendations' as const, label: `Recommendations (${recs.length})`, icon: Lightbulb },
            { key: 'handovers' as const, label: `13-Field Handovers (${handovers.length})`, icon: ClipboardList },
          ].map(t => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setSubView(t.key)}
                className={`px-3 py-1.5 rounded-xl font-semibold flex items-center gap-1.5 transition ${
                  subView === t.key
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={loadAll}
          className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {subView === 'issues' && (
        <HacosDataPanel
          title="Structured Production Audit Issues"
          description="Live findings imported from Audits A–F. No issue may be marked verified or closed without recorded verification evidence."
        >
          <div className="space-y-4">
            {summary && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <p className="text-[10px] font-mono uppercase text-slate-500">Total</p>
                  <p className="text-base font-bold tabular-nums">{summary.total}</p>
                </div>
                <div className="p-2.5 rounded-xl bg-red-50/70 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30">
                  <p className="text-[10px] font-mono uppercase text-red-600 dark:text-red-300">P0 Open</p>
                  <p className="text-base font-bold tabular-nums text-red-700 dark:text-red-300">{summary.p0_open}</p>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30">
                  <p className="text-[10px] font-mono uppercase text-amber-700 dark:text-amber-300">P1 Open</p>
                  <p className="text-base font-bold tabular-nums text-amber-800 dark:text-amber-200">{summary.p1_open}</p>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <p className="text-[10px] font-mono uppercase text-slate-500">Open</p>
                  <p className="text-base font-bold tabular-nums">{summary.open}</p>
                </div>
                <div className="p-2.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30">
                  <p className="text-[10px] font-mono uppercase text-indigo-700 dark:text-indigo-300">CEO Approval</p>
                  <p className="text-base font-bold tabular-nums text-indigo-700 dark:text-indigo-300">{summary.awaiting_approval}</p>
                </div>
                <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30">
                  <p className="text-[10px] font-mono uppercase text-emerald-700 dark:text-emerald-300">Verified</p>
                  <p className="text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{summary.verified_or_closed}</p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={filterQ}
                  onChange={e => setFilterQ(e.target.value)}
                  placeholder="Search code, component, fix..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <select
                value={filterPart}
                onChange={e => setFilterPart(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <option value="">All Audit Parts (A–F)</option>
                {['A', 'B', 'C', 'D', 'E', 'F'].map(p => (
                  <option key={p} value={p}>Part {p}</option>
                ))}
              </select>
              <select
                value={filterSev}
                onChange={e => setFilterSev(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <option value="">All Severities</option>
                <option value="P0">P0 Critical</option>
                <option value="P1">P1 High</option>
                <option value="P2">P2 Medium</option>
                <option value="P3">P3 Low</option>
              </select>
              <select
                value={filterStatus}
                onChange={e => setFilterStatus(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <option value="">All Statuses</option>
                {ISSUE_STATUS_OPTIONS.map(s => (
                  <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                ))}
              </select>
            </div>

            {loading ? (
              <HacosLoadingState label="Loading structured audit issues..." />
            ) : issues.length === 0 ? (
              <HacosEmptyState
                title="No audit issues match filters"
                description="Clear filters or run the directive activation seed to populate audit records."
              />
            ) : (
              <div className="space-y-3">
                {issues.map(iss => {
                  const isEditing = editingIssueId === iss.id;
                  return (
                    <div
                      key={iss.id}
                      className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                            {iss.issue_code}
                          </span>
                          <HacosStatusBadge label={`Part ${iss.audit_part}`} tone="slate" />
                          <HacosStatusBadge label={iss.severity} tone={sevTone(iss.severity)} />
                          <HacosStatusBadge label={iss.department_code} tone="indigo" />
                          <HacosStatusBadge label={iss.status.replace(/_/g, ' ')} tone={stTone(iss.status)} />
                          {iss.requires_ceo_approval && (
                            <HacosStatusBadge label="CEO Approval Req" tone="amber" />
                          )}
                        </div>
                        {canManage && !isEditing && (
                          <button
                            type="button"
                            onClick={() => startEditIssue(iss)}
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Update Status
                          </button>
                        )}
                      </div>

                      <p className="font-bold text-slate-900 dark:text-white">{iss.title}</p>
                      <p className="text-[11px] font-mono text-slate-500">{iss.affected_component}</p>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1 text-[11px]">
                        <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                          <p className="font-semibold text-slate-500 uppercase text-[10px]">Evidence</p>
                          <p className="text-slate-700 dark:text-slate-300 mt-0.5">{iss.evidence_summary}</p>
                        </div>
                        <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                          <p className="font-semibold text-slate-500 uppercase text-[10px]">Business Impact</p>
                          <p className="text-slate-700 dark:text-slate-300 mt-0.5">{iss.business_impact}</p>
                        </div>
                        <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                          <p className="font-semibold text-slate-500 uppercase text-[10px]">Recommended Fix</p>
                          <p className="text-slate-700 dark:text-slate-300 mt-0.5">{iss.recommended_fix}</p>
                        </div>
                      </div>

                      {iss.verification_evidence && !isEditing && (
                        <div className="flex items-start gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-300 pt-1">
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span><strong>Verification evidence:</strong> {iss.verification_evidence}</span>
                        </div>
                      )}

                      {isEditing && (
                        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <select
                              value={editStatus}
                              onChange={e => setEditStatus(e.target.value as HacosAuditIssueStatus)}
                              className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                            >
                              {ISSUE_STATUS_OPTIONS.map(s => (
                                <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={editEvidence}
                              onChange={e => setEditEvidence(e.target.value)}
                              placeholder="Verification evidence (min 12 chars required for verified/closed)"
                              className="sm:col-span-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                            />
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={savingIssue}
                              onClick={() => handleSaveIssue(iss)}
                              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1"
                            >
                              {savingIssue && <Loader2 className="w-3 h-3 animate-spin" />}
                              <span>Save Status</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingIssueId(null)}
                              className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 font-semibold"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </HacosDataPanel>
      )}

      {subView === 'recommendations' && (
        <HacosDataPanel
          title="Proactive CEO-Reviewable Recommendations"
          description="Recommendations generated by Chief of Staff and departments. Never auto-approved or executed without explicit human authorization."
        >
          {recs.length === 0 ? (
            <HacosEmptyState
              title="No recommendations queued"
              description="Proactive recommendations appear here for CEO review."
            />
          ) : (
            <div className="space-y-3 text-xs">
              {canDecideApprovals && (
                <input
                  type="text"
                  value={recNote}
                  onChange={e => setRecNote(e.target.value)}
                  placeholder="Optional executive decision note applied to next Approve / Reject action..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              )}
              {recs.map(rec => (
                <div
                  key={rec.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{rec.rec_code}</span>
                      <HacosStatusBadge label={rec.department_code} tone="indigo" />
                      <HacosStatusBadge label={rec.risk_level} tone={sevTone(rec.risk_level)} />
                      <HacosStatusBadge label={rec.status.replace(/_/g, ' ')} tone={stTone(rec.status)} />
                    </div>
                    {canDecideApprovals && ['proposed', 'under_review'].includes(rec.status) && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={decidingRecId === rec.id}
                          onClick={() => handleDecideRec(rec, 'approved')}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={decidingRecId === rec.id}
                          onClick={() => handleDecideRec(rec, 'rejected')}
                          className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="font-bold text-slate-900 dark:text-white">{rec.title}</p>
                  <p className="text-slate-600 dark:text-slate-400">{rec.summary}</p>
                  <p className="text-slate-700 dark:text-slate-300"><strong>Evidence basis:</strong> {rec.evidence_basis}</p>
                  {rec.linked_issue_code && (
                    <p className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400">
                      Linked Issue: {rec.linked_issue_code}
                      {rec.estimated_cost_usd !== null && rec.estimated_cost_usd !== undefined ? ` • Est. USD $${rec.estimated_cost_usd.toFixed(2)}` : ''}
                      {rec.estimated_cost_ngn !== null && rec.estimated_cost_ngn !== undefined ? ` • Est. NGN ₦${rec.estimated_cost_ngn.toLocaleString()}` : ''}
                    </p>
                  )}
                  {rec.expected_impact && (
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Expected impact: {rec.expected_impact}</span>
                    </p>
                  )}
                  {rec.decision_note && (
                    <p className="text-[11px] font-mono text-slate-500">Decision note: {rec.decision_note}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      )}

      {subView === 'handovers' && (
        <HacosDataPanel
          title="Mandatory 13-Field Task Handovers"
          description="Evidence-backed task handovers between AI specialists, department leads, Chief of Staff, and CEO."
        >
          {handovers.length === 0 ? (
            <HacosEmptyState
              title="No handovers submitted yet"
              description="Once AI employees run on a live model or staff submit structured task completions via the API, handovers with evidence appear here."
            />
          ) : (
            <div className="space-y-3 text-xs">
              {handovers.map(h => (
                <div
                  key={h.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{h.handover_code}</span>
                      <HacosStatusBadge label={h.department_code} tone="indigo" />
                      <HacosStatusBadge label={h.status} tone={stTone(h.status)} />
                    </div>
                    <span className="text-[10px] font-mono text-slate-500">
                      {h.from_actor_type}:{h.from_actor_id} &rarr; {h.to_actor_type}
                    </span>
                  </div>
                  <p className="font-bold text-slate-900 dark:text-white">{h.task_title}</p>
                  <p className="text-slate-600 dark:text-slate-400"><strong>Objective:</strong> {h.objective}</p>
                  <p className="text-slate-700 dark:text-slate-300"><strong>Completed:</strong> {h.work_completed}</p>
                  <p className="text-slate-700 dark:text-slate-300"><strong>Tests:</strong> {h.tests_performed}</p>
                  <p className="text-slate-700 dark:text-slate-300"><strong>Next action:</strong> {h.recommended_next_action}</p>
                  {h.evidence.length > 0 && (
                    <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                      Evidence: {h.evidence.join(' | ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      )}
    </div>
  );
}
