# HAMBAKTECH — Master Platform & HACOS A–Z Architecture

**Document Version:** Final Phase Z Audit (`2026-12-13`)  
**Scope:** Core Operational Platform (Phase A/A0) + HACOS Phases B–Z

---

## 1. Core Runtime Stack

- **Frontend SPA + PWA:** React `19.0.1`, TypeScript (`tsc --noEmit` 0 errors), Vite `8.3.0`, Tailwind CSS `4.3.3`, Service Worker (`src/sw.ts`). Admin Governance console mounts inside `SuperAdminDashboard.tsx` (`HacosWorkspace.tsx`), and Customer Developer Portal mounts inside `CustomerDashboard.tsx` (`DeveloperPortalPage.tsx`).
- **Primary Production/Staging Backend:** Pure PHP `8.3.37` front controller (`backend/index.php`) with custom PSR-4 autoloader (`backend/core/autoload.php`, zero Composer runtime dependencies), `HambakTech\Core\Auth` (HS256 JWT + `user_sessions` revocation + UA binding + `token_version` + MFA), `RateLimitMiddleware`, `HambakTech\Core\Encryption` (HKDF + AES-256-GCM + AES-256-CBC backwards compat), and `Response::success` / `Response::error`.
- **Database Engine:** MySQL `8.0.42` (`InnoDB`, `utf8mb4_unicode_ci`) via `HambakTech\Core\Database` (`withTransaction()` + `SELECT ... FOR UPDATE`).
- **Local Development / Parity API Server:** Node.js + Express + TypeScript (`server.ts`, `server/routes/*`, `server/services/*`) maintaining endpoint and security-guard parity against `server/db/data.json`.

---

## 2. Structural Layers & Strict Separation

1. **Operational Platform Layer (Untouched Authoritative Ledgers):**
   - Telecom VTU, NIN/BVN Verification & Manual Fulfilment, NECO/NCEE, Printing, Accounting BI & Reconciliation, Academy LMS, Wallets & Paystack DVA, Referral & PIN Security, and Super Admin Password Reset.
   - Authoritative financial, user, wallet, and transaction ledgers remain single-source-of-truth (`users`, `wallet_ledger`, `transactions`, `accounting_entries`, `audit_logs`).
2. **HACOS Governance & AI Operating Layer (`backend/services/Hacos/*`, `backend/controllers/*`, `src/pages/admin/hacos/*`):**
   - Implements **120 additive `hacos_*` tables** and **270 registered REST endpoints** across Phases C–Y without duplicating customer wallets or ledger tables.
   - Enforces a deterministic 6-level enterprise hierarchy:
     `Platform -> Tenant / Organization (default: tnt_hambaktech) -> Country (default: NG) -> Business Unit -> Department -> Human & AI Employees`.
   - AI actors (`hacos_ai_employees`) are non-interactive identities banned from `users`, human sessions, interactive login (`403 AI_ACTOR_FORBIDDEN`), direct wallet writes (`403 AI_WALLET_MUTATION_FORBIDDEN`), direct database/shell access, self-verification, and self-approval.
3. **Immutable Audit & Governance Gates:**
   - Append-only SHA-256 hash-chained `hacos_audit_events` (`prev_hash -> event_hash` inside serialized DB transactions) alongside `AdminAuditService` (`audit_logs`).
   - All **6 mandatory safety locks** stay fail-closed (`task_orchestration=false`, `cron_worker=false`, `customer_api_access_enabled=false`, `live_wallet_billing_enabled=false`, `runware_standalone_api_blocked=true`, `runware_written_permission_verified=false`).
