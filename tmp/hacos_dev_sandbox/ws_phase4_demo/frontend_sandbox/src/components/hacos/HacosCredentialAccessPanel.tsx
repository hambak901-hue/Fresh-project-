/**
 * @file src/components/hacos/HacosCredentialAccessPanel.tsx
 * HACOS Phase AC-3 — CEO-Controlled Credential Access, Temporary Grants,
 * Approval Queue, Secret Reference Catalog & MR CRIS Developer Authority Panel.
 * Zero raw secret values are displayed or transmitted here.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Bot,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { hacosApi } from '../../lib/hacos/api';
import type {
  HacosActorContext,
  HacosCredentialAccessLevel,
  HacosCredentialAccessOverviewResponse,
  HacosCredentialAccessRequest,
  HacosCredentialEnvironment,
  HacosCredentialIdentityType,
} from '../../types/hacos';
import { HacosDataPanel } from './HacosDataPanel';
import { HacosStatusBadge, type HacosBadgeTone } from './HacosStatusBadge';
import { HacosConfirmDialog } from './HacosConfirmDialog';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from './HacosStateViews';

interface HacosCredentialAccessPanelProps {
  actor: HacosActorContext;
  refreshSignal: number;
  onFeedback: (fb: { type: 'success' | 'error'; text: string }) => void;
}

const ACCESS_LEVEL_LABELS: Record<HacosCredentialAccessLevel, string> = {
  metadata_only: 'Metadata Only',
  read_status: 'Read Status',
  use_only: 'Use Only (via ref)',
  scoped_ops: 'Scoped Ops',
};

const OUTCOME_TONE: Record<string, HacosBadgeTone> = {
  allowed: 'emerald',
  denied_unapproved: 'amber',
  denied_expired: 'amber',
  denied_revoked: 'red',
  denied_scope: 'amber',
  denied_boundary: 'red',
  denied_secret_exposure: 'red',
};

export function HacosCredentialAccessPanel({
  actor,
  refreshSignal,
  onFeedback,
}: HacosCredentialAccessPanelProps) {
  const [data, setData] = useState<HacosCredentialAccessOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Direct Grant Form (CEO-only)
  const [grantIdentityValue, setGrantIdentityValue] = useState('ai_employee::aie_e00a6ce5f3687c');
  const [grantCategory, setGrantCategory] = useState('ai_inference');
  const [grantEnv, setGrantEnv] = useState<HacosCredentialEnvironment>('staging');
  const [grantLevel, setGrantLevel] = useState<HacosCredentialAccessLevel>('read_status');
  const [grantDuration, setGrantDuration] = useState(60);
  const [grantTaskRef, setGrantTaskRef] = useState('');
  const [grantReason, setGrantReason] = useState('');
  const [grantRefs, setGrantRefs] = useState<string[]>([]);
  const [grantSaving, setGrantSaving] = useState(false);

  // Submit Request Form (MR CRIS or other identity)
  const [reqIdentityValue, setReqIdentityValue] = useState('ai_employee::aie_e00a6ce5f3687c');
  const [reqCategory, setReqCategory] = useState('ai_inference');
  const [reqEnv, setReqEnv] = useState<HacosCredentialEnvironment>('staging');
  const [reqLevel, setReqLevel] = useState<HacosCredentialAccessLevel>('read_status');
  const [reqDuration, setReqDuration] = useState(60);
  const [reqTaskRef, setReqTaskRef] = useState('');
  const [reqAffectedSystem, setReqAffectedSystem] = useState('Runware AI Provider Gateway');
  const [reqJustification, setReqJustification] = useState('');
  const [reqSaving, setReqSaving] = useState(false);

  // Decision controls for pending requests
  const [decisionModalReq, setDecisionModalReq] = useState<HacosCredentialAccessRequest | null>(null);
  const [decisionMode, setDecisionMode] = useState<'approve' | 'restrict_approve' | 'reject'>('approve');
  const [decisionLevel, setDecisionLevel] = useState<HacosCredentialAccessLevel>('read_status');
  const [decisionDuration, setDecisionDuration] = useState(30);
  const [decisionNote, setDecisionNote] = useState('');

  // Revoke confirm dialog
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; code: string; label: string } | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getCredentialAccessOverview();
      setData(res);
      if (res.assignable_identities.length > 0 && !grantIdentityValue) {
        const first = res.assignable_identities[0];
        setGrantIdentityValue(`${first.identity_type}::${first.identity_id}`);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load credential access governance overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const grantCategoryRefs = useMemo(() => {
    if (!data) return [];
    return data.secret_references.filter(r => r.category_key === grantCategory);
  }, [data, grantCategory]);

  const toggleGrantRef = (secretId: string) => {
    setGrantRefs(prev =>
      prev.includes(secretId) ? prev.filter(id => id !== secretId) : [...prev, secretId]
    );
  };

  const handleAssignGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !actor.is_ceo) return;
    const [rawType, ...rest] = grantIdentityValue.split('::');
    const identityId = rest.join('::');
    const match = data.assignable_identities.find(
      i => i.identity_type === rawType && i.identity_id === identityId
    );
    if (!identityId || !grantReason.trim()) {
      onFeedback({ type: 'error', text: 'Select an identity and provide a reason for the grant.' });
      return;
    }
    setGrantSaving(true);
    try {
      const res = await hacosApi.assignCredentialGrant({
        identity_type: rawType as HacosCredentialIdentityType,
        identity_id: identityId,
        identity_label: match?.label || identityId,
        department_code: match?.department_code || undefined,
        category_key: grantCategory,
        secret_ref_ids: grantRefs,
        environment: grantEnv,
        access_level: grantLevel,
        task_reference: grantTaskRef.trim() || undefined,
        reason: grantReason.trim(),
        duration_minutes: grantDuration,
      });
      onFeedback({ type: 'success', text: res.message || `Temporary grant ${res.grant.grant_code} issued.` });
      setGrantReason('');
      setGrantTaskRef('');
      setGrantRefs([]);
      await loadOverview();
    } catch (err: any) {
      onFeedback({ type: 'error', text: err?.message || 'Unable to assign credential grant.' });
    } finally {
      setGrantSaving(false);
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const [rawType, ...rest] = reqIdentityValue.split('::');
    const identityId = rest.join('::');
    const match = data.assignable_identities.find(
      i => i.identity_type === rawType && i.identity_id === identityId
    );
    if (!reqTaskRef.trim() || !reqJustification.trim() || !reqAffectedSystem.trim()) {
      onFeedback({ type: 'error', text: 'Task reference, affected system, and justification are required.' });
      return;
    }
    setReqSaving(true);
    try {
      const refsForCat = data.secret_references
        .filter(r => r.category_key === reqCategory)
        .map(r => r.secret_id);
      const res = await hacosApi.createCredentialAccessRequest({
        requester_identity_type: rawType as HacosCredentialIdentityType,
        requester_identity_id: identityId,
        requester_label: match?.label || identityId,
        task_reference: reqTaskRef.trim(),
        category_key: reqCategory,
        secret_ref_ids: refsForCat,
        justification: reqJustification.trim(),
        affected_system: reqAffectedSystem.trim(),
        environment: reqEnv,
        requested_access_level: reqLevel,
        requested_duration_minutes: reqDuration,
      });
      onFeedback({
        type: 'success',
        text: res.message || `Request ${res.request.request_code} submitted for CEO review.`,
      });
      setReqTaskRef('');
      setReqJustification('');
      await loadOverview();
    } catch (err: any) {
      onFeedback({ type: 'error', text: err?.message || 'Unable to submit credential access request.' });
    } finally {
      setReqSaving(false);
    }
  };

  const openDecision = (req: HacosCredentialAccessRequest, mode: 'approve' | 'restrict_approve' | 'reject') => {
    setDecisionModalReq(req);
    setDecisionMode(mode);
    setDecisionLevel(mode === 'restrict_approve' ? 'read_status' : req.requested_access_level);
    setDecisionDuration(mode === 'restrict_approve' ? Math.min(30, req.requested_duration_minutes) : req.requested_duration_minutes);
    setDecisionNote('');
  };

  const submitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionModalReq) return;
    setBusyId(decisionModalReq.id);
    try {
      const res = await hacosApi.decideCredentialAccessRequest(decisionModalReq.id, {
        decision: decisionMode,
        approved_access_level: decisionMode === 'reject' ? undefined : decisionLevel,
        approved_duration_minutes: decisionMode === 'reject' ? undefined : decisionDuration,
        decision_note: decisionNote.trim() || undefined,
      });
      onFeedback({
        type: 'success',
        text: res.message || `Decision (${decisionMode}) recorded for ${decisionModalReq.request_code}.`,
      });
      setDecisionModalReq(null);
      await loadOverview();
    } catch (err: any) {
      onFeedback({ type: 'error', text: err?.message || 'Unable to record CEO decision.' });
    } finally {
      setBusyId(null);
    }
  };

  const confirmRevokeGrant = async () => {
    if (!revokeTarget) return;
    setBusyId(revokeTarget.id);
    try {
      const res = await hacosApi.revokeCredentialGrant(revokeTarget.id, 'Revoked via CEO Credential Access console');
      onFeedback({ type: 'success', text: res.message || `Grant ${revokeTarget.code} revoked.` });
      setRevokeTarget(null);
      await loadOverview();
    } catch (err: any) {
      onFeedback({ type: 'error', text: err?.message || 'Unable to revoke credential grant.' });
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) return <HacosLoadingState label="Loading CEO credential access governance..." />;
  if (error) return <HacosErrorState message={error} onRetry={loadOverview} />;
  if (!data) return null;

  const { summary, mr_cris_profile: mrCris, requests, grants, secret_references: refs, history, categories } = data;
  const pendingRequests = requests.filter(r => r.status === 'pending');

  return (
    <div className="space-y-5">
      {/* KPI Overview */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { label: 'Pending Approvals', value: summary.pending_requests, icon: Clock },
          { label: 'Active Grants', value: summary.active_grants, icon: ShieldCheck },
          { label: 'Categories', value: summary.total_categories, icon: KeyRound },
          { label: 'Secret Refs (Meta)', value: summary.total_secret_references, icon: Lock },
          { label: 'Denied Attempts', value: summary.denied_attempts_recent, icon: Ban },
        ].map(kpi => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-2"
            >
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{kpi.label}</p>
                <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">{kpi.value}</p>
              </div>
              <Icon className="w-4 h-4 text-slate-400 shrink-0" />
            </div>
          );
        })}
      </div>

      {/* MR CRIS Developer Authority Exception Profile */}
      <HacosDataPanel
        title={`MR CRIS Developer Exception — ${mrCris.employee_code} (${mrCris.department_code})`}
        description="Scoped internal AI developer authority using CEO-approved temporary secret references. Interactive login remains permanently blocked."
        actions={
          <button
            type="button"
            onClick={loadOverview}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/30 space-y-1.5">
            <p className="font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
              <Bot className="w-3.5 h-3.5" />
              Approved Capabilities (After CEO Grant)
            </p>
            <ul className="space-y-1 text-emerald-700 dark:text-emerald-200">
              <li>Inspect approved config metadata & status</li>
              <li>Request task-scoped credential grants</li>
              <li>Execute approved diagnostic & dev tools via ref ID</li>
              <li>Auto-revoke on expiry or instant CEO cancel</li>
            </ul>
          </div>
          <div className="p-3.5 rounded-xl bg-red-50/70 dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/30 space-y-1.5">
            <p className="font-semibold text-red-800 dark:text-red-300 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              Unconditional Hard Blocks
            </p>
            <ul className="space-y-1 text-red-700 dark:text-red-200">
              <li>Interactive login permanently disabled</li>
              <li>Zero raw secrets, .env browsing, shell, SFTP, SSH</li>
              <li>No wallet, transfer, payout, or ledger mutations</li>
              <li>No customer KYC/identity or role/policy edits</li>
            </ul>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Login Status</span>
              <HacosStatusBadge tone="red" label="login_blocked = true" />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Raw Secret Exposure</span>
              <HacosStatusBadge tone="emerald" label="Never Exposed" />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Approval Required</span>
              <HacosStatusBadge tone="amber" label="CEO Mandatory" />
            </div>
            <p className="text-[11px] text-slate-500 font-mono truncate">ID: {mrCris.identity_id}</p>
          </div>
        </div>
      </HacosDataPanel>

      {/* Pending Requests Approval Queue */}
      <HacosDataPanel
        title={`CEO Credential Approval Queue (${pendingRequests.length} Pending)`}
        description="Every restricted credential use request displays task, category, environment, permission level, duration, and justification before approval."
      >
        {requests.length === 0 ? (
          <HacosEmptyState
            title="No credential access requests yet"
            description="Requests submitted for MR CRIS or other identities will appear here for CEO approval, restriction, or rejection."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                  <th className="py-2.5 px-3 font-semibold">Code / Task</th>
                  <th className="py-2.5 px-3 font-semibold">Identity</th>
                  <th className="py-2.5 px-3 font-semibold">Category / Env</th>
                  <th className="py-2.5 px-3 font-semibold">Scope / Duration</th>
                  <th className="py-2.5 px-3 font-semibold">Justification</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">CEO Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {requests.map(req => (
                  <tr key={req.id}>
                    <td className="py-2.5 px-3 align-top">
                      <p className="font-mono font-semibold text-slate-900 dark:text-white">{req.request_code}</p>
                      <p className="text-[11px] text-slate-500">{req.task_reference}</p>
                    </td>
                    <td className="py-2.5 px-3 align-top">
                      <p className="font-medium text-slate-900 dark:text-white">{req.requester_label}</p>
                      <p className="text-[11px] text-slate-500">{req.requester_identity_type}</p>
                    </td>
                    <td className="py-2.5 px-3 align-top">
                      <p className="font-mono text-[11px] text-slate-800 dark:text-slate-200">{req.category_key}</p>
                      <p className="text-[11px] text-slate-500">{req.environment} · {req.affected_system}</p>
                    </td>
                    <td className="py-2.5 px-3 align-top whitespace-nowrap">
                      <p className="font-medium">{ACCESS_LEVEL_LABELS[req.requested_access_level]}</p>
                      <p className="text-[11px] text-slate-500">{req.requested_duration_minutes} mins</p>
                    </td>
                    <td className="py-2.5 px-3 align-top max-w-xs text-slate-600 dark:text-slate-300">
                      {req.justification}
                    </td>
                    <td className="py-2.5 px-3 align-top">
                      <HacosStatusBadge
                        tone={
                          req.status === 'approved'
                            ? 'emerald'
                            : req.status === 'restricted_approved'
                            ? 'amber'
                            : req.status === 'rejected' || req.status === 'expired'
                            ? 'red'
                            : 'indigo'
                        }
                        label={req.status.replace('_', ' ')}
                      />
                    </td>
                    <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                      {req.status === 'pending' && actor.is_ceo ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDecision(req, 'approve')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => openDecision(req, 'restrict_approve')}
                            className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold"
                          >
                            Restrict
                          </button>
                          <button
                            type="button"
                            onClick={() => openDecision(req, 'reject')}
                            className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                          >
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500">{req.decided_by_name || (actor.is_ceo ? '—' : 'CEO only')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </HacosDataPanel>

      {/* CEO Decision Inline Panel */}
      {decisionModalReq && (
        <HacosDataPanel
          title={`Confirm CEO Decision — ${decisionModalReq.request_code}`}
          description={`Action: ${decisionMode.replace('_', ' ').toUpperCase()} for ${decisionModalReq.requester_label} (${decisionModalReq.category_key}/${decisionModalReq.environment})`}
        >
          <form onSubmit={submitDecision} className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            {decisionMode !== 'reject' && (
              <>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Approved Level</span>
                  <select
                    value={decisionLevel}
                    onChange={e => setDecisionLevel(e.target.value as HacosCredentialAccessLevel)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    {Object.entries(ACCESS_LEVEL_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Duration (minutes)</span>
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    value={decisionDuration}
                    onChange={e => setDecisionDuration(Number(e.target.value) || 30)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </label>
              </>
            )}
            <label className={`space-y-1 ${decisionMode === 'reject' ? 'md:col-span-3' : ''}`}>
              <span className="font-semibold text-slate-700 dark:text-slate-300">Decision Note (no secrets)</span>
              <input
                type="text"
                value={decisionNote}
                onChange={e => setDecisionNote(e.target.value)}
                placeholder="Reason or restriction scope..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </label>
            <div className="md:col-span-3 flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDecisionModalReq(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === decisionModalReq.id}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                {decisionMode === 'reject' ? <XCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                {busyId === decisionModalReq.id ? 'Saving...' : 'Confirm Decision'}
              </button>
            </div>
          </form>
        </HacosDataPanel>
      )}

      {/* Dual Forms: Submit Request & Direct CEO Grant */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel
          title="Submit Credential Access Request"
          description="Request task-scoped access for MR CRIS (AIDEV/DEV) or another authorized identity. Always requires CEO approval before use."
        >
          <form onSubmit={handleCreateRequest} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Identity</span>
                <select
                  value={reqIdentityValue}
                  onChange={e => setReqIdentityValue(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  {data.assignable_identities.map(i => (
                    <option key={`${i.identity_type}::${i.identity_id}`} value={`${i.identity_type}::${i.identity_id}`}>
                      {i.label} [{i.identity_type}]
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Category</span>
                <select
                  value={reqCategory}
                  onChange={e => setReqCategory(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  {categories.map(c => (
                    <option key={c.category_key} value={c.category_key}>
                      {c.display_name} (max MR CRIS: {c.mr_cris_max_level})
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Environment</span>
                <select
                  value={reqEnv}
                  onChange={e => setReqEnv(e.target.value as HacosCredentialEnvironment)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="local">Local</option>
                  <option value="staging">Staging</option>
                  <option value="production">Production</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Permission Level</span>
                <select
                  value={reqLevel}
                  onChange={e => setReqLevel(e.target.value as HacosCredentialAccessLevel)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  {Object.entries(ACCESS_LEVEL_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Task Reference</span>
                <input
                  type="text"
                  value={reqTaskRef}
                  onChange={e => setReqTaskRef(e.target.value)}
                  placeholder="e.g. TASK-DEV-402"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Duration (mins)</span>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={reqDuration}
                  onChange={e => setReqDuration(Number(e.target.value) || 60)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Affected System / Service</span>
              <input
                type="text"
                value={reqAffectedSystem}
                onChange={e => setReqAffectedSystem(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Justification (do not paste secrets)</span>
              <textarea
                rows={2}
                value={reqJustification}
                onChange={e => setReqJustification(e.target.value)}
                placeholder="Explain exact diagnostic or dev need..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </label>
            <button
              type="submit"
              disabled={reqSaving}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              {reqSaving ? 'Submitting...' : 'Submit for CEO Approval'}
            </button>
          </form>
        </HacosDataPanel>

        <HacosDataPanel
          title="Direct CEO Grant Assignment"
          description="Assign time-bound scoped access to any human employee, AI employee (MR CRIS ceiling enforced), or service identity."
        >
          {!actor.is_ceo ? (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
              <Lock className="w-4 h-4 text-slate-500 shrink-0" />
              Only an active CEO may directly assign or revoke credential grants.
            </div>
          ) : (
            <form onSubmit={handleAssignGrant} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Target Identity</span>
                  <select
                    value={grantIdentityValue}
                    onChange={e => setGrantIdentityValue(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    {data.assignable_identities.map(i => (
                      <option key={`${i.identity_type}::${i.identity_id}`} value={`${i.identity_type}::${i.identity_id}`}>
                        {i.label} [{i.identity_type}]
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Category</span>
                  <select
                    value={grantCategory}
                    onChange={e => {
                      setGrantCategory(e.target.value);
                      setGrantRefs([]);
                    }}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    {categories.map(c => (
                      <option key={c.category_key} value={c.category_key}>{c.display_name}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Environment</span>
                  <select
                    value={grantEnv}
                    onChange={e => setGrantEnv(e.target.value as HacosCredentialEnvironment)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    <option value="local">Local</option>
                    <option value="staging">Staging</option>
                    <option value="production">Production</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Access Level</span>
                  <select
                    value={grantLevel}
                    onChange={e => setGrantLevel(e.target.value as HacosCredentialAccessLevel)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    {Object.entries(ACCESS_LEVEL_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </label>
              </div>
              {grantCategoryRefs.length > 0 && (
                <div className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Scope to Secret References (metadata IDs)</span>
                  <div className="flex flex-wrap gap-2">
                    {grantCategoryRefs.map(ref => (
                      <label
                        key={ref.secret_id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={grantRefs.includes(ref.secret_id)}
                          onChange={() => toggleGrantRef(ref.secret_id)}
                        />
                        <span className="font-mono text-[11px]">{ref.env_var}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Duration (mins)</span>
                  <input
                    type="number"
                    min={5}
                    max={10080}
                    value={grantDuration}
                    onChange={e => setGrantDuration(Number(e.target.value) || 60)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Task Reference (optional)</span>
                  <input
                    type="text"
                    value={grantTaskRef}
                    onChange={e => setGrantTaskRef(e.target.value)}
                    placeholder="e.g. DIAG-2026-12"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">CEO Authorization Reason</span>
                <input
                  type="text"
                  value={grantReason}
                  onChange={e => setGrantReason(e.target.value)}
                  placeholder="Why this temporary grant is approved..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </label>
              <button
                type="submit"
                disabled={grantSaving}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {grantSaving ? 'Issuing Grant...' : 'Issue Temporary Grant'}
              </button>
            </form>
          )}
        </HacosDataPanel>
      </div>

      {/* Active / Revoked / Expired Grants */}
      <HacosDataPanel
        title="Credential Grants Registry"
        description="Time-bound grants across human staff, MR CRIS (AI developer), and service identities. CEO can revoke instantaneously."
      >
        {grants.length === 0 ? (
          <HacosEmptyState
            title="No credential grants issued"
            description="Approved requests or direct CEO grants appear here with live expiry and instant revocation."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                  <th className="py-2.5 px-3 font-semibold">Grant Code</th>
                  <th className="py-2.5 px-3 font-semibold">Identity</th>
                  <th className="py-2.5 px-3 font-semibold">Category / Env</th>
                  <th className="py-2.5 px-3 font-semibold">Level / Uses</th>
                  <th className="py-2.5 px-3 font-semibold">Expires (UTC)</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {grants.map(gr => (
                  <tr key={gr.id}>
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 dark:text-white">{gr.grant_code}</td>
                    <td className="py-2.5 px-3">
                      <p className="font-medium text-slate-900 dark:text-white">{gr.identity_label}</p>
                      <p className="text-[11px] text-slate-500">{gr.identity_type}</p>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">
                      {gr.category_key} / {gr.environment}
                    </td>
                    <td className="py-2.5 px-3">
                      {ACCESS_LEVEL_LABELS[gr.access_level]} · {gr.use_count} uses
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                      {gr.expires_at.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2.5 px-3">
                      <HacosStatusBadge
                        tone={gr.status === 'active' ? 'emerald' : gr.status === 'revoked' ? 'red' : 'amber'}
                        label={gr.status}
                      />
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {gr.status === 'active' && actor.is_ceo ? (
                        <button
                          type="button"
                          onClick={() => setRevokeTarget({ id: gr.id, code: gr.grant_code, label: gr.identity_label })}
                          className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 dark:bg-red-500/10 dark:hover:bg-red-500/20 text-red-700 dark:text-red-300 text-[11px] font-semibold"
                        >
                          Revoke
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </HacosDataPanel>

      {/* Secret Reference Metadata Catalog */}
      <HacosDataPanel
        title="Protected Secret References (Metadata Only)"
        description="Shows variable names, category mapping, and configuration status only. Raw secret values are never exposed."
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                <th className="py-2 px-3 font-semibold">Secret Ref</th>
                <th className="py-2 px-3 font-semibold">Provider</th>
                <th className="py-2 px-3 font-semibold">Category</th>
                <th className="py-2 px-3 font-semibold">Purpose</th>
                <th className="py-2 px-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {refs.map(r => (
                <tr key={r.secret_id}>
                  <td className="py-2 px-3 font-mono text-[11px] font-semibold text-slate-900 dark:text-white">{r.env_var}</td>
                  <td className="py-2 px-3">{r.provider}</td>
                  <td className="py-2 px-3 font-mono text-[11px] text-slate-500">{r.category_key}</td>
                  <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{r.purpose}</td>
                  <td className="py-2 px-3">
                    <HacosStatusBadge
                      tone={r.status === 'configured' ? 'emerald' : 'amber'}
                      label={r.status}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </HacosDataPanel>

      {/* Secret-Free Usage & Audit Ledger */}
      <HacosDataPanel
        title="Credential Usage & Security Audit Ledger"
        description="Immutable, secret-free record of all allowed executions, denials, expiries, revocations, and blocked boundary attempts."
      >
        {history.length === 0 ? (
          <HacosEmptyState
            title="No credential usage events recorded yet"
            description="Every credential-backed execution and denied attempt is logged here with zero secret values."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                  <th className="py-2 px-3 font-semibold">Timestamp (UTC)</th>
                  <th className="py-2 px-3 font-semibold">Identity</th>
                  <th className="py-2 px-3 font-semibold">Operation</th>
                  <th className="py-2 px-3 font-semibold">Category / Env</th>
                  <th className="py-2 px-3 font-semibold">Outcome</th>
                  <th className="py-2 px-3 font-semibold">Detail (Sanitized)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {history.map(h => (
                  <tr key={h.id}>
                    <td className="py-2 px-3 font-mono text-[11px] tabular-nums text-slate-500">
                      {h.created_at.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2 px-3">{h.identity_label}</td>
                    <td className="py-2 px-3 font-mono text-[11px]">{h.operation}</td>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-500">{h.category_key}/{h.environment}</td>
                    <td className="py-2 px-3">
                      <HacosStatusBadge tone={OUTCOME_TONE[h.outcome] || 'slate'} label={h.outcome} />
                    </td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{h.detail_sanitized}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </HacosDataPanel>

      <HacosConfirmDialog
        open={revokeTarget !== null}
        title="Revoke Credential Grant Immediately?"
        description={
          revokeTarget
            ? `Revoke ${revokeTarget.code} for ${revokeTarget.label}. Any subsequent operation using this grant will be blocked immediately.`
            : ''
        }
        tone="danger"
        loading={busyId === revokeTarget?.id}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={confirmRevokeGrant}
      />
    </div>
  );
}
