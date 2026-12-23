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
  { id: 'hacos.organization.view', label: 'HACOS: Organization & Departments', description: 'Inspect corporate departments, positions, human employees, and org chart' },
  { id: 'hacos.org.manage', label: 'HACOS: Manage Departments & Positions', description: 'Create/edit departments, positions, and organizational hierarchy' },
  { id: 'hacos.employees.manage', label: 'HACOS: Human Employee & Transfers Management', description: 'Manage structured human employee profiles, status lifecycle, and department transfers' },
  { id: 'hacos.identity.view', label: 'HACOS: Identity Directory & Access Inspection', description: 'Inspect employee roles, effective permissions, session posture, and identity change history' },
  { id: 'hacos.roles.manage', label: 'HACOS: Scoped Role Assignment', description: 'Assign and revoke department/country-scoped HACOS governance roles (cannot assign CEO)' },
  { id: 'hacos.permissions.manage', label: 'HACOS: Granular Permission Overrides', description: 'Manage explicit allow/deny user permission overrides (cannot escalate CEO locks or self)' },
  { id: 'hacos.sessions.manage', label: 'HACOS: Console Session Enforcement', description: 'Revoke active console sessions across employees (cannot terminate Primary CEO)' },
  { id: 'hacos.ai_employees.view', label: 'HACOS: View AI Employees & Runs', description: 'Inspect non-human AI employees, permissions, and task execution history' },
  { id: 'hacos.ai_employees.manage', label: 'HACOS: Manage AI Employees', description: 'Create/configure AI employees, lifecycle transitions, and permission ceilings' },
  { id: 'hacos.providers.manage', label: 'HACOS: Manage AI Providers & Keys', description: 'Register encrypted AI providers, configure endpoints, and run TLS health tests' },
  { id: 'hacos.models.view', label: 'HACOS: View AI Models & Policies', description: 'Inspect registered AI models and department routing policies' },
  { id: 'hacos.models.manage', label: 'HACOS: Manage AI Models & Policies', description: 'Register AI models, pricing metadata, and department fallback routing policies' },
  { id: 'hacos.tools.view', label: 'HACOS: View AI Tool Registry & Logs', description: 'Inspect AI tools, assignments, and execution audit logs' },
  { id: 'hacos.tools.manage', label: 'HACOS: Manage AI Tool Registry', description: 'Register/enable tools and manage AI employee tool allowlists' },
  { id: 'hacos.tools.execute', label: 'HACOS: Execute Supervised AI Tasks & Tools', description: 'Trigger governed supervised AI task runs within active budgets' },
  { id: 'hacos.approvals.view', label: 'HACOS: View Governance Approvals Queue', description: 'Inspect pending, approved, rejected, and executed human/CEO approval workflows' },
  { id: 'hacos.approvals.decide', label: 'HACOS: Decide & Execute Governance Approvals', description: 'Approve, reject, or execute pending governance requests (anti-self-approval enforced)' },
  { id: 'hacos.budgets.view', label: 'HACOS: View AI Budgets', description: 'Inspect global, department, AI employee, provider, and model spend ceilings' },
  { id: 'hacos.budgets.manage', label: 'HACOS: Manage AI Budgets & Cost Reconciliation', description: 'Create/edit AI budgets and reconcile provider-reported actual costs' },
  { id: 'hacos.usage.view', label: 'HACOS: AI Usage & Performance Analytics', description: 'Inspect token telemetry, estimated vs actual USD costs, and AI performance metrics' },
  { id: 'hacos.developer.view', label: 'HACOS: Developer Workforce & Architecture Knowledge', description: 'Inspect grounded system knowledge, source intelligence, and staging/production topology' },
  { id: 'hacos.developer.audit', label: 'HACOS: Run Automated Knowledge & Codebase Audits', description: 'Execute live repository coverage, secret-exclusion, and doc-drift audits' },
  { id: 'hacos.developer.execute', label: 'HACOS: Manage Engineering Tasks, PRs & Test Runs', description: 'Create and advance engineering tasks, change proposals, and test runs' },
  { id: 'hacos.developer.escalate', label: 'HACOS: Raise & Triage Developer Escalations', description: 'Submit security, migration, or production-boundary escalations to Super Admin' },
  { id: 'hacos.developer.review', label: 'HACOS: Code & Security Review Sign-Off', description: 'Perform human code reviews and security reviews on engineering change proposals (anti-self-review)' },
  { id: 'hacos.developer.release', label: 'HACOS: Staging & Release Approval Gate', description: 'Promote verified change proposals through staging validation and Tier 4 release governance' },
  { id: 'hacos.commercial.view', label: 'HACOS: View Commercial AI & Pricing Engine', description: 'Inspect provider cost snapshots, internal staff assignments, customer tariffs, and API safeguards' },
  { id: 'hacos.commercial.manage', label: 'HACOS: Manage Commercial AI, Snapshots & Customer Keys', description: 'Record provider cost snapshots, assign internal models, configure customer tariffs, and issue API keys' },
  { id: 'hacos.knowledge.view', label: 'HACOS: View Corporate Knowledge Repository', description: 'Inspect knowledge repository overview, stats, and metadata' },
  { id: 'hacos.knowledge.read', label: 'HACOS: Read & Retrieve Knowledge Articles', description: 'Read allowed knowledge documents, versions, and execute hybrid retrieval queries' },
  { id: 'hacos.knowledge.write', label: 'HACOS: Upload & Draft Knowledge Versions', description: 'Upload documents, extract text/chunks, and submit new versions for dual-control review' },
  { id: 'hacos.knowledge.publish', label: 'HACOS: Approve & Publish Knowledge (Peer/CEO)', description: 'Approve, reject, or publish knowledge versions under anti-self-approval controls' },
  { id: 'hacos.knowledge.manage', label: 'HACOS: Manage Knowledge Governance & Conflicts', description: 'Archive documents, run freshness scans, and resolve overlapping policy conflicts' },
  { id: 'hacos.command_centre.view', label: 'HACOS: View CEO & Chief of Staff Command Centre', description: 'Access executive dashboards, Chief of Staff workspace, alerts, and decisions' },
  { id: 'hacos.command_centre.manage', label: 'HACOS: Operate Chief of Staff & Executive Decisions', description: 'Conduct Chief of Staff sessions, acknowledge alerts, and record executive decisions' },
  { id: 'hacos.briefs.generate', label: 'HACOS: Generate Executive Briefs & Department Reports', description: 'Synthesize verified executive briefs and submit department status reports' },
  { id: 'hacos.tasks.view', label: 'HACOS: View Department Tasks & Escalations', description: 'Inspect cross-department or scoped tasks, SLA deadlines, and escalations' },
  { id: 'hacos.tasks.manage', label: 'HACOS: Manage Department Tasks & Escalations', description: 'Create, assign, update, and escalate departmental execution tasks' },
  { id: 'hacos.projects.view', label: 'HACOS: View Projects & Task Engine', description: 'Inspect cross-department projects, DAG task boards, dependencies, and execution runs' },
  { id: 'hacos.projects.manage', label: 'HACOS: Manage Projects & Task Lifecycle', description: 'Create/edit projects, tasks, dependencies, and cancel or archive deliverables' },
  { id: 'hacos.tasks.assign', label: 'HACOS: Assign Project Tasks', description: 'Assign project tasks to active human staff or AI employees' },
  { id: 'hacos.tasks.verify', label: 'HACOS: Verify Completed Deliverables', description: 'Approve or request revision on completed project tasks (anti-self-verification)' },
  { id: 'hacos.workflows.view', label: 'HACOS: View Department Workflows & 40 Role Templates', description: 'Inspect standard department workflows, triggers, and 40 canonical position templates' },
  { id: 'hacos.workflows.manage', label: 'HACOS: Manage Department Workflows & Position Templates', description: 'Create/update workflows and apply canonical position templates across 12 departments' },
  { id: 'hacos.workflows.execute', label: 'HACOS: Execute Department Workflow Runs', description: 'Launch and advance governed department workflow runs' },
  { id: 'hacos.integrations.view', label: 'HACOS: View Business Integration Adapters', description: 'Inspect masked read-only telemetry across HambakTech core operational domains' },
  { id: 'hacos.integrations.manage', label: 'HACOS: Manage Business Adapter Configurations', description: 'Toggle adapter read scopes and refresh domain integration snapshots' },
  { id: 'hacos.integrations.execute', label: 'HACOS: Propose Governed Business Actions', description: 'Create approval-gated operational action proposals without direct ledger/wallet mutation' },
  { id: 'hacos.cs.view', label: 'HACOS: View Customer Service Intelligence', description: 'Inspect ticket triage queue, SLA risk, reply drafts, and CS escalations' },
  { id: 'hacos.cs.triage', label: 'HACOS: Triage Tickets & Generate Knowledge Drafts', description: 'Run grounded ticket triage and draft Phase H-cited customer responses' },
  { id: 'hacos.cs.approve_reply', label: 'HACOS: Approve & Dispatch Human-Reviewed CS Replies', description: 'Approve or reject AI/staff reply drafts before posting to support tickets' },
  { id: 'hacos.finance.view', label: 'HACOS: View Finance & Reconciliation Governance', description: 'Inspect authoritative wallet/ledger reconciliation posture, discrepancies, and audit briefs' },
  { id: 'hacos.finance.reconcile', label: 'HACOS: Run Authoritative Finance Reconciliation', description: 'Trigger non-destructive reconciliation scans and link discrepancies to Finance tasks' },
  { id: 'hacos.finance.propose_correction', label: 'HACOS: Propose Governance Finance Corrections', description: 'Submit Tier 3/4 approval-linked correction proposals (never mutates wallets directly)' },
  { id: 'hacos.reports.view', label: 'HACOS: View Reports & Analytics Snapshots', description: 'Inspect executive/departmental report definitions, saved snapshots, and source metrics' },
  { id: 'hacos.reports.build', label: 'HACOS: Build & Generate Governance Reports', description: 'Configure custom report definitions and generate immutable snapshots' },
  { id: 'hacos.reports.export', label: 'HACOS: Export Governance Reports (CSV/PDF)', description: 'Download audited CSV/PDF exports with formula neutralization' },
  { id: 'hacos.schedules.view', label: 'HACOS: View Automation Schedules', description: 'Inspect IANA timezone schedules, next-run windows, and missed-job policies' },
  { id: 'hacos.schedules.manage', label: 'HACOS: Manage Automation Schedules', description: 'Create/edit report and workflow schedules with DST-safe timezone windows' },
  { id: 'hacos.automation.manage', label: 'HACOS: Manage Automation Workflows', description: 'Configure governed automation workflows, retry bounds, and AI budget guardrails' },
  { id: 'hacos.automation.execute', label: 'HACOS: Execute Schedules & Workflows', description: 'Dispatch governed schedules and trigger workflow executions' },
  { id: 'hacos.dead_letters.manage', label: 'HACOS: Replay Dead-Letter Jobs', description: 'Inspect, replay, or discard dead-lettered automation runs safely' },
  { id: 'hacos.security.view', label: 'HACOS: View Security, Privacy & Compliance', description: 'Inspect security posture, PII data flows, compliance controls, access reviews, and retention requests' },
  { id: 'hacos.security.manage', label: 'HACOS: Run DLP Scans & Access Reviews', description: 'Execute payload sanitization scans, resolve security events, and certify periodic access reviews' },
  { id: 'hacos.compliance.manage', label: 'HACOS: Manage Compliance Evidence & Controls', description: 'Register and verify NDPA, CBN, ISO-27001, and OWASP compliance control evidence' },
  { id: 'hacos.privacy.manage', label: 'HACOS: Manage Privacy Flows & DSAR Retention', description: 'Configure AI-vendor PII redaction gates, generate DSAR exports, and queue retention requests' },
  { id: 'hacos.resilience.view', label: 'HACOS: View Performance & Resilience Posture', description: 'Inspect provider circuit breakers, backpressure thresholds, resilience drills, and benchmarks' },
  { id: 'hacos.resilience.manage', label: 'HACOS: Manage Circuit Breakers, Drills & Backpressure', description: 'Configure load-shedding limits, transition circuit breakers, and execute resilience drills' },
  { id: 'hacos.ops.view', label: 'HACOS: View Operations, Incidents & Releases', description: 'Inspect production incident log, postmortems, change approvals, releases, and periodic reviews' },
  { id: 'hacos.ops.manage', label: 'HACOS: Manage Releases & Periodic Reviews', description: 'Record verified releases and execute continuous-improvement operational reviews' },
  { id: 'hacos.incidents.manage', label: 'HACOS: Manage Incidents & Postmortems', description: 'Create/update incidents and publish required blameless postmortems' },
  { id: 'hacos.changes.manage', label: 'HACOS: Manage Operational Change Requests', description: 'Submit rollback-backed changes and execute approved change records' },
  { id: 'hacos.platform.tenants.view', label: 'HACOS: View Multi-Tenant, Country & Mobile Scale Readiness', description: 'Inspect isolated tenants, country configs, multi-currency tariffs, contracts, and mobile v1 devices' },
  { id: 'hacos.platform.tenants.manage', label: 'HACOS: Manage Platform Tenants & Memberships', description: 'Create/update tenants and bind console user tenant memberships cleanly' },
  { id: 'hacos.countries.manage', label: 'HACOS: Manage DB-Driven Country Expansion Configs', description: 'Create/update country currency, IANA timezone, tax, and compliance metadata' },
  { id: 'hacos.mobile_api.manage', label: 'HACOS: Manage Mobile v1 Devices & Revocations', description: 'Inspect and revoke tenant-scoped mobile device registrations' },
  { id: 'hacos.settings.view', label: 'HACOS: Feature Flags & Governance Settings', description: 'Inspect master kill switch, subsection flags, and Phase F lock posture' },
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
  ai_employees: 'hacos.ai_employees.view',
  ai_providers: 'hacos.models.view',
  ai_tools: 'hacos.tools.view',
  approvals: 'hacos.approvals.view',
  budgets_usage: 'hacos.budgets.view',
  knowledge: 'hacos.knowledge.view',
  command_centre: 'hacos.command_centre.view',
  tasks_projects: 'hacos.projects.view',
  department_workflows: 'hacos.workflows.view',
  business_integrations: 'hacos.integrations.view',
  customer_service: 'hacos.cs.view',
  finance_recon: 'hacos.finance.view',
  reports_automation: 'hacos.reports.view',
  security_compliance: 'hacos.security.view',
  performance_resilience: 'hacos.resilience.view',
  operations_ops: 'hacos.ops.view',
  scale_multitenancy: 'hacos.platform.tenants.view',
  commercial_admin: 'hacos.commercial.view',
  developer_workforce: 'hacos.developer.view',
  settings: 'hacos.settings.view',
  audit_preview: 'hacos.audit.read',
};

const READ_ONLY_BLOCKED_PERMISSIONS = new Set([
  'hacos.data.write',
  'hacos.roles.manage',
  'hacos.permissions.manage',
  'hacos.sessions.manage',
  'hacos.org.manage',
  'hacos.employees.manage',
  'hacos.ai_employees.manage',
  'hacos.providers.manage',
  'hacos.models.manage',
  'hacos.tools.manage',
  'hacos.tools.execute',
  'hacos.approvals.decide',
  'hacos.budgets.manage',
  'hacos.developer.execute',
  'hacos.developer.escalate',
  'hacos.developer.review',
  'hacos.developer.release',
  'hacos.commercial.manage',
  'hacos.knowledge.write',
  'hacos.knowledge.publish',
  'hacos.knowledge.manage',
  'hacos.command_centre.manage',
  'hacos.briefs.generate',
  'hacos.tasks.manage',
  'hacos.projects.manage',
  'hacos.tasks.assign',
  'hacos.tasks.verify',
  'hacos.workflows.manage',
  'hacos.workflows.execute',
  'hacos.integrations.manage',
  'hacos.integrations.execute',
  'hacos.cs.triage',
  'hacos.cs.approve_reply',
  'hacos.finance.reconcile',
  'hacos.finance.propose_correction',
  'hacos.reports.build',
  'hacos.schedules.manage',
  'hacos.automation.manage',
  'hacos.automation.execute',
  'hacos.dead_letters.manage',
  'hacos.security.manage',
  'hacos.compliance.manage',
  'hacos.privacy.manage',
  'hacos.resilience.manage',
  'hacos.ops.manage',
  'hacos.incidents.manage',
  'hacos.changes.manage',
  'hacos.platform.tenants.manage',
  'hacos.countries.manage',
  'hacos.mobile_api.manage',
]);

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

  if (permission === 'hacos.ceo.governance' || permission === 'hacos.role.ceo' || permission === '*') {
    return false;
  }

  const perms = Array.isArray(actorOrUser.permissions) ? actorOrUser.permissions : [];

  if ('is_read_only' in actorOrUser && actorOrUser.is_read_only && READ_ONLY_BLOCKED_PERMISSIONS.has(permission)) {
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

  if (
    permission === 'hacos.ai_employees.view' &&
    (perms.includes('hacos.ai_employees.manage') || perms.includes('hacos.tools.execute') || perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.models.view' &&
    (perms.includes('hacos.models.manage') || perms.includes('hacos.providers.manage') || perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.tools.view' &&
    (perms.includes('hacos.tools.manage') || perms.includes('hacos.tools.execute') || perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (permission === 'hacos.approvals.view' && (perms.includes('hacos.approvals.decide') || perms.includes('hacos.audit.read'))) {
    return true;
  }

  if (permission === 'hacos.budgets.view' && (perms.includes('hacos.budgets.manage') || perms.includes('hacos.audit.read'))) {
    return true;
  }

  if (
    permission === 'hacos.usage.view' &&
    (perms.includes('hacos.budgets.view') || perms.includes('hacos.budgets.manage') || perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.developer.view' &&
    (perms.includes('hacos.developer.audit') ||
      perms.includes('hacos.developer.execute') ||
      perms.includes('hacos.developer.escalate') ||
      perms.includes('hacos.developer.review') ||
      perms.includes('hacos.developer.release') ||
      perms.includes('hacos.role.developer') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.commercial.view' &&
    (perms.includes('hacos.commercial.manage') || perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    (permission === 'hacos.knowledge.view' || permission === 'hacos.knowledge.read') &&
    (perms.includes('hacos.knowledge.view') ||
      perms.includes('hacos.knowledge.read') ||
      perms.includes('hacos.knowledge.write') ||
      perms.includes('hacos.knowledge.publish') ||
      perms.includes('hacos.knowledge.manage') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    (permission === 'hacos.knowledge.write' || permission === 'hacos.knowledge.publish') &&
    perms.includes('hacos.knowledge.manage')
  ) {
    return true;
  }

  if (
    permission === 'hacos.command_centre.view' &&
    (perms.includes('hacos.command_centre.manage') ||
      perms.includes('hacos.briefs.generate') ||
      perms.includes('hacos.tasks.view') ||
      perms.includes('hacos.tasks.manage') ||
      perms.includes('hacos.role.chief_of_staff') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.tasks.view' &&
    (perms.includes('hacos.tasks.manage') ||
      perms.includes('hacos.tasks.assign') ||
      perms.includes('hacos.tasks.verify') ||
      perms.includes('hacos.projects.view') ||
      perms.includes('hacos.projects.manage') ||
      perms.includes('hacos.command_centre.view') ||
      perms.includes('hacos.command_centre.manage') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.projects.view' &&
    (perms.includes('hacos.projects.manage') ||
      perms.includes('hacos.tasks.view') ||
      perms.includes('hacos.tasks.manage') ||
      perms.includes('hacos.tasks.assign') ||
      perms.includes('hacos.tasks.verify') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.workflows.view' &&
    (perms.includes('hacos.workflows.manage') ||
      perms.includes('hacos.workflows.execute') ||
      perms.includes('hacos.organization.view') ||
      perms.includes('hacos.org.manage') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.integrations.view' &&
    (perms.includes('hacos.integrations.manage') ||
      perms.includes('hacos.integrations.execute') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.cs.view' &&
    (perms.includes('hacos.cs.triage') ||
      perms.includes('hacos.cs.approve_reply') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.finance.view' &&
    (perms.includes('hacos.finance.reconcile') ||
      perms.includes('hacos.finance.propose_correction') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.reports.view' &&
    (perms.includes('hacos.reports.build') ||
      perms.includes('hacos.reports.export') ||
      perms.includes('hacos.schedules.view') ||
      perms.includes('hacos.schedules.manage') ||
      perms.includes('hacos.automation.manage') ||
      perms.includes('hacos.automation.execute') ||
      perms.includes('hacos.dead_letters.manage') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.schedules.view' &&
    (perms.includes('hacos.schedules.manage') ||
      perms.includes('hacos.automation.manage') ||
      perms.includes('hacos.automation.execute') ||
      perms.includes('hacos.dead_letters.manage') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.security.view' &&
    (perms.includes('hacos.security.manage') ||
      perms.includes('hacos.compliance.manage') ||
      perms.includes('hacos.privacy.manage') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.resilience.view' &&
    (perms.includes('hacos.resilience.manage') || perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.ops.view' &&
    (perms.includes('hacos.ops.manage') ||
      perms.includes('hacos.incidents.manage') ||
      perms.includes('hacos.changes.manage') ||
      perms.includes('hacos.audit.read'))
  ) {
    return true;
  }

  if (
    permission === 'hacos.platform.tenants.view' &&
    (perms.includes('hacos.platform.tenants.manage') ||
      perms.includes('hacos.countries.manage') ||
      perms.includes('hacos.mobile_api.manage') ||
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
      phase: 'Phase E Active',
      summary: 'Non-human AI employee registry, lifecycle governance, and supervised execution are enabled in Phase E.',
    },
    ai_provider_gateway: {
      label: 'AI Provider Gateway',
      phase: 'Phase E Active',
      summary: 'Unified AEAD-encrypted multi-provider gateway with SSRF & budget gates is active in Phase E.',
    },
    model_registry: {
      label: 'Model Registry & Policies',
      phase: 'Phase E Active',
      summary: 'Dynamic DB-backed model catalog and department fallback policies are active in Phase E.',
    },
    approval_workflows: {
      label: 'Human / CEO Approval Queue',
      phase: 'Phase E Active',
      summary: 'Anti-self-approval & SHA-256 tamper-protected Tier 1–4 governance queue is active in Phase E.',
    },
    knowledge_rag: {
      label: 'Knowledge & SOP RAG Store',
      phase: 'Phase H Active',
      summary: 'Corporate knowledge repository, dual-control publish governance, injection sanitization, and hybrid RAG retrieval are active in Phase H.',
    },
    ceo_command_centre: {
      label: 'Chief of Staff & CEO Command Centre',
      phase: 'Phase I Active',
      summary: 'Grounded Chief of Staff intelligence, executive briefs, missing report checks, tasks, escalations, and decision workflows are active in Phase I.',
    },
    task_orchestration: {
      label: 'Automated AI Task Orchestration',
      phase: 'Phase I/J Safety Controlled',
      summary: 'Super Admin controlled AI task DAG unblocking and supervised automated dispatch; bound by AI permissions, budgets, department scopes, and human approvals.',
    },
    cron_worker: {
      label: 'Background Cron Worker',
      phase: 'Phase I/J Safety Controlled',
      summary: 'Super Admin controlled scheduled automation worker running as least-privilege system identity with live kill-switch and replay protection.',
    },
  };
  return (
    map[key] || {
      label: key.replace(/_/g, ' '),
      phase: 'Future Phase',
      summary: 'Deferred to Phase F.',
    }
  );
}
