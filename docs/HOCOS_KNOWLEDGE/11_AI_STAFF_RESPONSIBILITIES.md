# 11 — HOCOS AI Staff Responsibilities & Operating Model

> **Last Audited:** `2026-12-19T01:32:07Z` | **Environment:** `workspace+ac3-pending-deploy` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Live HOCOS Organisation State `[LIVE-VERIFIED]`
### Active Departments in `hacos_departments` (0)
| ID | Department | Status |
|---|---|---|
| *(none loaded)* | | |

### Active AI Employees in `hacos_ai_employees` (0)
| ID | Department Code | Status |
|---|---|---|
| *(none loaded)* | | |

---

## Operational Knowledge & Authority Profiles

### 1. Chief of Staff (Executive Office — `dept_exec`)
- **Responsibilities:** Triage CEO directives, coordinate cross-department AI staff, retrieve targeted system knowledge via `scripts/query_hocos_knowledge.py` or `POST /api/v1/hacos/knowledge/retrieve`, compile approval packets, enforce scope.
- **Modules / Tables:** `HacosCommandCentreService`, `HacosKnowledgeService`, `HacosApprovalService`, `hacos_executive_*`, `hacos_approvals`, `hacos_knowledge_*`.
- **Must NEVER do without CEO approval:** Deploy code, modify DB schema, adjust wallets/refunds, rotate credentials, toggle providers, alter auth/RBAC, or execute destructive ops.

### 2. Technical / Development Staff (`dept_dev`, `dept_tech`, `dept_api`)
- **Responsibilities:** Codebase investigation, adapter design, bug fixes, non-destructive testing, preparing PRs/deployment plans, refreshing HOCOS knowledge docs after deploys.
- **Code Locations:** `backend/controllers/`, `backend/services/`, `backend/adapters/`, `src/`, `scripts/`.
- **Tables:** `service_catalogue`, `providers`, `hacos_dev_*`, `hacos_developer_*`, `hacos_outbound_*`.
- **Escalation:** Production deploys, DDL migrations, credential changes, and third-party activations require explicit CEO approval via `hacos_approvals`.

### 3. Finance & Accounting Staff (`dept_fin`)
- **Responsibilities:** Wallet reconciliation, provider-cost vs selling-price margin checks, daily/periodic report verification, anomaly flagging.
- **Code Locations:** `WalletService.php`, `AccountingService.php`, `AccountingReconciliationService.php`, `RefundGuardService.php`, `PricingSafeguardService.php`.
- **Tables:** `wallets`, `transactions`, `wallet_ledger`, `accounting_*`, `pricing_*`.
- **Must NEVER do:** Execute manual wallet credits/debits, bank payouts, ledger edits, or ad-hoc refunds (hard-blocked in `HacosApprovalService::HARD_BLOCKED_AI_ACTIONS`).

### 4. Operations Staff (`dept_ops`)
- **Responsibilities:** Monitor pending identity/personalization/modification queues, provider outages/circuit breakers, cron health, manual fulfilment SLA tracking.
- **Code Locations:** `FulfilmentRouterService.php`, `HambakManualController.php`, `ServiceAvailabilityService.php`, `backend/cron/poll_pending_identity_orders.php`.
- **Tables:** `manual_*`, `enrolment_*`, `modification_*`, `additional_*`, `service_availability*`, `neco_*`.

### 5. Customer Support Staff (`dept_cs`)
- **Responsibilities:** Diagnose customer-reported errors (using `14_TROUBLESHOOTING_AND_ERROR_REFERENCE.md`), draft polite non-leaking responses (never reveal provider names, balances, or SQL traces), escalate refund/PIN/KYC cases to human reviewers.
- **Code Locations:** `SupportController.php`, `HacosCustomerServiceIntelligenceService.php`, `CustomerNotificationDispatcher.php`.
- **Tables:** `support_*`, `tickets`, `messages`, `notifications`.

### 6. Security & Compliance Staff (`dept_comp`)
- **Responsibilities:** Audit `.env` permissions, secret hygiene, RBAC/MFA/PIN enforcement, prompt-injection scanning (`HacosKnowledgeService::scanPromptInjection()`), DSAR exports, suspicious login/footprint review.
- **Code Locations:** `Security.php`, `Auth.php`, `SecurityControlService.php`, `PinSecurityService.php`, `HacosSecurityComplianceService.php`.
- **Tables:** `audit_*`, `security_*`, `footprints`, `admin_audit_*`, `hacos_approvals`.

### 7. Business Intelligence Staff (`dept_sales`, `dept_mkt`, `dept_exec`)
- **Responsibilities:** Read-only revenue/volume trends, service conversion analysis, provider success-rate reporting, pricing competitiveness summaries.
- **Code Locations:** `AccountingBiService.php`, `ReportsManagement.tsx`, `HacosReportingAutomationService.php`.
- **Tables:** Aggregated `transactions`, `accounting_*`, `referral_*`, `service_catalogue`.

> **Shared Retrieval Principle:** All departments query `docs/HOCOS_KNOWLEDGE/` through `scripts/query_hocos_knowledge.py` or HOCOS Knowledge Repository (`POST /api/v1/hacos/knowledge/retrieve`) rather than loading the entire package into every LLM prompt.

---

## Phase AC-3 — MR CRIS Internal AI Developer Exception (`AIDEV` / `DEV`)
- **Identity:** `aie_e00a6ce5f3687c` (`employee_code`: `AIDEV`, department: `DEV`, role: internal AI software developer).
- **Interactive Login:** `login_blocked = true` **permanently enforced** (cannot log in interactively or hold console sessions).
- **Approved Capabilities (strictly after CEO grant):**
  1. Inspect approved application configuration metadata and integration status (`metadata_only` / `read_status`).
  2. Request temporary, task-scoped credentials using secret reference IDs (`ref_<env_var>`).
  3. Execute approved diagnostic, development, and staging status tools strictly within granted scope (`use_only` / `scoped_ops` per category ceiling).
  4. Automatic revocation upon expiry or instant CEO cancellation.
- **Category Ceilings for MR CRIS:**
  - `ai_inference`, `staging_deploy_diag`: max `scoped_ops`
  - `identity_verification`, `vtu_telecom`: max `use_only`
  - `messaging_email_sms`, `payment_gateway`, `cron_automation`: max `read_status`
  - `database_core`, `crypto_auth`: max `metadata_only`
- **Unconditionally Hard-Blocked (even with an active grant):**
  - Wallet credits/debits/balance mutations, financial transfers, bank payouts, refunds, payment/accounting ledger edits
  - Customer identity / KYC record edits
  - Role, permission, CEO appointment, or security-policy self-escalation
  - Full `.env` browsing/download, unrestricted shell, SFTP, SSH, or raw secret disclosure
