# HACOS Phase Z — Developer Onboarding Guide

---

## 1. Local Development Setup & Verification Commands

1. **Install Dependencies:** `npm install` (never add global dependencies into PHP `backend/`).
2. **Environment Configuration:** Copy `.env.example` to `.env` (never commit secrets or edit `.env.example` with real credentials).
3. **Start Local Parity Dev Server:** Runs Express + Vite SPA on port `3000` (`server.ts`).
4. **Mandatory Pre-PR Verification Gates:**
   ```bash
   npx tsc --noEmit
   npm run lint
   npm run build
   node --import tsx --test --test-concurrency=1 scripts/tests/hacos_*.test.ts scripts/tests/superadmin_password_reset.test.ts
   ```
   Expected baseline: **`0` TypeScript/lint errors**, clean `dist/` + `dist/sw.js` build, and **`76/76` tests passing**.

---

## 2. Adding a New HACOS Module or Endpoint Safely

1. **Schema First (`backend/database/migrations/` & `backend/core/SchemaSync.php`):**
   - Author paired `*_upgrade.sql` and `*_rollback.sql` scripts using MySQL 8.0 `INFORMATION_SCHEMA` + `PREPARE/EXECUTE` column/index guards.
   - Mirror idempotently in `SchemaSync.php` and call from `SchemaSync::sync()` + `HacosFoundationService::ensureInitialized()`.
2. **PHP 8.3 Service & Controller (`backend/services/Hacos/`, `backend/controllers/`, `backend/index.php`):**
   - Call `Auth::requireAuth()`, `HacosPermissionService::resolveActorContext()`, `HacosFeatureFlagService::assertSubsectionEnabled()`, and `HacosPermissionService::requirePermission()`.
   - Tenant-scoped modules must resolve scope through `HacosScaleMultiTenantService::resolveTenantContext()`.
   - Record every state mutation via `HacosFoundationService::appendAuditEvent()`.
3. **Express Parity (`server/services/`, `server/routes/hacos.ts`) & Frontend (`src/pages/admin/hacos/`):**
   - Maintain 1:1 status code, error code, and validation behavior between PHP and Express so local `tsx --test` E2E specs validate real behavior.
   - Follow Tailwind-only styling rules (`0` inline `style={{}}`, `0` `window.alert`/`window.open`).
4. **Verification:** Validate every PHP file under PHP `8.3`, test upgrade -> rollback -> re-upgrade on `qfqzpeqx_stg_rb` BEFORE touching `qfqzpeqx_staging`, and never touch Production without CEO Tier-4 release sign-off.
