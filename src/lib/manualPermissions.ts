import { ManualFulfilmentSectionKey, User } from '../types';

export const MANUAL_OPERATOR_PERMISSIONS = [
  'manual_fulfilment.view',
  'manual_fulfilment.claim',
  'manual_fulfilment.process',
  'manual_fulfilment.query',
  'manual_fulfilment.upload_result',
] as const;

export const MANUAL_SUPERVISOR_PERMISSIONS = [
  'manual_fulfilment.assign',
  'manual_fulfilment.verify_result',
  'manual_fulfilment.approve',
  'manual_fulfilment.reject',
  'manual_fulfilment.cancel',
  'manual_fulfilment.manage',
] as const;

export const MANUAL_ALL_PERMISSIONS = [
  ...MANUAL_OPERATOR_PERMISSIONS,
  ...MANUAL_SUPERVISOR_PERMISSIONS,
] as const;

export const SENIOR_APPROVAL_ROLES = ['manager', 'admin', 'superadmin'] as const;

type AuthLikeUser = Pick<User, 'id' | 'role' | 'permissions'> | {
  id?: string;
  role?: string;
  permissions?: string[];
} | null | undefined;

export function hasManualPermission(user: AuthLikeUser, permission: string): boolean {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase().trim();
  if (role === 'superadmin') return true;
  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  if (perms.includes('*') || perms.includes(permission)) return true;

  if (permission === 'manual_fulfilment') {
    return (
      perms.includes('manual_fulfilment.manage') ||
      perms.some(p => p.startsWith('manual_fulfilment.'))
    );
  }

  if (permission.startsWith('manual_fulfilment.')) {
    if (perms.includes('manual_fulfilment.manage')) {
      return true;
    }
    if (perms.includes('manual_fulfilment')) {
      if ((MANUAL_OPERATOR_PERMISSIONS as readonly string[]).includes(permission)) {
        return true;
      }
      if (role === 'admin' || role === 'manager') {
        return true;
      }
    }
  }

  return false;
}

export function hasAnyManualPermission(user: AuthLikeUser, permissions: string[]): boolean {
  return permissions.some(p => hasManualPermission(user, p));
}

export function isManualSupervisor(user: AuthLikeUser): boolean {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase().trim();
  if (role === 'superadmin') return true;
  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  if (perms.includes('*') || perms.includes('manual_fulfilment.manage')) return true;
  return (
    (role === 'manager' || role === 'admin') &&
    (hasManualPermission(user, 'manual_fulfilment.assign') ||
      hasManualPermission(user, 'manual_fulfilment.approve'))
  );
}

export function canApproveManualCompletion(user: AuthLikeUser): boolean {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase().trim();
  return (
    (SENIOR_APPROVAL_ROLES as readonly string[]).includes(role) &&
    hasManualPermission(user, 'manual_fulfilment.approve')
  );
}

/**
 * Private provider credentials & internal fulfilment costs/margins must ONLY be shown
 * to senior management or finance/routing-authorized staff.
 */
export function canViewManualFinancialCosts(user: AuthLikeUser): boolean {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase().trim();
  if (role === 'superadmin' || role === 'admin' || role === 'manager') return true;
  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  return (
    perms.includes('*') ||
    perms.includes('routing_config') ||
    perms.includes('reports') ||
    perms.includes('accounting')
  );
}

export interface ManualSectionMeta {
  key: ManualFulfilmentSectionKey;
  tabId: `hm_${ManualFulfilmentSectionKey}`;
  label: string;
  shortLabel: string;
  description: string;
  requiredAnyPermissions: string[];
  seniorOnly?: boolean;
}

export const MANUAL_SECTION_DEFINITIONS: ManualSectionMeta[] = [
  {
    key: 'overview',
    tabId: 'hm_overview',
    label: 'Overview',
    shortLabel: 'Overview',
    description: 'Manual fulfilment KPIs, SLA health, and workload snapshot.',
    requiredAnyPermissions: ['manual_fulfilment.view'],
  },
  {
    key: 'queue',
    tabId: 'hm_queue',
    label: 'Application Queue',
    shortLabel: 'Queue',
    description: 'Master queue across all manual services with search and filters.',
    requiredAnyPermissions: ['manual_fulfilment.view'],
  },
  {
    key: 'my_assigned',
    tabId: 'hm_my_assigned',
    label: 'My Assigned Applications',
    shortLabel: 'My Assigned',
    description: 'Applications claimed by or assigned to you.',
    requiredAnyPermissions: ['manual_fulfilment.view'],
  },
  {
    key: 'unassigned',
    tabId: 'hm_unassigned',
    label: 'Unassigned Applications',
    shortLabel: 'Unassigned',
    description: 'New unassigned orders ready to claim or assign.',
    requiredAnyPermissions: ['manual_fulfilment.claim', 'manual_fulfilment.assign', 'manual_fulfilment.manage'],
  },
  {
    key: 'doc_review',
    tabId: 'hm_doc_review',
    label: 'Document Review',
    shortLabel: 'Doc Review',
    description: 'Applications awaiting supporting document verification.',
    requiredAnyPermissions: ['manual_fulfilment.process', 'manual_fulfilment.manage'],
  },
  {
    key: 'clarifications',
    tabId: 'hm_clarifications',
    label: 'Customer Information Requests',
    shortLabel: 'Clarifications',
    description: 'Active queries awaiting or returning customer clarifications.',
    requiredAnyPermissions: ['manual_fulfilment.query', 'manual_fulfilment.manage'],
  },
  {
    key: 'result_verification',
    tabId: 'hm_result_verification',
    label: 'Result Verification',
    shortLabel: 'Verify Results',
    description: 'Independent maker-checker verification of uploaded official results.',
    requiredAnyPermissions: ['manual_fulfilment.verify_result', 'manual_fulfilment.manage'],
  },
  {
    key: 'completion_approval',
    tabId: 'hm_completion_approval',
    label: 'Completion Approval',
    shortLabel: 'Approvals',
    description: 'Verified orders staged for senior manager/admin completion sign-off.',
    requiredAnyPermissions: ['manual_fulfilment.approve', 'manual_fulfilment.manage'],
    seniorOnly: true,
  },
  {
    key: 'completed',
    tabId: 'hm_completed',
    label: 'Completed Applications',
    shortLabel: 'Completed',
    description: 'Approved and completed manual fulfilment orders.',
    requiredAnyPermissions: ['manual_fulfilment.view'],
  },
  {
    key: 'rejected_cancelled',
    tabId: 'hm_rejected_cancelled',
    label: 'Rejected / Cancelled Applications',
    shortLabel: 'Rejected / Cancelled',
    description: 'Rejected, cancelled, failed, and refunded applications.',
    requiredAnyPermissions: [
      'manual_fulfilment.reject',
      'manual_fulfilment.cancel',
      'manual_fulfilment.approve',
      'manual_fulfilment.manage',
      'manual_fulfilment.view',
    ],
  },
  {
    key: 'history',
    tabId: 'hm_history',
    label: 'Application History',
    shortLabel: 'History',
    description: 'Complete audit trail across status transitions, assignments, and queries.',
    requiredAnyPermissions: ['manual_fulfilment.view'],
  },
  {
    key: 'staff_workload',
    tabId: 'hm_staff_workload',
    label: 'Staff Workload',
    shortLabel: 'Staff Workload',
    description: 'Active allocation, SLA risk, and throughput per staff member.',
    requiredAnyPermissions: ['manual_fulfilment.assign', 'manual_fulfilment.manage'],
    seniorOnly: true,
  },
];

export function canAccessManualSection(user: AuthLikeUser, sectionKey: ManualFulfilmentSectionKey): boolean {
  if (!user) return false;
  const def = MANUAL_SECTION_DEFINITIONS.find(s => s.key === sectionKey);
  if (!def) return false;
  if (def.seniorOnly) {
    if (sectionKey === 'completion_approval') {
      return canApproveManualCompletion(user);
    }
    if (sectionKey === 'staff_workload') {
      return isManualSupervisor(user) || hasManualPermission(user, 'manual_fulfilment.assign');
    }
  }
  return hasAnyManualPermission(user, def.requiredAnyPermissions);
}
