/**
 * @file src/pages/admin/hacos/HacosOrganizationPage.tsx
 * Phase E — Organisation Management:
 * 1) Corporate Departments (Create, Full Edit, Hierarchy, AI Count) & Canonical 9 Roles & Scopes
 * 2) Positions Registry (Hierarchy, Employment Type, Cycle-Safe Reporting)
 * 3) Human Employees & Transfers (Directory, Status Lifecycle, Console Link, Atomic Transfers + History)
 * 4) Scoped Org Chart (CEO -> Chief of Staff -> Departments -> Human & AI Roster)
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Building2,
  UserCheck,
  Plus,
  Trash2,
  Eye,
  X,
  Loader2,
  Briefcase,
  Users,
  Network,
  ArrowRightLeft,
  Search,
  Bot,
  ShieldAlert,
  RefreshCw,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosDepartment,
  HacosDepartmentDetailResponse,
  HacosEmployeeTransfer,
  HacosHumanEmployee,
  HacosOrganizationResponse,
  HacosOrgChartResponse,
  HacosPosition,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosConfirmDialog } from '../../../components/hacos/HacosConfirmDialog';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosOrganizationPageProps {
  actor: HacosActorContext;
  refreshSignal: number;
  initialDepartmentCode?: string | null;
  onConsumedInitialDepartment?: () => void;
}

type OrgSubTab = 'departments' | 'positions' | 'employees' | 'org_chart';

export function HacosOrganizationPage({
  actor,
  refreshSignal,
  initialDepartmentCode,
  onConsumedInitialDepartment,
}: HacosOrganizationPageProps) {
  const [subTab, setSubTab] = useState<OrgSubTab>('departments');
  const [data, setData] = useState<HacosOrganizationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canManageOrg = hasHacosPermission(actor, 'hacos.org.manage');
  const canManageEmployees = hasHacosPermission(actor, 'hacos.employees.manage');

  // Selected department inspector
  const [detail, setDetail] = useState<HacosDepartmentDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Create / Edit Department modal
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<HacosDepartment | null>(null);
  const [deptCodeInput, setDeptCodeInput] = useState('');
  const [deptNameInput, setDeptNameInput] = useState('');
  const [deptStatus, setDeptStatus] = useState<'active' | 'paused' | 'disabled'>('active');
  const [deptHeadId, setDeptHeadId] = useState('');
  const [deptParentId, setDeptParentId] = useState('');
  const [deptReportingLine, setDeptReportingLine] = useState('Chief of Staff -> CEO');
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

  // Positions state
  const [positions, setPositions] = useState<HacosPosition[]>([]);
  const [posLoading, setPosLoading] = useState(false);
  const [posDeptFilter, setPosDeptFilter] = useState('');
  const [posModalOpen, setPosModalOpen] = useState(false);
  const [editingPos, setEditingPos] = useState<HacosPosition | null>(null);
  const [posCode, setPosCode] = useState('');
  const [posDept, setPosDept] = useState('OPS');
  const [posTitle, setPosTitle] = useState('');
  const [posLevel, setPosLevel] = useState(5);
  const [posReportsTo, setPosReportsTo] = useState('');
  const [posEmpType, setPosEmpType] = useState<'human' | 'ai_employee' | 'hybrid'>('human');
  const [posIsHead, setPosIsHead] = useState(false);
  const [posStatus, setPosStatus] = useState<'active' | 'paused' | 'archived'>('active');
  const [posDesc, setPosDesc] = useState('');
  const [posSaving, setPosSaving] = useState(false);

  // Human employees & transfers state
  const [employees, setEmployees] = useState<HacosHumanEmployee[]>([]);
  const [empTotal, setEmpTotal] = useState(0);
  const [empPage, setEmpPage] = useState(1);
  const [empQuery, setEmpQuery] = useState('');
  const [empDeptFilter, setEmpDeptFilter] = useState('');
  const [empStatusFilter, setEmpStatusFilter] = useState('');
  const [transfers, setTransfers] = useState<HacosEmployeeTransfer[]>([]);
  const [empLoading, setEmpLoading] = useState(false);

  // Create/Edit Human Employee modal
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<HacosHumanEmployee | null>(null);
  const [empCodeInput, setEmpCodeInput] = useState('');
  const [empFullName, setEmpFullName] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empJobTitle, setEmpJobTitle] = useState('');
  const [empDeptCode, setEmpDeptCode] = useState('OPS');
  const [empPositionId, setEmpPositionId] = useState('');
  const [empManagerId, setEmpManagerId] = useState('');
  const [empUserId, setEmpUserId] = useState('');
  const [empNotes, setEmpNotes] = useState('');
  const [empSaving, setEmpSaving] = useState(false);

  // Transfer modal
  const [transferEmp, setTransferEmp] = useState<HacosHumanEmployee | null>(null);
  const [transferToDept, setTransferToDept] = useState('');
  const [transferToPos, setTransferToPos] = useState('');
  const [transferToMgr, setTransferToMgr] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [transferSaving, setTransferSaving] = useState(false);

  // Org chart state
  const [orgChart, setOrgChart] = useState<HacosOrgChartResponse | null>(null);
  const [chartLoading, setChartLoading] = useState(false);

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
        setPosDept(prev => (res.departments.some(d => d.dept_code === prev) ? prev : res.departments[0].dept_code));
        setEmpDeptCode(prev => (res.departments.some(d => d.dept_code === prev) ? prev : res.departments[0].dept_code));
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load HACOS organization governance.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPositions = useCallback(async () => {
    setPosLoading(true);
    try {
      const res = await hacosApi.getPositions(posDeptFilter || undefined);
      setPositions(res.positions || []);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to load positions.' });
    } finally {
      setPosLoading(false);
    }
  }, [posDeptFilter]);

  const loadHumanEmployees = useCallback(async () => {
    setEmpLoading(true);
    try {
      const res = await hacosApi.getHumanEmployees({
        q: empQuery || undefined,
        department: empDeptFilter || undefined,
        status: empStatusFilter || undefined,
        page: empPage,
        limit: 20,
      });
      setEmployees(res.employees || []);
      setEmpTotal(res.total || 0);
      setTransfers(res.transfers || []);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to load human employees.' });
    } finally {
      setEmpLoading(false);
    }
  }, [empQuery, empDeptFilter, empStatusFilter, empPage]);

  const [syncingWorkforce, setSyncingWorkforce] = useState(false);

  const loadOrgChart = useCallback(async () => {
    setChartLoading(true);
    try {
      const res = await hacosApi.getOrgChart();
      setOrgChart(res);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to load org chart.' });
    } finally {
      setChartLoading(false);
    }
  }, []);

  const handleSyncWorkforce = async () => {
    setSyncingWorkforce(true);
    setFeedback(null);
    try {
      const res = await hacosApi.provisionCompleteWorkforce();
      setFeedback({
        type: 'success',
        text: res.message || `Complete AI Workforce synced (${res.summary.total_ai_employees} AI employees across ${res.summary.departments_total} departments).`,
      });
      await Promise.all([loadOrganization(), loadOrgChart()]);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to sync AI workforce.' });
    } finally {
      setSyncingWorkforce(false);
    }
  };

  useEffect(() => {
    loadOrganization();
  }, [loadOrganization, refreshSignal]);

  useEffect(() => {
    if (subTab === 'positions') {
      loadPositions();
    } else if (subTab === 'employees') {
      loadPositions();
      loadHumanEmployees();
    } else if (subTab === 'org_chart') {
      loadOrgChart();
    }
  }, [subTab, loadPositions, loadHumanEmployees, loadOrgChart, refreshSignal]);

  const handleInspectDepartment = useCallback(async (code: string) => {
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
  }, []);

  useEffect(() => {
    if (!initialDepartmentCode || loading || !data) return;
    setSubTab('departments');
    handleInspectDepartment(initialDepartmentCode);
    onConsumedInitialDepartment?.();
  }, [initialDepartmentCode, loading, data, handleInspectDepartment, onConsumedInitialDepartment]);

  const openCreateDepartment = () => {
    setEditingDept(null);
    setDeptCodeInput('');
    setDeptNameInput('');
    setDeptStatus('active');
    setDeptHeadId('');
    setDeptParentId('');
    setDeptReportingLine('Chief of Staff -> CEO');
    setDeptMission('');
    setDeptModalOpen(true);
  };

  const openEditDepartment = (dept: HacosDepartment) => {
    setEditingDept(dept);
    setDeptCodeInput(dept.dept_code);
    setDeptNameInput(dept.name);
    setDeptStatus(dept.status);
    setDeptHeadId(dept.head_user_id || '');
    setDeptParentId(dept.parent_dept_id || '');
    setDeptReportingLine(dept.reporting_line);
    setDeptMission(dept.mission);
    setDeptModalOpen(true);
  };

  const handleSaveDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeptSaving(true);
    setFeedback(null);
    try {
      if (editingDept) {
        await hacosApi.updateDepartmentFull(editingDept.dept_code, {
          name: deptNameInput,
          mission: deptMission,
          reporting_line: deptReportingLine,
          head_user_id: deptHeadId || null,
          parent_dept_id: deptParentId || null,
          status: deptStatus,
        });
        setFeedback({ type: 'success', text: `Department ${editingDept.dept_code} updated.` });
        if (detail && detail.department.dept_code === editingDept.dept_code) {
          await handleInspectDepartment(editingDept.dept_code);
        }
      } else {
        await hacosApi.createDepartment({
          dept_code: deptCodeInput.trim().toUpperCase(),
          name: deptNameInput.trim(),
          mission: deptMission.trim(),
          reporting_line: deptReportingLine.trim(),
          head_user_id: deptHeadId || null,
          parent_dept_id: deptParentId || null,
          status: deptStatus,
        });
        setFeedback({ type: 'success', text: `Department ${deptCodeInput.trim().toUpperCase()} created.` });
      }
      setDeptModalOpen(false);
      await loadOrganization();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save department.' });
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

  const openPositionModal = (pos?: HacosPosition) => {
    if (pos) {
      setEditingPos(pos);
      setPosCode(pos.position_code);
      setPosDept(pos.department_code);
      setPosTitle(pos.title);
      setPosLevel(pos.level_rank);
      setPosReportsTo(pos.reports_to_position_id || '');
      setPosEmpType(pos.employment_type);
      setPosIsHead(Boolean(pos.is_head_position));
      setPosStatus(pos.status);
      setPosDesc(pos.description || '');
    } else {
      setEditingPos(null);
      setPosCode('');
      setPosDept(data?.departments[0]?.dept_code || 'OPS');
      setPosTitle('');
      setPosLevel(5);
      setPosReportsTo('');
      setPosEmpType('human');
      setPosIsHead(false);
      setPosStatus('active');
      setPosDesc('');
    }
    setPosModalOpen(true);
  };

  const handleSavePosition = async (e: React.FormEvent) => {
    e.preventDefault();
    setPosSaving(true);
    setFeedback(null);
    try {
      await hacosApi.savePosition(
        {
          position_code: posCode.trim() || undefined,
          department_code: posDept,
          title: posTitle.trim(),
          level_rank: Number(posLevel) || 5,
          reports_to_position_id: posReportsTo || null,
          employment_type: posEmpType,
          is_head_position: posIsHead,
          status: posStatus,
          description: posDesc.trim(),
        },
        editingPos?.id
      );
      setFeedback({ type: 'success', text: editingPos ? 'Position updated.' : 'Position created.' });
      setPosModalOpen(false);
      await loadPositions();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save position.' });
    } finally {
      setPosSaving(false);
    }
  };

  const openEmployeeModal = (emp?: HacosHumanEmployee) => {
    if (emp) {
      setEditingEmp(emp);
      setEmpCodeInput(emp.employee_code);
      setEmpFullName(emp.full_name);
      setEmpEmail(emp.work_email);
      setEmpJobTitle(emp.job_title);
      setEmpDeptCode(emp.department_code);
      setEmpPositionId(emp.position_id || '');
      setEmpManagerId(emp.manager_employee_id || '');
      setEmpUserId(emp.user_id || '');
      setEmpNotes(emp.notes || '');
    } else {
      setEditingEmp(null);
      setEmpCodeInput('');
      setEmpFullName('');
      setEmpEmail('');
      setEmpJobTitle('');
      setEmpDeptCode(data?.departments[0]?.dept_code || 'OPS');
      setEmpPositionId('');
      setEmpManagerId('');
      setEmpUserId('');
      setEmpNotes('');
    }
    setEmpModalOpen(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpSaving(true);
    setFeedback(null);
    try {
      await hacosApi.saveHumanEmployee(
        {
          employee_code: empCodeInput.trim() || undefined,
          full_name: empFullName.trim(),
          work_email: empEmail.trim(),
          job_title: empJobTitle.trim(),
          department_code: empDeptCode,
          position_id: empPositionId || null,
          manager_employee_id: empManagerId || null,
          user_id: empUserId || null,
          notes: empNotes.trim(),
        },
        editingEmp?.id
      );
      setFeedback({ type: 'success', text: editingEmp ? 'Human employee updated.' : 'Human employee created.' });
      setEmpModalOpen(false);
      await loadHumanEmployees();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save human employee.' });
    } finally {
      setEmpSaving(false);
    }
  };

  const handleEmployeeStatusChange = async (
    empId: string,
    nextStatus: 'active' | 'suspended' | 'on_leave' | 'archived'
  ) => {
    setFeedback(null);
    try {
      await hacosApi.updateHumanEmployeeStatus(empId, {
        employment_status: nextStatus,
        reason: `Status updated to ${nextStatus} via Organization Console`,
      });
      setFeedback({ type: 'success', text: `Employee status updated to ${nextStatus}.` });
      await loadHumanEmployees();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to update employee status.' });
    }
  };

  const openTransferModal = (emp: HacosHumanEmployee) => {
    setTransferEmp(emp);
    setTransferToDept(emp.department_code);
    setTransferToPos(emp.position_id || '');
    setTransferToMgr(emp.manager_employee_id || '');
    setTransferReason('');
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferEmp) return;
    setTransferSaving(true);
    setFeedback(null);
    try {
      await hacosApi.transferEmployee({
        employee_type: 'human',
        employee_id: transferEmp.id,
        to_department_code: transferToDept,
        to_position_id: transferToPos || null,
        to_manager_id: transferToMgr || null,
        reason: transferReason.trim(),
      });
      setFeedback({ type: 'success', text: `Transferred ${transferEmp.full_name} to ${transferToDept}.` });
      setTransferEmp(null);
      await loadHumanEmployees();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Transfer failed.' });
    } finally {
      setTransferSaving(false);
    }
  };

  if (loading) return <HacosLoadingState label="Loading corporate departments and role hierarchy..." />;
  if (error || !data) {
    return <HacosErrorState message={error || 'Organization data unavailable.'} onRetry={loadOrganization} />;
  }

  return (
    <div className="space-y-5">
      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2 text-xs">
        {[
          { id: 'departments' as const, label: 'Departments & Roles', icon: Building2 },
          { id: 'positions' as const, label: 'Positions Registry', icon: Briefcase },
          { id: 'employees' as const, label: 'Human Employees & Transfers', icon: Users },
          { id: 'org_chart' as const, label: 'Org Chart', icon: Network },
        ].map(t => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3.5 py-2 rounded-xl font-semibold flex items-center gap-2 transition whitespace-nowrap ${
                active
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

      {/* TAB 1: DEPARTMENTS & ROLES */}
      {subTab === 'departments' && (
        <div className="space-y-5">
          <HacosDataPanel
            title={`Corporate Departments (${data.departments.length})`}
            description={
              actor.is_department_scoped
                ? `Showing departments within your authorized governance scope: ${actor.scoped_departments.join(', ') || 'None'}.`
                : 'All corporate departments across Nigeria primary tenant.'
            }
            actions={
              canManageOrg && !actor.is_department_scoped ? (
                <button
                  type="button"
                  onClick={openCreateDepartment}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Department</span>
                </button>
              ) : undefined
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
                          <span className="text-[11px] font-mono text-indigo-700 dark:text-indigo-400 font-semibold whitespace-nowrap">
                            {dept.assigned_ai_count} AI Agent{dept.assigned_ai_count === 1 ? '' : 's'}
                          </span>
                        </td>
                        <td className="py-3 pr-4">
                          <HacosStatusBadge
                            label={dept.status}
                            tone={dept.status === 'active' ? 'emerald' : dept.status === 'disabled' ? 'red' : 'amber'}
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
                            {canManageOrg && (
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
                        <Bot className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        <span>{detail.ai_employees_phase_notice}</span>
                      </div>
                      {Array.isArray(detail.ai_employees) && detail.ai_employees.length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          {(detail.ai_employees as Array<Record<string, any>>).map(ai => (
                            <div key={String(ai.id)} className="flex items-center justify-between text-[11px] p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {ai.employee_code} &bull; {ai.display_name}
                              </span>
                              <HacosStatusBadge label={String(ai.status || 'draft')} tone={ai.status === 'active' ? 'emerald' : 'slate'} />
                            </div>
                          ))}
                        </div>
                      )}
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

          {/* Canonical Governance Roles */}
          <HacosDataPanel
            title={`Governance Role Hierarchy (${data.roles.length} Canonical Roles)`}
            description="Immutable authority hierarchy separating human governance executives from non-human AI identities."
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
                        label={role.actor_class === 'ai_employee' ? 'AI Non-Login Agent' : 'Human Governance'}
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

          {/* Human Department Scope Assignments */}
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
        </div>
      )}

      {/* TAB 2: POSITIONS REGISTRY */}
      {subTab === 'positions' && (
        <HacosDataPanel
          title={`Organisational Positions (${positions.length})`}
          description="Structured corporate seats defining human, AI employee, or hybrid roles and cycle-safe reporting chains."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={posDeptFilter}
                onChange={e => setPosDeptFilter(e.target.value)}
                className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
              >
                <option value="">All Departments</option>
                {data.departments.map(d => (
                  <option key={d.dept_code} value={d.dept_code}>
                    {d.dept_code}
                  </option>
                ))}
              </select>
              {canManageOrg && (
                <button
                  type="button"
                  onClick={() => openPositionModal()}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Position</span>
                </button>
              )}
            </div>
          }
        >
          {posLoading ? (
            <HacosLoadingState label="Loading organisational positions..." />
          ) : positions.length === 0 ? (
            <HacosEmptyState
              title="No Positions Defined"
              description="Define structured human and AI workforce seats per department to build your reporting hierarchy."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-4">Position</th>
                    <th className="py-2.5 pr-4">Department</th>
                    <th className="py-2.5 pr-4">Type</th>
                    <th className="py-2.5 pr-4">Reports To</th>
                    <th className="py-2.5 pr-4">Level</th>
                    <th className="py-2.5 pr-4">Status</th>
                    {canManageOrg && <th className="py-2.5 text-right">Edit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                  {positions.map(pos => (
                    <tr key={pos.id}>
                      <td className="py-2.5 pr-4">
                        <p className="font-bold text-slate-900 dark:text-white">{pos.title}</p>
                        <p className="text-[10px] font-mono text-slate-500">{pos.position_code}</p>
                      </td>
                      <td className="py-2.5 pr-4 font-mono font-semibold text-indigo-700 dark:text-indigo-400">
                        {pos.department_code}
                        {pos.is_head_position && (
                          <span className="ml-1.5"><HacosStatusBadge label="Head Seat" tone="indigo" /></span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4">
                        <HacosStatusBadge
                          label={pos.employment_type}
                          tone={pos.employment_type === 'ai_employee' ? 'amber' : 'slate'}
                        />
                      </td>
                      <td className="py-2.5 pr-4 text-[11px] text-slate-600 dark:text-slate-400">
                        {pos.reports_to_title ? `${pos.reports_to_title} (${pos.reports_to_code})` : 'Executive Line'}
                      </td>
                      <td className="py-2.5 pr-4 font-mono">L{pos.level_rank}</td>
                      <td className="py-2.5 pr-4">
                        <HacosStatusBadge label={pos.status} tone={pos.status === 'active' ? 'emerald' : 'amber'} />
                      </td>
                      {canManageOrg && (
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => openPositionModal(pos)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold"
                          >
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </HacosDataPanel>
      )}

      {/* TAB 3: HUMAN EMPLOYEES & TRANSFERS */}
      {subTab === 'employees' && (
        <div className="space-y-5">
          <HacosDataPanel
            title={`Human Employees (${empTotal})`}
            description="Structured human workforce directory linked to internal console identities, positions, and manager chains."
            actions={
              canManageEmployees ? (
                <button
                  type="button"
                  onClick={() => openEmployeeModal()}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Human Employee</span>
                </button>
              ) : undefined
            }
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={empQuery}
                    onChange={e => { setEmpPage(1); setEmpQuery(e.target.value); }}
                    placeholder="Search name, email, code, title..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <select
                  value={empDeptFilter}
                  onChange={e => { setEmpPage(1); setEmpDeptFilter(e.target.value); }}
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="">All Departments</option>
                  {data.departments.map(d => (
                    <option key={d.dept_code} value={d.dept_code}>{d.dept_code} — {d.name}</option>
                  ))}
                </select>
                <select
                  value={empStatusFilter}
                  onChange={e => { setEmpPage(1); setEmpStatusFilter(e.target.value); }}
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="on_leave">On Leave</option>
                  <option value="suspended">Suspended</option>
                  <option value="archived">Archived</option>
                </select>
              </div>

              {empLoading ? (
                <HacosLoadingState label="Loading human employee directory..." />
              ) : employees.length === 0 ? (
                <HacosEmptyState
                  title="No Human Employees Match"
                  description="Adjust filters or create structured human employee records linked to internal console staff."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                        <th className="py-2.5 pr-4">Employee</th>
                        <th className="py-2.5 pr-4">Dept &amp; Position</th>
                        <th className="py-2.5 pr-4">Manager</th>
                        <th className="py-2.5 pr-4">Console Link</th>
                        <th className="py-2.5 pr-4">Status</th>
                        {canManageEmployees && <th className="py-2.5 text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                      {employees.map(emp => (
                        <tr key={emp.id}>
                          <td className="py-2.5 pr-4">
                            <p className="font-bold text-slate-900 dark:text-white">{emp.full_name}</p>
                            <p className="text-[10px] font-mono text-slate-500">{emp.employee_code} &bull; {emp.work_email}</p>
                          </td>
                          <td className="py-2.5 pr-4">
                            <p className="font-semibold text-indigo-700 dark:text-indigo-400 font-mono">{emp.department_code}</p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-400">{emp.position_title || emp.job_title}</p>
                          </td>
                          <td className="py-2.5 pr-4 text-[11px] text-slate-600 dark:text-slate-400">
                            {emp.manager_name || 'Top-Level'}
                          </td>
                          <td className="py-2.5 pr-4">
                            {emp.user_id ? (
                              <HacosStatusBadge label={`Linked (${emp.platform_role || 'staff'})`} tone="emerald" />
                            ) : (
                              <span className="text-slate-500 text-[11px]">Unlinked</span>
                            )}
                          </td>
                          <td className="py-2.5 pr-4">
                            <HacosStatusBadge
                              label={emp.employment_status}
                              tone={
                                emp.employment_status === 'active'
                                  ? 'emerald'
                                  : emp.employment_status === 'suspended'
                                  ? 'red'
                                  : 'amber'
                              }
                            />
                          </td>
                          {canManageEmployees && (
                            <td className="py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                                <button
                                  type="button"
                                  onClick={() => openEmployeeModal(emp)}
                                  className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openTransferModal(emp)}
                                  className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  <ArrowRightLeft className="w-3 h-3" />
                                  <span>Transfer</span>
                                </button>
                                <select
                                  value={emp.employment_status}
                                  onChange={e =>
                                    handleEmployeeStatusChange(
                                      emp.id,
                                      e.target.value as 'active' | 'suspended' | 'on_leave' | 'archived'
                                    )
                                  }
                                  aria-label={`Change employment status for ${emp.full_name}`}
                                  className="px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px]"
                                >
                                  <option value="active">Active</option>
                                  <option value="on_leave">On Leave</option>
                                  <option value="suspended">Suspended</option>
                                  <option value="archived">Archived</option>
                                </select>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {empTotal > 20 && (
                <div className="flex items-center justify-between text-xs pt-2">
                  <span className="text-slate-500">Page {empPage} of {Math.ceil(empTotal / 20)}</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={empPage <= 1}
                      onClick={() => setEmpPage(p => Math.max(1, p - 1))}
                      className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-50"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={empPage * 20 >= empTotal}
                      onClick={() => setEmpPage(p => p + 1)}
                      className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-50"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </HacosDataPanel>

          <HacosDataPanel
            title="Department Transfer Audit Trail"
            description="Immutable history of human and AI workforce cross-department transfers."
          >
            {transfers.length === 0 ? (
              <p className="text-xs text-slate-500 italic">No transfers recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-4">Type</th>
                      <th className="py-2 pr-4">From &rarr; To</th>
                      <th className="py-2 pr-4">Reason</th>
                      <th className="py-2 pr-4">Authorized By</th>
                      <th className="py-2 text-right">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {transfers.map(tr => (
                      <tr key={tr.id}>
                        <td className="py-2 pr-4">
                          <HacosStatusBadge label={tr.employee_type} tone="slate" />
                        </td>
                        <td className="py-2 pr-4 font-mono font-semibold text-indigo-700 dark:text-indigo-400">
                          {tr.from_department_code || '—'} &rarr; {tr.to_department_code}
                        </td>
                        <td className="py-2 pr-4 text-slate-700 dark:text-slate-300">{tr.reason}</td>
                        <td className="py-2 pr-4 text-slate-600 dark:text-slate-400">{tr.authorized_by_name || 'System'}</td>
                        <td className="py-2 text-right font-mono text-[11px] text-slate-500">
                          {new Date(tr.created_at).toLocaleString()}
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

      {/* TAB 4: ORG CHART */}
      {subTab === 'org_chart' && (
        <HacosDataPanel
          title="Enterprise Reporting Hierarchy (Scoped Org Chart)"
          description="Live governance topology across CEO authority, AI Chief of Staff, 13 departments, human staff, and non-login AI employees."
          actions={
            canManageOrg || actor.is_ceo ? (
              <button
                type="button"
                disabled={syncingWorkforce}
                onClick={handleSyncWorkforce}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                {syncingWorkforce ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                <span>Sync Complete AI Workforce</span>
              </button>
            ) : undefined
          }
        >
          {chartLoading || !orgChart ? (
            <HacosLoadingState label="Building live enterprise org chart..." />
          ) : (
            <div className="space-y-5 text-xs">
              {orgChart.workforce_summary && !orgChart.workforce_summary.live_text_model_available && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Live Text Model Unavailable — Honest Tool &amp; Knowledge Mode</p>
                    <p className="text-[11px] opacity-90 mt-0.5">{orgChart.workforce_summary.live_text_model_note}</p>
                  </div>
                </div>
              )}

              {orgChart.workforce_summary && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  {[
                    { label: 'Departments', val: orgChart.workforce_summary.departments_count },
                    { label: 'Positions', val: orgChart.workforce_summary.positions_count },
                    { label: 'AI Employees', val: `${orgChart.workforce_summary.active_ai_employees_count} / ${orgChart.workforce_summary.ai_employees_count}` },
                    { label: 'AI Dept Heads', val: orgChart.workforce_summary.department_heads_count },
                    { label: 'Human Staff', val: orgChart.workforce_summary.human_employees_count },
                    { label: 'MR CRIS Retained', val: orgChart.workforce_summary.mr_cris_retained ? 'Yes (AIDEV)' : 'Not Found' },
                  ].map(item => (
                    <div key={item.label} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <p className="text-[10px] font-mono uppercase text-slate-500">{item.label}</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{item.val}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-indigo-50/70 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 space-y-2">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-indigo-700 dark:text-indigo-300 font-bold">
                    Apex Executive Authority (CEO)
                  </p>
                  {orgChart.ceos.map(c => (
                    <div key={c.id} className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <p className="font-bold text-slate-900 dark:text-white">{c.full_name} &bull; {c.title}</p>
                      <p className="text-[11px] font-mono text-slate-500">{c.email} ({c.country_code})</p>
                    </div>
                  ))}
                </div>
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400 font-bold">
                    Chief of Staff Coordination Layer
                  </p>
                  {(orgChart.ai_chiefs_of_staff || []).map(aiCos => (
                    <div key={aiCos.id} className="p-2.5 rounded-lg bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
                          <Bot className="w-3.5 h-3.5" />
                          <span>{aiCos.display_name} ({aiCos.employee_code})</span>
                        </p>
                        <HacosStatusBadge label={aiCos.status} tone={aiCos.status === 'active' ? 'emerald' : 'amber'} />
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        {aiCos.job_title} &bull; Non-login AI Coordinator &bull; {(aiCos.assigned_tools || []).length} tools
                      </p>
                    </div>
                  ))}
                  {orgChart.chiefs_of_staff.length === 0 && (orgChart.ai_chiefs_of_staff || []).length === 0 ? (
                    <p className="text-slate-500 italic">No Chief of Staff currently appointed.</p>
                  ) : (
                    orgChart.chiefs_of_staff.map(cos => (
                      <div key={cos.user_id} className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <p className="font-bold text-slate-900 dark:text-white">{cos.full_name} (Human)</p>
                        <p className="text-[11px] font-mono text-slate-500">{cos.email} ({cos.country_code})</p>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {orgChart.departments.map(dept => (
                  <div
                    key={dept.id}
                    className={`p-4 rounded-xl border space-y-3 ${
                      dept.is_independent_oversight
                        ? 'bg-amber-50/50 dark:bg-amber-500/5 border-amber-300 dark:border-amber-500/40'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="text-[10px] font-mono font-bold text-indigo-700 dark:text-indigo-400">{dept.dept_code}</p>
                          {dept.is_independent_oversight && (
                            <span className="text-[9px] font-mono uppercase font-bold px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-500/20 text-amber-900 dark:text-amber-200">
                              Independent → CEO
                            </span>
                          )}
                        </div>
                        <h4 className="font-bold text-slate-900 dark:text-white">{dept.name}</h4>
                        <p className="text-[11px] text-slate-500">{dept.reporting_line}</p>
                      </div>
                      <HacosStatusBadge label={dept.status} tone={dept.status === 'active' ? 'emerald' : 'amber'} />
                    </div>

                    {dept.ai_head && (
                      <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200/70 dark:border-indigo-500/30">
                        <p className="text-[9px] font-mono uppercase text-indigo-600 dark:text-indigo-400 font-bold">AI Department Head</p>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="font-semibold text-slate-900 dark:text-white truncate">{dept.ai_head.display_name}</span>
                          <span className="font-mono text-[10px] text-slate-500 shrink-0">{dept.ai_head.employee_code}</span>
                        </div>
                        {dept.ai_head.assigned_dashboard_label && (
                          <p className="text-[10px] text-slate-500 mt-0.5 truncate">{dept.ai_head.assigned_dashboard_label}</p>
                        )}
                      </div>
                    )}

                    <div className="space-y-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                      <p className="text-[10px] font-mono uppercase text-slate-500">
                        Human Staff ({dept.human_employees.length})
                      </p>
                      {dept.human_employees.map(h => (
                        <div key={h.id} className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-800 dark:text-slate-200 truncate">{h.full_name} &bull; {h.job_title}</span>
                          <span className="font-mono text-[10px] text-slate-500 shrink-0">{h.employee_code}</span>
                        </div>
                      ))}
                      {dept.human_employees.length === 0 && (
                        <p className="text-[11px] text-slate-500 italic">No structured human profiles</p>
                      )}
                    </div>
                    <div className="space-y-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                      <p className="text-[10px] font-mono uppercase text-slate-500">
                        AI Workforce ({dept.ai_employees.length})
                      </p>
                      {dept.ai_employees.map(ai => (
                        <div key={ai.id} className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0">
                            <span className="text-indigo-700 dark:text-indigo-300 font-medium truncate block">
                              {ai.display_name}
                              {ai.employee_code === 'AIDEV' && (
                                <span className="ml-1 text-[9px] font-mono px-1 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200">
                                  RETAINED
                                </span>
                              )}
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono truncate block">
                              {ai.employee_code} &bull; {(ai.assigned_tools || []).length} tools
                            </span>
                          </div>
                          <HacosStatusBadge
                            label={ai.operational_readiness === 'operational' ? ai.status : 'tool+kb'}
                            tone={ai.operational_readiness === 'operational' ? 'emerald' : 'amber'}
                          />
                        </div>
                      ))}
                      {dept.ai_employees.length === 0 && (
                        <p className="text-[11px] text-slate-500 italic">No AI agents assigned</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </HacosDataPanel>
      )}

      {/* CREATE / EDIT DEPARTMENT MODAL */}
      {deptModalOpen && canManageOrg && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveDepartment}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingDept ? `Edit Department: ${editingDept.dept_code}` : 'Create Corporate Department'}
              </h4>
              <button
                type="button"
                onClick={() => setDeptModalOpen(false)}
                className="text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Dept Code</label>
                <input
                  type="text"
                  required
                  disabled={Boolean(editingDept)}
                  value={deptCodeInput}
                  onChange={e => setDeptCodeInput(e.target.value.toUpperCase())}
                  placeholder="e.g. DATA_ENG"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 font-mono disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Department Name</label>
                <input
                  type="text"
                  required
                  value={deptNameInput}
                  onChange={e => setDeptNameInput(e.target.value)}
                  placeholder="Data & Analytics"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Status</label>
                <select
                  value={deptStatus}
                  onChange={e => setDeptStatus(e.target.value as 'active' | 'paused' | 'disabled')}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                >
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  {actor.is_ceo && <option value="disabled">Disabled (CEO Only)</option>}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Department Head</label>
                <select
                  value={deptHeadId}
                  onChange={e => setDeptHeadId(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Parent Department</label>
                <select
                  value={deptParentId}
                  onChange={e => setDeptParentId(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                >
                  <option value="">None (Top-Level)</option>
                  {data.departments
                    .filter(d => !editingDept || d.id !== editingDept.id)
                    .map(d => (
                      <option key={d.id} value={d.id}>
                        {d.dept_code} — {d.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Reporting Line</label>
                <input
                  type="text"
                  value={deptReportingLine}
                  onChange={e => setDeptReportingLine(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Mission Charter</label>
              <textarea
                rows={3}
                value={deptMission}
                onChange={e => setDeptMission(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeptModalOpen(false)}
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

      {/* POSITION MODAL */}
      {posModalOpen && canManageOrg && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePosition}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingPos ? `Edit Position: ${editingPos.position_code}` : 'Create Organisational Position'}
              </h4>
              <button type="button" onClick={() => setPosModalOpen(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Position Title</label>
                <input
                  type="text"
                  required
                  value={posTitle}
                  onChange={e => setPosTitle(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Position Code (optional)</label>
                <input
                  type="text"
                  value={posCode}
                  onChange={e => setPosCode(e.target.value.toUpperCase())}
                  placeholder="Auto-generated if blank"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Department</label>
                <select
                  value={posDept}
                  onChange={e => setPosDept(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                >
                  {data.departments.map(d => (
                    <option key={d.dept_code} value={d.dept_code}>{d.dept_code}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Employment Type</label>
                <select
                  value={posEmpType}
                  onChange={e => setPosEmpType(e.target.value as 'human' | 'ai_employee' | 'hybrid')}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                >
                  <option value="human">Human</option>
                  <option value="ai_employee">AI Employee</option>
                  <option value="hybrid">Hybrid</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Level Rank (1–20)</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={posLevel}
                  onChange={e => setPosLevel(Number(e.target.value))}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Reports To Position</label>
                <select
                  value={posReportsTo}
                  onChange={e => setPosReportsTo(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                >
                  <option value="">Executive Line</option>
                  {positions
                    .filter(p => !editingPos || p.id !== editingPos.id)
                    .map(p => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({p.department_code})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Status</label>
                <select
                  value={posStatus}
                  onChange={e => setPosStatus(e.target.value as 'active' | 'paused' | 'archived')}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                >
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={posIsHead}
                onChange={e => setPosIsHead(e.target.checked)}
                className="accent-indigo-600 rounded"
              />
              <span>Mark as Department Head Seat</span>
            </label>

            <div>
              <label className="block font-semibold mb-1">Role Description</label>
              <textarea
                rows={2}
                value={posDesc}
                onChange={e => setPosDesc(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPosModalOpen(false)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={posSaving}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5"
              >
                {posSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Position</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* HUMAN EMPLOYEE MODAL */}
      {empModalOpen && canManageEmployees && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEmployee}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 text-xs shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingEmp ? `Edit Employee: ${editingEmp.employee_code}` : 'Add Human Employee'}
              </h4>
              <button type="button" onClick={() => setEmpModalOpen(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={empFullName}
                  onChange={e => setEmpFullName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Work Email</label>
                <input
                  type="email"
                  required
                  value={empEmail}
                  onChange={e => setEmpEmail(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Job Title</label>
                <input
                  type="text"
                  required
                  value={empJobTitle}
                  onChange={e => setEmpJobTitle(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Employee Code (optional)</label>
                <input
                  type="text"
                  value={empCodeInput}
                  onChange={e => setEmpCodeInput(e.target.value.toUpperCase())}
                  placeholder="Auto-generated if blank"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Department</label>
                <select
                  value={empDeptCode}
                  onChange={e => setEmpDeptCode(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                >
                  {data.departments.map(d => (
                    <option key={d.dept_code} value={d.dept_code}>{d.dept_code} — {d.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Position</label>
                <select
                  value={empPositionId}
                  onChange={e => setEmpPositionId(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                >
                  <option value="">Unassigned</option>
                  {positions.map(p => (
                    <option key={p.id} value={p.id}>{p.title} ({p.department_code})</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Direct Manager</label>
                <select
                  value={empManagerId}
                  onChange={e => setEmpManagerId(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                >
                  <option value="">Top-Level</option>
                  {employees
                    .filter(em => !editingEmp || em.id !== editingEmp.id)
                    .map(em => (
                      <option key={em.id} value={em.id}>{em.full_name} ({em.department_code})</option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Link Console User</label>
                <select
                  value={empUserId}
                  onChange={e => setEmpUserId(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
                >
                  <option value="">No Console Account Linked</option>
                  {data.eligible_console_users.map(u => (
                    <option key={u.id} value={u.id}>{u.full_name} ({u.role})</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">HR / Governance Notes</label>
              <textarea
                rows={2}
                value={empNotes}
                onChange={e => setEmpNotes(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEmpModalOpen(false)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">
                Cancel
              </button>
              <button type="submit" disabled={empSaving} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5">
                {empSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Employee</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TRANSFER MODAL */}
      {transferEmp && canManageEmployees && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmTransfer}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Transfer Employee: {transferEmp.full_name}
              </h4>
              <button type="button" onClick={() => setTransferEmp(null)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-500">Current Department: <span className="font-mono font-bold">{transferEmp.department_code}</span></p>
            <div>
              <label className="block font-semibold mb-1">Target Department</label>
              <select
                value={transferToDept}
                onChange={e => setTransferToDept(e.target.value)}
                required
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
              >
                {data.departments.map(d => (
                  <option key={d.dept_code} value={d.dept_code}>{d.dept_code} — {d.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">New Position (optional)</label>
              <select
                value={transferToPos}
                onChange={e => setTransferToPos(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
              >
                <option value="">Keep / Unassigned</option>
                {positions.map(p => (
                  <option key={p.id} value={p.id}>{p.title} ({p.department_code})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">New Manager (optional)</label>
              <select
                value={transferToMgr}
                onChange={e => setTransferToMgr(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
              >
                <option value="">Top-Level / Keep Unassigned</option>
                {employees.filter(e => e.id !== transferEmp.id).map(e => (
                  <option key={e.id} value={e.id}>{e.full_name} ({e.department_code})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Transfer Reason (Audit Required)</label>
              <textarea
                rows={2}
                required
                value={transferReason}
                onChange={e => setTransferReason(e.target.value)}
                placeholder="Operational realignment..."
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setTransferEmp(null)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">
                Cancel
              </button>
              <button type="submit" disabled={transferSaving} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5">
                {transferSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Execute Transfer</span>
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
