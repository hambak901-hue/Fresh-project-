import React, { useState, useEffect } from 'react';
import {
  ShieldAlert,
  UserPlus,
  Shield,
  CheckCircle2,
  AlertCircle,
  Lock,
  Key,
  X,
  Loader2,
  RefreshCw,
  Ban,
  Check,
  Edit,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { SuperAdminPasswordResetModal } from './SuperAdminPasswordResetModal';
import {
  DASHBOARD_CATALOG_FALLBACK,
  getDashboardLabel,
  getRoleBadgeClasses,
  getRoleLabel,
  isConsoleRole,
  normalizeDashboardKey,
} from '../../lib/roles';
import { DashboardKey, User, UserRole } from '../../types';
import { HACOS_PERMISSION_DEFINITIONS } from '../../lib/hacos/permissions';

const PERMISSION_OPTIONS = [
  { id: 'customers', label: 'Customer Management (Edit, Suspend, Notify)' },
  { id: 'wallet', label: 'Wallet Adjustments & Paystack Gateway Controls' },
  { id: 'kyc', label: 'KYC Compliance Reviews (Verify Documents & Tiers)' },
  { id: 'services', label: 'Service Pricing & Catalogs (NIN, BVN, Telecom, Store)' },
  { id: 'routing_config', label: 'Service Routing & Fulfilment Config (Provider Mode, Cost, SLA)' },
  { id: 'manual_fulfilment', label: 'HAMBAK MANUAL (Operator Bundle: View, Claim, Process, Query, Upload)' },
  { id: 'manual_fulfilment.view', label: 'HAMBAK MANUAL: View Queues & Application Details' },
  { id: 'manual_fulfilment.claim', label: 'HAMBAK MANUAL: Claim, Release & Accept/Decline Applications' },
  { id: 'manual_fulfilment.assign', label: 'HAMBAK MANUAL: Assign / Reassign Applications & View Staff Workload' },
  { id: 'manual_fulfilment.process', label: 'HAMBAK MANUAL: Review Supporting Documents & Processing Status' },
  { id: 'manual_fulfilment.query', label: 'HAMBAK MANUAL: Request & Review Customer Clarifications' },
  { id: 'manual_fulfilment.upload_result', label: 'HAMBAK MANUAL: Upload Official Result Documents' },
  { id: 'manual_fulfilment.verify_result', label: 'HAMBAK MANUAL: Independent Result Verification (Maker-Checker)' },
  { id: 'manual_fulfilment.approve', label: 'HAMBAK MANUAL: Senior Completion Approval (Manager/Admin/Superadmin)' },
  { id: 'manual_fulfilment.reject', label: 'HAMBAK MANUAL: Reject Applications & Trigger Refunds' },
  { id: 'manual_fulfilment.cancel', label: 'HAMBAK MANUAL: Cancel Applications & Trigger Refunds' },
  { id: 'manual_fulfilment.manage', label: 'HAMBAK MANUAL: Full Supervisor Management Access' },
  { id: 'academy', label: 'Digital Training Academy (Courses, Admissions, Student IDs)' },
  { id: 'printing', label: 'Printing & Document Services Operations (Orders, Quotes, Statuses, Delivery)' },
  { id: 'printing_pricing', label: 'Printing Pricing, Service Categories & Delivery Zone Configuration' },
  { id: 'referrals', label: 'Referral Moderation & Reward Settlement' },
  { id: 'withdrawals', label: 'Referral Bank Cash Withdrawal Desk' },
  { id: 'security', label: 'Customer PIN Support & Security Overview' },
  { id: 'pin_security', label: 'Customer PIN Reset & Unlock Authorization' },
  { id: 'reports', label: 'Enterprise Financial & Growth Reports (11 Reports)' },
  { id: 'support', label: 'Support Centre & Help Desk Tickets' },
  { id: 'notifications', label: 'Broadcasts & System Announcements' },
  { id: 'cms', label: 'Global CMS & Branding (Landing Page, Banners, FAQs)' },
  { id: 'settings', label: 'General Operational Settings & Email/SMS Templates' },
  { id: 'audit', label: 'Audit Log & Footprint Exploration' },
  { id: 'staff', label: 'Staff Management (View & Super Admin Controls)' },
  { id: 'accounting', label: 'Business Management & Accounting (Full Access)' },
  { id: 'accounting_physical', label: 'Accounting: Physical Counter Sales, Receptionist & Vouchers' },
  { id: 'accounting_reconcile', label: 'Accounting: Cash, POS, Bank Reconciliation & Inventory' },
  { id: 'accounting_adjust', label: 'Accounting: Entry Reversals & Voiding (When Unlocked)' },
  { id: 'accounting_config', label: 'Accounting: Daily Email Reports & Accounting Configuration' },
  ...HACOS_PERMISSION_DEFINITIONS.map(p => ({ id: p.id, label: p.label })),
];

const ROLE_APPOINTMENTS: Array<{
  key: string;
  label: string;
  role: UserRole;
  assigned_dashboard: DashboardKey;
  permissions: string[];
}> = [
  {
    key: 'support_desk',
    label: 'Customer Support Agent',
    role: 'support',
    assigned_dashboard: 'support',
    permissions: ['support', 'customers', 'notifications'],
  },
  {
    key: 'printing_officer',
    label: 'Printing Desk Officer',
    role: 'staff',
    assigned_dashboard: 'staff',
    permissions: ['printing'],
  },
  {
    key: 'printing_manager',
    label: 'Printing Pricing & Delivery Manager',
    role: 'staff',
    assigned_dashboard: 'staff',
    permissions: ['printing', 'printing_pricing'],
  },
  {
    key: 'front_desk',
    label: 'Front Desk / Physical Counter Staff',
    role: 'staff',
    assigned_dashboard: 'staff',
    permissions: ['printing', 'accounting_physical'],
  },
  {
    key: 'manual_fulfilment_officer',
    label: 'HAMBAK MANUAL Fulfilment Officer',
    role: 'staff',
    assigned_dashboard: 'staff',
    permissions: [
      'manual_fulfilment.view',
      'manual_fulfilment.claim',
      'manual_fulfilment.process',
      'manual_fulfilment.query',
      'manual_fulfilment.upload_result',
    ],
  },
  {
    key: 'manual_result_verifier',
    label: 'HAMBAK MANUAL Result Verifier',
    role: 'staff',
    assigned_dashboard: 'staff',
    permissions: [
      'manual_fulfilment.view',
      'manual_fulfilment.verify_result',
    ],
  },
  {
    key: 'manual_supervisor',
    label: 'HAMBAK MANUAL Supervisor',
    role: 'manager',
    assigned_dashboard: 'manager',
    permissions: ['manual_fulfilment.manage'],
  },
  {
    key: 'academy_coordinator',
    label: 'Academy Admissions Coordinator',
    role: 'staff',
    assigned_dashboard: 'staff',
    permissions: ['academy', 'customers', 'notifications'],
  },
  {
    key: 'operations_manager',
    label: 'Operations Manager',
    role: 'manager',
    assigned_dashboard: 'manager',
    permissions: [
      'customers', 'wallet', 'kyc', 'services', 'manual_fulfilment', 'academy', 'printing', 'printing_pricing',
      'support', 'reports', 'referrals', 'withdrawals', 'accounting', 'accounting_physical',
      'accounting_reconcile', 'notifications',
    ],
  },
  {
    key: 'operations_admin',
    label: 'Operations Administrator',
    role: 'admin',
    assigned_dashboard: 'admin',
    permissions: ['customers', 'wallet', 'kyc', 'services', 'manual_fulfilment', 'academy', 'printing', 'printing_pricing', 'support', 'notifications', 'reports'],
  },
  {
    key: 'superadmin_root',
    label: 'Super Admin (Full Root)',
    role: 'superadmin',
    assigned_dashboard: 'admin',
    permissions: ['*'],
  },
  {
    key: 'hacos_chief_of_staff',
    label: 'HACOS Chief of Staff',
    role: 'admin',
    assigned_dashboard: 'admin',
    permissions: ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.audit.read', 'hacos.role.chief_of_staff', 'hacos.data.read'],
  },
  {
    key: 'hacos_dept_head',
    label: 'HACOS Department Head',
    role: 'manager',
    assigned_dashboard: 'manager',
    permissions: ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.role.dept_head', 'hacos.data.read'],
  },
  {
    key: 'hacos_auditor',
    label: 'HACOS Independent Auditor',
    role: 'staff',
    assigned_dashboard: 'staff',
    permissions: ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.audit.read', 'hacos.role.auditor', 'hacos.data.read'],
  },
  {
    key: 'hacos_developer',
    label: 'HACOS Developer',
    role: 'staff',
    assigned_dashboard: 'staff',
    permissions: ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.role.developer', 'hacos.data.read'],
  },
  {
    key: 'hacos_reviewer',
    label: 'HACOS Read-Only Reviewer',
    role: 'support',
    assigned_dashboard: 'support',
    permissions: ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.role.reviewer'],
  },
];

export function StaffPermissionsManagement() {
  const { user: currentAdmin } = useAuth();
  const isCurrentSuperAdmin = currentAdmin?.role === 'superadmin';
  const [staff, setStaff] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);

  // New staff form
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('staff');
  const [assignedDashboard, setAssignedDashboard] = useState<DashboardKey>('staff');
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>(['printing']);
  const [requirePasswordChange, setRequirePasswordChange] = useState(true);

  // Edit staff modal
  const [editingStaff, setEditingStaff] = useState<User | null>(null);
  const [editPermissions, setEditPermissions] = useState<string[]>([]);
  const [editRole, setEditRole] = useState<string>('admin');
  const [editDashboard, setEditDashboard] = useState<DashboardKey>('admin');
  const [editSaving, setEditSaving] = useState(false);
  const [passwordResetTarget, setPasswordResetTarget] = useState<User | null>(null);

  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const fetchStaff = async () => {
    setLoading(true);
    try {
      const res = await api.getAdminStaff();
      setStaff(res.staff || []);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStaff();
  }, []);

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateLoading(true);
    setMessage(null);
    try {
      const res = await api.createStaffAccount({
        full_name: fullName,
        email,
        phone_number: phone.trim() || '+2348000000000',
        password,
        role,
        assigned_dashboard: assignedDashboard,
        permissions: selectedPermissions,
        require_password_change: requirePasswordChange,
      });
      setMessage({ type: 'success', text: res.message });
      setCreateModalOpen(false);
      setFullName('');
      setEmail('');
      setPhone('');
      setPassword('');
      setRequirePasswordChange(true);
      await fetchStaff();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to create staff account' });
    } finally {
      setCreateLoading(false);
    }
  };

  const handleUpdateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    setEditSaving(true);
    try {
      const res = await api.updateStaffAccount(editingStaff.id, {
        role: editRole as any,
        assigned_dashboard: editDashboard,
        permissions: isConsoleRole(editRole) ? editPermissions : [],
      });
      setMessage({ type: 'success', text: res.message });
      setEditingStaff(null);
      await fetchStaff();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to update staff' });
    } finally {
      setEditSaving(false);
    }
  };

  const handleToggleStaffStatus = async (staffUser: User) => {
    const nextStatus = staffUser.status === 'active' ? 'suspended' : 'active';
    try {
      await api.updateStaffAccount(staffUser.id, { status: nextStatus });
      setMessage({ type: 'success', text: `Staff status updated to ${nextStatus}.` });
      await fetchStaff();
    } catch (e: any) {
      setMessage({ type: 'error', text: e.message || 'Failed to update staff status' });
    }
  };

  const togglePermission = (permId: string, currentList: string[], setList: (l: string[]) => void) => {
    if (currentList.includes(permId)) {
      setList(currentList.filter(p => p !== permId));
    } else {
      setList([...currentList, permId]);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-white dark:from-slate-900 via-slate-50 dark:via-slate-900 to-indigo-50/70 dark:to-indigo-950/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 text-indigo-700 dark:text-indigo-400 text-xs font-semibold rounded-full mb-3">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Role-Based Access Control (RBAC)</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Staff &amp; Permissions Management
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-xl">
              Authorize platform operators, assign granular permission scopes for compliance &amp; finance, and audit staff actions.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCreateModalOpen(true)}
              className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold flex items-center gap-2 transition shadow-lg shadow-indigo-600/20"
            >
              <UserPlus className="w-4 h-4" />
              <span>Create Staff Account</span>
            </button>
            <button
              onClick={fetchStaff}
              className="p-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl transition"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {message && (
        <div
          className={`p-3.5 rounded-xl text-xs flex items-center gap-2 ${
            message.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border border-red-500/30 text-red-400'
          }`}
        >
          {message.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-red-700 dark:text-red-400" />
          )}
          <span>{message.text}</span>
        </div>
      )}

      {/* Staff Accounts Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden text-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 uppercase tracking-wider text-[11px] font-semibold">
                <th className="py-3.5 px-4">Staff Member</th>
                <th className="py-3.5 px-4">Administrative Role</th>
                <th className="py-3.5 px-4">Granular Permissions</th>
                <th className="py-3.5 px-4 text-center">Status</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60 font-sans">
              {staff.map(s => {
                const isSuperAdmin = s.role === 'superadmin';
                const isSuspended = s.status === 'suspended';
                return (
                  <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-3">
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold ${
                          isSuperAdmin ? 'bg-amber-100/80 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300' : 'bg-indigo-100/80 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300'
                        }`}>
                          {s.full_name?.charAt(0) || 'S'}
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                            <span>{s.full_name}</span>
                            {isSuperAdmin && (
                              <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-amber-100/80 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30">
                                OWNER
                              </span>
                            )}
                            {s.must_change_password && (
                              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30">
                                PASSWORD RESET PENDING
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-500 font-mono">{s.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="space-y-1">
                        <span className={`px-2.5 py-0.5 rounded border font-mono text-[10px] font-semibold uppercase ${getRoleBadgeClasses(s.role)}`}>
                          {getRoleLabel(s.role)}
                        </span>
                        <div className="text-[10px] text-slate-600 dark:text-slate-400 font-mono">
                          {getDashboardLabel(s.assigned_dashboard || normalizeDashboardKey(s.role))}
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap gap-1 max-w-sm">
                        {isSuperAdmin ? (
                          <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-mono text-[10px]">
                            ALL PERMISSIONS (FULL ROOT)
                          </span>
                        ) : (s.permissions && s.permissions.length > 0) ? (
                          s.permissions.map(p => (
                            <span key={p} className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-mono">
                              {p}
                            </span>
                          ))
                        ) : (
                          <span className="text-slate-600 dark:text-slate-500 italic text-[10px]">No Permissions Assigned</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize ${
                        s.status === 'active' ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400'
                      }`}>
                        {s.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                          {isCurrentSuperAdmin && !isSuperAdmin && s.id !== currentAdmin?.id && !isSuspended && (
                            <button
                              type="button"
                              onClick={() => setPasswordResetTarget(s)}
                              className="px-2.5 py-1 rounded-lg bg-amber-100/80 dark:bg-amber-500/20 hover:bg-amber-500/30 text-amber-800 dark:text-amber-300 font-semibold inline-flex items-center gap-1"
                              title="Reset Password (Super Admin)"
                            >
                              <Key className="w-3.5 h-3.5" />
                              <span>Reset Password</span>
                            </button>
                          )}
                          {isSuperAdmin && (
                            <span
                              className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10px] font-medium inline-flex items-center gap-1"
                              title="Super Admin accounts are protected from remote password reset"
                            >
                              <Lock className="w-3 h-3" />
                              <span>Protected</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStaff(s);
                              setEditRole(s.role);
                              setEditDashboard(normalizeDashboardKey(s.assigned_dashboard, s.role));
                              setEditPermissions(Array.isArray(s.permissions) ? s.permissions : []);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-indigo-100/80 dark:bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-700 dark:text-indigo-300 font-semibold"
                          >
                            Permissions
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleStaffStatus(s)}
                            className={`p-1.5 rounded-lg transition ${
                              isSuspended ? 'bg-emerald-100/80 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300' : 'bg-red-100/80 dark:bg-red-500/20 text-red-700 dark:text-red-300'
                            }`}
                            title={isSuspended ? 'Reactivate' : 'Suspend Staff'}
                          >
                            {isSuspended ? <Check className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Staff Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleCreateStaff} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-bold text-slate-900 dark:text-white text-base flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-indigo-700 dark:text-indigo-400" />
                <span>Create New Administrative Account</span>
              </h3>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                &times;
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-slate-600 dark:text-slate-400">Full Name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={e => setFullName(e.target.value)}
                  placeholder="e.g. Ibrahim Abubakar"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-600 dark:text-slate-400">Staff Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="e.g. ibrahim@hambaktech.com.ng"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-slate-600 dark:text-slate-400">Staff Phone Number</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="e.g. 08031234567"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-600 dark:text-slate-400">Initial Password (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-600 dark:text-slate-400">Administrative Role</label>
                <select
                  value={role}
                  onChange={e => {
                    const nextRole = e.target.value as UserRole;
                    setRole(nextRole);
                    setAssignedDashboard(normalizeDashboardKey(nextRole));
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                >
                  <option value="support">Support Agent (Help Desk)</option>
                  <option value="staff">Operations Staff (Desk Operator)</option>
                  <option value="manager">Operations Manager</option>
                  <option value="admin">Administrator</option>
                  <option value="superadmin">Super Admin (Full Root)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-slate-600 dark:text-slate-400">Assigned Console Workspace</label>
              <select
                value={assignedDashboard}
                onChange={e => setAssignedDashboard(e.target.value as DashboardKey)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
              >
                {DASHBOARD_CATALOG_FALLBACK.filter(d => d.category === 'console').map(dc => (
                  <option key={dc.key} value={dc.key}>
                    {dc.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="text-slate-600 dark:text-slate-400 font-semibold">Quick Role Appointment Presets</label>
              <div className="flex flex-wrap gap-1.5">
                {ROLE_APPOINTMENTS.map(preset => (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => {
                      setRole(preset.role);
                      setAssignedDashboard(preset.assigned_dashboard);
                      setSelectedPermissions(preset.permissions);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 hover:border-indigo-500 text-[11px] text-slate-800 dark:text-slate-200 transition"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {role !== 'superadmin' && (
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="text-slate-600 dark:text-slate-400 font-semibold">Granted Permission Scopes</label>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {PERMISSION_OPTIONS.map(opt => (
                    <label key={opt.id} className="flex items-center gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80 cursor-pointer hover:border-slate-400 dark:hover:border-slate-700">
                      <input
                        type="checkbox"
                        checked={selectedPermissions.includes(opt.id)}
                        onChange={() => togglePermission(opt.id, selectedPermissions, setSelectedPermissions)}
                        className="accent-indigo-600 rounded"
                      />
                      <span className="text-slate-900 dark:text-white text-xs">{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 cursor-pointer text-amber-900 dark:text-amber-200">
              <input
                type="checkbox"
                checked={requirePasswordChange}
                onChange={e => setRequirePasswordChange(e.target.checked)}
                className="accent-amber-600 rounded"
              />
              <span>Require user to choose a permanent password on first login</span>
            </label>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={createLoading}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold flex items-center gap-2"
              >
                {createLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>Create Staff Account</span>
              </button>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl font-semibold"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Staff Permissions Modal */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleUpdateStaff} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="font-bold text-slate-900 dark:text-white text-base">Edit Permissions: {editingStaff.full_name}</h3>
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                &times;
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-slate-600 dark:text-slate-400">Assigned Role</label>
                <select
                  value={editRole}
                  onChange={e => {
                    const nextRole = e.target.value;
                    setEditRole(nextRole);
                    setEditDashboard(normalizeDashboardKey(nextRole));
                  }}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                >
                  <option value="support">Support Agent (Help Desk)</option>
                  <option value="staff">Operations Staff (Desk Operator)</option>
                  <option value="manager">Operations Manager</option>
                  <option value="admin">Administrator</option>
                  <option value="superadmin">Super Admin</option>
                  <option value="customer">Customer (Demote to Portal)</option>
                  <option value="student">Student (Demote to Academy Portal)</option>
                  <option value="agent">Agent (Demote to Reseller Portal)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-slate-600 dark:text-slate-400">Assigned Dashboard Workspace</label>
                <select
                  value={editDashboard}
                  onChange={e => setEditDashboard(e.target.value as DashboardKey)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                >
                  {DASHBOARD_CATALOG_FALLBACK.map(dc => (
                    <option key={dc.key} value={dc.key}>
                      {dc.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="text-slate-600 dark:text-slate-400 font-semibold">Quick Role Appointment Presets</label>
              <div className="flex flex-wrap gap-1.5">
                {ROLE_APPOINTMENTS.map(preset => (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => {
                      setEditRole(preset.role);
                      setEditDashboard(preset.assigned_dashboard);
                      setEditPermissions(preset.permissions);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 hover:border-indigo-500 text-[11px] text-slate-800 dark:text-slate-200 transition"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {isConsoleRole(editRole) && editRole !== 'superadmin' && (
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="text-slate-600 dark:text-slate-400 font-semibold">Active Permission Scopes</label>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {PERMISSION_OPTIONS.map(opt => (
                    <label key={opt.id} className="flex items-center gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80 cursor-pointer hover:border-slate-400 dark:hover:border-slate-700">
                      <input
                        type="checkbox"
                        checked={editPermissions.includes(opt.id)}
                        onChange={() => togglePermission(opt.id, editPermissions, setEditPermissions)}
                        className="accent-indigo-600 rounded"
                      />
                      <span className="text-slate-900 dark:text-white text-xs">{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={editSaving}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold flex items-center gap-2"
              >
                {editSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>Save Permissions</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl font-semibold"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
      <SuperAdminPasswordResetModal
        isOpen={Boolean(passwordResetTarget)}
        targetUser={passwordResetTarget}
        onClose={() => setPasswordResetTarget(null)}
        onCompleted={fetchStaff}
      />
    </div>
  );
}
