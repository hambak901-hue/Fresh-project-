# Area G — Granular RBAC, Roles & Permission Matrix (`docs/hacos/permissions.md`)

**Status:** Phases C–I RBAC Enforced (`HambakTech\Services\Hacos\HacosPermissionService`, `HacosIdentityService`, `HacosAiEmployeeService`, `HacosApprovalService`, `HacosKnowledgeService`, `HacosCommandCentreService`, `DashboardConfigService::ALLOWED_PERMISSIONS`, `src/lib/hacos/permissions.ts`)

---

## 1. Compatibility with Existing Auth & RBAC (Verified Baseline)

- **Verified Existing System:** `HambakTech\Core\Auth` authenticates Bearer HS256 JWTs backed by `user_sessions` (`jti`, `token_version`, `uaf`, idle timeout), while `DashboardConfigService` defines:
  - Portal roles: `customer`, `student`, `agent`, `instructor` (strictly excluded from HACOS via `403 HACOS_PORTAL_ROLE_FORBIDDEN`).
  - Console roles: `support`, `staff`, `manager`, `admin`, `superadmin`, plus `ALLOWED_PERMISSIONS` in `DashboardConfigService` covering existing operational permissions plus HACOS Phases C–I (`hacos.org.manage`, `hacos.employees.manage`, `hacos.ai_employees.*`, `hacos.providers.manage`, `hacos.models.*`, `hacos.tools.*`, `hacos.approvals.*`, `hacos.budgets.*`, `hacos.usage.view`, `hacos.developer.*`, `hacos.commercial.*`, `hacos.knowledge.{view,read,write,publish,manage}`, and `hacos.{command_centre.view,cos.chat,briefs.generate,tasks.view,tasks.manage,reports.submit,decisions.record}`).
- **HACOS Phase C, D & E Enforcement:** `HacosPermissionService::resolveActorContext()` enforces portal isolation, blocks non-human/AI actor claims (`403 AI_ACTOR_FORBIDDEN`), supports primary `superadmin` CEO + explicit global/regional `hacos_ceo_appointments`, applies `hacos_user_role_assignments` + `hacos_user_permission_overrides` (explicit `deny` always supersedes `allow`, while `hacos.ceo.governance`/`hacos.role.ceo`/`*` remain strictly CEO-locked), enforces `is_read_only` guards on Phase E mutation scopes (`auditor`/`reviewer`), blocks Chief of Staff / Admin from mutating CEO-locked governance rules (`403 CEO_OVERRIDE_FORBIDDEN` / `CEO_AUTHORITY_REQUIRED`), enforces `assertDepartmentScope()` and `assertCountryScope()`, and triggers `Auth::revokeAllUserSessions(..., true)` on identity mutations.


---

## 2. Canonical Role Definitions (9 Governance Roles)

| Role Key | Actor Class | Mapping to Existing System | Scope & Least-Privilege Boundaries |
|---|---|---|---|
| `ceo` | Human Executive | Mapped to verified `superadmin` (or dedicated `ceo` flag + MFA) | Supreme authority. Only role authorized for Tier 4 approvals, AI permission policy ceilings, and final production/financial overrides. |
| `chief_of_staff` | Human Coordinator | Console role `admin` + `hacos.role.chief_of_staff` | Company-wide operational read visibility, task/project orchestration, briefing synthesis, Tier 2/selected Tier 3 coordination. Blocked from CEO overrides, RBAC mutations, and restricted financial/prod approvals. |
| `dept_head` | Human Leader | Console `manager`/`admin` + `department_id` binding | Full management within **assigned department(s) only** (`tasks`, `knowledge`, department AI employees, Tier 2 approvals). No cross-department mutation. |
| `ai_employee` | Non-Human Digital Worker | Record in `hacos_ai_employees` (NO human `users` login) | Strictly bounded by assigned `hacos_employee_permissions`, `hacos_employee_tools`, department/country scope, and USD/NGN budget. Read/draft/Tier-1 only unless human/CEO approves action. |
| `admin` | Human Administrator | Existing console role `admin` | Platform & HACOS operational admin per granted `ALLOWED_PERMISSIONS` + `hacos.*` permissions; cannot exceed granted scopes or self-elevate to `ceo`/`superadmin`. |
| `manager` | Human Manager | Existing console role `manager` | Operational team supervision, manual desk/department task oversight, Tier 2 approvals within assigned scope. |
| `auditor` | Human Independent Auditor | Console role with `audit` + `hacos.audit.read` | Immutable **read-only** access across `audit_logs`, `hacos_audit_events`, `hacos_approvals`, financial BI, and compliance reports. **Zero write/delete/approve capability** (separation of duties). |
| `developer` | Human Software Engineer | Console role with `hacos.dev.*` | Read access to technical specs, sandbox/staging diagnostics, AI model technical configs (staging), non-PII logs. Blocked from live customer wallets, PII slips, and unilateral prod deploys. |
| `reviewer` | Human Read-Only Reviewer | Console role with `hacos.readonly` | Strict read-only inspection of non-sensitive dashboards, public/internal knowledge docs, and assigned project progress. Zero write, tool execution, or secret/PII access. |

---

## 3. Complete Role × Permission Matrix (Deliverable 13)

**Legend:**
- `ALL` = Full access across all departments/countries (audited; MFA required for sensitive actions)
- `DEPT` = Scoped strictly to user's assigned `department_id` and `country_scope`
- `TASK` = Scoped only to explicitly assigned tasks/tools inside employee ceiling
- `PROP` = Can create **drafts / proposals / requests** only (requires approval to activate)
- `READ` = Read-only view (redacted of secrets/unmasked PII)
- `NO` = Explicitly denied (`403 FORBIDDEN`)

| Permission Domain (14 Areas) | `ceo` | `chief_of_staff` | `dept_head` | `ai_employee` | `admin` | `manager` | `auditor` | `developer` | `reviewer` |
|---|---|---|---|---|---|---|---|---|---|
| **1. Reading information** (`hacos.data.read`) | ALL | ALL (ops/summary) | DEPT | TASK (fenced) | DEPT / granted | DEPT | ALL (read-only) | TECH / sanitized | READ (non-sensitive) |
| **2. Creating records** (`hacos.records.create`) | ALL | ALL (tasks/reports) | DEPT | PROP (drafts/notes) | DEPT / granted | DEPT | NO | DEV/specs | NO |
| **3. Editing records** (`hacos.records.edit`) | ALL | CoS briefings/tasks | DEPT | PROP (drafts only) | DEPT / granted | DEPT | NO | DEV/specs | NO |
| **4. Deleting records** (`hacos.records.delete`) | ALL (soft-delete; never audit) | NO | Soft-delete DEPT drafts | NO | Soft-delete DEPT drafts | NO | NO | NO | NO |
| **5. Assigning tasks** (`hacos.tasks.assign`) | ALL | ALL (except Compliance lock) | DEPT | Sub-task REQ only | DEPT | DEPT | NO | DEV tasks | NO |
| **6. Running tools** (`hacos.tools.execute`) | ALL (audited) | Safe/Read/Coord tools | DEPT safe tools | Allowlisted Tier 1 only | Granted tools | DEPT safe tools | NO | Staging/Diag tools | NO |
| **7. Accessing knowledge** (`hacos.knowledge.read/write`) | ALL | ALL (read) / EXEC write | DEPT read & PROP | DEPT/country scoped READ | Granted READ/write | DEPT READ | ALL READ | TECH/DEV docs | Non-confidential READ |
| **8. Accessing financial info** (`hacos.finance.read`) | ALL | Summary KPIs (`AccountingBi`) | Dept budget only | Scoped read-only (FIN AI only) | If `accounting` perm | If `accounting` perm | ALL READ (no mutation) | NO (masked aggregate only) | Summary KPIs only if granted |
| **9. Sending communications** (`hacos.comms.send`) | ALL | Internal briefings / alerts | Internal DEPT; external PROP | Internal notes / **drafts only** | Granted internal; external approved | Internal DEPT | Escalation alerts only | NO | NO |
| **10. Approving actions** (`hacos.approvals.decide`) | Tier 1–4 (ALL) | Tier 2 coord only (**NO Tier 3/4**) | Tier 2 DEPT only | **NO (never self/restricted)** | Tier 2–3 per grant (never own) | Tier 2 DEPT | **NO** | NO | **NO** |
| **11. Managing AI models** (`hacos.models.manage`) | ALL (incl. policy/keys ref) | Recommend / view | Recommend DEPT model | **NO** | Config if `hacos.models.manage` | View only | Read configs | Sandbox/staging model evals | NO |
| **12. Managing integrations** (`hacos.integrations.manage`) | ALL (Tier 4 keys/switch) | View health | View DEPT integration | **NO (read health only)** | Config if `routing_config` | View only | Read configs/logs | Staging adapter test | NO |
| **13. Viewing audit logs** (`hacos.audit.read`) | ALL | Summary / ops anomalies | DEPT task/run logs | **NO** (own run ref only) | If `audit` perm | Own dept summary | **ALL (immutable read)** | Non-PII error/API logs | NO |
| **14. Managing system settings** (`hacos.settings.manage`) | ALL (Tier 4 MFA) | NO | NO | **NO** | If `settings` + human gate | NO | **NO** | Staging config only | NO |

---

## 4. Non-Negotiable RBAC Enforcement Rules

1. **Dual Enforcement:** UI hides unauthorized controls for clarity, while **100% of security enforcement occurs in PHP** via `HacosRbacService::authorize($actor, $permission, $context)` prior to any database or tool execution.
2. **Intersection Principle for AI Employees:** An AI employee executing on behalf of a task can exercise only the **intersection** of:
   - `user_or_assigner_scope` (if triggered interactively) ∩ `ai_employee_permission_ceiling` ∩ `department_scope` ∩ `tool_allowlist`.
3. **Anti-Self-Escalation & Anti-Self-Approval:**
   - Endpoints mutating `hacos_employee_permissions`, `users.role`, `assigned_permissions`, or `hacos_employee_tools` require `ceo` / `superadmin` + MFA step-up and explicitly reject AI callers (`403 AI_ACTOR_FORBIDDEN`).
   - `HacosApprovalService` asserts `requested_by_actor_id !== decided_by_user_id` AND `decided_by_actor_type === 'human'`.
4. **Testing & Monitoring:** Every permission rule is verified with positive + negative (`403`) matrix tests; every `403` denial emits a structured event to `AdminAuditService` (`outcome = 'denied'`).
