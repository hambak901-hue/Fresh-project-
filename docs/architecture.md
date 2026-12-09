# HAMBAKTECH — Platform & HACOS Phase C Architecture

## Core Runtime Stack
- **Frontend SPA**: React 19, TypeScript, Vite 8, Tailwind CSS 4, PWA Service Worker (`src/sw.ts`), integrated inside `SuperAdminDashboard.tsx`.
- **Backend API**: PHP 8.2+ front controller (`backend/index.php`) with PSR-4 autoloader (`backend/core/autoload.php`), `HambakTech\Core\Auth` (HS256 JWT + `user_sessions` revocation + MFA), `RateLimitMiddleware`, and `Response::success` / `Response::error`.
- **Database**: MySQL 8.0+ InnoDB (`utf8mb4_unicode_ci`) via `HambakTech\Core\Database`.

## HACOS Phase C Foundation Layer
- **Namespace Separation**: Backend services reside under `backend/services/Hacos/*`, controller under `backend/controllers/HacosController.php`, migrations under `backend/database/migrations/2026_12_hacos_phase_c_foundation_*.sql`, frontend types/helpers under `src/types/hacos/` & `src/lib/hacos/`, components under `src/components/hacos/`, and workspace pages under `src/pages/admin/hacos/`.
- **Strict Non-Overlap**: Zero modifications to production billing, wallet ledger, telecom, verification, manual fulfilment, or NECO operational logic.
- **Hash-Chained Audit Ledger**: `hacos_audit_events` computes sequential SHA-256 `prev_hash -> event_hash` records inside serialized DB transactions (`SELECT ... FOR UPDATE`) and strips secrets/PII via `AdminAuditService::redactDetails()`.
