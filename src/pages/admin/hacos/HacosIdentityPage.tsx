/**
 * @file src/pages/admin/hacos/HacosIdentityPage.tsx
 * HACOS Phase D — Identity Directory, CEO Governance, Scoped Roles & Permission Overrides,
 * Console Session Enforcement, Non-Login AI Identity Registry & Change History
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Crown,
  Eye,
  History,
  KeyRound,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { getHacosRoleLabel, hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosConsoleSession,
  HacosIdentityDirectoryResponse,
  HacosPermissionHistoryEntry,
  HacosSessionPolicy,
  HacosUserIdentityInspectionResponse,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosConfirmDialog } from '../../../components/hacos/HacosConfirmDialog';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';
import { HacosCredentialAccessPanel } from '../../../components/hacos/HacosCredentialAccessPanel';

interface HacosIdentityPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

type IdentitySubTab = 'directory' | 'ceo' | 'roles' | 'credentials' | 'sessions' | 'history';

const SUB_TABS: Array<{ id: IdentitySubTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'directory', label: 'Employee Directory', icon: Users },
  { id: 'ceo', label: 'CEO Governance', icon: Crown },
  { id: 'roles', label: 'Roles & Overrides', icon: KeyRound },
  { id: 'credentials', label: 'Credential Access & MR CRIS', icon: Lock },
  { id: 'sessions', label: 'Sessions & Policies', icon: ShieldCheck },
  { id: 'history', label: 'Change History & AI Boundary', icon: History },
];

export function HacosIdentityPage({ actor, capabilities, refreshSignal }: HacosIdentityPageProps) {
  const [subTab, setSubTab] = useState<IdentitySubTab>('directory');
  const [directory, setDirectory] = useState<HacosIdentityDirectoryResponse | null>(null);
  const [sessions, setSessions] = useState<HacosConsoleSession[]>([]);
  const [policies, setPolicies] = useState<HacosSessionPolicy[]>([]);
  const [history, setHistory] = useState<HacosPermissionHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [countryFilter, setCountryFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');

  // Effective access inspector
  const [inspectedUser, setInspectedUser] = useState<HacosUserIdentityInspectionResponse | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  // CEO Appointment Form (Primary SuperAdmin only)
  const [ceoUserId, setCeoUserId] = useState('');
  const [ceoType, setCeoType] = useState<'appointed_ceo' | 'regional_ceo'>('regional_ceo');
  const [ceoCountry, setCeoCountry] = useState('NG');
  const [ceoTitle, setCeoTitle] = useState('Regional Chief Executive Officer');
  const [ceoNotes, setCeoNotes] = useState('');
  const [ceoSaving, setCeoSaving] = useState(false);

  // Role Assignment Form
  const [roleUserId, setRoleUserId] = useState('');
  const [roleSlug, setRoleSlug] = useState('dept_head');
  const [roleDept, setRoleDept] = useState('OPS');
  const [roleCountry, setRoleCountry] = useState('NG');
  const [roleReason, setRoleReason] = useState('');
  const [roleSaving, setRoleSaving] = useState(false);

  // Permission Override Form
  const [permUserId, setPermUserId] = useState('');
  const [permKey, setPermKey] = useState('hacos.identity.view');
  const [permEffect, setPermEffect] = useState<'allow' | 'deny'>('allow');
  const [permDept, setPermDept] = useState('');
  const [permCountry, setPermCountry] = useState('*');
  const [permReason, setPermReason] = useState('');
  const [permSaving, setPermSaving] = useState(false);

  // Session Policy Edit State
  const [policyDrafts, setPolicyDrafts] = useState<Record<string, HacosSessionPolicy>>({});
  const [policySavingKey, setPolicySavingKey] = useState<string | null>(null);

  // AI Boundary Placeholder Form (CEO only)
  const [aiCode, setAiCode] = useState('');
  const [aiName, setAiName] = useState('');
  const [aiDept, setAiDept] = useState('ENG');
  const [aiCountry, setAiCountry] = useState('NG');
  const [aiSupervisorId, setAiSupervisorId] = useState('');
  const [aiCeiling, setAiCeiling] = useState<string[]>(['hacos.data.read']);
  const [aiSaving, setAiSaving] = useState(false);

  // Confirmation Dialog
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const canManageCeo = Boolean(capabilities.can_manage_ceo_appointments || actor.is_primary_superadmin);
  const canManageRoles = Boolean(capabilities.can_manage_roles || hasHacosPermission(actor, 'hacos.roles.manage'));
  const canManagePermissions = Boolean(
    capabilities.can_manage_permissions || hasHacosPermission(actor, 'hacos.permissions.manage')
  );
  const canManageSessions = Boolean(
    capabilities.can_manage_sessions || hasHacosPermission(actor, 'hacos.sessions.manage')
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dirRes, sessRes, histRes] = await Promise.all([
        hacosApi.getIdentityDirectory({
          q: searchQuery || undefined,
          department: deptFilter || undefined,
          country: countryFilter || undefined,
          role: roleFilter || undefined,
        }),
        hacosApi.getIdentitySessions(),
        hacosApi.getPermissionHistory(80),
      ]);

      setDirectory(dirRes);
      setSessions(sessRes.sessions);
      setPolicies(sessRes.policies);
      setHistory(histRes.history);

      const drafts: Record<string, HacosSessionPolicy> = {};
      for (const p of sessRes.policies) {
        drafts[p.policy_key] = { ...p };
      }
      setPolicyDrafts(drafts);

      const firstNonSelf = dirRes.employees.find(e => e.user_id !== actor.user_id) || dirRes.employees[0];
      if (firstNonSelf) {
        setCeoUserId(prev => prev || firstNonSelf.user_id);
        setRoleUserId(prev => prev || firstNonSelf.user_id);
        setPermUserId(prev => prev || firstNonSelf.user_id);
      }
      if (dirRes.employees.length > 0) {
        setAiSupervisorId(prev => prev || dirRes.employees[0].user_id);
      }
      if (dirRes.assignable_permissions.length > 0) {
        setPermKey(prev =>
          dirRes.assignable_permissions.includes(prev) ? prev : dirRes.assignable_permissions[0]
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load HACOS Identity & Access Control directory.');
    } finally {
      setLoading(false);
    }
  }, [actor.user_id, countryFilter, deptFilter, roleFilter, searchQuery]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshSignal]);

  const assignableRoles = useMemo(() => {
    if (!directory) return [];
    return directory.roles.filter(r => r.role_slug !== 'ceo' && r.role_slug !== 'ai_employee');
  }, [directory]);

  const handleInspectEmployee = async (userId: string) => {
    setInspectLoading(true);
    setFeedback(null);
    try {
      const res = await hacosApi.inspectUserIdentity(userId);
      setInspectedUser(res);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to inspect employee effective access.' });
    } finally {
      setInspectLoading(false);
    }
  };

  const handleAppointCeo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ceoUserId) return;
    setCeoSaving(true);
    setFeedback(null);
    try {
      const res = await hacosApi.appointCeo({
        user_id: ceoUserId,
        appointment_type: ceoType,
        country_code: ceoType === 'appointed_ceo' ? '*' : ceoCountry,
        title: ceoTitle.trim() || 'Chief Executive Officer',
        notes: ceoNotes.trim() || undefined,
      });
      setFeedback({ type: 'success', text: res.message || 'CEO appointment recorded.' });
      setCeoNotes('');
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to appoint CEO.' });
    } finally {
      setCeoSaving(false);
    }
  };

  const handleAssignRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleUserId || !roleSlug) return;
    setRoleSaving(true);
    setFeedback(null);
    try {
      const res = await hacosApi.assignIdentityRole({
        user_id: roleUserId,
        role_slug: roleSlug,
        country_code: roleCountry,
        department_code: roleDept || undefined,
        reason: roleReason.trim() || undefined,
      });
      setFeedback({ type: 'success', text: res.message || 'Scoped governance role assigned.' });
      setRoleReason('');
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to assign governance role.' });
    } finally {
      setRoleSaving(false);
    }
  };

  const handleSetPermissionOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permUserId || !permKey) return;
    setPermSaving(true);
    setFeedback(null);
    try {
      const res = await hacosApi.setPermissionOverride({
        user_id: permUserId,
        permission_key: permKey,
        effect: permEffect,
        country_code: permCountry,
        department_code: permDept || undefined,
        reason: permReason.trim() || undefined,
      });
      setFeedback({ type: 'success', text: res.message || 'Permission override applied.' });
      setPermReason('');
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to save permission override.' });
    } finally {
      setPermSaving(false);
    }
  };

  const handleSaveSessionPolicy = async (policyKey: string) => {
    const draft = policyDrafts[policyKey];
    if (!draft) return;
    setPolicySavingKey(policyKey);
    setFeedback(null);
    try {
      const res = await hacosApi.updateSessionPolicy({
        policy_key: policyKey,
        idle_timeout_minutes: draft.idle_timeout_minutes,
        max_concurrent_sessions: draft.max_concurrent_sessions,
        require_mfa_for_ceo_actions: draft.require_mfa_for_ceo_actions,
        require_ua_binding: draft.require_ua_binding,
        revoke_on_role_change: draft.revoke_on_role_change,
      });
      setFeedback({ type: 'success', text: res.message || `Session policy ${policyKey} updated.` });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to update session policy.' });
    } finally {
      setPolicySavingKey(null);
    }
  };

  const handleRegisterAiIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiCode.trim() || !aiName.trim()) return;
    setAiSaving(true);
    setFeedback(null);
    try {
      const res = await hacosApi.registerAiIdentity({
        employee_code: aiCode.trim().toUpperCase(),
        display_name: aiName.trim(),
        department_code: aiDept,
        country_code: aiCountry,
        supervisor_user_id: aiSupervisorId || undefined,
        permission_ceiling: aiCeiling,
      });
      setFeedback({ type: 'success', text: res.message || 'AI boundary record registered.' });
      setAiCode('');
      setAiName('');
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to register AI identity boundary.' });
    } finally {
      setAiSaving(false);
    }
  };

  const runConfirmed = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    setFeedback(null);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Action could not be completed.' });
    } finally {
      setConfirmBusy(false);
    }
  };

  if (loading && !directory) {
    return <HacosLoadingState label="Loading HACOS Phase D Identity & Access directory..." />;
  }

  if (error || !directory) {
    return (
      <HacosErrorState
        message={error || 'Identity & Access Control workspace is unavailable.'}
        onRetry={loadAll}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Compact KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Console Employees', value: directory.summary.visible_employees_count },
          { label: 'Active CEOs', value: directory.summary.active_ceo_appointments_count },
          { label: 'Role Assignments', value: directory.summary.active_role_assignments_count },
          { label: 'Perm Overrides', value: directory.summary.active_permission_overrides_count },
          { label: 'Active Sessions', value: directory.summary.active_console_sessions_count },
          { label: 'AI Boundaries', value: directory.summary.ai_identity_placeholders_count },
        ].map(stat => (
          <div
            key={stat.label}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3"
          >
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">{stat.label}</p>
            <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">{stat.value}</p>
          </div>
        ))}
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2.5">
        {SUB_TABS.map(tab => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition whitespace-nowrap ${
                active
                  ? 'bg-slate-900 dark:bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {actor.is_read_only && (
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 text-xs flex items-center gap-2.5">
          <Lock className="w-4 h-4 text-slate-500 shrink-0" />
          <span>
            Read-only oversight mode ({getHacosRoleLabel(actor.hacos_role)}): You can inspect directory posture, active sessions, and immutable permission change history without mutating access grants.
          </span>
        </div>
      )}

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current opacity-70 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. EMPLOYEE DIRECTORY & EFFECTIVE ACCESS INSPECTOR */}
      {subTab === 'directory' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Internal Console Employee Directory"
            description="Human-only console workforce directory filtered by your department and country scope. External portal users are structurally excluded."
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search employee name or email..."
                  aria-label="Search employee name or email"
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <select
                value={deptFilter}
                onChange={e => setDeptFilter(e.target.value)}
                aria-label="Filter by department"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="">All Visible Departments</option>
                {directory.departments.map(d => (
                  <option key={d.dept_code} value={d.dept_code}>
                    {d.dept_code} — {d.name}
                  </option>
                ))}
              </select>

              <select
                value={countryFilter}
                onChange={e => setCountryFilter(e.target.value)}
                aria-label="Filter by country"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="">All Permitted Countries</option>
                {directory.countries.map(c => (
                  <option key={c.country_code} value={c.country_code}>
                    {c.country_code} — {c.country_name}
                  </option>
                ))}
              </select>

              <select
                value={roleFilter}
                onChange={e => setRoleFilter(e.target.value)}
                aria-label="Filter by role"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="">All Governance Roles</option>
                {directory.roles
                  .filter(r => r.role_slug !== 'ai_employee')
                  .map(r => (
                    <option key={r.role_slug} value={r.role_slug}>
                      {r.display_name}
                    </option>
                  ))}
              </select>
            </div>

            {directory.employees.length === 0 ? (
              <HacosEmptyState
                title="No Matching Console Employees"
                description="No internal console staff matched your current department, country, or search filters."
              />
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-3 font-semibold">Employee</th>
                      <th className="py-2.5 px-3 font-semibold">Governance Role</th>
                      <th className="py-2.5 px-3 font-semibold">Scope</th>
                      <th className="py-2.5 px-3 font-semibold text-right tabular-nums">Overrides</th>
                      <th className="py-2.5 px-3 font-semibold text-right tabular-nums">Sessions</th>
                      <th className="py-2.5 px-3 font-semibold">MFA</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {directory.employees.map(emp => (
                      <tr key={emp.user_id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{emp.full_name}</div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{emp.email}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <HacosStatusBadge
                              label={getHacosRoleLabel(emp.hacos_role)}
                              tone={emp.is_ceo ? 'indigo' : emp.hacos_role === 'auditor' ? 'amber' : 'slate'}
                            />
                            <span className="text-[10px] font-mono text-slate-500 uppercase">
                              ({emp.platform_role})
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          <div>{emp.departments.length > 0 ? emp.departments.join(', ') : 'Global'}</div>
                          <div className="text-[10px] text-slate-500">Country: {emp.countries.join(', ')}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                          +{emp.permission_overrides.filter(o => o.effect === 'allow').length} / −
                          {emp.denied_permissions.length}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-slate-900 dark:text-white">
                          {emp.active_sessions_count}
                        </td>
                        <td className="py-2.5 px-3">
                          <HacosStatusBadge
                            label={emp.mfa_enabled ? emp.mfa_method.toUpperCase() : 'Off'}
                            tone={emp.mfa_enabled ? 'emerald' : 'slate'}
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleInspectEmployee(emp.user_id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 transition whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Inspect</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>

          {/* Effective Access Inspector Drawer / Panel */}
          {(inspectLoading || inspectedUser) && (
            <HacosDataPanel
              title={
                inspectedUser
                  ? `Effective Access Profile: ${inspectedUser.employee.full_name}`
                  : 'Loading Effective Access Profile...'
              }
              description={inspectedUser?.employee.email}
              actions={
                inspectedUser && (
                  <button
                    type="button"
                    onClick={() => setInspectedUser(null)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Close</span>
                  </button>
                )
              }
            >
              {inspectLoading || !inspectedUser ? (
                <HacosLoadingState label="Resolving effective roles, explicit denials, and active sessions..." />
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        Effective Permissions ({inspectedUser.employee.effective_permissions.length})
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {inspectedUser.employee.effective_permissions.map(p => (
                          <span
                            key={p}
                            className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[10px] text-slate-700 dark:text-slate-300"
                          >
                            {p}
                          </span>
                        ))}
                      </div>
                    </div>

                    {inspectedUser.employee.denied_permissions.length > 0 && (
                      <div className="p-3.5 rounded-xl bg-red-50/70 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 space-y-2">
                        <p className="font-semibold text-red-700 dark:text-red-300">
                          Explicitly Denied Permissions (Supersedes Allow)
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {inspectedUser.employee.denied_permissions.map(p => (
                            <span
                              key={p}
                              className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-950 border border-red-200 dark:border-red-500/30 font-mono text-[10px] text-red-700 dark:text-red-300"
                            >
                              {p}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-3">
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          Active Console Sessions ({inspectedUser.active_sessions.length})
                        </p>
                        {canManageSessions && inspectedUser.active_sessions.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                title: `Force-Logout ${inspectedUser.employee.full_name}?`,
                                description:
                                  'All active sessions for this employee will be revoked immediately and their JWT token version will rotate.',
                                onConfirm: async () => {
                                  await hacosApi.revokeAllUserSessions(inspectedUser.employee.user_id);
                                  setInspectedUser(null);
                                },
                              })
                            }
                            className="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline"
                          >
                            Revoke All Sessions
                          </button>
                        )}
                      </div>
                      {inspectedUser.active_sessions.length === 0 ? (
                        <p className="text-[11px] text-slate-500">No active console sessions.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {inspectedUser.active_sessions.map(s => (
                            <div
                              key={s.id}
                              className="flex items-center justify-between gap-2 text-[11px] py-1 border-b border-slate-200/70 dark:border-slate-800 last:border-0"
                            >
                              <span className="font-mono text-slate-700 dark:text-slate-300 truncate">
                                {s.device_label || 'Console'} &bull; {s.ip_address || 'IP n/a'} &bull; {s.jti_prefix}…
                              </span>
                              <span className="text-slate-500 tabular-nums shrink-0">{s.last_seen_at || s.created_at}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </HacosDataPanel>
          )}
        </div>
      )}

      {/* 2. CEO & REGIONAL CEO GOVERNANCE */}
      {subTab === 'ceo' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="CEO & Regional CEO Appointments"
            description="Supports Primary Super Admin CEO plus appointed Global and Regional CEOs. Only the Primary Super Admin CEO can appoint or revoke CEOs."
          >
            {!canManageCeo && (
              <div className="mb-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  CEO Governance Lock: Neither Chief of Staff nor standard Admins can create, appoint, or revoke CEO appointments.
                </span>
              </div>
            )}

            {canManageCeo && (
              <form
                onSubmit={handleAppointCeo}
                className="mb-5 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
              >
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Console Executive
                  </label>
                  <select
                    value={ceoUserId}
                    onChange={e => setCeoUserId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  >
                    {directory.employees
                      .filter(e => e.user_id !== actor.user_id)
                      .map(e => (
                        <option key={e.user_id} value={e.user_id}>
                          {e.full_name} ({e.platform_role})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Appointment Class
                  </label>
                  <select
                    value={ceoType}
                    onChange={e => setCeoType(e.target.value as 'appointed_ceo' | 'regional_ceo')}
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="regional_ceo">Regional CEO (Country-Scoped)</option>
                    <option value="appointed_ceo">Appointed Global CEO</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Country Scope
                  </label>
                  <select
                    value={ceoType === 'appointed_ceo' ? '*' : ceoCountry}
                    disabled={ceoType === 'appointed_ceo'}
                    onChange={e => setCeoCountry(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white disabled:opacity-60"
                  >
                    {ceoType === 'appointed_ceo' && <option value="*">* (Global)</option>}
                    {directory.countries.map(c => (
                      <option key={c.country_code} value={c.country_code}>
                        {c.country_code} — {c.country_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Executive Title
                  </label>
                  <input
                    type="text"
                    value={ceoTitle}
                    onChange={e => setCeoTitle(e.target.value)}
                    placeholder="Regional CEO (Nigeria)"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={ceoSaving || !ceoUserId}
                    className="w-full px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold transition"
                  >
                    {ceoSaving ? 'Appointing...' : 'Appoint CEO'}
                  </button>
                </div>
              </form>
            )}

            {directory.ceo_appointments.length === 0 ? (
              <HacosEmptyState
                title="No CEO Appointments Visible"
                description="CEO registry visibility is restricted outside global executive oversight."
              />
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-3 font-semibold">Executive</th>
                      <th className="py-2.5 px-3 font-semibold">Appointment Type</th>
                      <th className="py-2.5 px-3 font-semibold">Country</th>
                      <th className="py-2.5 px-3 font-semibold">Status</th>
                      <th className="py-2.5 px-3 font-semibold">Appointed By</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {directory.ceo_appointments.map(ca => {
                      const isPrimaryBoot = ca.appointment_type === 'bootstrap_superadmin' || Boolean(ca.is_primary);
                      return (
                        <tr key={ca.id}>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{ca.user_name}</div>
                            <div className="text-[11px] font-mono text-slate-500">{ca.user_email}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900 dark:text-white">{ca.title}</div>
                            <div className="text-[10px] font-mono text-slate-500 uppercase">{ca.appointment_type}</div>
                          </td>
                          <td className="py-2.5 px-3 font-mono">{ca.country_code}</td>
                          <td className="py-2.5 px-3">
                            <HacosStatusBadge
                              label={ca.status}
                              tone={ca.status === 'active' ? 'emerald' : 'red'}
                            />
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                            {ca.appointed_by_name || 'System Bootstrap'}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {isPrimaryBoot ? (
                              <span className="text-[11px] font-mono text-slate-500">Protected Primary</span>
                            ) : canManageCeo && ca.status === 'active' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmState({
                                    title: `Revoke CEO Appointment for ${ca.user_name}?`,
                                    description:
                                      'This immediately removes executive CEO privileges for this account and terminates their active console sessions.',
                                    onConfirm: async () => {
                                      await hacosApi.revokeCeoAppointment(ca.id);
                                    },
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-600 hover:text-white text-[11px] font-semibold transition"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Revoke</span>
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* 3. SCOPED ROLES & GRANULAR PERMISSION OVERRIDES */}
      {subTab === 'roles' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {/* Scoped Role Assignments */}
          <HacosDataPanel
            title="Scoped Governance Role Bindings"
            description="Bind console employees to department & country governance roles. CEO and AI Employee roles are blocked from standard assignment."
          >
            {canManageRoles && (
              <form
                onSubmit={handleAssignRole}
                className="mb-4 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Target Employee
                    </label>
                    <select
                      value={roleUserId}
                      onChange={e => setRoleUserId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                    >
                      {directory.employees
                        .filter(e => e.user_id !== actor.user_id || actor.is_primary_superadmin)
                        .map(e => (
                          <option key={e.user_id} value={e.user_id}>
                            {e.full_name} ({e.email})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Governance Role
                    </label>
                    <select
                      value={roleSlug}
                      onChange={e => setRoleSlug(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                    >
                      {assignableRoles.map(r => (
                        <option key={r.role_slug} value={r.role_slug}>
                          {r.display_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Department Scope
                    </label>
                    <select
                      value={roleDept}
                      onChange={e => setRoleDept(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                    >
                      {!actor.is_department_scoped && <option value="">Global (All Departments)</option>}
                      {directory.departments.map(d => (
                        <option key={d.dept_code} value={d.dept_code}>
                          {d.dept_code} — {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Country Scope
                    </label>
                    <select
                      value={roleCountry}
                      onChange={e => setRoleCountry(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="*">* (Global)</option>
                      {directory.countries.map(c => (
                        <option key={c.country_code} value={c.country_code}>
                          {c.country_code} — {c.country_name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={roleReason}
                    onChange={e => setRoleReason(e.target.value)}
                    placeholder="Reason for role assignment (logged to immutable history)"
                    className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={roleSaving || !roleUserId}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    {roleSaving ? 'Assigning...' : 'Assign Role'}
                  </button>
                </div>
              </form>
            )}

            {directory.role_assignments.length === 0 ? (
              <HacosEmptyState
                title="No Scoped Role Bindings"
                description="Employees currently inherit their baseline platform role defaults."
              />
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                      <th className="py-2 px-3 font-semibold">Employee</th>
                      <th className="py-2 px-3 font-semibold">Role</th>
                      <th className="py-2 px-3 font-semibold">Scope</th>
                      <th className="py-2 px-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {directory.role_assignments.map(ra => (
                      <tr key={ra.id}>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{ra.user_name}</div>
                          <div className="text-[10px] font-mono text-slate-500">{ra.user_email}</div>
                        </td>
                        <td className="py-2 px-3">
                          <HacosStatusBadge label={getHacosRoleLabel(ra.role_slug)} tone="indigo" />
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px]">
                          {ra.department_code || 'ALL'} / {ra.country_code}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {canManageRoles && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  title: 'Revoke Scoped Role Assignment?',
                                  description: `Removes ${ra.role_slug} (${ra.department_code || 'ALL'}) from ${ra.user_name} and rotates active sessions.`,
                                  onConfirm: async () => {
                                    await hacosApi.revokeIdentityRole(ra.id);
                                  },
                                })
                              }
                              className="text-red-600 dark:text-red-400 hover:underline text-[11px] font-semibold"
                            >
                              Revoke
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>

          {/* Granular Allow / Deny Permission Overrides */}
          <HacosDataPanel
            title="Granular Permission Overrides (Allow / Deny)"
            description="Explicit DENY overrides always supersede role grants. CEO-locked permissions are permanently excluded."
          >
            {canManagePermissions && (
              <form
                onSubmit={handleSetPermissionOverride}
                className="mb-4 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Target Employee
                    </label>
                    <select
                      value={permUserId}
                      onChange={e => setPermUserId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                    >
                      {directory.employees
                        .filter(e => e.user_id !== actor.user_id || actor.is_primary_superadmin)
                        .map(e => (
                          <option key={e.user_id} value={e.user_id}>
                            {e.full_name} ({e.email})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Permission Key
                    </label>
                    <select
                      value={permKey}
                      onChange={e => setPermKey(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white"
                    >
                      {directory.assignable_permissions.map(pk => (
                        <option key={pk} value={pk}>
                          {pk}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Effect
                    </label>
                    <select
                      value={permEffect}
                      onChange={e => setPermEffect(e.target.value as 'allow' | 'deny')}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="allow">ALLOW (Grant)</option>
                      <option value="deny">DENY (Hard Block)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Department Scope (Optional)
                    </label>
                    <select
                      value={permDept}
                      onChange={e => setPermDept(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                    >
                      {!actor.is_department_scoped && <option value="">Global Scope</option>}
                      {directory.departments.map(d => (
                        <option key={d.dept_code} value={d.dept_code}>
                          {d.dept_code} — {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={permReason}
                    onChange={e => setPermReason(e.target.value)}
                    placeholder="Reason for allow/deny override"
                    className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={permSaving || !permUserId}
                    className={`px-4 py-2 rounded-xl text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50 ${
                      permEffect === 'deny' ? 'bg-red-600 hover:bg-red-500' : 'bg-emerald-600 hover:bg-emerald-500'
                    }`}
                  >
                    {permSaving ? 'Saving...' : permEffect === 'deny' ? 'Enforce Deny' : 'Grant Override'}
                  </button>
                </div>
              </form>
            )}

            {directory.permission_overrides.length === 0 ? (
              <HacosEmptyState
                title="No Active Permission Overrides"
                description="No explicit user-level permission allow or deny exceptions are currently active."
              />
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                      <th className="py-2 px-3 font-semibold">Employee</th>
                      <th className="py-2 px-3 font-semibold">Permission</th>
                      <th className="py-2 px-3 font-semibold">Effect</th>
                      <th className="py-2 px-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {directory.permission_overrides.map(po => (
                      <tr key={po.id}>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{po.user_name}</div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {po.department_code || 'GLOBAL'} / {po.country_code}
                          </div>
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                          {po.permission_key}
                        </td>
                        <td className="py-2 px-3">
                          <HacosStatusBadge
                            label={po.effect.toUpperCase()}
                            tone={po.effect === 'deny' ? 'red' : 'emerald'}
                          />
                        </td>
                        <td className="py-2 px-3 text-right">
                          {canManagePermissions && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  title: 'Revoke Permission Override?',
                                  description: `Removes ${po.effect.toUpperCase()} '${po.permission_key}' override for ${po.user_name}.`,
                                  onConfirm: async () => {
                                    await hacosApi.revokePermissionOverride(po.id);
                                  },
                                })
                              }
                              className="text-red-600 dark:text-red-400 hover:underline text-[11px] font-semibold"
                            >
                              Revoke
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* 4. SESSION SECURITY POLICIES & ACTIVE CONSOLE SESSIONS */}
      {subTab === 'sessions' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Console Session Security Policies"
            description="Controls idle timeout, user-agent binding, automatic token-version rotation on role changes, and AI interactive login blocking."
          >
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {policies.map(pol => {
                const draft = policyDrafts[pol.policy_key] || pol;
                return (
                  <div
                    key={pol.policy_key}
                    className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{pol.display_name}</p>
                        <p className="text-[10px] font-mono text-slate-500">{pol.policy_key}</p>
                      </div>
                      <HacosStatusBadge label="AI Login Blocked" tone="red" />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Idle Timeout (mins)
                        </label>
                        <input
                          type="number"
                          min={5}
                          max={720}
                          disabled={!actor.is_ceo}
                          value={draft.idle_timeout_minutes}
                          onChange={e =>
                            setPolicyDrafts(prev => ({
                              ...prev,
                              [pol.policy_key]: {
                                ...draft,
                                idle_timeout_minutes: Math.max(5, Math.min(720, Number(e.target.value) || 60)),
                              },
                            }))
                          }
                          className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Max Concurrent Sessions
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          disabled={!actor.is_ceo}
                          value={draft.max_concurrent_sessions}
                          onChange={e =>
                            setPolicyDrafts(prev => ({
                              ...prev,
                              [pol.policy_key]: {
                                ...draft,
                                max_concurrent_sessions: Math.max(1, Math.min(10, Number(e.target.value) || 3)),
                              },
                            }))
                          }
                          className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5 text-[11px]">
                      {[
                        { key: 'require_mfa_for_ceo_actions', label: 'Require MFA verification posture for CEO actions' },
                        { key: 'require_ua_binding', label: 'Bind JWT session fingerprint to User-Agent class' },
                        { key: 'revoke_on_role_change', label: 'Immediately revoke sessions & rotate token_version on role/permission change' },
                      ].map(opt => (
                        <label key={opt.key} className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            disabled={!actor.is_ceo}
                            checked={Boolean(draft[opt.key as keyof HacosSessionPolicy])}
                            onChange={e =>
                              setPolicyDrafts(prev => ({
                                ...prev,
                                [pol.policy_key]: { ...draft, [opt.key]: e.target.checked },
                              }))
                            }
                          />
                          <span>{opt.label}</span>
                        </label>
                      ))}
                    </div>

                    {actor.is_ceo && (
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          disabled={policySavingKey === pol.policy_key}
                          onClick={() => handleSaveSessionPolicy(pol.policy_key)}
                          className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-semibold"
                        >
                          {policySavingKey === pol.policy_key ? 'Saving...' : 'Save Policy'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </HacosDataPanel>

          <HacosDataPanel
            title="Active Internal Console Sessions"
            description="Live JWT sessions across internal console employees with immediate revocation controls."
          >
            {sessions.length === 0 ? (
              <HacosEmptyState
                title="No Active Console Sessions"
                description="No active unrevoked console sessions exist within your visibility scope."
              />
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                      <th className="py-2.5 px-3 font-semibold">Employee</th>
                      <th className="py-2.5 px-3 font-semibold">Device / Token</th>
                      <th className="py-2.5 px-3 font-semibold">IP Address</th>
                      <th className="py-2.5 px-3 font-semibold">Last Seen</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {sessions.map(s => (
                      <tr key={s.id}>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{s.user_name}</div>
                          <div className="text-[10px] font-mono text-slate-500 uppercase">
                            {s.user_email} &bull; {s.platform_role}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {s.device_label || 'Console Client'} ({s.jti_prefix}…)
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] tabular-nums">{s.ip_address || '—'}</td>
                        <td className="py-2.5 px-3 text-[11px] text-slate-500 tabular-nums">
                          {s.last_seen_at || s.created_at}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {canManageSessions && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  title: `Revoke Console Session for ${s.user_name}?`,
                                  description: `Terminates session ${s.jti_prefix}… (${s.device_label || 'Console'}) immediately.`,
                                  onConfirm: async () => {
                                    await hacosApi.revokeIdentitySession(s.id);
                                  },
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-600 hover:text-white text-[11px] font-semibold transition"
                            >
                              Revoke
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* 5. IMMUTABLE PERMISSION HISTORY & NON-LOGIN AI BOUNDARY */}
      {subTab === 'history' && (
        <div className="space-y-5">
          <HacosDataPanel
            title="Non-Interactive AI Employee Identity Boundary Registry"
            description="Structural permission-ceiling placeholders with login_blocked = true. Zero entries exist in the authentication `users` table."
          >
            {actor.is_ceo && (
              <form
                onSubmit={handleRegisterAiIdentity}
                className="mb-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
              >
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    AI Employee Code
                  </label>
                  <input
                    type="text"
                    required
                    value={aiCode}
                    onChange={e => setAiCode(e.target.value)}
                    placeholder="AI_ENG_TRIAGE"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    required
                    value={aiName}
                    onChange={e => setAiName(e.target.value)}
                    placeholder="Engineering Triage Assistant"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Department
                  </label>
                  <select
                    value={aiDept}
                    onChange={e => setAiDept(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    {directory.departments.map(d => (
                      <option key={d.dept_code} value={d.dept_code}>
                        {d.dept_code} — {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Human Supervisor
                  </label>
                  <select
                    value={aiSupervisorId}
                    onChange={e => setAiSupervisorId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    {directory.employees.map(e => (
                      <option key={e.user_id} value={e.user_id}>
                        {e.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={aiSaving}
                    className="w-full px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold"
                  >
                    {aiSaving ? 'Registering...' : 'Register Boundary'}
                  </button>
                </div>
              </form>
            )}

            {directory.ai_identities.length === 0 ? (
              <HacosEmptyState
                title="No AI Identity Placeholders Registered"
                description="AI Employees remain strictly non-login entities reserved for supervised Phase E+ execution."
              />
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                      <th className="py-2 px-3 font-semibold">Code / Name</th>
                      <th className="py-2 px-3 font-semibold">Department</th>
                      <th className="py-2 px-3 font-semibold">Supervisor</th>
                      <th className="py-2 px-3 font-semibold">Auth Posture</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {directory.ai_identities.map(ai => (
                      <tr key={ai.id}>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <Bot className="w-3.5 h-3.5 text-slate-500" />
                            <span>{ai.display_name}</span>
                          </div>
                          <div className="text-[10px] font-mono text-slate-500">{ai.employee_code}</div>
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px]">
                          {ai.department_code} ({ai.country_code})
                        </td>
                        <td className="py-2 px-3">{ai.supervisor_name || 'Unassigned'}</td>
                        <td className="py-2 px-3">
                          <HacosStatusBadge label="Login Permanently Blocked" tone="red" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>

          <HacosDataPanel
            title="Immutable Identity & Permission Change History"
            description="Append-only ledger of CEO appointments, scoped role bindings, permission overrides, and forced session revocations."
          >
            {history.length === 0 ? (
              <HacosEmptyState
                title="No Permission History Events Yet"
                description="Role assignments, permission overrides, CEO governance updates, and session revocations appear here automatically."
              />
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                      <th className="py-2.5 px-3 font-semibold tabular-nums">#</th>
                      <th className="py-2.5 px-3 font-semibold">Timestamp (UTC)</th>
                      <th className="py-2.5 px-3 font-semibold">Change Type</th>
                      <th className="py-2.5 px-3 font-semibold">Target</th>
                      <th className="py-2.5 px-3 font-semibold">Actor</th>
                      <th className="py-2.5 px-3 font-semibold">Role / Permission</th>
                      <th className="py-2.5 px-3 font-semibold">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {history.map(h => (
                      <tr key={h.id}>
                        <td className="py-2 px-3 font-mono text-[11px] tabular-nums text-slate-500">{h.seq_no}</td>
                        <td className="py-2 px-3 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                          {h.created_at_utc}
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] font-semibold text-slate-900 dark:text-white">
                          {h.change_type}
                        </td>
                        <td className="py-2 px-3">
                          <span className="text-slate-800 dark:text-slate-200">{h.target_name || 'System / Policy'}</span>
                        </td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-400">{h.actor_name || 'System'}</td>
                        <td className="py-2 px-3 font-mono text-[11px]">
                          {h.role_slug || h.permission_key || '—'} ({h.department_code || 'GLOBAL'}/{h.country_code})
                        </td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-400">{h.reason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {subTab === 'credentials' && (
        <HacosCredentialAccessPanel
          actor={actor}
          refreshSignal={refreshSignal}
          onFeedback={setFeedback}
        />
      )}

      <HacosConfirmDialog
        open={confirmState !== null}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        tone="danger"
        loading={confirmBusy}
        onCancel={() => setConfirmState(null)}
        onConfirm={runConfirmed}
      />
    </div>
  );
}
