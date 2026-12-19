# 12 — CEO Approval & Security Policy

> **Last Audited:** `2026-12-19T01:32:07Z` | **Environment:** `workspace+ac3-pending-deploy` | **Live DB Metadata:** `STATIC ONLY` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Backend-Enforced Hard-Blocked AI Actions `[CODE-VERIFIED]`
Source: `HambakTech\Services\Hacos\HacosApprovalService::HARD_BLOCKED_AI_ACTIONS` (18 actions):
- `direct_wallet_mutation`
- `wallet_credit`
- `wallet_debit`
- `money_transfer`
- `bank_payout`
- `customer_refund`
- `accounting_ledger_edit`
- `financial_record_modify`
- `modify_system_credentials`
- `rotate_api_keys`
- `production_deploy`
- `database_migration`
- `ddl_execute`
- `appoint_ceo`
- `revoke_ceo`
- `human_role_change`
- `override_ceo_approval`
- `cross_department_unauthorized`

### Security Guarantees Implemented in `HacosApprovalService.php`
1. **Strict Anti-Self-Approval:** The requester (human or AI) **cannot** approve or execute their own approval request.
2. **AI Execution Prohibition:** AI employees can **never** approve requests or invoke any action in `HARD_BLOCKED_AI_ACTIONS`.
3. **SHA-256 Payload Integrity:** Every approval stores `payload_sha256` (`payload_snapshot_json`), re-verified at execution time to prevent tampering between approval and execution.
4. **Live Permission Re-Validation:** Department scope, CEO role (`HacosPermissionService::requireCeo()`), and expiration (`expires_at`) are re-checked live before execution.
5. **Immutable Terminal States:** `rejected`, `cancelled`, `expired`, `executed`, `failed`.
6. **Audit Trail:** Records requester (`requested_by_user_id` / `requested_by_ai_id`), approver (`decided_by_user_id`), executor (`executed_by_user_id`), decision note, timestamp, and payload hash in `hacos_approvals`.

## Approval API Endpoints `[CODE-VERIFIED]`
- `GET /api/v1/hacos/approvals`
- `POST /api/v1/hacos/approvals`
- `POST /api/v1/hacos/approvals/:id/decide`
- `POST /api/v1/hacos/approvals/:id/clarify`
- `POST /api/v1/hacos/approvals/:id/respond-clarification`
- `POST /api/v1/hacos/approvals/:id/cancel`
- `POST /api/v1/hacos/approvals/:id/execute`
- `GET /api/v1/hacos/approvals/:id/history`

## Scoped Credential Access Rule (Phase AC-3 Upgraded)
- AI staff **never** receive raw production secrets in prompts, knowledge documents, chat messages, API responses, or audit logs.
- Ordinary AI employees may inspect **metadata only** via `HacosSecretReferenceService` and cannot hold `use_only` or `scoped_ops` grants.
- **MR CRIS (`AIDEV`/`DEV`) Exception:** May request task-scoped temporary grants via `HacosCredentialAccessService` using secret reference IDs only (`ref_<env_var>`).
- **Mandatory 7-Step CEO Approval Flow:**
  1. Identify exact task reference and credential category/reference IDs.
  2. Explain why access is necessary (secret patterns rejected automatically).
  3. Identify affected system, service, and environment (`local` | `staging` | `production`).
  4. Specify requested permission level (`metadata_only` | `read_status` | `use_only` | `scoped_ops`) and duration.
  5. Present the pending request in the CEO Credential Access Queue (`HacosIdentityPage` → *Credential Access & MR CRIS* tab).
  6. Record CEO decision (`approve`, `restrict_approve`, or `reject`), scope, expiry, and responsible identity.
  7. Permit ONLY the approved operation within scope; log every allowed/denied attempt in `hacos_credential_usage_logs` with zero secret values.
- **Phase AC-3 Additive Database Tables (`2026_12_hacos_phase_ac3_credential_access_upgrade.sql`):**
  - `hacos_credential_categories` (9 seeded categories with risk tier & MR CRIS ceilings)
  - `hacos_credential_access_requests` (CEO approval queue with task/scope/justification/expiry)
  - `hacos_credential_grants` (time-bound grants for `human_user` / `ai_employee` / `service_identity` with instant revocation)
  - `hacos_credential_usage_logs` (immutable, secret-free audit ledger of allowed and denied outcomes)
- **Phase AC-3 API Endpoints:**
  - `GET /api/v1/hacos/identity/credentials/overview`
  - `GET /api/v1/hacos/identity/credentials/references`
  - `POST /api/v1/hacos/identity/credentials/requests`
  - `POST /api/v1/hacos/identity/credentials/requests/:id/decide` *(CEO-only)*
  - `POST /api/v1/hacos/identity/credentials/grants` *(CEO-only)*
  - `POST /api/v1/hacos/identity/credentials/grants/:id/revoke` *(CEO-only)*
  - `POST /api/v1/hacos/identity/credentials/execute`
  - `GET /api/v1/hacos/identity/credentials/history`
