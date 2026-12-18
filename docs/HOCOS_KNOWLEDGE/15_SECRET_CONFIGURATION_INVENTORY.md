# 15 — Secret & Environment Configuration Inventory

> **Last Audited:** `2026-12-18T22:50:34Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

> **ZERO SECRETS POLICY:** This inventory records **variable names, providers, file locations, permissions, consumer modules, and configured/missing status ONLY**. **No actual passwords, API keys, tokens, salts, or private keys appear anywhere in this package.**

## Critical File-Permission Findings `[LIVE-VERIFIED]`
| File | Current Perms | Recommended | Risk |
|---|---|---|---|
| `/home/qfqzpeqx/.env` | **`0666`** | `0600` | **HIGH — world-readable/writable!** |
| `/home/qfqzpeqx/.env.production` | **`0666`** | `0600` | **HIGH — world-readable/writable!** |
| `/home/qfqzpeqx/hambakai_app/.env` | **`0644`** | `0600` | **MEDIUM — world-readable!** |
| `/home/qfqzpeqx/hambaktech_staging/.env` | `0600` | `0600` | OK |

## Complete Environment & Secret Reference Table (84 entries)
| Variable Name | Service / Provider | Class | Live Status (No Values!) | Primary Consumer File | Purpose |
|---|---|---|---|---|---|
| `APP_DEBUG` | Core Platform | Config | `configured` (len=5, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/config/config.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `APP_ENV` | Core Platform | Config | `configured` (len=10, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/config/config.php` (+14) | Application runtime, CORS, URLs, storage & proxy settings |
| `APP_KEY` | App Security | SECRET | `not in home .env` (may be in DB or optional) | `backend/services/MfaService.php` (+0) | Salting, MFA/TOTP & cryptographic helpers |
| `APP_NAME` | Core Platform | Config | `configured` (len=33, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/config/config.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `APP_SALT` | App Security | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+1) | Salting, MFA/TOTP & cryptographic helpers |
| `APP_URL` | Core Platform | Config | `configured` (len=25, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/config/config.php` (+2) | Application runtime, CORS, URLs, storage & proxy settings |
| `BACKUP_ENCRYPTION_KEY` | Encryption | SECRET | `not in home .env` (may be in DB or optional) | `backend/database/backup.php` (+0) | At-rest encryption for provider keys and backups |
| `CORS_ALLOWED_ORIGINS` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/core/Response.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `CPANEL_SERVER_IP` | Hosting / SFTP | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Deployment/hosting connection references |
| `CPANEL_SERVER_NAME` | Hosting / SFTP | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Deployment/hosting connection references |
| `CPANEL_SFTP_HOST` | Hosting / SFTP | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Deployment/hosting connection references |
| `CPANEL_SFTP_PASS` | Hosting / SFTP | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Deployment/hosting connection references |
| `CPANEL_SFTP_USER` | Hosting / SFTP | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Deployment/hosting connection references |
| `CRON_SECRET` | Cron / Scheduler | SECRET | `not in home .env` (may be in DB or optional) | `backend/cron/hacos_worker.php` (+1) | Shared secret for authenticating scheduled HTTP/CLI worker calls |
| `DB_DATABASE` | MySQL Database | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_HOST` | MySQL Database | Config | `configured` (len=9, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_NAME` | MySQL Database | Config | `configured` (len=15, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_PASS` | MySQL Database | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_PASSWORD` | MySQL Database | SECRET | `configured` (len=14, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_PORT` | MySQL Database | Config | `configured` (len=4, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_USER` | MySQL Database | Config | `configured` (len=8, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `DB_USERNAME` | MySQL Database | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Primary production/staging PDO database connection |
| `EMAIL_FROM` | SMTP / Email | Config | `configured` (len=31, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/services/EmailService.php` (+0) | Transactional email delivery (PHP mail() is disabled on host) |
| `ENCRYPTION_KEY` | Encryption | SECRET | `configured` (len=64, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/core/Encryption.php` (+4) | At-rest encryption for provider keys and backups |
| `ENV_FILE` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/config/env.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `FLUTTERWAVE_BASE_URL` | Flutterwave | Config | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+0) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_ENCRYPTION_KEY` | Flutterwave | SECRET | `configured` (len=44, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_ENV` | Flutterwave | Config | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+0) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_PUBLIC_KEY` | Flutterwave | SECRET | `configured` (len=36, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_SECRET_HASH` | Flutterwave | SECRET | `configured` (len=86, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_SECRET_KEY` | Flutterwave | SECRET | `configured` (len=86, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FLUTTERWAVE_WEBHOOK_SECRET` | Flutterwave | SECRET | `configured` (len=86, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FLW_SECRET_HASH` | Flutterwave | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/payment/FlutterwaveAdapter.php` (+1) | Secondary payment gateway (currently inactive in live DB) |
| `FTP_HOST` | Hosting / SFTP | Config | `not in home .env` (may be in DB or optional) | `backend/controllers/SystemController.php` (+0) | Deployment/hosting connection references |
| `HACOS_CRON_SECRET` | Cron / Scheduler | SECRET | `not in home .env` (may be in DB or optional) | `backend/cron/hacos_worker.php` (+1) | Shared secret for authenticating scheduled HTTP/CLI worker calls |
| `HAMBAK_ENV` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/services/Hacos/Adapters/MockAiAdapter.php` (+1) | Application runtime, CORS, URLs, storage & proxy settings |
| `HOME` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/config/env.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `HTTPS` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/controllers/AcademyLmsController.php` (+1) | Application runtime, CORS, URLs, storage & proxy settings |
| `JWT_SECRET` | Auth / JWT | SECRET | `configured` (len=64, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/config/config.php` (+5) | Session bearer token signing secret |
| `NODE_ENV` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/services/BaseProviderAdapter.php` (+4) | Application runtime, CORS, URLs, storage & proxy settings |
| `OLAMICONNECT_API_KEY` | UlamaData | SECRET | `not in home .env` (may be in DB or optional) | `backend/services/UlamadataAdapter.php` (+0) | Primary Telecom/VTU data, airtime, PINs & webhooks |
| `PAYSTACK_PUBLIC_KEY` | Paystack | SECRET | `configured` (len=48, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/payment/PaystackAdapter.php` (+1) | Payment gateway checkout, DVA, transfers & webhook HMAC verification |
| `PAYSTACK_SECRET_KEY` | Paystack | SECRET | `configured` (len=48, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/payment/PaystackAdapter.php` (+2) | Payment gateway checkout, DVA, transfers & webhook HMAC verification |
| `PIN_SALT` | App Security | SECRET | `not in home .env` (may be in DB or optional) | `backend/core/Security.php` (+0) | Salting, MFA/TOTP & cryptographic helpers |
| `PRIVATE_STORAGE_ROOT` | Core Platform | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `RANDAVERIFY_API_KEY` | RandaVerify | SECRET | `not in home .env` (may be in DB or optional) | `backend/services/RandaAdapter.php` (+0) | Legacy/optional verification adapter (env ref only) |
| `RANDAVERIFY_BASE_URL` | RandaVerify | Config | `not in home .env` (may be in DB or optional) | `backend/services/RandaAdapter.php` (+0) | Legacy/optional verification adapter (env ref only) |
| `RANDA_API_KEY` | RandaVerify | SECRET | `not in home .env` (may be in DB or optional) | `backend/services/RandaAdapter.php` (+0) | Legacy/optional verification adapter (env ref only) |
| `RANDA_BASE_URL` | RandaVerify | Config | `not in home .env` (may be in DB or optional) | `backend/services/RandaAdapter.php` (+0) | Legacy/optional verification adapter (env ref only) |
| `SMTP_ENCRYPTION` | SMTP / Email | Config | `configured` (len=3, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/config/config.php` (+1) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_FROM` | SMTP / Email | Config | `configured` (len=31, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/config/config.php` (+0) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_FROM_NAME` | SMTP / Email | Config | `configured` (len=10, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/config/config.php` (+0) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_HOST` | SMTP / Email | Config | `configured` (len=22, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/config/config.php` (+1) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_PASS` | SMTP / Email | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_PASSWORD` | SMTP / Email | SECRET | `configured` (len=15, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/config/config.php` (+1) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_PORT` | SMTP / Email | Config | `configured` (len=3, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/config/config.php` (+1) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_USER` | SMTP / Email | Config | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Transactional email delivery (PHP mail() is disabled on host) |
| `SMTP_USERNAME` | SMTP / Email | Config | `configured` (len=31, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/config/config.php` (+1) | Transactional email delivery (PHP mail() is disabled on host) |
| `STAGING_PRIVATE_STORAGE_ROOT` | Core Platform | SECRET | `not in home .env` (may be in DB or optional) | `backend/config/config.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `SUREVERIFY_API_KEY` | 2SureVerify | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/TwoSureVerifyAdapter.php` (+2) | Primary NIN/BVN verification, modifications, IPE/Validation & webhooks |
| `TERMII_API_KEY` | Termii | SECRET | `not in home .env` (may be in DB or optional) | `backend/controllers/AdminController.php` (+1) | SMS/OTP delivery provider |
| `TERMII_SENDER_ID` | Termii | Config | `not in home .env` (may be in DB or optional) | `backend/services/SmsService.php` (+0) | SMS/OTP delivery provider |
| `THEGREENDOME_API_KEY` | TheGreenDome | SECRET | `configured` (len=40, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/verification/TheGreenDomeAdapter.php` (+2) | Additional NIN services (validation, IPE, personalization) |
| `THEGREENDOME_BASE_URL` | TheGreenDome | Config | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/TheGreenDomeAdapter.php` (+2) | Additional NIN services (validation, IPE, personalization) |
| `THEGREENDOME_WEBHOOK_SECRET` | TheGreenDome | SECRET | `not in home .env` (may be in DB or optional) | `backend/controllers/AdditionalServicesController.php` (+0) | Additional NIN services (validation, IPE, personalization) |
| `TRUSTED_PROXY_IPS` | Core Platform | Config | `not in home .env` (may be in DB or optional) | `backend/core/Security.php` (+0) | Application runtime, CORS, URLs, storage & proxy settings |
| `TWOSUREVERIFY_API_KEY` | 2SureVerify | SECRET | `configured` (len=48, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/adapters/verification/TwoSureVerifyAdapter.php` (+3) | Primary NIN/BVN verification, modifications, IPE/Validation & webhooks |
| `TWOSUREVERIFY_BASE_URL` | 2SureVerify | Config | `configured` (len=30, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | `backend/adapters/verification/TwoSureVerifyAdapter.php` (+3) | Primary NIN/BVN verification, modifications, IPE/Validation & webhooks |
| `TWOSUREVERIFY_WEBHOOK_SECRET` | 2SureVerify | SECRET | `not in home .env` (may be in DB or optional) | `backend/adapters/verification/TwoSureVerifyAdapter.php` (+0) | Primary NIN/BVN verification, modifications, IPE/Validation & webhooks |
| `ULAMADATA_ALLOW_REQUERY_WEBHOOK` | UlamaData | SECRET | `not in home .env` (may be in DB or optional) | `backend/controllers/TelecomController.php` (+0) | Primary Telecom/VTU data, airtime, PINs & webhooks |
| `ULAMADATA_API_KEY` | UlamaData | SECRET | `configured` (len=40, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/telecom/UlamaDataAdapter.php` (+2) | Primary Telecom/VTU data, airtime, PINs & webhooks |
| `ULAMADATA_BASE_URL` | UlamaData | Config | `configured` (len=24, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/telecom/UlamaDataAdapter.php` (+3) | Primary Telecom/VTU data, airtime, PINs & webhooks |
| `VERIPINE_API_KEY` | Veripine | SECRET | `configured` (len=31, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/verification/VeripineAdapter.php` (+3) | Secondary NIN/BVN verification & failover gateway |
| `VERIPINE_BASE_URL` | Veripine | Config | `configured` (len=24, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/verification/VeripineAdapter.php` (+3) | Secondary NIN/BVN verification & failover gateway |
| `VTPASS_ALLOW_REQUERY_WEBHOOK` | VTpass | SECRET | `not in home .env` (may be in DB or optional) | `backend/controllers/TelecomController.php` (+0) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_API_BASE_URL` | VTpass | SECRET | `configured` (len=30, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/telecom/VtpassAdapter.php` (+3) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_API_KEY` | VTpass | SECRET | `configured` (len=32, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/telecom/VtpassAdapter.php` (+2) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_BASE_URL` | VTpass | SECRET | `configured` (len=30, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/telecom/VtpassAdapter.php` (+3) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_ENV` | VTpass | SECRET | `configured` (len=7, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/telecom/VtpassAdapter.php` (+2) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_PUBLIC_KEY` | VTpass | SECRET | `configured` (len=46, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/telecom/VtpassAdapter.php` (+2) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `VTPASS_SECRET_KEY` | VTpass | SECRET | `configured` (len=46, file=`/home/qfqzpeqx/.env`, perms=`0666`) | `backend/adapters/telecom/VtpassAdapter.php` (+2) | Secondary Telecom/VTU bills, cable, electricity, exam PINs |
| `CORS_ORIGIN` | Core Platform | Config | `configured` (len=25, file=`/home/qfqzpeqx/.env.production`, perms=`0666`) | *(DB/dynamic)* | Application runtime, CORS, URLs, storage & proxy settings |
| `PAYSTACK_WEBHOOK_SECRET` | Paystack | SECRET | `configured` (len=48, file=`/home/qfqzpeqx/.env`, perms=`0666`) | *(DB/dynamic)* | Payment gateway checkout, DVA, transfers & webhook HMAC verification |
| `RUNWARE_API_KEY` | Runware AI | SECRET | `configured` (len=32, file=`/home/qfqzpeqx/.env`, perms=`0666`) | *(DB/dynamic)* | AI image/media generation adapter in HOCOS |

## Secure Secret-Reference Architecture for AI Staff
- Backend class: `backend/services/Hacos/HacosSecretReferenceService.php` (returns metadata/status only — never raw secrets!).
- Provider views: `HacosOutboundProviderService::getSafeProvider()` and `HacosAiProviderService::getSafeProvider()` strip encrypted key material before returning JSON.
- Rotation requires explicit CEO approval (`rotate_api_keys` / `modify_system_credentials` are in `HARD_BLOCKED_AI_ACTIONS`).
- **Rotation Checklist:** (1) Generate new key in provider dashboard → (2) Update `/home/qfqzpeqx/.env` (and DB `providers` if overridden) → (3) Verify live health check/ping → (4) Revoke old key → (5) Refresh HOCOS knowledge manifest.
