# 14 — Troubleshooting & Error Reference

> **Last Audited:** `2026-12-18T22:50:05Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Verified Production Incident Playbook `[LIVE-VERIFIED]`

### 1. Wrong Transaction PIN Redirects User to Login Page *(FIXED 2026-12-18)*
- **Symptom:** Typing an incorrect PIN in checkout modal or Settings → Change PIN logs user out immediately.
- **Root Cause:** `PinSecurityService.php` & `SecurityControlService.php` returned HTTP `401`, and `src/lib/api.ts`'s `shouldHandleSessionExpiry()` logged out on any `401` outside a narrow allowlist.
- **Fix:** Backend now returns HTTP `422` (`INVALID_PIN`) for wrong PIN and `400` (`INVALID_OTP`) for wrong reset OTP; frontend excludes all PIN/OTP endpoints and error codes from logout redirects.
- **Backup:** `/home/qfqzpeqx/backups_pin_401_fix_20261218/`.

### 2. `"Clearance Category is required."` on IPE Clearance under 2SureVerify *(FIXED 2026-12-18)*
- **Root Cause:** Default provider (`thegreendome`) caused `AdditionalServicesController::applyProviderSchemaMetadata()` to strip `sub_type`; switching UI dropdown to `2sureverify` did not restore the category selector.
- **Fix:** Both backend and `AdditionalServicesSection.tsx` dynamically inject/validate 2SureVerify categories for `ipe_clearance`, `nin_validation`, `nin_personalization_2`, `modification_clearance`, and `nin_delinking` (also fixed hidden required `Service Mode` on `nin_delinking`).
- **Backup:** `/home/qfqzpeqx/backups_2sv_categories_20261218/`.

### 3. TheGreenDome Personalization Status HTTP 500 (`Missing s8v credentials.`)
- **Symptom:** `"Personalization status checker returned upstream configuration error; order preserved as pending in queue."`
- **Root Cause:** Genuine upstream error on TheGreenDome's `POST /personalization/personalization_check.php` (orders accepted on `POST /personalization/` with HTTP 200). **Do not modify HAMBAK code** — escalate to TheGreenDome support.

### 4. Demographic Search (`demo_v1`) Failing
- **Check:** Primary provider routing (`2sureverify` vs `veripine`), Veripine `/nin-demography` HTTP 503/cost/wallet balance, and `VerificationController::resolveProviderChain()` failover configuration.

### 5. PHP `mail()` Failures / No Transaction Emails
- **Root Cause:** `mail()` is disabled in host `disable_functions`.
- **Check:** Verify SMTP settings (`mail.hambaktech.com.ng:465`), `MailService.php`, `SmtpTransport.php`, and `SMTP_PASSWORD` in `/home/qfqzpeqx/.env`.

### 6. Common HTTP / Error Code Reference
| Code | Status | Meaning | Expected UX |
|---|---:|---|---|
| `SESSION_EXPIRED` / `UNAUTHORIZED` | `401` | Invalid/expired bearer token | Clear token & redirect to login |
| `INVALID_PIN` | `422` | Wrong Transaction PIN | Show inline alert & attempts remaining (**NO logout**) |
| `PIN_REQUIRED` | `422` | PIN omitted | Prompt user for PIN |
| `PIN_LOCKED` | `423` | Too many failed PIN attempts | Show Forgot PIN OTP reset button |
| `PIN_SETUP_REQUIRED` | `403` | No PIN configured yet | Open `MandatoryPinSetupModal` |
| `INVALID_OTP` | `400` | Wrong email OTP | Inline retry prompt (**NO logout**) |
| `EMAIL_VERIFICATION_REQUIRED` | `403` | Email unverified | Open `EmailVerificationScreen` |
