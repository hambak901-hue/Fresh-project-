# HACOS Phase X — Production Operations, Runbooks & Continuous Improvement

## 1. Incident Severity & Response Policy

| Severity | Definition | SLA Target | Mandatory Closure Gate |
| --- | --- | --- | --- |
| **SEV-1** | Production or wallet ledger disruption, auth bypass, or critical data exposure | 15 min response | Linked published blameless postmortem (`POSTMORTEM_REQUIRED_FOR_HIGH_SEV`) |
| **SEV-2** | Major department subsystem degraded or failover engaged across an entire service | 30 min response | Linked published blameless postmortem (`POSTMORTEM_REQUIRED_FOR_HIGH_SEV`) |
| **SEV-3** | Non-critical workflow degradation with workaround active | 4 hours response | Mitigation + verification notes |
| **SEV-4** | Cosmetic or minor internal tooling defect | Next business day | Standard resolution note |

- All incident transitions are appended to the immutable SHA-256 `hacos_audit_events` ledger.
- Non-CEO department-scoped users are restricted to incidents belonging to their `scoped_departments`.

---

## 2. Governed Change Control & Tier-4 CEO Gate

1. **Mandatory Rollback Plan (`ROLLBACK_PLAN_REQUIRED`)**: Every change record (`config`, `migration`, `deployment`, `security_patch`, `ai_policy`) requires an explicit rollback plan (`>= 10` characters).
2. **Governance Approval Linking**:
   - `production` changes, database `migration` changes, and `high`/`critical` risk changes automatically create a linked record in `hacos_approvals`.
   - `production` and `critical` changes require **Tier-4 CEO** authority (`CEO_AUTHORITY_REQUIRED`).
   - Executing a change before its linked approval reaches `approved` is blocked server-side (`403 CHANGE_APPROVAL_REQUIRED`).
3. **Release Verification Gate**:
   - Releases with `tests_failed_count > 0` or `tests_passed_count <= 0` cannot transition to `verified`, `approved`, or `released` (`422 FAILED_TESTS_BLOCK_RELEASE`).
   - Production releases require a linked Tier-4 approved change record (`403 PRODUCTION_RELEASE_REQUIRES_APPROVED_CHANGE`).

---

## 3. Staging & Production Database Migration Runbook

1. Export pre-migration snapshot via cPanel phpMyAdmin / `mysqldump` (`hambaktech_staging` or target DB; **never** run unapproved changes against `qfqzpeqx_hambak`).
2. Apply additive SQL migrations sequentially from `backend/database/migrations/2026_12_hacos_*_upgrade.sql`.
3. Re-run `SchemaSync` verification and smoke-test `/api/v1/hacos/operations/overview`.
4. **Rollback Procedure**:
   - Stop worker/cron dispatch if enabled (`cron_worker=false`).
   - Execute matching `*_rollback.sql` scripts in reverse phase order (`X -> W -> V -> U -> T ...`) or restore pre-migration backup dump.
   - Mark the linked `hacos_change_records` row as `rolled_back`.

---

## 4. Periodic Operational Review Calendar

| Review Code | Type | Cadence | Owner Role | Objective |
| --- | --- | --- | --- | --- |
| `REV-ACCESS-90D` | `access_audit` | 90 days | `auditor` | Verify zero non-CEO privilege escalation & revoke stale overrides |
| `REV-AIPROV-30D` | `ai_provider_audit` | 30 days | `chief_of_staff` | Inspect provider error rates, Runware safety lock posture & vendor DLP blocks |
| `REV-BACKUP-14D` | `backup_restore_drill` | 14 days | `dept_head` | Verify MySQL backup & reversible rollback restore on disposable staging DB |

Completing a review advances `next_due_at = NOW() + cadence_days` and writes an immutable audit event.

---

## 5. Blueprint Section 17 Core Documentation Inventory Audit

Verified present in `/docs/hacos/`:
- `README.md`, `system-architecture.md`, `database-architecture.md`, `api-architecture.md`
- `permissions.md`, `departments.md`, `ai-employee-architecture.md`, `ai-provider-gateway.md`, `model-management.md`
- `approval-workflows.md`, `task-management.md`, `audit-logging.md`, `notifications.md`, `reporting.md`
- `knowledge-architecture.md`, `command-centre-architecture.md`, `executive-governance.md`
- `security-threat-model.md`, `deployment-architecture.md`, `monitoring-recovery.md`, `architecture-decisions.md`, `runware-integration-audit.md`
- Phase deliverables: `phase-h` through `phase-w` release/audit notes + this `phase-x-operations-runbooks.md`.

---

## 6. Post-Phase-X Safety & Scope Lock Confirmation

- `task_orchestration = false`, `cron_worker = false`, `customer_api_access_enabled = false`, `live_wallet_billing_enabled = false`, `runware_standalone_api_blocked = true`, `runware_written_permission_verified = false`.
- **Execution stops cleanly at Phase X completion.** Phases Y and Z are out of scope and remain unimplemented.
