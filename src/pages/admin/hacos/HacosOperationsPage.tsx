/**
 * @file src/pages/admin/hacos/HacosOperationsPage.tsx
 * HACOS Phase X — Production Operations & Continuous Improvement Workbench
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  ClipboardCheck,
  GitPullRequest,
  Rocket,
  CalendarClock,
  FileWarning,
  CheckCircle2,
  RotateCcw,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosOperationsOverviewResponse,
} from '../../../types/hacos';
import { HacosSummaryCards, type HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import {
  HacosAccessDeniedView,
  HacosEmptyState,
  HacosErrorState,
  HacosLoadingState,
} from '../../../components/hacos/HacosStateViews';

interface HacosOperationsPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal?: number;
}

type OpsSubTab = 'incidents' | 'changes' | 'releases' | 'reviews';

export function HacosOperationsPage({
  actor,
  capabilities,
  refreshSignal = 0,
}: HacosOperationsPageProps) {
  const canView = capabilities.can_view_ops ?? hasHacosPermission(actor, 'hacos.ops.view');
  const canManageOps = capabilities.can_manage_ops ?? hasHacosPermission(actor, 'hacos.ops.manage');
  const canManageIncidents =
    capabilities.can_manage_incidents ?? hasHacosPermission(actor, 'hacos.incidents.manage');
  const canManageChanges =
    capabilities.can_manage_changes ?? hasHacosPermission(actor, 'hacos.changes.manage');

  const [tab, setTab] = useState<OpsSubTab>('incidents');
  const [data, setData] = useState<HacosOperationsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Incident form state
  const [incTitle, setIncTitle] = useState('');
  const [incSeverity, setIncSeverity] = useState<'sev1' | 'sev2' | 'sev3' | 'sev4'>('sev3');
  const [incComponent, setIncComponent] = useState('hacos_gateway');
  const [incDept, setIncDept] = useState('OPS');
  const [incSummary, setIncSummary] = useState('');

  // Postmortem form state
  const [pmIncidentId, setPmIncidentId] = useState('');
  const [pmRootCause, setPmRootCause] = useState('');
  const [pmImpact, setPmImpact] = useState('');

  // Change form state
  const [chgTitle, setChgTitle] = useState('');
  const [chgType, setChgType] = useState<'config' | 'migration' | 'deployment' | 'security_patch' | 'ai_policy'>('config');
  const [chgEnv, setChgEnv] = useState<'local' | 'staging' | 'production'>('staging');
  const [chgRisk, setChgRisk] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [chgDept, setChgDept] = useState('TECH');
  const [chgRollback, setChgRollback] = useState('');
  const [chgEvidence, setChgEvidence] = useState('');

  // Release form state
  const [relVersion, setRelVersion] = useState('');
  const [relEnv, setRelEnv] = useState<'staging' | 'production'>('staging');
  const [relChangeId, setRelChangeId] = useState('');
  const [relSummary, setRelSummary] = useState('');
  const [relPassed, setRelPassed] = useState('12');
  const [relFailed, setRelFailed] = useState('0');
  const [relStatus, setRelStatus] = useState('verified');

  // Periodic review form state
  const [revType, setRevType] = useState('access_audit');
  const [revTitle, setRevTitle] = useState('');
  const [revDept, setRevDept] = useState('OPS');
  const [revCadence, setRevCadence] = useState('30');
  const [revNotes, setRevNotes] = useState('');

  const loadOverview = useCallback(async () => {
    if (!canView) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getOperationsOverview();
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load Phase X production operations posture.');
    } finally {
      setLoading(false);
    }
  }, [canView]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  if (!canView) {
    return (
      <HacosAccessDeniedView
        title="Production Operations Restricted"
        message="You require hacos.ops.view permission to view incidents, change records, releases, and periodic reviews."
      />
    );
  }

  if (loading) {
    return <HacosLoadingState label="Loading production operations, change records & operational reviews..." />;
  }

  if (error || !data) {
    return <HacosErrorState message={error || 'Unable to load operations overview.'} onRetry={loadOverview} />;
  }

  const summaryCards: HacosSummaryCardItem[] = [
    {
      id: 'ops-incidents',
      label: 'Open Incidents (SEV-1/2)',
      value: `${data.summary.open_incidents} (${data.summary.high_sev_open_incidents} high)`,
      helper: 'Active operational alerts requiring mitigation or postmortem.',
      icon: AlertOctagon,
      tone: data.summary.high_sev_open_incidents > 0 ? 'amber' : 'emerald',
    },
    {
      id: 'ops-postmortems',
      label: 'Published Postmortems',
      value: String(data.summary.postmortems_published),
      helper: 'Blameless reviews unlocking SEV-1/2 incident closure.',
      icon: FileWarning,
      tone: 'indigo',
    },
    {
      id: 'ops-changes',
      label: 'Pending Change Approvals',
      value: String(data.summary.pending_change_approvals),
      helper: 'Tier 3/4 governance checks awaiting sign-off.',
      icon: GitPullRequest,
      tone: data.summary.pending_change_approvals > 0 ? 'amber' : 'emerald',
    },
    {
      id: 'ops-releases',
      label: 'Verified Releases',
      value: String(data.summary.total_releases),
      helper: `${data.summary.due_or_overdue_reviews} due reviews out of ${data.summary.periodic_reviews_total} scheduled.`,
      icon: Rocket,
      tone: data.summary.due_or_overdue_reviews > 0 ? 'amber' : 'default',
    },
  ];

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('incident_create');
    try {
      const res = await hacosApi.saveOpsIncident({
        title: incTitle,
        severity: incSeverity,
        affected_component: incComponent,
        department_code: incDept,
        summary: incSummary,
      });
      setIncTitle('');
      setIncSummary('');
      setNotice(`Incident ${res.incident.incident_code} logged.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to record incident.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleTransitionIncident = async (
    id: string,
    title: string,
    severity: 'sev1' | 'sev2' | 'sev3' | 'sev4',
    component: string,
    summary: string,
    nextStatus: 'investigating' | 'mitigated' | 'resolved' | 'closed',
    postmortemId?: string | null
  ) => {
    setActionError(null);
    setNotice(null);
    setBusyKey(`inc_${id}`);
    try {
      const res = await hacosApi.saveOpsIncident(
        {
          title,
          severity,
          status: nextStatus,
          affected_component: component,
          summary,
          postmortem_id: postmortemId,
        },
        id
      );
      setNotice(`Incident ${res.incident.incident_code} updated to ${res.incident.status}.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to transition incident.');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePublishPostmortem = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('pm_create');
    try {
      const res = await hacosApi.createOpsPostmortem({
        incident_id: pmIncidentId,
        root_cause_summary: pmRootCause,
        impact_summary: pmImpact,
      });
      setPmRootCause('');
      setPmImpact('');
      setNotice(`Blameless postmortem ${res.postmortem.postmortem_code} published & linked.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to publish postmortem.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('chg_create');
    try {
      const res = await hacosApi.createOpsChange({
        title: chgTitle,
        change_type: chgType,
        target_environment: chgEnv,
        risk_level: chgRisk,
        department_code: chgDept,
        rollback_plan: chgRollback,
        verification_evidence: chgEvidence || undefined,
      });
      setChgTitle('');
      setChgRollback('');
      setChgEvidence('');
      setNotice(
        `Change ${res.change.change_code} logged (${res.change.status}, Tier ${res.change.approval_tier}).`
      );
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to create change record.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleChangeAction = async (id: string, action: 'approve' | 'execute' | 'rollback') => {
    setActionError(null);
    setNotice(null);
    setBusyKey(`chg_${id}_${action}`);
    try {
      const res = await hacosApi.transitionOpsChange(id, { action });
      setNotice(`Change ${res.change.change_code} -> ${res.change.status}.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || `Failed to ${action} change record.`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('rel_create');
    try {
      const res = await hacosApi.saveOpsRelease({
        version_tag: relVersion,
        target_environment: relEnv,
        change_record_id: relChangeId || null,
        test_suite_summary: relSummary,
        tests_passed_count: Number(relPassed || 0),
        tests_failed_count: Number(relFailed || 0),
        status: relStatus,
      });
      setRelVersion('');
      setRelSummary('');
      setNotice(`Release ${res.release.release_code} recorded (${res.release.status}).`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Release verification gate blocked record.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setNotice(null);
    setBusyKey('rev_create');
    try {
      const res = await hacosApi.saveOpsReview({
        review_type: revType,
        title: revTitle,
        department_code: revDept,
        cadence_days: Number(revCadence || 30),
        findings_notes: revNotes || undefined,
      });
      setRevTitle('');
      setRevNotes('');
      setNotice(`Periodic review ${res.periodic_review.review_code} scheduled.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to schedule periodic review.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCompleteReview = async (id: string) => {
    setActionError(null);
    setNotice(null);
    setBusyKey(`rev_done_${id}`);
    try {
      const res = await hacosApi.completeOpsReview(id, {
        findings_notes: 'Verified via Phase X Governance Console.',
      });
      setNotice(`Review ${res.periodic_review.review_code} completed; next due ${res.periodic_review.next_due_at.slice(0, 10)}.`);
      await loadOverview();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to complete periodic review.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <HacosSummaryCards items={summaryCards} />

      {notice && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 text-xs font-medium text-emerald-800 dark:text-emerald-200">
          {notice}
        </div>
      )}
      {actionError && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs font-medium text-rose-800 dark:text-rose-200">
          {actionError}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'incidents', label: 'Incidents & Postmortems' },
            { id: 'changes', label: 'Change Management' },
            { id: 'releases', label: 'Release Readiness' },
            { id: 'reviews', label: 'Periodic Reviews' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              tab === item.id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'incidents' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <HacosDataPanel
            title="Operational Incidents"
            description="SEV-1 and SEV-2 incidents require a published blameless postmortem before closure."
          >
            {canManageIncidents && (
              <form onSubmit={handleCreateIncident} className="space-y-3 mb-5 pb-5 border-b border-slate-200 dark:border-slate-800">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={incTitle}
                    onChange={(e) => setIncTitle(e.target.value)}
                    placeholder="Incident title"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label="Incident Severity"
                      value={incSeverity}
                      onChange={(e) => setIncSeverity(e.target.value as any)}
                      className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      <option value="sev1">SEV-1 Critical</option>
                      <option value="sev2">SEV-2 High</option>
                      <option value="sev3">SEV-3 Moderate</option>
                      <option value="sev4">SEV-4 Minor</option>
                    </select>
                    <input
                      type="text"
                      value={incDept}
                      onChange={(e) => setIncDept(e.target.value)}
                      placeholder="Dept (OPS)"
                      className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                </div>
                <input
                  type="text"
                  required
                  value={incComponent}
                  onChange={(e) => setIncComponent(e.target.value)}
                  placeholder="Affected component (e.g. ai_gateway, wallet_ledger)"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <textarea
                  required
                  rows={2}
                  value={incSummary}
                  onChange={(e) => setIncSummary(e.target.value)}
                  placeholder="Operational impact and triage summary..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <button
                  type="submit"
                  disabled={busyKey === 'incident_create'}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Log Incident
                </button>
              </form>
            )}

            {data.incidents.length === 0 ? (
              <HacosEmptyState
                title="No incidents logged"
                description="All monitored services are operating cleanly with zero recorded operational incidents."
              />
            ) : (
              <div className="space-y-3">
                {data.incidents.map((inc) => (
                  <div
                    key={inc.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        {inc.incident_code} — {inc.title}
                      </div>
                      <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[10px] font-mono uppercase">
                        {inc.severity} · {inc.status} · {inc.department_code}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{inc.summary}</p>
                    <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-slate-500">
                      <span>Component: {inc.affected_component}</span>
                      <span>
                        Postmortem: {inc.postmortem_id ? `Linked (${inc.postmortem_id})` : inc.postmortem_required ? 'Required' : 'Optional'}
                      </span>
                    </div>
                    {canManageIncidents && !['resolved', 'closed'].includes(inc.status) && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {inc.status !== 'mitigated' && (
                          <button
                            type="button"
                            disabled={busyKey === `inc_${inc.id}`}
                            onClick={() =>
                              handleTransitionIncident(
                                inc.id,
                                inc.title,
                                inc.severity,
                                inc.affected_component,
                                inc.summary,
                                'mitigated',
                                inc.postmortem_id
                              )
                            }
                            className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-semibold"
                          >
                            Mark Mitigated
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyKey === `inc_${inc.id}`}
                          onClick={() =>
                            handleTransitionIncident(
                              inc.id,
                              inc.title,
                              inc.severity,
                              inc.affected_component,
                              inc.summary,
                              'resolved',
                              inc.postmortem_id
                            )
                          }
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold"
                        >
                          Resolve Incident
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </HacosDataPanel>

          <HacosDataPanel
            title="Blameless Postmortems"
            description="Root-cause & corrective action records linked to incidents."
          >
            {canManageIncidents && (
              <form onSubmit={handlePublishPostmortem} className="space-y-3 mb-5 pb-5 border-b border-slate-200 dark:border-slate-800">
                <select
                  required
                  aria-label="Target Incident"
                  value={pmIncidentId}
                  onChange={(e) => setPmIncidentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="">Select incident for postmortem...</option>
                  {data.incidents.map((inc) => (
                    <option key={inc.id} value={inc.id}>
                      {inc.incident_code} ({inc.severity}) — {inc.title}
                    </option>
                  ))}
                </select>
                <textarea
                  required
                  rows={2}
                  value={pmRootCause}
                  onChange={(e) => setPmRootCause(e.target.value)}
                  placeholder="Technical root cause summary..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <textarea
                  required
                  rows={2}
                  value={pmImpact}
                  onChange={(e) => setPmImpact(e.target.value)}
                  placeholder="Customer / operational impact & corrective action summary..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <button
                  type="submit"
                  disabled={busyKey === 'pm_create'}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Publish Blameless Postmortem
                </button>
              </form>
            )}

            {data.postmortems.length === 0 ? (
              <HacosEmptyState
                title="No postmortems published"
                description="Blameless root-cause records appear here once authored and linked."
              />
            ) : (
              <div className="space-y-3">
                {data.postmortems.map((pm) => (
                  <div
                    key={pm.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        {pm.postmortem_code} — {pm.title}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono uppercase">
                        {pm.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      <strong className="font-semibold">Root cause:</strong> {pm.root_cause_summary}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      <strong className="font-semibold">Impact:</strong> {pm.impact_summary}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {tab === 'changes' && (
        <HacosDataPanel
          title="Governed Change Control"
          description="Every change mandates a rollback plan; production, migration, and high/critical changes enforce Tier 3/4 approval before execution."
        >
          {canManageChanges && (
            <form onSubmit={handleCreateChange} className="space-y-3 mb-6 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  value={chgTitle}
                  onChange={(e) => setChgTitle(e.target.value)}
                  placeholder="Change summary title"
                  className="md:col-span-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <select
                  aria-label="Change Type"
                  value={chgType}
                  onChange={(e) => setChgType(e.target.value as any)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="config">Config Change</option>
                  <option value="migration">Database Migration</option>
                  <option value="deployment">Code Deployment</option>
                  <option value="security_patch">Security Patch</option>
                  <option value="ai_policy">AI Policy Update</option>
                </select>
                <select
                  aria-label="Target Environment"
                  value={chgEnv}
                  onChange={(e) => setChgEnv(e.target.value as any)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="local">Local</option>
                  <option value="staging">Staging</option>
                  <option value="production">Production (Tier-4 CEO Lock)</option>
                </select>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <select
                  aria-label="Risk Level"
                  value={chgRisk}
                  onChange={(e) => setChgRisk(e.target.value as any)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="low">Low Risk</option>
                  <option value="medium">Medium Risk</option>
                  <option value="high">High Risk (Tier-3 Approval)</option>
                  <option value="critical">Critical Risk (Tier-4 CEO)</option>
                </select>
                <input
                  type="text"
                  value={chgDept}
                  onChange={(e) => setChgDept(e.target.value)}
                  placeholder="Department (TECH)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  value={chgEvidence}
                  onChange={(e) => setChgEvidence(e.target.value)}
                  placeholder="Verification test/check ref (optional)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <textarea
                required
                rows={2}
                value={chgRollback}
                onChange={(e) => setChgRollback(e.target.value)}
                placeholder="Explicit rollback plan (>= 10 characters, e.g. Execute *_rollback.sql and restore prior artifact)..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <button
                type="submit"
                disabled={busyKey === 'chg_create'}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                Submit Change Record
              </button>
            </form>
          )}

          {data.changes.length === 0 ? (
            <HacosEmptyState
              title="No change records submitted"
              description="Log staging or production operational changes here to track Tier 3/4 governance sign-off."
            />
          ) : (
            <div className="space-y-3">
              {data.changes.map((chg) => (
                <div
                  key={chg.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {chg.change_code} — {chg.title}
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[10px] font-mono uppercase">
                      {chg.target_environment} · {chg.risk_level} · Tier {chg.approval_tier} · {chg.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    <strong>Rollback plan:</strong> {chg.rollback_plan}
                  </p>
                  {canManageChanges && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {chg.approval_status === 'pending' && (
                        <button
                          type="button"
                          disabled={busyKey === `chg_${chg.id}_approve`}
                          onClick={() => handleChangeAction(chg.id, 'approve')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                        </button>
                      )}
                      {chg.status !== 'executed' && chg.status !== 'rolled_back' && (
                        <button
                          type="button"
                          disabled={busyKey === `chg_${chg.id}_execute`}
                          onClick={() => handleChangeAction(chg.id, 'execute')}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold"
                        >
                          Execute
                        </button>
                      )}
                      {chg.status === 'executed' && (
                        <button
                          type="button"
                          disabled={busyKey === `chg_${chg.id}_rollback`}
                          onClick={() => handleChangeAction(chg.id, 'rollback')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-semibold"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Record Rollback
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      )}

      {tab === 'releases' && (
        <HacosDataPanel
          title="Release Verification Ledger"
          description="Releases require zero failed tests and production releases require a Tier-4 approved change record."
        >
          {canManageOps && (
            <form onSubmit={handleCreateRelease} className="space-y-3 mb-6 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  value={relVersion}
                  onChange={(e) => setRelVersion(e.target.value)}
                  placeholder="Version tag (e.g. v2026.12.x)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <select
                  aria-label="Release Environment"
                  value={relEnv}
                  onChange={(e) => setRelEnv(e.target.value as any)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="staging">Staging</option>
                  <option value="production">Production</option>
                </select>
                <select
                  aria-label="Release Status"
                  value={relStatus}
                  onChange={(e) => setRelStatus(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="staged">Staged</option>
                  <option value="verified">Verified</option>
                  <option value="approved">Approved</option>
                  <option value="released">Released</option>
                </select>
                <select
                  aria-label="Linked Change Record"
                  value={relChangeId}
                  onChange={(e) => setRelChangeId(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="">No linked change record</option>
                  {data.changes.map((chg) => (
                    <option key={chg.id} value={chg.id}>
                      {chg.change_code} ({chg.approval_status})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  value={relSummary}
                  onChange={(e) => setRelSummary(e.target.value)}
                  placeholder="Test suite summary (tsc, vite build, hacos tests)"
                  className="md:col-span-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  value={relPassed}
                  onChange={(e) => setRelPassed(e.target.value)}
                  placeholder="Passed"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  value={relFailed}
                  onChange={(e) => setRelFailed(e.target.value)}
                  placeholder="Failed"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busyKey === 'rel_create'}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                Record Release Verification
              </button>
            </form>
          )}

          {data.releases.length === 0 ? (
            <HacosEmptyState
              title="No releases recorded"
              description="Staging and production release verification snapshots appear here."
            />
          ) : (
            <div className="space-y-3">
              {data.releases.map((rel) => (
                <div
                  key={rel.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {rel.release_code} · {rel.version_tag} ({rel.target_environment})
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">{rel.test_suite_summary}</div>
                  </div>
                  <div className="text-right text-[11px] font-mono">
                    <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 uppercase">{rel.status}</span>
                    <div className="text-slate-500 mt-1">
                      Passed: {rel.tests_passed_count} · Failed: {rel.tests_failed_count}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      )}

      {tab === 'reviews' && (
        <HacosDataPanel
          title="Periodic Operational & Compliance Reviews"
          description="Recurring RBAC, AI provider, and backup/rollback drills with automated cadence advancement."
        >
          {canManageOps && (
            <form onSubmit={handleCreateReview} className="space-y-3 mb-6 pb-6 border-b border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  value={revTitle}
                  onChange={(e) => setRevTitle(e.target.value)}
                  placeholder="Review cadence title"
                  className="md:col-span-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <select
                  aria-label="Review Type"
                  value={revType}
                  onChange={(e) => setRevType(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="access_audit">Access Audit</option>
                  <option value="ai_provider_audit">AI Provider Audit</option>
                  <option value="backup_restore_drill">Backup Restore Drill</option>
                  <option value="cost_efficiency">Cost Efficiency</option>
                  <option value="security_posture">Security Posture</option>
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={revDept}
                    onChange={(e) => setRevDept(e.target.value)}
                    placeholder="Dept"
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={revCadence}
                    onChange={(e) => setRevCadence(e.target.value)}
                    placeholder="Days"
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>
              <input
                type="text"
                value={revNotes}
                onChange={(e) => setRevNotes(e.target.value)}
                placeholder="Initial checklist notes (optional)"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <button
                type="submit"
                disabled={busyKey === 'rev_create'}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                Schedule Periodic Review
              </button>
            </form>
          )}

          {data.periodic_reviews.length === 0 ? (
            <HacosEmptyState
              title="No periodic reviews scheduled"
              description="Schedule recurring RBAC, backup, or AI cost reviews."
            />
          ) : (
            <div className="space-y-3">
              {data.periodic_reviews.map((rev) => (
                <div
                  key={rev.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                      <CalendarClock className="w-4 h-4 text-indigo-500" />
                      <span>
                        {rev.review_code} — {rev.title}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      Cadence: {rev.cadence_days}d · Owner: {rev.owner_role} · Next Due: {String(rev.next_due_at || '').slice(0, 10)}
                    </div>
                    {rev.findings_notes && (
                      <div className="text-[11px] text-slate-500">{rev.findings_notes}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[10px] font-mono uppercase">
                      {rev.status}
                    </span>
                    {canManageOps && (
                      <button
                        type="button"
                        disabled={busyKey === `rev_done_${rev.id}`}
                        onClick={() => handleCompleteReview(rev.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5" /> Complete Review
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      )}
    </div>
  );
}
export default HacosOperationsPage;
