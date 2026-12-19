# 12 — CEO Approval & Security Policy

> **Last Audited:** `2026-12-18T22:50:34Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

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

## Scoped Credential Access Rule
- AI staff **never** receive raw production secrets in prompts, knowledge documents, or logs.
- AI staff may inspect **metadata only** via `HacosSecretReferenceService` (`configured`/`empty`/`missing`, file location, consumer modules, rotation guide) or `HacosOutboundProviderService::getSafeProvider()`.
- Any credential rotation or secret injection requires explicit CEO approval.
