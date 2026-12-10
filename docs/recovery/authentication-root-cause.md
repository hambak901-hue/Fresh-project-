# HAMBAKTECH — Authentication Failure Root-Cause Analysis

**Latest Review Date:** 2026-12-10  
**Incident:** Login failures, session drops, and Express/PHP authentication divergence observed after GitHub conflict resolution (`"Keep the GitHub version"`), cross-account re-import, and container restarts.

## 1. Root Causes Identified & Resolved

### Root Cause 1 — Missing `.env` Caused Unreachable Seeded Password & Ephemeral JWT Secret (CRITICAL)
- `.env` is intentionally excluded in `.gitignore`, so selecting `"Keep the GitHub version"`, importing into a new account, or restarting a container omits `.env` variables (`INITIAL_ADMIN_PASSWORD`, `DEMO_CUSTOMER_PASSWORD`, `JWT_SECRET`, `SEED_DEMO_CUSTOMER`).
- Without `INITIAL_ADMIN_PASSWORD`, `server/db/database.ts::getDefaultData()` generates a random one-time string for `usr_superadmin`, causing local Super Admin logins to fail with HTTP `401`.
- Without `JWT_SECRET`, `server/config/credentials.ts` generates a new ephemeral secret per process start, invalidating active JWTs on restart.

### Root Cause 2 — ES Module Evaluation Order Bug in `server/db/database.ts` (CRITICAL)
- `server/routes/auth.ts` imports `database.ts` before `credentials.ts`.
- Because `database.ts` runs `initDatabase()` at module import time, failing to import `dotenv/config` at line 7 caused `.env` credentials to be `undefined` during initial boot.
- **Fix Applied:** Retained `import 'dotenv/config'` as the first import in `server/db/database.ts`.

### Root Cause 3 — Express `/api/auth/*` Parity Gaps vs. Frontend & PHP `AuthController` (HIGH)
- In local Node preview, `server/routes/auth.ts` previously lacked endpoints required by `src/lib/api.ts` and `SettingsPage.tsx`: normalized Nigerian phone login (`identifier`), `/api/auth/pin-policy`, `/logout-all`, `/sessions*`, `/profile`, `/change-password`, `/pin/*`, and `/mfa/*`.
- **Fix Applied:** Full Express parity restored in `server/routes/auth.ts` and `db.findUserByIdentifier()`.

### Root Cause 4 — Incomplete Session Tracking & Client Token Update on Password Change (HIGH)
- **Express Backend Gap (`server/routes/customer.ts`):** `PUT /api/customer/password` passed only `(current_password, req.user.password_hash)` without `req.user.email` (breaking verification for legacy salted hashes) and issued a raw `generateToken()` without calling `revokeAllExpressSessionsForUser()` or `recordExpressSession()`, leaving stale `user_sessions` unrevoked and excluding the rotated session from `GET /api/auth/sessions`.
- **Frontend Client Gap (`src/lib/api.ts`):** `api.updateCustomerPassword()` ignored the fresh rotated `token` returned by both PHP `AuthController::changePassword` and Express `PUT /api/customer/password`, leaving `localStorage` holding the old revoked token so the customer was unexpectedly logged out (`401`) on their next API request.
- **Fix Applied:**
  - Exported `recordExpressSession` and `revokeAllExpressSessionsForUser` from `server/routes/auth.ts` and updated `PUT /api/customer/password` in `server/routes/customer.ts` to verify with `req.user.email`, revoke all prior sessions, and record the new session.
  - Updated `api.updateCustomerPassword()` in `src/lib/api.ts` to call `setStoredToken(freshToken)` when a new token is returned.

### Root Cause 5 — PHP `Request::getIp()` Proxy Header Mismatch (MEDIUM)
- In `backend/core/Request.php`, `getIp()` previously returned raw comma-separated `HTTP_X_FORWARDED_FOR` strings, risking IP-key mismatches against `RateLimitMiddleware.php` (`login_attempts` / `user_sessions`).
- **Fix Applied:** Hardened `Request::getIp()` to extract the first comma-separated IP validated by `filter_var(..., FILTER_VALIDATE_IP)`.

## 2. Production & Staging Operator Guidance

1. Never track `.env*` files in Git; configure `JWT_SECRET`, `DB_*`, `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD`, and provider keys strictly in off-webroot `.env` resolved by `backend/config/env.php` (production vs. staging isolated).
2. Ensure `APP_URL` matches the deployment origin (`https://hambaktech.com.ng` on production, `https://staging.hambaktech.com.ng` on staging, `http://127.0.0.1:3000` in local preview).
