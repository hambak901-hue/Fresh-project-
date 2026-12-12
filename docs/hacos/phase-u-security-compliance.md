# Phase U — Security, Privacy & Compliance Hardening (`docs/hacos/phase-u-security-compliance.md`)

## Scope Implemented
Phase U hardens privacy, DLP, prompt-injection defense, compliance evidence, periodic access reviews, and NDPA DSAR / retention workflows across SQL, PHP, Express Preview, and React SPA while keeping existing `users`, `wallets`, `wallet_ledger`, `transactions`, `hacos_approvals`, and `hacos_audit_events` as the sole authoritative stores.

## Additive Schema (`2026_12_hacos_phase_u_security_compliance_upgrade.sql`)
- `hacos_security_events`: Redacted security/DLP/injection events (`event_code`, `category`, `severity`, `action_taken`, `redacted_payload_json`, resolution tracking).
- `hacos_privacy_data_flows`: NDPA data-flow boundary classifications enforcing `ai_vendor_pii_blocked = 1` on `ai_vendor` routes.
- `hacos_compliance_evidence`: Control attestations for `NDPA_NG`, `CBN_FIN`, `ISO_27001`, `OWASP_ASVS`, and `INTERNAL_GOV`.
- `hacos_access_reviews`: Quarterly privilege certification logs with anti-self-review enforcement (`403 SELF_ACCESS_REVIEW_FORBIDDEN`).
- `hacos_retention_requests`: Secret-stripped DSAR subject exports and Tier 4 approval-gated retention/anonymization requests (financial ledger rows are never deleted).

## Key Security & Privacy Controls
1. **DLP & AI-Vendor PII Gate (`scanAndSanitizeText`)**: Strips zero-width/bidi characters, redacts API keys (`sk-*`, `AIza*`, Paystack keys), JWTs, PEM private keys, and assignment secrets (`password=`, `api_key=`), masks raw 11-digit NIN/BVN identifiers, detects prompt-injection overrides, and fails closed with `422 AI_VENDOR_PII_EXFILTRATION_BLOCKED` on `ai_vendor` destinations.
2. **Authoritative DSAR Export (`exportDsarSubject`)**: Reads directly from `users`, `wallets`, and `transactions`, masks email/phone, excludes all credential/PIN/NIN/BVN/secret fields, blocks non-CEO actors from exporting superadmin bundles (`403 DSAR_CEO_EXPORT_FORBIDDEN`), and logs a hash-chained audit event.
3. **RBAC & Read-Only Separation**: `hacos.security.view`, `hacos.security.manage`, `hacos.compliance.manage`, and `hacos.privacy.manage`; all three write permissions remain blocked for read-only auditors and strictly department/country isolated.
4. **Safety Locks Preserved**: `task_orchestration = false`, `cron_worker = false`, `customer_api_access_enabled = false`, `live_wallet_billing_enabled = false`.
