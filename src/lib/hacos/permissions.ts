/**
 * @file src/lib/hacos/permissions.ts
 * HACOS Phase C — Frontend Permission Catalog, Role Labels & UI Guard Helpers
 *
 * NOTE: Client-side guards mirror server RBAC solely for clean UX visibility.
 * All authoritative access control, CEO lock checks, and department isolation run server-side.
 */

import type { HacosActorContext, HacosRoleSlug, HacosSectionKey } from '../../types/hacos';

export const HACOS_PERMISSION_DEFINITIONS: ReadonlyArray<{
  id: string;
  label: string;
  description: string;
}> = [
  { id: 'hacos', label: 'HACOS Executive OS (Core Access)', description: 'Entry access to HACOS console navigation and baseline overview/organization views' },
  { id: 'hacos.overview.view', label: 'HACOS: Executive Overview', description: 'View executive summary, governance posture, and country baseline' },
  { id: 'hacos.organization.view', label: 'HACOS: Organization & Departments', description: 'Inspect corporate departments, governance roles, and scoped staff assignments' },
  { id: 'hacos.identity.view', label: 'HACOS: Identity Directory & Access Inspection', description: 'Inspect employee roles, effective permissions, session posture, and identity change history' },
  { id: 'hacos.roles.manage', label: 'HACOS: Scoped Role Assignment', description: 'Assign and revoke department/country-scoped HACOS governance roles (cannot assign CEO)' },
  { id: 'hacos.permissions.manage', label: 'HACOS: Granular Permission Overrides', description: 'Manage explicit allow/deny user permission overrides (cannot escalate CEO locks or self)' },
  { id: 'hacos.sessions.manage', label: 'HACOS: Console Session Enforcement', description: 'Revoke active console sessions across employees (cannot terminate Primary CEO)' },
  { id: 'hacos.settings.view', label: 'HACOS: Feature Flags & Governance Settings', description: 'Inspect master kill switch, subsection flags, and Phase D+ lock posture' },
  { id: 'hacos.audit.read', label: 'HACOS: Immutable Audit Ledger', description: 'Inspect hash-chained HACOS governance audit events and integrity verification' },
  { id: 'hacos.role.chief_of_staff', label: 'HACOS Role Marker: Chief of Staff', description: 'Cross-department executive coordination visibility (cannot override CEO locks)' },
  { id: 'hacos.role.dept_head', label: 'HACOS Role Marker: Department Head', description: 'Department leadership restricted strictly to assigned department scopes' },
  { id: 'hacos.role.auditor', label: 'HACOS Role Marker: Independent Auditor', description: 'Strict read-only governance oversight with full audit chain inspection' },
  { id: 'hacos.role.developer', label: 'HACOS Role Marker: Software Developer', description: 'Engineering architecture visibility without PII or CEO override authority' },
  { id: 'hacos.role.reviewer', label: 'HACOS Role Marker: Read-Only Reviewer', description: 'Strict read-only observer across permitted overview/organization panels' },
  { id: 'hacos.data.read', label: 'HACOS: Governance Metadata Read', description: 'Read structured department metadata and governance registry entries' },
  { id: 'hacos.data.write', label: 'HACOS: Scoped Governance Write', description: 'Submit scoped governance updates (disabled for read-only Auditor/Reviewer roles)' },
];

export const HACOS_ROLE_LABELS: Record<HacosRoleSlug, string> = {
  ceo: 'Chief Executive Officer (CEO)',
  chief_of_staff: 'Chief of Staff',
  dept_head: 'Department Head',
  ai_employee: 'AI Employee (Non-Login Boundary)',
  admin: 'Administrator',
  manager: 'Manager',
  auditor: 'Independent Auditor',
  developer: 'Software Developer',
  reviewer: 'Read-Only Reviewer',
};

export const SECTION_REQUIRED_PERMISSION: Record<HacosSectionKey, string> = {
  overview: 'hacos.overview.view',
  organization: 'hacos.organization.view',
  identity: 'hacos.identity.view',
  settings: 'hacos.settings.view',
  audit_preview: 'hacos.audit.read',
};

export function hasAnyHacosAccess(user: { role?: string; permissions?: string[] } | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'superadmin') return true;
  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  if (perms.includes('*') || perms.includes('hacos')) return true;
  return perms.some(p => p.startsWith('hacos.'));
}

export function hasHacosPermission(
  actorOrUser:
    | Pick<HacosActorContext, 'is_ceo' | 'is_read_only' | 'permissions' | 'denied_permissions'>
    | { role?: string; permissions?: string[] }
    | null
    | undefined,
  permission: string
): boolean {
  if (!actorOrUser) return false;

  const denied =
    'denied_permissions' in actorOrUser && Array.isArray(actorOrUser.denied_permissions)
      ? actorOrUser.denied_permissions
      : [];
  if (denied.includes(permission)) {
    return false;
  }

  if ('is_ceo' in actorOrUser && actorOrUser.is_ceo) return true;
  if ('role' in actorOrUser && actorOrUser.role === 'superadmin') return true;

  // Enforce CEO authority boundary on client as well
  if (permission === 'hacos.ceo.governance' || permission === 'hacos.role.ceo' || permission === '*') {
    return false;
  }

  const perms = Array.isArray(actorOrUser.permissions) ? actorOrUser.permissions : [];

  if (
    'is_read_only' in actorOrUser &&
    actorOrUser.is_read_only &&
    (permission === 'hacos.data.write' ||
      permission === 'hacos.roles.manage' ||
      permission === 'hacos.permissions.manage' ||
      permission === 'hacos.sessions.manage')
  ) {
    return false;
  }

  if (perms.includes('*')) return true;
  if (perms.includes(permission)) return true;

  if ((permission === 'hacos.overview.view' || permission === 'hacos.organization.view') && perms.includes('hacos')) {
    return true;
  }

  if (
    permission === 'hacos.identity.view' &&
    (perms.includes('hacos.roles.manage') ||
      perms.includes('hacos.permissions.manage') ||
      perms.includes('hacos.sessions.manage') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  return false;
}

export function getHacosRoleLabel(slug?: HacosRoleSlug | string | null): string {
  if (!slug) return 'Reviewer';
  const normalized = slug.toLowerCase() as HacosRoleSlug;
  return HACOS_ROLE_LABELS[normalized] || slug.replace(/_/g, ' ');
}

export function formatHacosLockLabel(lockKey: string): string {
  const map: Record<string, string> = {
    ceo_override_protection: 'CEO Override Protection',
    chief_of_staff_ceo_bypass_blocked: 'Chief of Staff CEO Bypass Blocked',
    ai_actor_login_forbidden: 'AI Actor Interactive Login Forbidden',
    ai_shell_execution_forbidden: 'AI Shell / SFTP / .env Access Forbidden',
    ai_direct_wallet_write_forbidden: 'AI Direct Wallet / Ledger Write Forbidden',
    strict_server_rbac_enforcement: 'Strict Server-Side RBAC Enforcement',
  };
  return map[lockKey] || lockKey.replace(/_/g, ' ');
}

export function formatFuturePhaseLabel(key: string): { label: string; phase: string; summary: string } {
  const map: Record<string, { label: string; phase: string; summary: string }> = {
    ai_employee_runtime: {
      label: 'AI Employee Runtime',
      phase: 'Phase D',
      summary: 'Non-human worker execution loop and identity binding are locked in Phase C.',
    },
    ai_provider_gateway: {
      label: 'AI Provider Gateway',
      phase: 'Phase D',
      summary: 'Server-side model routing and token budget governance are not enabled.',
    },
    model_registry: {
      label: 'Model Registry',
      phase: 'Phase D',
      summary: 'Vendor model bindings and fallback routing tables are unavailable in Phase C.',
    },
    knowledge_rag: {
      label: 'Knowledge & SOP RAG Store',
      phase: 'Phase E',
      summary: 'Department SOP ingestion and verified retrieval pipelines are deferred.',
    },
    task_orchestration: {
      label: 'Task Orchestration Engine',
      phase: 'Phase E',
      summary: 'Structured directive dispatch and inter-department handoffs are deferred.',
    },
    approval_workflows: {
      label: '4-Tier Approval Queue',
      phase: 'Phase F',
      summary: 'Automated Tier 1–4 execution approval queues are scheduled for Phase F.',
    },
    cron_worker: {
      label: 'Scheduled Cron Workers',
      phase: 'Phase F',
      summary: 'Autonomous cPanel cron briefings and monitors remain disabled in Phase C.',
    },
  };
  return (
    map[key] || {
      label: key.replace(/_/g, ' '),
      phase: 'Future Phase',
      summary: 'Deferred beyond Phase C Foundation.',
    }
  );
}
