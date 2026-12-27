import React, { useState, useEffect } from 'react';
import {
  Users,
  Search,
  CheckCircle2,
  AlertCircle,
  Shield,
  Edit,
  DollarSign,
  Send,
  RefreshCw,
  X,
  ExternalLink,
  Loader2,
  Check,
  Ban,
  UserPlus,
  Trash2,
  Sparkles,
  ShieldCheck,
  FileText,
  Clock,
  Fingerprint,
  Activity,
  LifeBuoy,
  Key,
  Lock,
  Megaphone,
  Mail,
  RotateCcw,
  Eye,
  EyeOff,
  Archive,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { SuperAdminPasswordResetModal } from './SuperAdminPasswordResetModal';
import { api } from '../../lib/api';
import {
  buildOperationSignature,
  isTerminalRejectionError,
  isUncertainNetworkOutcome,
  useIdempotentOperation,
} from '../../lib/idempotency';
import { getInitialsAvatar } from '../../lib/avatar';
import { useAuth } from '../../context/AuthContext';
import {
  DASHBOARD_CATALOG_FALLBACK,
  ROLE_CATALOG_FALLBACK,
  getDashboardLabel,
  getRoleBadgeClasses,
  getRoleLabel,
  isConsoleRole,
  normalizeDashboardKey,
  normalizeRole,
} from '../../lib/roles';
import {
  AdminCreateCustomerPayload,
  DashboardCatalogItem,
  DashboardKey,
  RoleCatalogItem,
  TelecomOrder,
  Transaction,
  User,
  UserRole,
} from '../../types';

const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
  'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT Abuja', 'Gombe',
  'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos',
  'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto',
  'Taraba', 'Yobe', 'Zamfara',
];

type DrawerTab = 'profile' | 'wallet' | 'kyc' | 'transactions' | 'orders' | 'verifications' | 'audit' | 'notify';

const STAFF_PERMISSION_SHORTLIST = [
  { id: 'customers', label: 'Customers Directory' },
  { id: 'wallet', label: 'Wallet & Funding' },
  { id: 'kyc', label: 'KYC Compliance' },
  { id: 'services', label: 'Services & Pricing' },
  { id: 'academy', label: 'Academy Management' },
  { id: 'printing', label: 'Printing Operations' },
  { id: 'printing_pricing', label: 'Printing Pricing' },
  { id: 'support', label: 'Support Desk' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'referrals', label: 'Referrals' },
  { id: 'withdrawals', label: 'Withdrawals' },
  { id: 'reports', label: 'Reports & Analytics' },
  { id: 'cms', label: 'Website CMS' },
  { id: 'accounting', label: 'Accounting (Full)' },
  { id: 'accounting_physical', label: 'Physical Counter' },
  { id: 'accounting_reconcile', label: 'Reconciliation' },
  { id: 'security', label: 'Security Overview' },
  { id: 'pin_security', label: 'PIN Security' },
  { id: 'settings', label: 'Global Settings' },
  { id: 'audit', label: 'Audit Logs' },
  { id: 'staff', label: 'Staff Management' },
];

export function CustomerManagement() {
  const { user: currentAdmin } = useAuth();
  const walletAdjustIdemp = useIdempotentOperation('ADMWA');
  const reverseTxIdemp = useIdempotentOperation('ADMREV');
  const isCurrentSuperAdmin = currentAdmin?.role === 'superadmin';
  const [rolesCatalog, setRolesCatalog] = useState<RoleCatalogItem[]>(ROLE_CATALOG_FALLBACK);
  const [dashboardsCatalog, setDashboardsCatalog] = useState<DashboardCatalogItem[]>(DASHBOARD_CATALOG_FALLBACK);

  const [customers, setCustomers] = useState<User[]>([]);
  const [summary, setSummary] = useState<{
    total: number;
    active: number;
    suspended: number;
    pending_kyc: number;
    verified_kyc: number;
    new_registrations: number;
    role_counts?: Record<string, number>;
  }>({
    total: 0,
    active: 0,
    suspended: 0,
    pending_kyc: 0,
    verified_kyc: 0,
    new_registrations: 0,
  });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [tierFilter, setTierFilter] = useState('all');
  const [kycStatusFilter, setKycStatusFilter] = useState('all');
  const [newFilter, setNewFilter] = useState<'all' | 'new'>('all');
  const [roleFilter, setRoleFilter] = useState<string>('portal');

  // Selected customer for inspection drawer/modal
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [customerDetail, setCustomerDetail] = useState<{
    customer: User;
    transactions: Transaction[];
    orders: TelecomOrder[];
    verifications: any[];
    auditLogs: any[];
    kyc?: any;
    kyc_submissions?: any[];
    support_tickets?: any[];
    stats?: {
      total_funded: number;
      total_spent: number;
      tx_count: number;
      orders_count: number;
      verifications_count: number;
      tickets_count: number;
    };
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [activeDrawerTab, setActiveDrawerTab] = useState<DrawerTab>('profile');

  // Wallet adjustment state
  const [adjustType, setAdjustType] = useState<'credit' | 'debit'>('credit');
  const [adjustAmount, setAdjustAmount] = useState<number>(1000);
  const [adjustReason, setAdjustReason] = useState('Bank transfer reconciliation');
  const [adjustLoading, setAdjustLoading] = useState(false);
  const [adjustSuccess, setAdjustSuccess] = useState<string | null>(null);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  // Transaction reversal state (Super Admin only)
  const [reverseTarget, setReverseTarget] = useState<Transaction | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseLoading, setReverseLoading] = useState(false);
  const [reverseError, setReverseError] = useState<string | null>(null);
  const [reverseSuccess, setReverseSuccess] = useState<string | null>(null);

  // KYC review state
  const [kycDecision, setKycDecision] = useState<'verified' | 'rejected'>('verified');
  const [kycAssignedTier, setKycAssignedTier] = useState<number>(2);
  const [kycNotes, setKycNotes] = useState('Verified against official identity registry');
  const [kycLoading, setKycLoading] = useState(false);
  const [kycSuccess, setKycSuccess] = useState<string | null>(null);
  const [kycError, setKycError] = useState<string | null>(null);

  // Notification dispatch state
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [notifType, setNotifType] = useState<'info' | 'success' | 'warning' | 'alert'>('info');
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifSuccess, setNotifSuccess] = useState<string | null>(null);
  const [notifError, setNotifError] = useState<string | null>(null);

  // Profile edit state
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('customer');
  const [editAssignedDashboard, setEditAssignedDashboard] = useState<DashboardKey>('customer');
  const [editPermissions, setEditPermissions] = useState<string[]>([]);
  const [roleSaving, setRoleSaving] = useState(false);
  const [roleSuccess, setRoleSuccess] = useState<string | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [editTier, setEditTier] = useState<number>(1);
  const [editKycStatus, setEditKycStatus] = useState<string>('pending');
  const [editDob, setEditDob] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editState, setEditState] = useState('');
  const [editLga, setEditLga] = useState('');
  const [editNin, setEditNin] = useState('');
  const [editBvn, setEditBvn] = useState('');
  const [passwordResetTarget, setPasswordResetTarget] = useState<User | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editSuccess, setEditSuccess] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [tableFeedback, setTableFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Status Change Modal (replaces window.prompt)
  const [statusModalTarget, setStatusModalTarget] = useState<User | null>(null);
  const [statusModalReason, setStatusModalReason] = useState('');
  const [statusModalSaving, setStatusModalSaving] = useState(false);

  // Archive / Deactivate Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Pagination & authorized identity reveal state
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<{
    page: number;
    limit: number;
    total: number;
    total_pages: number;
    has_more: boolean;
  } | null>(null);
  const [revealedIds, setRevealedIds] = useState<{ nin?: string | null; bvn?: string | null }>({});
  const [revealingField, setRevealingField] = useState<'nin' | 'bvn' | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);

  // Publish Announcement Modal (User Management)
  const [isAnnounceModalOpen, setIsAnnounceModalOpen] = useState(false);
  const [announceTitle, setAnnounceTitle] = useState('');
  const [announceMessage, setAnnounceMessage] = useState('');
  const [announceCategory, setAnnounceCategory] = useState<'general' | 'update' | 'maintenance' | 'offer' | 'security'>('general');
  const [announceAudience, setAnnounceAudience] = useState('all_customers');
  const [announceActive, setAnnounceActive] = useState(true);
  const [announcePinned, setAnnouncePinned] = useState(false);
  const [announceSaving, setAnnounceSaving] = useState(false);
  const [announceError, setAnnounceError] = useState<string | null>(null);

  // Create User modal state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createSuccess, setCreateSuccess] = useState<string | null>(null);
  const [createForm, setCreateForm] = useState<AdminCreateCustomerPayload>({
    full_name: '',
    email: '',
    phone_number: '',
    role: 'customer',
    assigned_dashboard: 'customer',
    permissions: [],
    status: 'active',
    tier: 2,
    password: '',
    initial_balance: 0,
    notify_customer: true,
    date_of_birth: '',
    residential_address: '',
    state: '',
    lga: '',
    id_type: 'nin_slip',
    id_number: '',
    nin: '',
    bvn: '',
    kyc_consent: true,
    consent_obtained: true,
  });

  const generateRandomPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%';
    let pwd = '';
    for (let i = 0; i < 12; i++) {
      pwd += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setCreateForm(prev => ({ ...prev, password: pwd }));
  };

  const resetCreateForm = () => {
    setCreateForm({
      full_name: '',
      email: '',
      phone_number: '',
      role: 'customer',
      assigned_dashboard: 'customer',
      permissions: [],
      status: 'active',
      tier: 1,
      password: '',
      initial_balance: 0,
      notify_customer: true,
      date_of_birth: '',
      residential_address: '',
      state: '',
      lga: '',
      id_type: 'nin_slip',
      id_number: '',
      nin: '',
      bvn: '',
      kyc_consent: true,
      consent_obtained: true,
    });
  };

  const handleCreateCustomerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreateSuccess(null);

    const isPortalAccount = !isConsoleRole(createForm.role);
    const requiresTier2Docs = isPortalAccount && Number(createForm.tier) >= 2;
    const cleanNin = (createForm.nin || '').replace(/\D/g, '');
    const cleanBvn = (createForm.bvn || '').replace(/\D/g, '');
    const effectiveIdNumber = createForm.id_number?.trim() || cleanNin || cleanBvn;

    if (cleanNin && !/^\d{11}$/.test(cleanNin)) {
      setCreateError('NIN must be exactly 11 numeric digits.');
      return;
    }
    if (cleanBvn && !/^\d{11}$/.test(cleanBvn)) {
      setCreateError('BVN must be exactly 11 numeric digits.');
      return;
    }
    if (requiresTier2Docs && !cleanNin && !cleanBvn && !effectiveIdNumber) {
      setCreateError('Selecting Tier 2 or Tier 3 verified requires an 11-digit NIN, BVN, or ID document number (or leave at Tier 1 Basic Profile).');
      return;
    }

    setCreateLoading(true);
    try {
      const payload: AdminCreateCustomerPayload = {
        ...createForm,
        nin: cleanNin || undefined,
        bvn: cleanBvn || undefined,
        id_number: effectiveIdNumber || undefined,
        consent_obtained: Boolean(createForm.kyc_consent),
      };
      const res = await api.createAdminCustomer(payload);
      setCreateSuccess(res.message || `User created successfully at KYC Level ${createForm.tier || 1}!`);
      await fetchCustomers();
      setTimeout(() => {
        setIsCreateModalOpen(false);
        setCreateSuccess(null);
        resetCreateForm();
      }, 1200);
    } catch (err: any) {
      setCreateError(err.message || 'Failed to create customer');
    } finally {
      setCreateLoading(false);
    }
  };

  const fetchCustomers = async (overridePage?: number) => {
    setLoading(true);
    try {
      const targetPage = overridePage ?? page;
      const res = await api.getAdminCustomers({
        search: search.trim() || undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        tier: tierFilter !== 'all' ? tierFilter : undefined,
        kyc_status: kycStatusFilter !== 'all' ? kycStatusFilter : undefined,
        filter: newFilter === 'new' ? 'new' : undefined,
        role: roleFilter !== 'portal' ? roleFilter : undefined,
        page: targetPage,
        limit: 50,
      });
      setCustomers(res.customers || []);
      if (res.pagination) {
        setPagination(res.pagination);
      }
      if (res.summary) {
        setSummary(res.summary);
      }
    } catch (e: any) {
      setTableFeedback({ type: 'error', message: e?.message || 'Failed to fetch customer records.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPage(1);
    fetchCustomers(1);
  }, [search, statusFilter, tierFilter, kycStatusFilter, newFilter, roleFilter]);

  useEffect(() => {
    api.getAdminRolesCatalog().then(res => {
      if (res.success) {
        if (Array.isArray(res.roles) && res.roles.length > 0) setRolesCatalog(res.roles);
        if (Array.isArray(res.dashboards) && res.dashboards.length > 0) setDashboardsCatalog(res.dashboards);
      }
    }).catch(() => {});
  }, []);

  const populateEditFields = (u: User, kyc?: any) => {
    const normRole = normalizeRole(u.role);
    setEditName(u.full_name || '');
    setEditEmail(u.email || '');
    setEditPhone(u.phone_number || '');
    setEditRole(normRole);
    setEditAssignedDashboard(normalizeDashboardKey(u.assigned_dashboard, normRole));
    setEditPermissions(Array.isArray(u.permissions) ? u.permissions : []);
    setEditTier(Number(u.tier || 1));
    setEditKycStatus(u.kyc_status || 'pending');
    setEditDob(u.date_of_birth || kyc?.date_of_birth || '');
    setEditAddress(u.address || kyc?.residential_address || '');
    setEditState(u.state || kyc?.state || '');
    setEditLga(u.lga || kyc?.lga || '');
    const rawNin = String(u.nin || kyc?.nin || '');
    const rawBvn = String(u.bvn || kyc?.bvn || '');
    setEditNin(rawNin.includes('*') ? '' : rawNin);
    setEditBvn(rawBvn.includes('*') ? '' : rawBvn);
    setRoleSuccess(null);
    setRoleError(null);
  };

  const openCustomerDetail = async (user: User, preserveTab?: DrawerTab) => {
    setSelectedUser(user);
    setRevealedIds({});
    setRevealError(null);
    setDetailLoading(true);
    setActiveDrawerTab(preserveTab || 'profile');
    populateEditFields(user);
    setAdjustSuccess(null);
    setAdjustError(null);
    if (!preserveTab) {
      setReverseTarget(null);
      setReverseReason('');
      setReverseError(null);
      setReverseSuccess(null);
    }
    setKycSuccess(null);
    setKycError(null);
    setNotifSuccess(null);
    setNotifError(null);
    setEditSuccess(null);
    setEditError(null);
    setStatusError(null);
    setRoleSuccess(null);
    setRoleError(null);

    try {
      const detail = await api.getAdminCustomerDetail(user.id);
      setCustomerDetail(detail);
      if (detail.customer) {
        setSelectedUser(detail.customer);
        populateEditFields(detail.customer, detail.kyc);
      }
    } catch (e: any) {
      setEditError(e?.message || 'Failed to load full customer history.');
    } finally {
      setDetailLoading(false);
    }
  };

  const openStatusModal = (user: User) => {
    const nextStatus = user.status === 'active' ? 'suspended' : 'active';
    setStatusModalTarget(user);
    setStatusModalReason(
      nextStatus === 'suspended'
        ? 'Account placed under compliance review'
        : 'Account restored after administrative verification'
    );
    setStatusError(null);
  };

  const handleConfirmToggleStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusModalTarget) return;
    const nextStatus = statusModalTarget.status === 'active' ? 'suspended' : 'active';
    setStatusModalSaving(true);
    setStatusError(null);
    try {
      const res = await api.setCustomerStatus(statusModalTarget.id, nextStatus, statusModalReason.trim());
      await fetchCustomers();
      if (selectedUser && selectedUser.id === statusModalTarget.id && res.customer) {
        setSelectedUser(res.customer);
      }
      setTableFeedback({ type: 'success', message: `${statusModalTarget.full_name} account marked as ${nextStatus}.` });
      setStatusModalTarget(null);
    } catch (err: any) {
      setStatusError(err?.message || 'Status update failed.');
    } finally {
      setStatusModalSaving(false);
    }
  };

  const handleConfirmDeleteCustomer = async () => {
    if (!deleteTarget) return;
    setDeleteLoading(true);
    setDeleteError(null);
    try {
      const res = await api.deleteAdminCustomer(deleteTarget.id, false);
      setTableFeedback({
        type: 'success',
        message: res.message || 'Customer account archived and deactivated. All financial and KYC history preserved.',
      });
      if (selectedUser && selectedUser.id === deleteTarget.id) {
        setSelectedUser(null);
        setCustomerDetail(null);
        setRevealedIds({});
      }
      setDeleteTarget(null);
      await fetchCustomers();
    } catch (err: any) {
      setDeleteError(err?.message || 'Unable to archive customer account.');
    } finally {
      setDeleteLoading(false);
    }
  };

  const handleRevealIdentity = async (field: 'nin' | 'bvn') => {
    if (!selectedUser) return;
    if (revealedIds[field]) {
      setRevealedIds(prev => ({ ...prev, [field]: undefined }));
      return;
    }
    setRevealingField(field);
    setRevealError(null);
    try {
      const res = await api.revealCustomerIdentity(selectedUser.id, field, 'Authorized KYC review');
      setRevealedIds(prev => ({
        ...prev,
        [field]: field === 'nin' ? (res.nin || null) : (res.bvn || null),
      }));
    } catch (err: any) {
      setRevealError(err?.message || `Unable to reveal ${field.toUpperCase()}.`);
    } finally {
      setRevealingField(null);
    }
  };

  const handleAdjustWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    if (!walletAdjustIdemp.tryEnterFlight()) return;

    const targetUser = selectedUser;
    const opSig = buildOperationSignature([
      'adjustCustomerWallet',
      targetUser.id,
      adjustType,
      Number(adjustAmount),
      adjustReason.trim(),
    ]);
    const idempotencyKey = walletAdjustIdemp.acquireKey(opSig, 'ADMWA');

    setAdjustLoading(true);
    setAdjustSuccess(null);
    setAdjustError(null);
    try {
      const res = await api.adjustCustomerWallet(
        targetUser.id,
        {
          type: adjustType,
          amount: adjustAmount,
          reason: adjustReason,
          idempotency_key: idempotencyKey,
        },
        idempotencyKey
      );
      walletAdjustIdemp.retireKey(opSig);
      setAdjustSuccess(res.message);
      setSelectedUser(prev => (prev ? { ...prev, wallet_balance: res.newBalance } : null));
      await fetchCustomers();
      const updatedDetail = await api.getAdminCustomerDetail(targetUser.id);
      setCustomerDetail(updatedDetail);
    } catch (err: any) {
      if (isUncertainNetworkOutcome(err)) {
        try {
          await fetchCustomers();
          const updatedDetail = await api.getAdminCustomerDetail(targetUser.id);
          setCustomerDetail(updatedDetail);
        } catch {
        }
        setAdjustError(
          err?.message ||
            'Connection timed out while adjusting wallet. Ledger refreshed; retrying uses the same idempotency key safely.'
        );
      } else {
        if (isTerminalRejectionError(err)) {
          walletAdjustIdemp.retireKey(opSig);
        }
        setAdjustError(err.message || 'Wallet adjustment failed');
      }
    } finally {
      walletAdjustIdemp.leaveFlight();
      setAdjustLoading(false);
    }
  };

  const handleConfirmReverseTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser || !reverseTarget) return;
    const cleanReason = reverseReason.trim();
    if (cleanReason.length < 4) {
      setReverseError('Please enter a clear reversal reason (at least 4 characters).');
      return;
    }

    if (!reverseTxIdemp.tryEnterFlight()) return;

    const targetUser = selectedUser;
    const txId = String(reverseTarget.id);
    const opSig = buildOperationSignature(['reverseTransaction', targetUser.id, txId, cleanReason]);
    const idempotencyKey = reverseTxIdemp.acquireKey(opSig, 'ADMREV');

    setReverseLoading(true);
    setReverseError(null);
    setReverseSuccess(null);
    try {
      const res = await api.reverseTransaction(txId, cleanReason, idempotencyKey);
      reverseTxIdemp.retireKey(opSig);
      setReverseSuccess(
        res.message ||
          `Transaction reversed successfully${res.reversal_reference ? ` (${res.reversal_reference})` : ''}.`
      );
      setReverseTarget(null);
      setReverseReason('');
      await fetchCustomers();
      await openCustomerDetail(targetUser, 'transactions');
    } catch (err: any) {
      if (isUncertainNetworkOutcome(err)) {
        try {
          await fetchCustomers();
          await openCustomerDetail(targetUser, 'transactions');
        } catch {
        }
        setReverseError(
          err?.message ||
            'Connection timed out while reversing transaction. Ledger refreshed; retrying uses the same idempotency key safely.'
        );
      } else {
        if (isTerminalRejectionError(err)) {
          reverseTxIdemp.retireKey(opSig);
        }
        setReverseError(err?.message || 'Unable to reverse transaction.');
      }
    } finally {
      reverseTxIdemp.leaveFlight();
      setReverseLoading(false);
    }
  };

  const handleKycReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setKycLoading(true);
    setKycSuccess(null);
    setKycError(null);
    try {
      const res = await api.reviewCustomerKyc(selectedUser.id, {
        status: kycDecision,
        tier: kycAssignedTier,
        review_notes: kycNotes,
      });
      if (res.customer) setSelectedUser(res.customer);
      await fetchCustomers();
      const updatedDetail = await api.getAdminCustomerDetail(selectedUser.id);
      setCustomerDetail(updatedDetail);
      setKycSuccess(res.message || 'KYC status updated successfully.');
    } catch (err: any) {
      setKycError(err.message || 'KYC review failed');
    } finally {
      setKycLoading(false);
    }
  };

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setNotifLoading(true);
    setNotifSuccess(null);
    setNotifError(null);
    try {
      const res = await api.sendCustomerNotification(selectedUser.id, {
        title: notifTitle,
        message: notifMessage,
        type: notifType,
      });
      setNotifSuccess(res.message);
      setNotifTitle('');
      setNotifMessage('');
    } catch (err: any) {
      setNotifError(err.message || 'Failed to dispatch notification');
    } finally {
      setNotifLoading(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setEditSaving(true);
    setEditSuccess(null);
    setEditError(null);

    try {
      const res = await api.updateAdminCustomer(selectedUser.id, {
        full_name: editName.trim(),
        email: editEmail.trim().toLowerCase(),
        phone_number: editPhone.trim(),
        tier: editTier as any,
        kyc_status: editKycStatus as any,
        date_of_birth: editDob || undefined,
        address: editAddress.trim(),
        state: editState.trim(),
        lga: editLga.trim(),
        nin: editNin && !editNin.includes('*') && /^\d{11}$/.test(editNin.replace(/\D/g, ''))
          ? editNin.replace(/\D/g, '')
          : undefined,
        bvn: editBvn && !editBvn.includes('*') && /^\d{11}$/.test(editBvn.replace(/\D/g, ''))
          ? editBvn.replace(/\D/g, '')
          : undefined,
      });
      if (res.customer) {
        setSelectedUser(res.customer);
      }
      setEditSuccess(res.message || 'Customer account updated successfully.');
      await fetchCustomers();
      const updatedDetail = await api.getAdminCustomerDetail(selectedUser.id);
      setCustomerDetail(updatedDetail);
    } catch (err: any) {
      setEditError(err.message || 'Failed to update profile');
    } finally {
      setEditSaving(false);
    }
  };

  const handleAssignRoleAndWorkspace = async () => {
    if (!selectedUser) return;
    setRoleSaving(true);
    setRoleSuccess(null);
    setRoleError(null);
    try {
      const res = await api.assignCustomerRole(selectedUser.id, {
        role: editRole,
        assigned_dashboard: editAssignedDashboard,
        permissions: isConsoleRole(editRole) ? editPermissions : [],
      });
      if (res.customer) {
        setSelectedUser(res.customer);
        populateEditFields(res.customer, customerDetail?.kyc);
      }
      setRoleSuccess(
        res.message || `Assigned ${getRoleLabel(editRole)} role and ${getDashboardLabel(editAssignedDashboard)}.`
      );
      await fetchCustomers();
    } catch (err: any) {
      setRoleError(err?.message || 'Failed to update role assignment.');
    } finally {
      setRoleSaving(false);
    }
  };

  const handlePublishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!announceTitle.trim() || !announceMessage.trim()) return;
    setAnnounceSaving(true);
    setAnnounceError(null);
    try {
      const res = await api.saveAdminAnnouncement({
        title: announceTitle.trim(),
        content: announceMessage.trim(),
        message: announceMessage.trim(),
        category: announceCategory,
        target_audience: announceAudience,
        status: announceActive ? 'published' : 'draft',
        is_active: announceActive ? 1 : 0,
        is_pinned: announcePinned,
      });
      setIsAnnounceModalOpen(false);
      setAnnounceTitle('');
      setAnnounceMessage('');
      setAnnounceCategory('general');
      setAnnounceAudience('all_customers');
      setAnnounceActive(true);
      setAnnouncePinned(false);
      setTableFeedback({
        type: 'success',
        message: res.message || 'Announcement published successfully.',
      });
    } catch (err: any) {
      setAnnounceError(err?.message || 'Failed to publish announcement.');
    } finally {
      setAnnounceSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-white dark:from-slate-900 via-slate-50 dark:via-slate-900 to-indigo-50/70 dark:to-indigo-950/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 text-indigo-700 dark:text-indigo-400 text-xs font-semibold rounded-full mb-3">
              <Users className="w-3.5 h-3.5" />
              <span>Customer Registry &amp; Compliance Hub</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Customer Account Management
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Create customer accounts, inspect full customer history, adjust wallets, review KYC, and control account status.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => {
                setAnnounceError(null);
                setIsAnnounceModalOpen(true);
              }}
              className="px-4 py-2.5 bg-amber-600 hover:bg-amber-500 text-white rounded-xl transition flex items-center gap-2 text-xs font-semibold shadow-lg shadow-amber-600/20"
            >
              <Megaphone className="w-4 h-4" />
              <span>Publish Announcement</span>
            </button>

            <button
              type="button"
              onClick={() => {
                resetCreateForm();
                generateRandomPassword();
                setCreateError(null);
                setCreateSuccess(null);
                setIsCreateModalOpen(true);
              }}
              className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl transition flex items-center gap-2 text-xs font-semibold shadow-lg shadow-indigo-600/20"
            >
              <UserPlus className="w-4 h-4" />
              <span>+ Create Customer</span>
            </button>

            <button
              type="button"
              onClick={() => fetchCustomers()}
              className="p-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl transition flex items-center gap-2 text-xs font-semibold"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh Table</span>
            </button>
          </div>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => {
            setNewFilter('all');
            setStatusFilter('all');
            setKycStatusFilter('all');
          }}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-700 p-4 rounded-xl transition"
        >
          <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400">Total Customers</p>
          <p className="text-xl font-bold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">{summary.total}</p>
        </button>

        <button
          type="button"
          onClick={() => setNewFilter(newFilter === 'new' ? 'all' : 'new')}
          className={`text-left p-4 rounded-xl border transition ${
            newFilter === 'new'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400 dark:border-emerald-500/60'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">New Registrations (72h)</p>
            <span className="px-1.5 py-0.5 rounded bg-emerald-100/80 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[9px] font-bold">NEW</span>
          </div>
          <p className="text-xl font-bold font-mono text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">{summary.new_registrations}</p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'active' ? 'all' : 'active')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-700 p-4 rounded-xl transition"
        >
          <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400">Active Accounts</p>
          <p className="text-xl font-bold font-mono text-sky-700 dark:text-sky-400 mt-1 tabular-nums">{summary.active}</p>
        </button>

        <button
          type="button"
          onClick={() => setKycStatusFilter(kycStatusFilter === 'pending' ? 'all' : 'pending')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-700 p-4 rounded-xl transition"
        >
          <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">Pending KYC Review</p>
          <p className="text-xl font-bold font-mono text-amber-700 dark:text-amber-400 mt-1 tabular-nums">{summary.pending_kyc}</p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'suspended' ? 'all' : 'suspended')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-700 p-4 rounded-xl transition"
        >
          <p className="text-[11px] font-medium text-rose-700 dark:text-rose-400">Suspended</p>
          <p className="text-xl font-bold font-mono text-rose-700 dark:text-rose-400 mt-1 tabular-nums">{summary.suspended}</p>
        </button>
      </div>

      {tableFeedback && (
        <div
          className={`p-3.5 rounded-xl flex items-center justify-between text-xs font-medium ${
            tableFeedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border border-rose-500/30 text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {tableFeedback.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{tableFeedback.message}</span>
          </div>
          <button type="button" onClick={() => setTableFeedback(null)} className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-600 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by name, email, phone, NIN, BVN, or referral code..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={roleFilter}
            onChange={e => setRoleFilter(e.target.value)}
            className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-700 dark:text-slate-300 focus:outline-none focus:border-indigo-500"
          >
            <option value="portal">Portal Users (Customer / Student / Agent / Instructor)</option>
            <option value="all">All System Accounts (All Roles)</option>
            {rolesCatalog.map(rc => (
              <option key={rc.slug} value={rc.slug}>
                Role: {rc.name}
              </option>
            ))}
          </select>

          <select
            value={newFilter}
            onChange={e => setNewFilter(e.target.value as any)}
            className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-700 dark:text-slate-300 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Registrations</option>
            <option value="new">New Only (72h)</option>
          </select>

          <select
            value={kycStatusFilter}
            onChange={e => setKycStatusFilter(e.target.value)}
            className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-700 dark:text-slate-300 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All KYC Status</option>
            <option value="pending">Pending KYC</option>
            <option value="verified">Verified KYC</option>
            <option value="rejected">Rejected KYC</option>
            <option value="unverified">Unverified</option>
          </select>

          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-700 dark:text-slate-300 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Only</option>
            <option value="suspended">Suspended Only</option>
          </select>

          <select
            value={tierFilter}
            onChange={e => setTierFilter(e.target.value)}
            className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-700 dark:text-slate-300 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">All Tiers</option>
            <option value="1">Tier 1 (Basic)</option>
            <option value="2">Tier 2 (Level 2 KYC)</option>
            <option value="3">Tier 3 (Enterprise)</option>
          </select>
        </div>
      </div>

      {/* Customer Registry Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {customers.length === 0 ? (
          <div className="p-12 text-center text-slate-600 dark:text-slate-400 text-sm">
            <Users className="w-8 h-8 mx-auto text-slate-600 mb-2" />
            <p className="font-semibold text-slate-700 dark:text-slate-300">No customers match query</p>
            <p className="text-xs text-slate-600 dark:text-slate-500">Try loosening your search terms or filter constraints</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 uppercase tracking-wider text-[11px] font-semibold">
                  <th className="py-3.5 px-4">Customer</th>
                  <th className="py-3.5 px-4">Contact &amp; Location</th>
                  <th className="py-3.5 px-4 text-right">Wallet Balance</th>
                  <th className="py-3.5 px-4 text-center">Activity</th>
                  <th className="py-3.5 px-4 text-center">KYC Status</th>
                  <th className="py-3.5 px-4 text-center">Status</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60 font-sans">
                {customers.map(user => {
                  const isSuspended = user.status === 'suspended';
                  const createdMs = user.created_at ? new Date(user.created_at).getTime() : 0;
                  const isNewReg = Boolean(user.is_new) || (createdMs > 0 && Date.now() - createdMs <= 72 * 3600 * 1000);
                  return (
                    <tr key={user.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <img
                            src={user.avatar_url || getInitialsAvatar(user.full_name)}
                            alt={user.full_name}
                            className="w-8 h-8 rounded-lg object-cover border border-slate-300 dark:border-slate-700"
                          />
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="font-medium text-slate-900 dark:text-white">{user.full_name}</p>
                              <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase tracking-wider whitespace-nowrap ${getRoleBadgeClasses(user.role)}`}>
                                {getRoleLabel(user.role)}
                              </span>
                              {user.assigned_dashboard && user.assigned_dashboard !== normalizeDashboardKey(user.role) && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 text-[9px] font-mono whitespace-nowrap">
                                  {user.assigned_dashboard} desk
                                </span>
                              )}
                              {isNewReg && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-100/80 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 text-[9px] font-bold uppercase tracking-wider">
                                  NEW
                                </span>
                              )}
                              {user.must_change_password && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100/80 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 text-[9px] font-bold uppercase tracking-wider">
                                  RESET PENDING
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-500 font-mono">{user.email}</p>
                            <p className="text-[10px] text-slate-600 dark:text-slate-500">
                              Joined {user.created_at ? new Date(user.created_at).toLocaleDateString() : '—'} &bull; Tier {user.tier}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-mono text-slate-700 dark:text-slate-300">{user.phone_number}</p>
                        <p className="text-[10px] text-slate-600 dark:text-slate-400">
                          {[user.lga, user.state].filter(Boolean).join(', ') || `Ref: ${user.referral_code}`}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        ₦{(Number(user.wallet_balance) || 0).toLocaleString()}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[10px]">
                          {(user.tx_count ?? 0)} tx &bull; {(user.orders_count ?? 0)} ord
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium capitalize ${
                            user.kyc_status === 'verified'
                              ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20'
                              : user.kyc_status === 'pending'
                              ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/20'
                              : user.kyc_status === 'rejected'
                              ? 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/20'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {user.kyc_status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium capitalize ${
                            user.status === 'active'
                              ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                              : 'bg-red-500/10 text-red-400'
                          }`}
                        >
                          {user.status === 'active' ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                          ) : (
                            <Ban className="w-3 h-3 text-red-700 dark:text-red-400" />
                          )}
                          <span>{user.status}</span>
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openCustomerDetail(user)}
                            className="px-2.5 py-1 rounded-lg bg-indigo-100/80 dark:bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-700 dark:text-indigo-300 text-xs font-semibold flex items-center gap-1 transition"
                            title="Inspect & Manage"
                          >
                            <Edit className="w-3.5 h-3.5" />
                            <span>Manage</span>
                          </button>
                          {isCurrentSuperAdmin && normalizeRole(user.role) !== 'superadmin' && user.id !== currentAdmin?.id && !isSuspended && (
                            <button
                              type="button"
                              onClick={() => setPasswordResetTarget(user)}
                              className="p-1.5 rounded-lg bg-amber-100/80 dark:bg-amber-500/20 hover:bg-amber-500/30 text-amber-800 dark:text-amber-300 transition"
                              title="Super Admin Password Reset"
                            >
                              <Key className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openStatusModal(user)}
                            className={`p-1.5 rounded-lg text-xs font-semibold transition ${
                              isSuspended
                                ? 'bg-emerald-100/80 dark:bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300'
                            }`}
                            title={isSuspended ? 'Activate Account' : 'Suspend Account'}
                          >
                            {isSuspended ? <Check className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteTarget(user);
                              setDeleteError(null);
                            }}
                            className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-500/30 text-amber-700 dark:text-amber-400 transition"
                            title="Archive / Deactivate Account"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pagination && pagination.total_pages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span>
              Page {pagination.page} of {pagination.total_pages} ({pagination.total} accounts)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1 || loading}
                onClick={() => {
                  const nextPage = Math.max(1, pagination.page - 1);
                  setPage(nextPage);
                  fetchCustomers(nextPage);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-800 dark:text-slate-200 flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                disabled={!pagination.has_more || loading}
                onClick={() => {
                  const nextPage = pagination.page + 1;
                  setPage(nextPage);
                  fetchCustomers(nextPage);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-800 dark:text-slate-200 flex items-center gap-1"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Customer Full Inspection & Management Drawer Modal */}
      {selectedUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden relative shadow-2xl">
            {/* Drawer Header */}
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
              <div className="flex items-center gap-3">
                <img
                  src={selectedUser.avatar_url || getInitialsAvatar(selectedUser.full_name)}
                  alt={selectedUser.full_name}
                  className="w-11 h-11 rounded-xl object-cover border border-slate-300 dark:border-slate-700"
                />
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                    <span>{selectedUser.full_name}</span>
                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border uppercase whitespace-nowrap ${getRoleBadgeClasses(selectedUser.role)}`}>
                      {getRoleLabel(selectedUser.role)}
                    </span>
                    {selectedUser.assigned_dashboard && (
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 whitespace-nowrap">
                        {getDashboardLabel(selectedUser.assigned_dashboard)}
                      </span>
                    )}
                    {selectedUser.is_new && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100/80 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 uppercase">
                        NEW REGISTRATION
                      </span>
                    )}
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-indigo-100/80 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300">
                      Tier {selectedUser.tier}
                    </span>
                    <span className={`text-[10px] font-mono px-2 py-0.5 rounded capitalize ${
                      selectedUser.kyc_status === 'verified' ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    }`}>
                      KYC: {selectedUser.kyc_status}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-mono">
                    {selectedUser.email} &bull; {selectedUser.phone_number} &bull; Ref: {selectedUser.referral_code}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Quick Stats Strip inside Drawer */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 px-5 py-3 bg-slate-50 dark:bg-slate-950/30 border-b border-slate-200 dark:border-slate-800 text-[11px]">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800/80 rounded-lg px-3 py-2">
                <span className="text-slate-600 dark:text-slate-400 block">Wallet Float</span>
                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">₦{(Number(selectedUser.wallet_balance) || 0).toLocaleString()}</span>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800/80 rounded-lg px-3 py-2">
                <span className="text-slate-600 dark:text-slate-400 block">Total Funded</span>
                <span className="font-mono font-bold text-sky-700 dark:text-sky-400">₦{(customerDetail?.stats?.total_funded ?? 0).toLocaleString()}</span>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800/80 rounded-lg px-3 py-2">
                <span className="text-slate-600 dark:text-slate-400 block">Total Spent</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">₦{(customerDetail?.stats?.total_spent ?? 0).toLocaleString()}</span>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800/80 rounded-lg px-3 py-2">
                <span className="text-slate-600 dark:text-slate-400 block">Orders / Verifications</span>
                <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                  {customerDetail?.stats?.orders_count ?? 0} / {customerDetail?.stats?.verifications_count ?? 0}
                </span>
              </div>
            </div>

            {/* Sub-tab Navigation */}
            <div className="flex border-b border-slate-200 dark:border-slate-800 px-5 gap-4 text-xs font-semibold overflow-x-auto bg-slate-50/80 dark:bg-slate-950/40">
              {(
                [
                  { id: 'profile', label: 'Profile & Edit' },
                  { id: 'kyc', label: 'KYC & Identity' },
                  { id: 'wallet', label: 'Wallet Float' },
                  { id: 'transactions', label: `Transactions (${customerDetail?.transactions?.length ?? 0})` },
                  { id: 'orders', label: `Orders (${customerDetail?.orders?.length ?? 0})` },
                  { id: 'verifications', label: `Verifications (${customerDetail?.verifications?.length ?? 0})` },
                  { id: 'audit', label: 'Audit & Tickets' },
                  { id: 'notify', label: 'Send Alert' },
                ] as Array<{ id: DrawerTab; label: string }>
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveDrawerTab(tab.id)}
                  className={`py-3 border-b-2 whitespace-nowrap transition-colors ${
                    activeDrawerTab === tab.id
                      ? 'border-indigo-500 text-indigo-700 dark:text-indigo-400'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Tab Contents */}
            <div className="p-6 overflow-y-auto flex-1 space-y-5 text-xs">
              {detailLoading && (
                <div className="flex items-center gap-2 text-indigo-700 dark:text-indigo-400 text-xs">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading full customer records...</span>
                </div>
              )}

              {/* TAB 1: PROFILE EDIT, PASSWORD RESET & CONTROLS */}
              {activeDrawerTab === 'profile' && (
                <form onSubmit={handleSaveProfile} className="space-y-4">
                  {editSuccess && (
                    <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-3 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                      <span>{editSuccess}</span>
                    </div>
                  )}
                  {editError && (
                    <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-xl p-3 text-rose-700 dark:text-rose-300 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0" />
                      <span>{editError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400">Full Legal Name</label>
                      <input
                        type="text"
                        required
                        value={editName}
                        onChange={e => setEditName(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400">Email Address</label>
                      <input
                        type="email"
                        required
                        value={editEmail}
                        onChange={e => setEditEmail(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400">Phone Number</label>
                      <input
                        type="text"
                        required
                        value={editPhone}
                        onChange={e => setEditPhone(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400">Date of Birth</label>
                      <input
                        type="date"
                        value={editDob}
                        onChange={e => setEditDob(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <label className="text-slate-600 dark:text-slate-400">Residential Address</label>
                      <input
                        type="text"
                        value={editAddress}
                        onChange={e => setEditAddress(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400">State</label>
                      <input
                        type="text"
                        value={editState}
                        onChange={e => setEditState(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400">LGA</label>
                      <input
                        type="text"
                        value={editLga}
                        onChange={e => setEditLga(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400">NIN (11 Digits)</label>
                      <input
                        type="text"
                        maxLength={11}
                        value={editNin}
                        onChange={e => setEditNin(e.target.value.replace(/\D/g, '').slice(0, 11))}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400">BVN (11 Digits)</label>
                      <input
                        type="text"
                        maxLength={11}
                        value={editBvn}
                        onChange={e => setEditBvn(e.target.value.replace(/\D/g, '').slice(0, 11))}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400">Account Tier</label>
                      <select
                        value={editTier}
                        onChange={e => setEditTier(Number(e.target.value))}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                      >
                        <option value={1}>Tier 1 (₦50k daily)</option>
                        <option value={2}>Tier 2 (Level 2 KYC - ₦500k daily)</option>
                        <option value={3}>Tier 3 (Enterprise Partner - ₦5M daily)</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400">KYC Status</label>
                      <select
                        value={editKycStatus}
                        onChange={e => setEditKycStatus(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                      >
                        <option value="pending">Pending</option>
                        <option value="verified">Verified</option>
                        <option value="rejected">Rejected</option>
                        <option value="unverified">Unverified</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-amber-200 dark:border-amber-500/30 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <h4 className="font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                            <Key className="w-4 h-4" />
                            <span>Password &amp; Account Recovery Governance</span>
                          </h4>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                            Existing passwords are one-way hashed and can never be viewed or retrieved. Only a Super Administrator can initiate a governed password reset with session revocation and audit logging.
                          </p>
                        </div>
                        {selectedUser.must_change_password && (
                          <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 border border-amber-300 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 font-semibold text-[10px] whitespace-nowrap">
                            Password Rotation Pending
                          </span>
                        )}
                      </div>

                      {selectedUser.password_last_changed_at && (
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                          Last password change: {new Date(selectedUser.password_last_changed_at).toLocaleString()}
                        </p>
                      )}

                      {normalizeRole(selectedUser.role) === 'superadmin' || selectedUser.id === currentAdmin?.id ? (
                        <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 font-medium">
                          <Lock className="w-3.5 h-3.5" />
                          <span>Protected Account — Administrative reset disabled for this account.</span>
                        </div>
                      ) : !isCurrentSuperAdmin ? (
                        <div className="text-[11px] text-amber-800 dark:text-amber-300">
                          Super Admin authorization is required to reset another user&apos;s password.
                        </div>
                      ) : selectedUser.status !== 'active' ? (
                        <div className="text-[11px] text-amber-800 dark:text-amber-300">
                          Reactivate this suspended account before initiating password recovery.
                        </div>
                      ) : (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => setPasswordResetTarget(selectedUser)}
                            className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold inline-flex items-center gap-1.5 transition"
                          >
                            <Key className="w-3.5 h-3.5" />
                            <span>Initiate Super Admin Password Reset</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* ROLE & WORKSPACE ASSIGNMENT GOVERNANCE CARD */}
                  {(() => {
                    const isSelf = currentAdmin?.id === selectedUser.id;
                    const roleLocked = isSelf || (!isCurrentSuperAdmin && isConsoleRole(selectedUser.role));

                    return (
                      <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-indigo-200 dark:border-indigo-500/30 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                          <div>
                            <h4 className="font-bold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                              <Shield className="w-4 h-4" />
                              <span>Role &amp; Workspace Assignment</span>
                            </h4>
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                              Changing an account&apos;s role or assigned dashboard revokes active session tokens immediately while preserving wallet, Academy, and transaction records.
                            </p>
                          </div>
                          {selectedUser.role === 'superadmin' && (
                            <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 font-mono text-[10px] whitespace-nowrap">
                              SUPER ADMIN AUTHORITY
                            </span>
                          )}
                        </div>

                        {roleSuccess && (
                          <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>{roleSuccess}</span>
                          </div>
                        )}
                        {roleError && (
                          <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 shrink-0" />
                            <span>{roleError}</span>
                          </div>
                        )}

                        {isSelf && (
                          <p className="text-[11px] text-amber-800 dark:text-amber-300">
                            Self-role modification is disabled to prevent accidental admin lockout.
                          </p>
                        )}
                        {!isCurrentSuperAdmin && (
                          <p className="text-[11px] text-amber-800 dark:text-amber-300">
                            Only Super Administrators can assign internal staff/manager/admin console roles.
                          </p>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="text-slate-600 dark:text-slate-400">Account Role</label>
                            <select
                              value={editRole}
                              disabled={roleLocked}
                              onChange={e => {
                                const nextRole = normalizeRole(e.target.value);
                                setEditRole(nextRole);
                                const catalogEntry = rolesCatalog.find(r => r.slug === nextRole);
                                setEditAssignedDashboard(
                                  catalogEntry?.default_dashboard || normalizeDashboardKey(nextRole)
                                );
                                if (catalogEntry && isConsoleRole(nextRole)) {
                                  setEditPermissions(catalogEntry.default_permissions || []);
                                }
                              }}
                              className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white disabled:opacity-60"
                            >
                              {rolesCatalog.map(rc => {
                                const disabledOption =
                                  !isCurrentSuperAdmin && rc.category === 'console';
                                return (
                                  <option key={rc.slug} value={rc.slug} disabled={disabledOption}>
                                    {rc.name} ({rc.category === 'console' ? 'Internal Console' : 'Portal'})
                                  </option>
                                );
                              })}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label className="text-slate-600 dark:text-slate-400">Assigned Dashboard Workspace</label>
                            <select
                              value={editAssignedDashboard}
                              disabled={roleLocked}
                              onChange={e => setEditAssignedDashboard(e.target.value as DashboardKey)}
                              className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white disabled:opacity-60"
                            >
                              {dashboardsCatalog.map(dc => {
                                const disabledOption =
                                  !isCurrentSuperAdmin && dc.category === 'console';
                                return (
                                  <option key={dc.key} value={dc.key} disabled={disabledOption}>
                                    {dc.name}
                                  </option>
                                );
                              })}
                            </select>
                          </div>
                        </div>

                        {isConsoleRole(editRole) && editRole !== 'superadmin' && isCurrentSuperAdmin && !roleLocked && (
                          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                            <label className="text-slate-600 dark:text-slate-400 font-semibold block">
                              Console Permission Scopes ({editPermissions.length} active)
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
                              {STAFF_PERMISSION_SHORTLIST.map(perm => (
                                <label
                                  key={perm.id}
                                  className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer hover:border-slate-400 dark:hover:border-slate-700"
                                >
                                  <input
                                    type="checkbox"
                                    checked={editPermissions.includes(perm.id)}
                                    onChange={() => {
                                      setEditPermissions(prev =>
                                        prev.includes(perm.id)
                                          ? prev.filter(x => x !== perm.id)
                                          : [...prev, perm.id]
                                      );
                                    }}
                                    className="accent-indigo-600 rounded"
                                  />
                                  <span className="text-[11px] text-slate-800 dark:text-slate-200">{perm.label}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={roleLocked || roleSaving}
                            onClick={handleAssignRoleAndWorkspace}
                            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 whitespace-nowrap transition"
                          >
                            {roleSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                            <span>Assign Role &amp; Workspace</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openStatusModal(selectedUser)}
                        className={`px-3 py-2 rounded-xl font-semibold ${
                          selectedUser.status === 'active'
                            ? 'bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30'
                            : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {selectedUser.status === 'active' ? 'Suspend Account' : 'Reactivate Account'}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget(selectedUser);
                          setDeleteError(null);
                        }}
                        className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 font-semibold flex items-center gap-1.5"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>Archive Account</span>
                      </button>
                    </div>

                    <button
                      type="submit"
                      disabled={editSaving}
                      className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold flex items-center gap-2"
                    >
                      {editSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                      <span>Save Customer Changes</span>
                    </button>
                  </div>
                </form>
              )}

              {/* TAB 2: KYC REVIEW & FULL SUBMISSION DATA */}
              {activeDrawerTab === 'kyc' && (
                <div className="space-y-4">
                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div>
                      <span className="text-slate-600 dark:text-slate-400 block">Current KYC Status</span>
                      <span className="font-bold text-slate-900 dark:text-white capitalize">{selectedUser.kyc_status}</span>
                    </div>
                    <div>
                      <span className="text-slate-600 dark:text-slate-400 block">NIN</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-slate-900 dark:text-white">
                          {revealedIds.nin || (selectedUser as any).nin_masked || selectedUser.nin || customerDetail?.kyc?.nin || 'Not provided'}
                        </span>
                        {((selectedUser as any).has_nin || selectedUser.nin || customerDetail?.kyc?.nin) && (
                          <button
                            type="button"
                            disabled={revealingField === 'nin'}
                            onClick={() => handleRevealIdentity('nin')}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 text-slate-700 dark:text-slate-300 text-[10px] font-semibold"
                            title={revealedIds.nin ? 'Hide NIN' : 'Reveal NIN (audit-logged)'}
                          >
                            {revealingField === 'nin' ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : revealedIds.nin ? (
                              <EyeOff className="w-3 h-3" />
                            ) : (
                              <Eye className="w-3 h-3" />
                            )}
                            <span>{revealedIds.nin ? 'Hide' : 'Reveal'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-600 dark:text-slate-400 block">BVN</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-slate-900 dark:text-white">
                          {revealedIds.bvn || (selectedUser as any).bvn_masked || selectedUser.bvn || customerDetail?.kyc?.bvn || 'Not provided'}
                        </span>
                        {((selectedUser as any).has_bvn || selectedUser.bvn || customerDetail?.kyc?.bvn) && (
                          <button
                            type="button"
                            disabled={revealingField === 'bvn'}
                            onClick={() => handleRevealIdentity('bvn')}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 text-slate-700 dark:text-slate-300 text-[10px] font-semibold"
                            title={revealedIds.bvn ? 'Hide BVN' : 'Reveal BVN (audit-logged)'}
                          >
                            {revealingField === 'bvn' ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : revealedIds.bvn ? (
                              <EyeOff className="w-3 h-3" />
                            ) : (
                              <Eye className="w-3 h-3" />
                            )}
                            <span>{revealedIds.bvn ? 'Hide' : 'Reveal'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    {revealError && (
                      <div className="col-span-2 sm:col-span-3 text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-2.5 py-1.5">
                        {revealError}
                      </div>
                    )}
                    <div>
                      <span className="text-slate-600 dark:text-slate-400 block">Date of Birth</span>
                      <span className="font-mono text-slate-900 dark:text-white">{selectedUser.date_of_birth || customerDetail?.kyc?.date_of_birth || '—'}</span>
                    </div>
                    <div className="col-span-2">
                      <span className="text-slate-600 dark:text-slate-400 block">Residential Address</span>
                      <span className="text-slate-900 dark:text-white">
                        {[
                          selectedUser.address || customerDetail?.kyc?.residential_address,
                          selectedUser.lga || customerDetail?.kyc?.lga,
                          selectedUser.state || customerDetail?.kyc?.state,
                        ]
                          .filter(Boolean)
                          .join(', ') || '—'}
                      </span>
                    </div>
                  </div>

                  {kycSuccess && (
                    <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-3 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                      <span>{kycSuccess}</span>
                    </div>
                  )}
                  {kycError && (
                    <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-xl p-3 text-rose-700 dark:text-rose-300 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0" />
                      <span>{kycError}</span>
                    </div>
                  )}

                  {/* Submitted KYC Records */}
                  <div className="space-y-2">
                    <h4 className="font-bold text-slate-900 dark:text-white text-xs">KYC Submissions &amp; Documents</h4>
                    {selectedUser.kyc_documents && selectedUser.kyc_documents.length > 0 ? (
                      selectedUser.kyc_documents.map(doc => (
                        <div key={doc.id} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-900 dark:text-white uppercase">
                              {String(doc.id_type || 'NIN_SLIP').replace(/_/g, ' ')}
                            </span>
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono capitalize bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                              {doc.status}
                            </span>
                          </div>
                          <p className="font-mono text-slate-700 dark:text-slate-300">ID Number: {doc.id_number}</p>
                          {doc.review_notes && <p className="text-slate-600 dark:text-slate-400 text-[11px]">Notes: {doc.review_notes}</p>}
                          {doc.doc_url && (
                            <a
                              href={doc.doc_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-indigo-700 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 text-[11px]"
                            >
                              <span>Inspect Document</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          <p className="text-slate-600 dark:text-slate-500 text-[10px]">
                            Submitted: {doc.submitted_at ? new Date(doc.submitted_at).toLocaleString() : '—'}
                          </p>
                        </div>
                      ))
                    ) : (
                      <p className="text-slate-600 dark:text-slate-500 italic">No verification documents recorded yet.</p>
                    )}
                  </div>

                  {/* KYC Compliance Action */}
                  <form onSubmit={handleKycReview} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                    <h4 className="font-bold text-slate-900 dark:text-white text-xs">Compliance Officer Determination</h4>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-slate-600 dark:text-slate-400">Decision</label>
                        <select
                          value={kycDecision}
                          onChange={e => setKycDecision(e.target.value as any)}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 text-slate-900 dark:text-white"
                        >
                          <option value="verified">Approve &amp; Upgrade Tier</option>
                          <option value="rejected">Reject Documentation</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-slate-600 dark:text-slate-400">Assigned Tier</label>
                        <select
                          value={kycAssignedTier}
                          onChange={e => setKycAssignedTier(Number(e.target.value))}
                          disabled={kycDecision === 'rejected'}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 text-slate-900 dark:text-white disabled:opacity-50"
                        >
                          <option value={2}>Tier 2 (Level 2 KYC Verified)</option>
                          <option value={3}>Tier 3 (Enterprise Partner)</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="text-slate-600 dark:text-slate-400">Review Notes (Sent to Customer)</label>
                      <input
                        type="text"
                        value={kycNotes}
                        onChange={e => setKycNotes(e.target.value)}
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 text-slate-900 dark:text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={kycLoading}
                      className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold transition flex items-center justify-center gap-2"
                    >
                      {kycLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Shield className="w-4 h-4" />}
                      <span>Submit KYC Review</span>
                    </button>
                  </form>
                </div>
              )}

              {/* TAB 3: WALLET FLOAT ADJUSTMENT */}
              {activeDrawerTab === 'wallet' && (
                <div className="space-y-4">
                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between">
                    <div>
                      <p className="text-slate-600 dark:text-slate-400">Current Ledger Balance</p>
                      <p className="text-2xl font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                        ₦{(Number(selectedUser.wallet_balance) || 0).toLocaleString()}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      ID: {selectedUser.id}
                    </span>
                  </div>

                  {adjustSuccess && (
                    <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-3 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                      <span>{adjustSuccess}</span>
                    </div>
                  )}
                  {adjustError && (
                    <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-xl p-3 text-rose-700 dark:text-rose-300 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-400" />
                      <span>{adjustError}</span>
                    </div>
                  )}

                  <form onSubmit={handleAdjustWallet} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                    <h4 className="font-bold text-slate-900 dark:text-white text-xs">Administrative Manual Adjustment</h4>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-slate-600 dark:text-slate-400">Action Type</label>
                        <select
                          value={adjustType}
                          onChange={e => setAdjustType(e.target.value as any)}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 text-slate-900 dark:text-white"
                        >
                          <option value="credit">Credit (+) User Wallet</option>
                          <option value="debit">Debit (-) User Wallet</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-slate-600 dark:text-slate-400">Amount (₦)</label>
                        <input
                          type="number"
                          min={100}
                          value={adjustAmount}
                          onChange={e => setAdjustAmount(Number(e.target.value))}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 text-slate-900 dark:text-white font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-slate-600 dark:text-slate-400">Reason (Required for Audit Trail)</label>
                      <input
                        type="text"
                        required
                        value={adjustReason}
                        onChange={e => setAdjustReason(e.target.value)}
                        placeholder="e.g. Bank transfer reconciliation"
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2 text-slate-900 dark:text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={adjustLoading}
                      className={`w-full py-2.5 rounded-xl text-white font-bold transition flex items-center justify-center gap-2 ${
                        adjustType === 'credit' ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-red-600 hover:bg-red-500'
                      }`}
                    >
                      {adjustLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <DollarSign className="w-4 h-4" />}
                      <span>Execute {adjustType.toUpperCase()} (₦{(Number(adjustAmount) || 0).toLocaleString()})</span>
                    </button>
                  </form>
                </div>
              )}

              {/* TAB 4: TRANSACTIONS HISTORY */}
              {activeDrawerTab === 'transactions' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900 dark:text-white text-xs">Customer Ledger Journal</h4>
                    {isCurrentSuperAdmin && (
                      <span className="text-[10px] text-slate-600 dark:text-slate-400">
                        Super Admin Reversal Enabled
                      </span>
                    )}
                  </div>
                  {reverseSuccess && (
                    <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-3 text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                        <span>{reverseSuccess}</span>
                      </div>
                      <button type="button" onClick={() => setReverseSuccess(null)} className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  {customerDetail?.transactions?.length ? (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {customerDetail.transactions.map(t => {
                        const refStr = String(t.reference || '').toUpperCase();
                        const catStr = String(t.category || '').toLowerCase();
                        const isReversed = Boolean(t.metadata?.reversal_reference || t.metadata?.reversed_at);
                        const isReversalRow = catStr === 'reversal' || refStr.startsWith('REV_');
                        const isRefundRow =
                          catStr === 'refund' ||
                          catStr.endsWith('_refund') ||
                          refStr.startsWith('REFUND_');
                        const canReverse =
                          isCurrentSuperAdmin &&
                          t.status === 'successful' &&
                          !isReversed &&
                          !isReversalRow &&
                          !isRefundRow;

                        return (
                          <div key={t.id} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-medium text-slate-900 dark:text-white truncate">{t.description}</p>
                                {isReversed && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-[10px] font-mono">
                                    Reversed
                                  </span>
                                )}
                                {isReversalRow && (
                                  <span className="px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-500/15 border border-purple-200 dark:border-purple-500/30 text-purple-700 dark:text-purple-300 text-[10px] font-mono">
                                    Reversal Entry
                                  </span>
                                )}
                                {isRefundRow && (
                                  <span className="px-1.5 py-0.5 rounded bg-cyan-50 dark:bg-cyan-500/15 border border-cyan-200 dark:border-cyan-500/30 text-cyan-700 dark:text-cyan-300 text-[10px] font-mono">
                                    Auto-Refund
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-slate-600 dark:text-slate-500 font-mono truncate">
                                {t.reference} &bull; {String(t.category || 'general').replace(/_/g, ' ')} &bull; {new Date(t.created_at).toLocaleString()}
                              </p>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <div className="text-right">
                                <span className={`font-mono font-bold ${t.type === 'credit' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-200'}`}>
                                  {t.type === 'credit' ? '+' : '-'}₦{(Number(t.amount) || 0).toLocaleString()}
                                </span>
                                <p className="text-[10px] text-slate-600 dark:text-slate-500 font-mono">{t.status}</p>
                              </div>
                              {canReverse && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReverseTarget(t);
                                    setReverseReason('');
                                    setReverseError(null);
                                  }}
                                  title="Reverse Transaction (Super Admin)"
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-500/25 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-[11px] font-semibold flex items-center gap-1 transition"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Reverse</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-slate-600 dark:text-slate-500 italic">No transactions recorded for this user.</p>
                  )}
                </div>
              )}

              {/* TAB 5: ORDERS HISTORY */}
              {activeDrawerTab === 'orders' && (
                <div className="space-y-2">
                  <h4 className="font-bold text-slate-900 dark:text-white text-xs">Telecom &amp; Digital Fulfillment Orders</h4>
                  {customerDetail?.orders?.length ? (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {customerDetail.orders.map((o: any) => (
                        <div key={o.id} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex items-center justify-between">
                          <div>
                            <p className="font-medium text-slate-900 dark:text-white">{o.plan || o.service_type || 'Order'} &rarr; {o.phone}</p>
                            <p className="text-[10px] text-slate-600 dark:text-slate-500 font-mono">
                              {o.provider_ref || o.id} &bull; {o.network} &bull; {new Date(o.created_at).toLocaleString()}
                            </p>
                          </div>
                          <div className="text-right">
                            <span className="font-mono font-bold text-slate-900 dark:text-white">₦{(Number(o.amount) || 0).toLocaleString()}</span>
                            <p className="text-[10px] text-emerald-700 dark:text-emerald-400 font-mono">{o.status}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-600 dark:text-slate-500 italic">No telecom orders recorded.</p>
                  )}
                </div>
              )}

              {/* TAB 6: IDENTITY VERIFICATIONS */}
              {activeDrawerTab === 'verifications' && (
                <div className="space-y-2">
                  <h4 className="font-bold text-slate-900 dark:text-white text-xs flex items-center gap-1.5">
                    <Fingerprint className="w-4 h-4 text-indigo-700 dark:text-indigo-400" />
                    <span>Identity Verification History</span>
                  </h4>
                  {customerDetail?.verifications?.length ? (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {customerDetail.verifications.map((v: any) => (
                        <div key={v.id} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex items-center justify-between">
                          <div>
                            <p className="font-medium text-slate-900 dark:text-white">
                              {String(v.service_key || v.type || 'Identity Lookup').replace(/_/g, ' ').toUpperCase()} &bull; {v.search_value}
                            </p>
                            <p className="text-[10px] text-slate-600 dark:text-slate-500 font-mono">
                              {v.reference || v.id} &bull; Provider: {v.provider} &bull; {new Date(v.created_at).toLocaleString()}
                            </p>
                          </div>
                          <div className="text-right">
                            <span className="font-mono font-bold text-slate-900 dark:text-white">₦{(Number(v.cost) || 0).toLocaleString()}</span>
                            <p className="text-[10px] text-emerald-700 dark:text-emerald-400 font-mono capitalize">{v.status}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-600 dark:text-slate-500 italic">No identity verification lookups recorded.</p>
                  )}
                </div>
              )}

              {/* TAB 7: AUDIT LOGS & SUPPORT TICKETS */}
              {activeDrawerTab === 'audit' && (
                <div className="space-y-5">
                  <div className="space-y-2">
                    <h4 className="font-bold text-slate-900 dark:text-white text-xs flex items-center gap-1.5">
                      <LifeBuoy className="w-4 h-4 text-indigo-700 dark:text-indigo-400" />
                      <span>Support Tickets ({customerDetail?.support_tickets?.length ?? 0})</span>
                    </h4>
                    {customerDetail?.support_tickets?.length ? (
                      <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                        {customerDetail.support_tickets.map((t: any) => (
                          <div key={t.id} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex items-center justify-between">
                            <div>
                              <p className="font-medium text-slate-900 dark:text-white">{t.subject}</p>
                              <p className="text-[10px] text-slate-600 dark:text-slate-500 font-mono">
                                {t.ticket_number} &bull; {String(t.category || 'general').replace(/_/g, ' ')}
                              </p>
                            </div>
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[10px] uppercase">
                              {t.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-slate-600 dark:text-slate-500 italic">No support tickets opened by this customer.</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <h4 className="font-bold text-slate-900 dark:text-white text-xs flex items-center gap-1.5">
                      <Activity className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                      <span>Audit Trail ({customerDetail?.auditLogs?.length ?? 0})</span>
                    </h4>
                    {customerDetail?.auditLogs?.length ? (
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {customerDetail.auditLogs.map((a: any) => {
                          let parsedDetails: any = a.details;
                          if (typeof parsedDetails === 'string') {
                            try {
                              parsedDetails = JSON.parse(parsedDetails);
                            } catch {
                              parsedDetails = null;
                            }
                          }
                          return (
                            <div key={a.id} className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3">
                              <div>
                                <p className="font-mono font-semibold text-indigo-700 dark:text-indigo-300">{a.action}</p>
                                <p className="text-[10px] text-slate-600 dark:text-slate-500 font-mono">
                                  {a.user_email} &bull; IP: {a.ip_address || '—'}
                                </p>
                                {parsedDetails?.reason && (
                                  <p className="text-[11px] text-slate-700 dark:text-slate-300 mt-1">
                                    Reason: {parsedDetails.reason}
                                    {parsedDetails?.mode ? ` (${parsedDetails.mode})` : ''}
                                  </p>
                                )}
                              </div>
                              <span className="text-[10px] text-slate-600 dark:text-slate-500 font-mono whitespace-nowrap">
                                {a.created_at ? new Date(a.created_at).toLocaleString() : '—'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-slate-600 dark:text-slate-500 italic">No audit log events linked to this customer.</p>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 8: DIRECT NOTIFICATION */}
              {activeDrawerTab === 'notify' && (
                <form onSubmit={handleSendNotification} className="space-y-3">
                  <h4 className="font-bold text-slate-900 dark:text-white text-xs">Dispatch Notification to Customer</h4>
                  {notifSuccess && (
                    <div className="bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-3 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                      <span>{notifSuccess}</span>
                    </div>
                  )}
                  {notifError && (
                    <div className="bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-xl p-3 text-rose-700 dark:text-rose-300 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-400" />
                      <span>{notifError}</span>
                    </div>
                  )}
                  <div>
                    <label className="text-slate-600 dark:text-slate-400">Subject / Title</label>
                    <input
                      type="text"
                      required
                      value={notifTitle}
                      onChange={e => setNotifTitle(e.target.value)}
                      placeholder="e.g. Account Security Update / KYC Action Required"
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-slate-600 dark:text-slate-400">Severity Type</label>
                    <select
                      value={notifType}
                      onChange={e => setNotifType(e.target.value as any)}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                    >
                      <option value="info">Information (Blue)</option>
                      <option value="success">Success (Green)</option>
                      <option value="warning">Warning (Amber)</option>
                      <option value="alert">Critical Alert (Red)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-600 dark:text-slate-400">Message Content</label>
                    <textarea
                      rows={3}
                      required
                      value={notifMessage}
                      onChange={e => setNotifMessage(e.target.value)}
                      placeholder="Enter direct notification message..."
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-slate-900 dark:text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={notifLoading}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold flex items-center gap-2"
                  >
                    {notifLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    <span>Dispatch Notification</span>
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CREATE CUSTOMER MODAL (WITH LEVEL 2 KYC REQUIRED FOR CUSTOMER/AGENT) */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-100/60 dark:bg-slate-800/40">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-indigo-100/80 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-400">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white text-base">Provision New Customer Account</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">Starts at KYC Level 1 by default (optional Level 2 identity details below)</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateCustomerSubmit} className="p-4 sm:p-6 overflow-y-auto space-y-4 text-xs">
              {createError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-700 dark:text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{createError}</span>
                </div>
              )}

              {createSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span>{createSuccess}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Full Legal Name *</label>
                  <input
                    type="text"
                    required
                    value={createForm.full_name}
                    onChange={e => setCreateForm(prev => ({ ...prev, full_name: e.target.value }))}
                    placeholder="e.g. Alabi Stephen"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    value={createForm.email}
                    onChange={e => setCreateForm(prev => ({ ...prev, email: e.target.value }))}
                    placeholder="customer@domain.com"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Phone Number *</label>
                  <input
                    type="tel"
                    required
                    value={createForm.phone_number}
                    onChange={e => setCreateForm(prev => ({ ...prev, phone_number: e.target.value }))}
                    placeholder="08012345678"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
                  />
                </div>

                <div>
                  <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Account Role</label>
                  <select
                    value={createForm.role}
                    onChange={e => {
                      const nextRole = normalizeRole(e.target.value);
                      const catalogEntry = rolesCatalog.find(r => r.slug === nextRole);
                      setCreateForm(prev => ({
                        ...prev,
                        role: nextRole,
                        assigned_dashboard:
                          catalogEntry?.default_dashboard || normalizeDashboardKey(nextRole),
                        permissions: catalogEntry?.default_permissions || [],
                      }));
                    }}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  >
                    {rolesCatalog.map(rc => {
                      const disabledOption = !isCurrentSuperAdmin && rc.category === 'console';
                      return (
                        <option key={rc.slug} value={rc.slug} disabled={disabledOption}>
                          {rc.name} ({rc.category === 'console' ? 'Internal Console' : 'Portal'})
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Assigned Dashboard</label>
                  <select
                    value={createForm.assigned_dashboard || normalizeDashboardKey(createForm.role)}
                    onChange={e =>
                      setCreateForm(prev => ({
                        ...prev,
                        assigned_dashboard: e.target.value as DashboardKey,
                      }))
                    }
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  >
                    {dashboardsCatalog.map(dc => {
                      const disabledOption = !isCurrentSuperAdmin && dc.category === 'console';
                      return (
                        <option key={dc.key} value={dc.key} disabled={disabledOption}>
                          {dc.name}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Initial Status</label>
                  <select
                    value={createForm.status}
                    onChange={e => setCreateForm(prev => ({ ...prev, status: e.target.value as any }))}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value="active">Active (Immediate Portal Access)</option>
                    <option value="pending">Pending Email Verification</option>
                    <option value="suspended">Suspended (Blocked Access)</option>
                  </select>
                </div>

                <div>
                  <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">KYC Tier</label>
                  <select
                    value={createForm.tier}
                    onChange={e => setCreateForm(prev => ({ ...prev, tier: Number(e.target.value) }))}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value={1}>Tier 1 (KYC Level 1 — Basic Profile)</option>
                    <option value={2}>Tier 2 (Level 2 KYC Verified - ₦500k daily)</option>
                    <option value={3}>Tier 3 (Enterprise Partner - ₦5M daily)</option>
                  </select>
                </div>

                <div>
                  <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Initial Wallet Credit (₦)</label>
                  <input
                    type="number"
                    min="0"
                    step="50"
                    value={createForm.initial_balance}
                    onChange={e => setCreateForm(prev => ({ ...prev, initial_balance: Math.max(0, parseFloat(e.target.value) || 0) }))}
                    placeholder="0.00"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-emerald-700 dark:text-emerald-400 font-bold focus:outline-none focus:border-indigo-500 font-mono"
                  />
                </div>

                {isConsoleRole(createForm.role) && createForm.role !== 'superadmin' && (
                  <div className="sm:col-span-2 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-indigo-200 dark:border-indigo-500/30 space-y-2.5">
                    <span className="font-bold text-indigo-700 dark:text-indigo-300 block">
                      Console Permission Scopes for {getRoleLabel(createForm.role)}
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
                      {STAFF_PERMISSION_SHORTLIST.map(perm => (
                        <label
                          key={perm.id}
                          className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={(createForm.permissions || []).includes(perm.id)}
                            onChange={() => {
                              setCreateForm(prev => {
                                const curr = prev.permissions || [];
                                return {
                                  ...prev,
                                  permissions: curr.includes(perm.id)
                                    ? curr.filter(p => p !== perm.id)
                                    : [...curr, perm.id],
                                };
                              });
                            }}
                            className="accent-indigo-600 rounded"
                          />
                          <span className="text-[11px] text-slate-800 dark:text-slate-200">{perm.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {!isConsoleRole(createForm.role) && (
                  <div className="sm:col-span-2 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4" />
                        {Number(createForm.tier) >= 2
                          ? 'Level 2 KYC Identity Details (Required for Tier 2+)'
                          : 'Optional Identity Details (Leave blank for KYC Level 1)'}
                      </span>
                      <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400">CBN / NDPR</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Date of Birth</label>
                        <input
                          type="date"
                          value={createForm.date_of_birth || ''}
                          onChange={e => setCreateForm(prev => ({ ...prev, date_of_birth: e.target.value }))}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">State</label>
                        <select
                          value={createForm.state || ''}
                          onChange={e => setCreateForm(prev => ({ ...prev, state: e.target.value }))}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                        >
                          <option value="">Select State (Optional)</option>
                          {NIGERIAN_STATES.map(st => (
                            <option key={st} value={st}>{st}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">LGA</label>
                        <input
                          type="text"
                          value={createForm.lga || ''}
                          onChange={e => setCreateForm(prev => ({ ...prev, lga: e.target.value }))}
                          placeholder="e.g. Ibeju-Lekki (Optional)"
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Official ID Type</label>
                        <select
                          value={createForm.id_type || 'nin_slip'}
                          onChange={e => setCreateForm(prev => ({ ...prev, id_type: e.target.value }))}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                        >
                          <option value="nin_slip">NIN Slip / NIMC Card</option>
                          <option value="drivers_license">Driver&apos;s License</option>
                          <option value="voters_card">Voter&apos;s Card</option>
                          <option value="international_passport">International Passport</option>
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Residential Address</label>
                        <input
                          type="text"
                          value={createForm.residential_address || ''}
                          onChange={e => setCreateForm(prev => ({ ...prev, residential_address: e.target.value }))}
                          placeholder="Full street address (Optional)"
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">11-Digit NIN</label>
                        <input
                          type="text"
                          maxLength={11}
                          value={createForm.nin || ''}
                          onChange={e => {
                            const v = e.target.value.replace(/\D/g, '').slice(0, 11);
                            setCreateForm(prev => ({
                              ...prev,
                              nin: v,
                              id_number: prev.id_type === 'nin_slip' && (!prev.id_number || prev.id_number === prev.nin) ? v : prev.id_number,
                            }));
                          }}
                          placeholder="Optional 11-digit NIN"
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                        />
                      </div>

                      <div>
                        <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">11-Digit BVN</label>
                        <input
                          type="text"
                          maxLength={11}
                          value={createForm.bvn || ''}
                          onChange={e => setCreateForm(prev => ({ ...prev, bvn: e.target.value.replace(/\D/g, '').slice(0, 11) }))}
                          placeholder="Optional 11-digit BVN"
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="text-slate-700 dark:text-slate-300 font-medium block mb-1">ID Document Number</label>
                        <input
                          type="text"
                          value={createForm.id_number || ''}
                          onChange={e => setCreateForm(prev => ({ ...prev, id_number: e.target.value }))}
                          placeholder="Optional ID document number"
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-medium">Temporary Password</label>
                    <button
                      type="button"
                      onClick={generateRandomPassword}
                      className="text-indigo-700 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 flex items-center gap-1 text-[11px]"
                    >
                      <Sparkles className="w-3 h-3" />
                      Auto-generate
                    </button>
                  </div>
                  <input
                    type="text"
                    value={createForm.password || ''}
                    onChange={e => setCreateForm(prev => ({ ...prev, password: e.target.value }))}
                    placeholder="Leave blank to auto-generate secure password"
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="sm:col-span-2 p-3 rounded-xl bg-slate-100/60 dark:bg-slate-800/40 border border-slate-300 dark:border-slate-700/60 flex items-center justify-between">
                  <div>
                    <span className="font-medium text-slate-900 dark:text-white block">Send Welcome &amp; Credential Email</span>
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">Notifies customer &amp; alerts administrator</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={createForm.notify_customer}
                    onChange={e => setCreateForm(prev => ({ ...prev, notify_customer: e.target.checked }))}
                    className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700"
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createLoading}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold flex items-center gap-2 shadow-lg shadow-indigo-600/20 disabled:opacity-50"
                >
                  {createLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                  <span>Provision Account</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* STATUS CHANGE MODAL (Replaces window.prompt) */}
      {statusModalTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {statusModalTarget.status === 'active' ? 'Suspend Customer Account' : 'Reactivate Customer Account'}
              </h3>
              <button
                type="button"
                onClick={() => setStatusModalTarget(null)}
                className="p-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmToggleStatus} className="space-y-3 text-xs">
              {statusError && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300">
                  {statusError}
                </div>
              )}
              <p className="text-slate-600 dark:text-slate-400">
                Target: <span className="text-slate-900 dark:text-white font-semibold">{statusModalTarget.full_name}</span> ({statusModalTarget.email})
              </p>
              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1">Reason for Audit Trail</label>
                <textarea
                  rows={3}
                  required
                  value={statusModalReason}
                  onChange={e => setStatusModalReason(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStatusModalTarget(null)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={statusModalSaving}
                  className={`px-4 py-2 text-white rounded-xl font-semibold flex items-center gap-1.5 disabled:opacity-50 ${
                    statusModalTarget.status === 'active' ? 'bg-amber-600 hover:bg-amber-500' : 'bg-emerald-600 hover:bg-emerald-500'
                  }`}
                >
                  {statusModalSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>Confirm {statusModalTarget.status === 'active' ? 'Suspension' : 'Activation'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ARCHIVE / DEACTIVATE CUSTOMER CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-bold text-sm">
                <Archive className="w-4 h-4" />
                <span>Archive / Deactivate Customer</span>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300">
                {deleteError}
              </div>
            )}

            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
              This will deactivate <strong className="text-slate-900 dark:text-white">{deleteTarget.full_name}</strong> ({deleteTarget.email}) and revoke all active sessions. All financial, wallet ledger, order, ticket, and KYC records are preserved for audit compliance.
            </p>

            {(Number(deleteTarget.wallet_balance) || 0) > 0 && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 space-y-1">
                <p className="font-semibold">
                  Cannot archive while wallet holds <span className="font-mono">₦{(Number(deleteTarget.wallet_balance) || 0).toLocaleString()}</span>.
                </p>
                <p>Settle or reconcile the customer wallet balance to ₦0.00 before archiving this account.</p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteLoading || (Number(deleteTarget.wallet_balance) || 0) > 0}
                onClick={handleConfirmDeleteCustomer}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-xl font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                {deleteLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
                <span>Archive &amp; Deactivate</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PUBLISH ANNOUNCEMENT MODAL (USER MANAGEMENT) */}
      {isAnnounceModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400">
                  <Megaphone className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Publish Customer Announcement</h3>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Delivers to customer dashboards and registered emails</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAnnounceModalOpen(false)}
                className="p-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {announceError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{announceError}</span>
              </div>
            )}

            <form onSubmit={handlePublishAnnouncement} className="space-y-3.5">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Announcement Title *</label>
                <input
                  type="text"
                  required
                  value={announceTitle}
                  onChange={e => setAnnounceTitle(e.target.value)}
                  placeholder="e.g. Scheduled Service Update / New Tariff Notice"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Target Audience</label>
                  <select
                    value={announceAudience}
                    onChange={e => setAnnounceAudience(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
                  >
                    <option value="all_customers">All Active Customers</option>
                    <option value="tier_1">Tier 1 Customers Only</option>
                    <option value="tier_2">Tier 2 KYC Verified Only</option>
                    <option value="tier_3">Tier 3 Enterprise Only</option>
                    <option value="verified_kyc">All Verified KYC Customers</option>
                    <option value="pending_kyc">Pending KYC Customers</option>
                    <option value="all_users">All Users (Customers &amp; Staff)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Category</label>
                  <select
                    value={announceCategory}
                    onChange={e => setAnnounceCategory(e.target.value as any)}
                    className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
                  >
                    <option value="general">General Announcement</option>
                    <option value="update">Platform Update</option>
                    <option value="maintenance">Maintenance Notice</option>
                    <option value="offer">Promo / Offer</option>
                    <option value="security">Security Advisory</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Announcement Message *</label>
                <textarea
                  rows={4}
                  required
                  value={announceMessage}
                  onChange={e => setAnnounceMessage(e.target.value)}
                  placeholder="Write the full announcement message for customers..."
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-amber-500 leading-relaxed"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={announceActive}
                    onChange={e => setAnnounceActive(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-amber-500 focus:ring-amber-500"
                  />
                  <span>Publish Active (Deliver to Dashboard &amp; Email)</span>
                </label>

                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={announcePinned}
                    onChange={e => setAnnouncePinned(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-indigo-500 focus:ring-indigo-500"
                  />
                  <span>Pin Notice</span>
                </label>
              </div>

              <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/20 text-blue-700 dark:text-blue-300 flex items-start gap-2 text-[11px]">
                <Mail className="w-4 h-4 shrink-0 text-blue-700 dark:text-blue-400 mt-0.5" />
                <span>
                  Active announcements automatically send emails from <strong>HAMBAKTECH Support</strong> (notification@hambaktech.com.ng) with Reply-To set to <strong>support@hambaktech.com.ng</strong>.
                </span>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAnnounceModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={announceSaving}
                  className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-xl font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {announceSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Megaphone className="w-3.5 h-3.5" />}
                  <span>{announceActive ? 'Publish & Send Email' : 'Save as Draft'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TRANSACTION REVERSAL CONFIRMATION MODAL (SUPER ADMIN) */}
      {reverseTarget && (
        <div className="fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400">
                  <RotateCcw className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Reverse Ledger Transaction</h3>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Posts an immutable offsetting journal entry</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReverseTarget(null);
                  setReverseError(null);
                }}
                className="p-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-400">Reference</span>
                <span className="font-mono text-slate-900 dark:text-white font-semibold">{reverseTarget.reference}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-400">Original Effect</span>
                <span className={`font-mono font-bold ${reverseTarget.type === 'credit' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-200'}`}>
                  {reverseTarget.type === 'credit' ? 'Credit (+)' : 'Debit (-)'} ₦{(Number(reverseTarget.amount) || 0).toLocaleString()}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-400">Reversal Action</span>
                <span className={`font-mono font-bold ${reverseTarget.type === 'credit' ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                  {reverseTarget.type === 'credit' ? 'Debit Wallet (-)' : 'Credit Wallet (+)'} ₦{(Number(reverseTarget.amount) || 0).toLocaleString()}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 pt-1 border-t border-slate-200 dark:border-slate-800/80">
                {reverseTarget.description}
              </p>
            </div>

            {reverseError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{reverseError}</span>
              </div>
            )}

            <form onSubmit={handleConfirmReverseTransaction} className="space-y-3">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">Audit Reversal Reason (min 4 chars) *</label>
                <textarea
                  rows={3}
                  required
                  value={reverseReason}
                  onChange={e => setReverseReason(e.target.value)}
                  placeholder="e.g. Duplicate provider charge verified against NIMC log"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={reverseLoading}
                  onClick={() => {
                    setReverseTarget(null);
                    setReverseError(null);
                  }}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reverseLoading || reverseReason.trim().length < 4}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {reverseLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                  <span>Confirm Reversal</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* SUPER ADMIN PASSWORD RECOVERY MODAL */}
      <SuperAdminPasswordResetModal
        isOpen={Boolean(passwordResetTarget)}
        targetUser={passwordResetTarget}
        onClose={() => setPasswordResetTarget(null)}
        onCompleted={async () => {
          await fetchCustomers();
          if (selectedUser && passwordResetTarget && selectedUser.id === passwordResetTarget.id) {
            await openCustomerDetail(selectedUser, activeDrawerTab);
          }
        }}
      />
    </div>
  );
}
