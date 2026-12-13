# HACOS Phase Y — Mobile API v1 Readiness & Security Boundaries

**Document Status:** Staging-Verified (`2026-12-13`)  
**Routes:** `/api/v1/mobile/v1/bootstrap`, `/api/v1/mobile/v1/devices/register`, `/api/v1/mobile/v1/devices/:id/revoke`

---

## 1. Version Gate & Protocol Headers

Every Mobile v1 call checks `X-App-Version` / `?app_version` against `MOBILE_MIN_SUPPORTED_VERSION = '1.0.0'`:

- Clients reporting `< 1.0.0` receive **HTTP `426 Upgrade Required`** (`MOBILE_APP_UPGRADE_REQUIRED`) with `min_supported_version`.
- Supported clients receive standard contract headers:
  - `X-API-Version: mobile/v1`
  - `X-RateLimit-Limit: 120`
  - `X-RateLimit-Policy: mobile-v1-standard`

---

## 2. Token Lifecycle, Masked Push Tokens & Media Boundaries

- **Auth Lifecycle:** Uses standard hardened HMAC-SHA256 JWT Bearer tokens tied to `user_sessions` (`jti` revocation) and `users.token_version`.
- **Device Registry (`hacos_mobile_devices`):** Captures `tenant_id`, `user_id`, `device_uuid`, `platform` (`android | ios | web`), `app_version`, `push_channel` (`fcm | apns | webpush | none`), `token_version`, and `session_jti`.
- **Push Token Masking:** Raw push tokens are masked before storage (`substr(0, 6) . '****' . substr(-4)` -> `push_token_masked`); plaintext push credentials are never stored or echoed back.
- **Media Upload Contract:** `bootstrap` exposes deterministic upload policy constraints (`max_file_mb: 5`, allowed MIMEs `image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `tenant_scoped_path: true`).

---

## 3. Anti-IDOR Device Revocation

`POST /api/v1/mobile/v1/devices/:id/revoke` verifies device ownership or console admin privileges scoped strictly to the target device's `tenant_id`. Cross-tenant or cross-user revocation attempts fail closed with `403 HACOS_TENANT_SCOPE_DENIED`.
