# HACOS Phase Z — Technical Knowledge Handover Manual

**Target Audience:** Platform Architects, Engineering Leads & Executive Stakeholders  
**Scope:** Complete HambakTech + HACOS Phases A–Y Codebase

---

## 1. Repository Map

| Directory | Purpose |
|---|---|
| `backend/index.php` | Primary PHP `8.3` REST front controller (**270** registered HACOS/Public/Mobile routes + core endpoints) |
| `backend/core/` | Autoloader, `Auth` (HS256 JWT + `user_sessions` + UA fingerprint), `Database`, `Encryption` (HKDF+AES-256-GCM), `Request`, `Response`, `Router`, `SchemaSync` |
| `backend/services/Hacos/` | Authoritative HACOS business & security services across Phases C–Y (`HacosFoundationService`, `HacosPermissionService`, `HacosApprovalService`, `HacosScaleMultiTenantService`, etc.) |
| `backend/controllers/` | Thin HTTP controllers validating inputs and delegating to services |
| `backend/database/migrations/` | Paired MySQL `8.0` `*_upgrade.sql` and `*_rollback.sql` scripts using `INFORMATION_SCHEMA` guards |
| `server/` | Express TypeScript parity runtime (`server.ts`, `server/routes/hacos.ts`, `server/services/*`, `server/db/database.ts`) for rapid local E2E testing |
| `src/pages/admin/hacos/` | Modular React governance UI workspaces (`HacosWorkspace.tsx` -> 20 subsections including `HacosScaleMultiTenantPage.tsx`) |
| `src/lib/hacos/` & `src/types/hacos/` | Typed API clients, RBAC helper mirror (`permissions.ts`), and TypeScript contracts |
| `scripts/tests/` | Automated regression suite (`hacos_*.test.ts` + `superadmin_password_reset.test.ts` — `76` tests) |
| `docs/` & `docs/hacos/` | Master platform docs, 20 Phase B blueprints, Phase T–Z handover & acceptance reports, A–Z traceability matrix |

---

## 2. Critical Architectural Invariants

1. **Single Authoritative Financial Ledger:** Never create parallel customer wallets or duplicate transaction tables. All financial mutations route through `WalletService`, `AccountingBiService`, and `transactions` / `wallet_ledger`, while HACOS usage/billing meters link by `source_request_id` / `transaction_id` only.
2. **Fail-Closed Safety Locks:** Autonomous task runners (`task_orchestration`, `cron_worker`), consumer API resale (`customer_api_access_enabled`, `live_wallet_billing_enabled`), and Runware standalone resale (`runware_standalone_api_blocked`, `runware_written_permission_verified`) stay locked until explicit CEO + written commercial/legal clearance.
3. **Human-Only Interactive Identity:** AI employees exist strictly in `hacos_ai_employees` (`hacos_ai_identity_registry`) and never in `users` or `user_sessions`.
4. **Strict Tenant & Scope Isolation:** Platform/Country/Dept checks execute server-side in `HacosPermissionService` and `HacosScaleMultiTenantService::resolveTenantContext()`, failing closed with `403` and appending SHA-256 chained audit events.
5. **Dual-Control Canon Hashing:** Any approval-gated action (`hacos_approvals`) hashes inputs with `HacosApprovalService::canonicalJson()` so MySQL `JSON` column normalization never breaks SHA-256 verification on execution.
