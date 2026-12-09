/**
 * @file src/pages/admin/hacos/HacosOrganizationPage.tsx
 * Phase C — Corporate Departments (12), Canonical Governance Roles (9), Scoped Human Bindings & Phase D+ AI Placeholder.
 */

import React, { useEffect, useState, useCallback } from 'react';
import { Building2, UserCheck, Plus, Trash2, Eye, Lock, X, Loader2 } from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import type {
  HacosActorContext,
  HacosDepartment,
  HacosDepartmentDetailResponse,
  HacosOrganizationResponse,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosConfirmDialog } from '../../../components/hacos/HacosConfirmDialog';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosOrganizationPageProps {
  actor: HacosActorContext;
  refreshSignal: number;
}

export function HacosOrganizationPage({ actor, refreshSignal }: HacosOrganizationPageProps) {
  const [data, setData] = useState<HacosOrganizationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Selected department inspector
  const [detail, setDetail] = useState<HacosDepartmentDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // CEO department edit state
  const [editingDept, setEditingDept] = useState<HacosDepartment | null>(null);
  const [deptStatus, setDeptStatus] = useState<'active' | 'paused'>('active');
  const [deptHeadId, setDeptHeadId] = useState('');
  const [deptMission, setDeptMission] = useState('');
  const [deptSaving, setDeptSaving] = useState(false);

  // CEO scope assignment form
  const [scopeUserId, setScopeUserId] = useState('');
  const [scopeDeptCode, setScopeDeptCode] = useState('OPS');
  const [scopeRoleOverride, setScopeRoleOverride] = useState('dept_head');
  const [scopeIsHead, setScopeIsHead] = useState(false);
  const [scopeSaving, setScopeSaving] = useState(false);

  // Confirm revoke scope
  const [pendingRevokeId, setPendingRevokeId] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadOrganization = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getOrganization();
      setData(res);
      if (res.eligible_console_users.length > 0) {
        setScopeUserId(prev => prev || res.eligible_console_users[0].id);
      }
      if (res.departments.length > 0) {
        setScopeDeptCode(prev =>
          res.departments.some(d => d.dept_code === prev) ? prev : res.departments[0].dept_code
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load HACOS organization governance.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOrganization();
  }, [loadOrganization, refreshSignal]);

  const handleInspectDepartment = async (code: string) => {
    setDetailLoading(true);
    setFeedback(null);
    try {
      const res = await hacosApi.getDepartmentDetail(code);
      setDetail(res);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || `Unable to inspect department ${code}.` });
    } finally {
      setDetailLoading(false);
    }
  };

  const openEditDepartment = (dept: HacosDepartment) => {
    setEditingDept(dept);
    setDeptStatus(dept.status);
    setDeptHeadId(dept.head_user_id || '');
    setDeptMission(dept.mission);
  };

  const handleSaveDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDept) return;
    setDeptSaving(true);
    setFeedback(null);
    try {
      await hacosApi.updateDepartment(editingDept.dept_code, {
        status: deptStatus,
        head_user_id: deptHeadId || null,
        mission: deptMission,
      });
      setFeedback({ type: 'success', text: `Department ${editingDept.dept_code} governance record updated.` });
      setEditingDept(null);
      await loadOrganization();
      if (detail && detail.department.dept_code === editingDept.dept_code) {
        await handleInspectDepartment(editingDept.dept_code);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update department.' });
    } finally {
      setDeptSaving(false);
    }
  };

  const handleAssignScope = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scopeUserId || !scopeDeptCode) return;
    setScopeSaving(true);
    setFeedback(null);
    try {
      await hacosApi.assignDepartmentScope({
        user_id: scopeUserId,
        department_code: scopeDeptCode,
        country_code: 'NG',
        hacos_role_override: scopeRoleOverride,
        is_department_head: scopeIsHead,
      });
      setFeedback({ type: 'success', text: `Assigned department scope (${scopeDeptCode}) successfully.` });
      await loadOrganization();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to assign department scope.' });
    } finally {
      setScopeSaving(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!pendingRevokeId) return;
    setRevoking(true);
    setFeedback(null);
    try {
      await hacosApi.revokeDepartmentScope(pendingRevokeId);
      setFeedback({ type: 'success', text: 'Department scope assignment revoked.' });
      setPendingRevokeId(null);
      await loadOrganization();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to revoke scope.' });
    } finally {
      setRevoking(false);
    }
  };

  if (loading) return <HacosLoadingState label="Loading corporate departments and role hierarchy..." />;
  if (error || !data) {
    return <HacosErrorState message={error || 'Organization data unavailable.'} onRetry={loadOrganization} />;
  }

  return (
    <div className="space-y-5">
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

      {/* 1. Corporate Departments Table */}
      <HacosDataPanel
        title={`Corporate Departments (${data.departments.length})`}
        description={
          actor.is_department_scoped
            ? `Showing departments within your authorized governance scope: ${actor.scoped_departments.join(', ') || 'None'}.`
            : 'All seeded corporate departments across Nigeria primary tenant.'
        }
      >
        {data.departments.length === 0 ? (
          <HacosEmptyState
            title="No Departments Assigned"
            description="Your account is department-scoped and currently has no active department assignments."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-4">Department</th>
                  <th className="py-2.5 pr-4">Reporting Line</th>
                  <th className="py-2.5 pr-4">Human Head</th>
                  <th className="py-2.5 pr-4">AI Workforce</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {data.departments.map(dept => (
                  <tr key={dept.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30 transition">
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">
                            <span className="font-mono text-indigo-700 dark:text-indigo-400 mr-1.5">
                              {dept.dept_code}
                            </span>
                            {dept.name}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-1 max-w-md">
                            {dept.mission}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-[11px] text-slate-600 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        {dept.reporting_line}
                        {dept.is_independent_oversight && (
                          <HacosStatusBadge label="Independent" tone="indigo" />
                        )}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-[11px] text-slate-800 dark:text-slate-200">
                      {dept.head_name ? (
                        <div>
                          <p className="font-semibold">{dept.head_name}</p>
                          <p className="text-[10px] font-mono text-slate-500">{dept.head_email}</p>
                        </div>
                      ) : (
                        <span className="text-slate-500 italic">Unassigned</span>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        0 (Phase D+)
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      <HacosStatusBadge
                        label={dept.status}
                        tone={dept.status === 'active' ? 'emerald' : 'amber'}
                      />
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleInspectDepartment(dept.dept_code)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Detail</span>
                        </button>
                        {actor.is_ceo && (
                          <button
                            type="button"
                            onClick={() => openEditDepartment(dept)}
                            className="px-2.5 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold whitespace-nowrap"
                          >
                            Edit
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </HacosDataPanel>

      {/* Department Inspector Panel */}
      {(detailLoading || detail) && (
        <HacosDataPanel
          title={detail ? `Department Detail: ${detail.department.dept_code} — ${detail.department.name}` : 'Loading Department...'}
          description={detail?.department.mission}
          actions={
            <button
              type="button"
              onClick={() => setDetail(null)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
              aria-label="Close department detail"
            >
              <X className="w-4 h-4" />
            </button>
          }
        >
          {detailLoading || !detail ? (
            <div className="py-4 flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading department members...</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="space-y-2">
                <p className="text-[11px] font-mono uppercase text-slate-500">Assigned Human Scopes ({detail.assigned_humans.length})</p>
                {detail.assigned_humans.length === 0 ? (
                  <p className="text-slate-500 italic">No explicit human staff scopes bound to this unit yet.</p>
                ) : (
                  <div className="space-y-2">
                    {detail.assigned_humans.map(m => (
                      <div key={m.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-white">{m.full_name}</p>
                          <p className="text-[11px] font-mono text-slate-500">{m.email}</p>
                        </div>
                        <HacosStatusBadge
                          label={m.is_department_head ? 'Dept Head' : m.hacos_role_override || m.platform_role}
                          tone={m.is_department_head ? 'indigo' : 'slate'}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <p className="text-[11px] font-mono uppercase text-slate-500">AI Employees &amp; KPI Baseline</p>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300 font-semibold">
                    <Lock className="w-3.5 h-3.5 text-slate-500" />
                    <span>{detail.ai_employees_phase_notice}</span>
                  </div>
                  <div className="pt-1">
                    <p className="text-[10px] font-mono uppercase text-slate-500 mb-1">Baseline KPIs</p>
                    <ul className="list-disc list-inside text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5">
                      {detail.department.kpi_summary.map(kpi => (
                        <li key={kpi}>{kpi}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}
        </HacosDataPanel>
      )}

      {/* 2. Canonical Governance Roles (9 Roles) */}
      <HacosDataPanel
        title={`Governance Role Hierarchy (${data.roles.length} Canonical Roles)`}
        description="Immutable authority hierarchy separating human governance executives from non-human AI specifications."
      >
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {data.roles.map(role => (
            <div
              key={role.id}
              className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5 flex flex-col justify-between"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-slate-500 uppercase">
                    Rank #{role.hierarchy_rank}
                  </span>
                  <HacosStatusBadge
                    label={role.actor_class === 'ai_employee' ? 'AI (Phase D+ Locked)' : 'Human Governance'}
                    tone={role.actor_class === 'ai_employee' ? 'amber' : 'indigo'}
                  />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">{role.display_name}</h4>
                  <p className="text-[10px] font-mono text-slate-500">{role.role_slug}</p>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  {role.description}
                </p>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                <p className="text-[10px] font-mono uppercase text-slate-500">Hard Restrictions</p>
                {role.restrictions.map(r => (
                  <p key={r} className="text-[11px] text-slate-700 dark:text-slate-300">
                    &bull; {r}
                  </p>
                ))}
              </div>
            </div>
          ))}
        </div>
      </HacosDataPanel>

      {/* 3. Human Department Scope Assignments */}
      <HacosDataPanel
        title="Human Department Scope Assignments"
        description="Explicit bindings mapping console staff to scoped departments. Only the CEO can assign or revoke department scopes."
      >
        <div className="space-y-4">
          {actor.is_ceo && data.eligible_console_users.length > 0 && (
            <form
              onSubmit={handleAssignScope}
              className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end text-xs"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Console Staff User
                </label>
                <select
                  value={scopeUserId}
                  onChange={e => setScopeUserId(e.target.value)}
                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                >
                  {data.eligible_console_users.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} ({u.role})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Department
                </label>
                <select
                  value={scopeDeptCode}
                  onChange={e => setScopeDeptCode(e.target.value)}
                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                >
                  {data.departments.map(d => (
                    <option key={d.dept_code} value={d.dept_code}>
                      {d.dept_code} — {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  HACOS Role Scope
                </label>
                <select
                  value={scopeRoleOverride}
                  onChange={e => setScopeRoleOverride(e.target.value)}
                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                >
                  <option value="dept_head">Department Head</option>
                  <option value="chief_of_staff">Chief of Staff</option>
                  <option value="admin">Administrator</option>
                  <option value="manager">Manager</option>
                  <option value="auditor">Independent Auditor</option>
                  <option value="developer">Software Developer</option>
                  <option value="reviewer">Read-Only Reviewer</option>
                </select>
              </div>

              <label className="flex items-center gap-2 py-2 cursor-pointer text-slate-800 dark:text-slate-200 font-medium">
                <input
                  type="checkbox"
                  checked={scopeIsHead}
                  onChange={e => setScopeIsHead(e.target.checked)}
                  className="accent-indigo-600 rounded"
                />
                <span>Mark Dept Head</span>
              </label>

              <button
                type="submit"
                disabled={scopeSaving}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold flex items-center justify-center gap-1.5 transition whitespace-nowrap disabled:opacity-60"
              >
                {scopeSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                <span>Assign Scope</span>
              </button>
            </form>
          )}

          {data.department_scopes.length === 0 ? (
            <HacosEmptyState
              title="No Explicit Department Bindings"
              description="Active Super Admin (CEO), Chief of Staff, and Auditors have global visibility; assign explicit scopes above to lock Department Heads or operators to specific units."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                    <th className="py-2 pr-4">Staff Member</th>
                    <th className="py-2 pr-4">Department</th>
                    <th className="py-2 pr-4">HACOS Scope Role</th>
                    <th className="py-2 pr-4">Designation</th>
                    {actor.is_ceo && <th className="py-2 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                  {data.department_scopes.map(sc => (
                    <tr key={sc.id}>
                      <td className="py-2.5 pr-4">
                        <div className="flex items-center gap-2">
                          <UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">{sc.full_name}</p>
                            <p className="text-[10px] font-mono text-slate-500">{sc.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 pr-4 font-mono font-bold text-indigo-700 dark:text-indigo-400">
                        {sc.department_code} ({sc.country_code})
                      </td>
                      <td className="py-2.5 pr-4">
                        <HacosStatusBadge
                          label={sc.hacos_role_override || sc.platform_role}
                          tone="slate"
                        />
                      </td>
                      <td className="py-2.5 pr-4">
                        {sc.is_department_head ? (
                          <HacosStatusBadge label="Department Head" tone="indigo" />
                        ) : (
                          <span className="text-slate-500">Member Scope</span>
                        )}
                      </td>
                      {actor.is_ceo && (
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setPendingRevokeId(sc.id)}
                            className="px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-500/10 hover:bg-red-100 dark:hover:bg-red-500/20 text-red-700 dark:text-red-400 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Revoke</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </HacosDataPanel>

      {/* CEO Department Edit Modal */}
      {editingDept && actor.is_ceo && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveDepartment}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Edit Department: {editingDept.dept_code} — {editingDept.name}
              </h4>
              <button
                type="button"
                onClick={() => setEditingDept(null)}
                className="text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Status</label>
                <select
                  value={deptStatus}
                  onChange={e => setDeptStatus(e.target.value as 'active' | 'paused')}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                >
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Department Head</label>
                <select
                  value={deptHeadId}
                  onChange={e => setDeptHeadId(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                >
                  <option value="">Unassigned</option>
                  {data.eligible_console_users.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} ({u.role})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Mission Charter</label>
              <textarea
                rows={3}
                value={deptMission}
                onChange={e => setDeptMission(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingDept(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deptSaving}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5"
              >
                {deptSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Department</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <HacosConfirmDialog
        open={pendingRevokeId !== null}
        title="Revoke Department Scope?"
        description="The staff member will immediately lose scoped HACOS access to this department. This action is appended to the hash-chained audit ledger."
        confirmLabel="Revoke Scope"
        tone="danger"
        loading={revoking}
        onCancel={() => setPendingRevokeId(null)}
        onConfirm={handleConfirmRevoke}
      />
    </div>
  );
}
