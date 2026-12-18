# 08 — API & Provider Integrations

> **Last Audited:** `2026-12-18T22:50:05Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Live `providers` Database Registry `[LIVE-VERIFIED]`
| Provider ID | Display Name | Base URL | Status | Last Updated |
|---|---|---|---|---|
| `2sureverify` | 2SureVerify Gateway (Primary) | `https://2sureverify.com` | **Active** | `2026-12-17 21:44:20` |
| `flutterwave` | Flutterwave Enterprise Gateway | `https://api.flutterwave.com/v4` | **Inactive** | `2026-12-16 09:17:44` |
| `hambak_manual` | HAMBAK Internal Fulfilment Desk | `internal://hambak-manual` | **Active** | `2026-12-16 09:17:48` |
| `paystack` | Paystack Merchant Checkout | `https://api.paystack.co` | **Active** | `2026-12-17 11:32:06` |
| `thegreendome` | TheGreenDome Gateway | `https://thegreendome.com.ng/api` | **Active** | `2026-12-17 21:44:20` |
| `ulamadata` | UlamaData Telecom API (Primary) | `https://www.ulamadata.ng` | **Active** | `2026-12-16 09:17:31` |
| `veripine` | Veripine Identity API (Secondary Failover) | `https://veripine.com/api` | **Active** | `2026-12-16 10:51:34` |
| `vtpass` | VTpass Gateway (Secondary Telecom) | `https://api-service.vtpass.com/api` | **Active** | `2026-12-16 09:17:35` |

> **Note:** Credentials (`api_key`, `secret_key`, `public_key`) exist as columns in `providers` and in `/home/qfqzpeqx/.env`, but **no values are exported here**.

## Detailed Integration Notes (Verified Live & From Code)

### 1. 2SureVerify (`2sureverify`) — Primary Identity & Additional NIN Services `[LIVE-VERIFIED]`
- **Base URL:** `https://2sureverify.com/api/v1` | **Docs:** `https://2sureverify.com/api_docs.php`
- **Adapters:** `backend/adapters/verification/TwoSureVerifyAdapter.php` (primary v2, ~2,750 lines), `backend/services/TwoSureVerifyAdapter.php` (legacy/shared).
- **Auth:** Bearer/API key via `TWOSUREVERIFY_API_KEY` (aliases: `2SUREVERIFY_API_KEY`, `SUREVERIFY_API_KEY`).
- **Dynamic Subtypes/Categories (Fixed & Live-Verified 2026-12-18):**
  - `ipe_clearance` (`sub_type`): `normal`, `nc_or_hit`, `block`, `modification`
  - `nin_validation` (`sub_type`): `fast`, `no_record`, `sim`, `v.nin_validation`, `update_records`, `bank_validation`, `modification`, `photo_error`
  - `nin_personalization_2` (`type`): `info`, `standard`, `premium`
  - `modification_clearance` (`modification_type`): `name`, `dob`, `phone`, `address`, `gender`, `over_age`, `dob_name`, `name_phone`
  - `nin_delinking` (`sub_type`): `email_retrieval`, `delinking`
- **Known Status:** `nin_personalization` returned HTTP 403 (`"This service is not available via the API right now."`) during live audit; auto-failover routes to `thegreendome`.
- **Webhooks:** `TWOSUREVERIFY_WEBHOOK_SECRET`; signature verified in `verifyWebhookSignature()`.

### 2. TheGreenDome (`thegreendome`) — Secondary Additional NIN Services `[LIVE-VERIFIED]`
- **Base URL:** `https://thegreendome.com.ng/api`
- **Adapter:** `backend/adapters/verification/TheGreenDomeAdapter.php`
- **Auth:** `THEGREENDOME_API_KEY` (+ optional `THEGREENDOME_WEBHOOK_SECRET`).
- **Registered Services:** `nin_validation`, `ipe_clearance`, `nin_personalization`, `nin_personalization_2` (no `sub_type`/`type` category required by TheGreenDome `/personalization/`).
- **Known Upstream Issue (2026-12-18):** `POST /personalization/` accepts orders (HTTP 200), but `POST /personalization/personalization_check.php` currently returns upstream **HTTP 500 `"Service configuration error: Missing s8v credentials."`** — confirmed genuine provider-side error; orders remain safely queued as `pending`.

### 3. Veripine (`veripine`) — Secondary Identity Failover `[LIVE-VERIFIED]`
- **Base URL:** `https://veripine.com/api` | **Docs:** `https://veripine.com/documentation`
- **Adapters:** `backend/adapters/verification/VeripineAdapter.php`, `backend/services/VeripineAdapter.php`.
- **Auth:** `VERIPINE_API_KEY`.
- **Known Issue:** Verify merchant wallet funding and endpoint availability before routing `demo_v1` (`/nin-demography` returned HTTP 503 previously).

### 4. UlamaData (`ulamadata`) — Primary Telecom / VTU `[LIVE-VERIFIED]`
- **Base URL:** `https://www.ulamadata.ng` (`https://ulamadata.ng/api`)
- **Adapters:** `backend/adapters/telecom/UlamaDataAdapter.php`, `backend/services/UlamadataAdapter.php`.
- **Auth:** `Authorization: Token` via `ULAMADATA_API_KEY` (alias: `OLAMICONNECT_API_KEY`).
- **Known Issue:** GET Data PIN catalogue endpoints returned HTTP 401 on reseller token auth; purchasing via `POST /api/data_card` uses mapped plan IDs.
- **Webhook Protection:** Optional `ULAMADATA_ALLOW_REQUERY_WEBHOOK`.

### 5. VTpass (`vtpass`) — Secondary Telecom / Bills / Exam PINs `[LIVE-VERIFIED]`
- **Base URL:** `https://api-service.vtpass.com/api`
- **Adapters:** `backend/adapters/telecom/VtpassAdapter.php`, `backend/services/VtpassAdapter.php`.
- **Auth:** `VTPASS_API_KEY`, `VTPASS_PUBLIC_KEY`, `VTPASS_SECRET_KEY`, `VTPASS_ENV`.
- **Webhook Protection:** Optional `VTPASS_ALLOW_REQUERY_WEBHOOK`.

### 6. Paystack (`paystack`) — Primary Payment Gateway & DVA `[LIVE-VERIFIED]`
- **Base URL:** `https://api.paystack.co`
- **Adapter:** `backend/adapters/payment/PaystackAdapter.php`
- **Auth:** `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_WEBHOOK_SECRET` (HMAC SHA-512 webhook verification).

### 7. Flutterwave (`flutterwave`) — Inactive Payment Gateway `[LIVE-VERIFIED]`
- **Base URL:** `https://api.flutterwave.com/v4` (`is_active = 0` in live DB).
- **Adapter:** `backend/adapters/payment/FlutterwaveAdapter.php`
- **Note:** Env vars are configured in `.env`, but gateway is disabled in production (`410` on non-Paystack funding initiation).

### 8. HAMBAK Internal Fulfilment Desk (`hambak_manual`) `[LIVE-VERIFIED]`
- **Base URL:** `internal://hambak-manual` (`is_active = 1`).
- **Routes:** `/api/admin/manual-fulfilment/*` (`HambakManualController.php`). Handles manual operator processing without external provider calls.

### 9. Legacy / Optional / Messaging / AI Providers `[CODE-VERIFIED]`
- **RandaVerify (`RandaAdapter.php`)**: Code references `RANDAVERIFY_API_KEY` / `RANDA_API_KEY`; **not** registered in live `providers` table.
- **NIMC Partner (`NimcPartnerAdapter.php`)**: Adapter skeleton/interface; **not** registered as active in live `providers` table.
- **Dojah / NIBSS / AuthNIN**: Confirm via code search — no dedicated active live `providers` row exists; do **not** assume live integration unless added via adapter + DB row.
- **SMTP Email (`MailService.php` + `SmtpTransport.php`)**: Primary host `mail.hambaktech.com.ng:465`. Mandatory because PHP `mail()` is disabled.
- **Termii SMS (`SmsService.php`)**: References `TERMII_API_KEY`, `TERMII_SENDER_ID` (check live `.env` — currently NOT present in `/home/qfqzpeqx/.env`!).
- **HOCOS AI Providers (`backend/services/Hacos/Adapters/`)**: `RunwareAiAdapter` (`RUNWARE_API_KEY` **configured** in live `.env`), `GeminiAiAdapter` (`GEMINI_API_KEY`), `AnthropicAiAdapter` (`ANTHROPIC_API_KEY`), `OpenAiCompatibleAdapter` (`OPENAI_API_KEY`), `MockAiAdapter` (sandbox only).

## Complete Adapter File Inventory (27 files)
### `FlutterwaveAdapter` — `backend/adapters/payment/FlutterwaveAdapter.php` (33,284 B)
- **URLs in code:** `https://api.flutterwave.com/v3`, `https://api.flutterwave.com/v4`, `https://developer.flutterwave.com/docs/authentication`, `https://developer.flutterwave.com/docs/ngn-virtual-accounts`, `https://developer.flutterwave.com/docs/quickstart`, `https://developer.flutterwave.com/docs/transaction-verification`, `https://developer.flutterwave.com/docs/webhooks`, `https://hambaktech.com.ng/logo.png`
- **Env Vars:** `FLUTTERWAVE_BASE_URL`, `FLUTTERWAVE_ENCRYPTION_KEY`, `FLUTTERWAVE_ENV`, `FLUTTERWAVE_PUBLIC_KEY`, `FLUTTERWAVE_SECRET_HASH`, `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_WEBHOOK_SECRET`, `FLW_SECRET_HASH`
- **Key Methods:** `isV4Credentials()`, `getName()`, `getId()`, `getStatus()`, `initializePayment()`, `verifyPayment()`, `validateWebhookSignature()`, `testConnection()`

### `PaymentGatewayInterface` — `backend/adapters/payment/PaymentGatewayInterface.php` (698 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getName()`, `getId()`, `getStatus()`, `initializePayment()`, `verifyPayment()`, `validateWebhookSignature()`

### `PaystackAdapter` — `backend/adapters/payment/PaystackAdapter.php` (26,726 B)
- **URLs in code:** `https://api.paystack.co`, `https://api.paystack.co/transaction/initialize`, `https://api.paystack.co/transaction/verify/`, `https://paystack.com/docs/`
- **Env Vars:** `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_SECRET_KEY`
- **Key Methods:** `getName()`, `getId()`, `getStatus()`, `hasSecretKey()`, `checkDvaCapability()`, `fetchCustomer()`, `createOrFetchCustomer()`, `updateCustomer()`, `listBanks()`, `validateCustomerIdentification()`, `assignDedicatedVirtualAccount()`, `createDedicatedAccount()`

### `TelecomAdapterInterface` — `backend/adapters/telecom/TelecomAdapterInterface.php` (1,697 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getName()`, `getId()`, `checkBalance()`, `purchaseData()`, `topupAirtime()`, `vendAirtimePin()`, `vendDataPin()`, `processAirtimeSwap()`, `validateSmartcard()`, `renewCable()`, `validateMeter()`, `vendElectricity()`

### `UlamaDataAdapter` — `backend/adapters/telecom/UlamaDataAdapter.php` (102,597 B)
- **URLs in code:** `https://api.example.com`, `https://www.ulamadata.ng`, `https://www.ulamadata.ng/documentation/`
- **Env Vars:** `ULAMADATA_API_KEY`, `ULAMADATA_BASE_URL`
- **Key Methods:** `getName()`, `getId()`, `hasCredentials()`, `fetchDataPlansSnapshot()`, `getNetworkId()`, `getSwapNetworkId()`, `getCableId()`, `getDiscoId()`, `getExamId()`, `checkBalance()`, `topupAirtime()`, `getNetworks()`

### `VtpassAdapter` — `backend/adapters/telecom/VtpassAdapter.php` (28,801 B)
- **URLs in code:** `https://api-service.vtpass.com/api`, `https://api.example.com`, `https://sandbox.vtpass.com/api`
- **Env Vars:** `VTPASS_API_BASE_URL`, `VTPASS_API_KEY`, `VTPASS_BASE_URL`, `VTPASS_ENV`, `VTPASS_PUBLIC_KEY`, `VTPASS_SECRET_KEY`
- **Key Methods:** `getName()`, `getId()`, `checkBalance()`, `purchaseData()`, `topupAirtime()`, `vendAirtimePin()`, `vendDataPin()`, `processAirtimeSwap()`, `validateSmartcard()`, `renewCable()`, `validateMeter()`, `vendElectricity()`

### `TheGreenDomeAdapter` — `backend/adapters/verification/TheGreenDomeAdapter.php` (64,202 B)
- **URLs in code:** `https://thegreendome.com.ng/api`
- **Env Vars:** `THEGREENDOME_API_KEY`, `THEGREENDOME_BASE_URL`
- **Key Methods:** `getName()`, `hasCredentials()`, `getAuthHeaders()`, `getAllAdditionalMappingSpecs()`, `getAdditionalMappingSpec()`, `getCatalogTariffs()`, `getStatusEndpointForService()`, `ping()`, `verify()`, `submitAdditionalService()`, `checkStatus()`

### `TwoSureVerifyAdapter` — `backend/adapters/verification/TwoSureVerifyAdapter.php` (124,646 B)
- **URLs in code:** `https://2sureverify.com`, `https://2sureverify.com/api_docs.php`, `https://api.example.com`
- **Env Vars:** `SUREVERIFY_API_KEY`, `TWOSUREVERIFY_API_KEY`, `TWOSUREVERIFY_BASE_URL`, `TWOSUREVERIFY_WEBHOOK_SECRET`
- **Key Methods:** `getName()`, `hasCredentials()`, `getSupportedSpec()`, `resolveIdentityEndpoint()`, `verify()`, `ping()`, `executeGet()`, `getServicesCatalog()`, `getBvnModificationBanks()`, `getBvnEnrollmentBanks()`, `matchCatalogEntry()`, `getStatusEndpointForService()`

### `VerificationAdapterInterface` — `backend/adapters/verification/VerificationAdapterInterface.php` (371 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getName()`, `verify()`, `ping()`

### `VeripineAdapter` — `backend/adapters/verification/VeripineAdapter.php` (27,378 B)
- **URLs in code:** `https://veripine.com/api`
- **Env Vars:** `VERIPINE_API_KEY`, `VERIPINE_BASE_URL`
- **Key Methods:** `getName()`, `hasCredentials()`, `getAuthHeaders()`, `checkBalance()`, `ping()`, `verify()`, `submitModification()`, `checkStatus()`

### `BaseProviderAdapter` — `backend/services/BaseProviderAdapter.php` (11,268 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** `APP_ENV`, `ENCRYPTION_KEY`, `JWT_SECRET`, `NODE_ENV`
- **Key Methods:** `getCode()`, `getName()`, `getCategory()`, `getBaseUrl()`, `isSandbox()`, `decrypt()`, `encrypt()`, `authenticate()`, `healthCheck()`, `verify()`, `requery()`, `getBalance()`

### `AiAdapterRegistry` — `backend/services/Hacos/Adapters/AiAdapterRegistry.php` (1,138 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `resolve()`, `listCapabilities()`

### `AiProviderAdapterInterface` — `backend/services/Hacos/Adapters/AiProviderAdapterInterface.php` (2,309 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `AnthropicAiAdapter` — `backend/services/Hacos/Adapters/AnthropicAiAdapter.php` (9,568 B)
- **URLs in code:** `https://api.anthropic.com/v1`
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `BaseHttpAiAdapter` — `backend/services/Hacos/Adapters/BaseHttpAiAdapter.php` (8,061 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** *(see file)*

### `GeminiAiAdapter` — `backend/services/Hacos/Adapters/GeminiAiAdapter.php` (12,667 B)
- **URLs in code:** `https://generativelanguage.googleapis.com/v1beta`
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `MockAiAdapter` — `backend/services/Hacos/Adapters/MockAiAdapter.php` (7,019 B)
- **URLs in code:** `https://example.invalid/sandbox-video.mp4`
- **Env Vars:** `APP_ENV`, `HAMBAK_ENV`
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `isProductionEnvironment()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `OpenAiCompatibleAdapter` — `backend/services/Hacos/Adapters/OpenAiCompatibleAdapter.php` (10,212 B)
- **URLs in code:** `https://api.openai.com/v1`
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `RunwareAiAdapter` — `backend/services/Hacos/Adapters/RunwareAiAdapter.php` (23,696 B)
- **URLs in code:** `https://api.runware.ai/v1`
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getVendorType()`, `getCapabilityMatrix()`, `validateRequest()`, `execute()`, `pollTask()`, `healthCheck()`

### `NimcPartnerAdapter` — `backend/services/NimcPartnerAdapter.php` (10,053 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** `APP_ENV`, `NODE_ENV`
- **Key Methods:** `getSupportedServices()`, `queryBalance()`, `verifyCustomer()`, `verifyNin()`, `executeTransaction()`, `queryTransaction()`, `handleWebhook()`

### `RandaAdapter` — `backend/services/RandaAdapter.php` (26,859 B)
- **URLs in code:** `https://api.randaverify.com`, `https://docs.randaverify.com`, `https://randaverify.com`
- **Env Vars:** `APP_ENV`, `NODE_ENV`, `RANDAVERIFY_API_KEY`, `RANDAVERIFY_BASE_URL`, `RANDA_API_KEY`, `RANDA_BASE_URL`
- **Key Methods:** `getCode()`, `getName()`, `getCategory()`, `getEnvironment()`, `isLive()`, `getSupportedServices()`, `authenticate()`, `healthCheck()`, `getBalance()`, `queryBalance()`, `runFixtureTests()`, `isSlipRequired()`

### `ServiceProviderAdapterInterface` — `backend/services/ServiceProviderAdapterInterface.php` (3,570 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** *(resolved via gateway/DB)*
- **Key Methods:** `getCode()`, `getName()`, `getCategory()`, `getSupportedServices()`, `authenticate()`, `healthCheck()`, `verify()`, `requery()`, `getBalance()`, `getDocument()`, `verifyWebhookSignature()`, `handleWebhook()`

### `TwoSureVerifyAdapter` — `backend/services/TwoSureVerifyAdapter.php` (45,124 B)
- **URLs in code:** `https://2sureverify.com/api/v1`, `https://2sureverify.com/api/v1/`
- **Env Vars:** `2SUREVERIFY_API_KEY`, `2SUREVERIFY_BASE_URL`, `SUREVERIFY_API_KEY`, `TWOSUREVERIFY_API_KEY`, `TWOSUREVERIFY_BASE_URL`
- **Key Methods:** `getCode()`, `getName()`, `getCategory()`, `getEnvironment()`, `isLive()`, `getSupportedServices()`, `mapNinTier()`, `mapNinSlipType()`, `mapPhoneTier()`, `mapBvnTier()`, `authenticate()`, `healthCheck()`

### `UlamadataAdapter` — `backend/services/UlamadataAdapter.php` (18,035 B)
- **URLs in code:** `https://ulamadata.ng/api`
- **Env Vars:** `OLAMICONNECT_API_KEY`, `ULAMADATA_API_KEY`, `ULAMADATA_BASE_URL`
- **Key Methods:** `getCode()`, `getName()`, `getCategory()`, `getSupportedServices()`, `authenticate()`, `queryBalance()`, `resolveNetworkId()`, `getNetworks()`, `getDataPlans()`, `verifyCustomer()`, `executeTransaction()`, `purchaseAirtime()`

### `VeripineAdapter` — `backend/services/VeripineAdapter.php` (35,628 B)
- **URLs in code:** `https://veripine.com/api`, `https://veripine.com/documentation`
- **Env Vars:** `VERIPINE_API_KEY`, `VERIPINE_BASE_URL`
- **Key Methods:** `getSupportedServices()`, `queryBalance()`, `verify()`, `verifyCustomer()`, `executeTransaction()`, `queryTransaction()`, `handleWebhook()`, `verifyNin()`, `searchNinByPhone()`, `trackNin()`, `searchNinDemography()`, `verifyBvn()`

### `VtpassAdapter` — `backend/services/VtpassAdapter.php` (3,843 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** `VTPASS_API_BASE_URL`, `VTPASS_API_KEY`, `VTPASS_BASE_URL`, `VTPASS_PUBLIC_KEY`, `VTPASS_SECRET_KEY`
- **Key Methods:** `getSupportedServices()`, `queryBalance()`, `verifyCustomer()`, `executeTransaction()`, `queryTransaction()`, `handleWebhook()`

### `VtuProviderAdapter` — `backend/services/VtuProviderAdapter.php` (14,348 B)
- **URLs in code:** *(configured via env/DB)*
- **Env Vars:** `APP_ENV`, `NODE_ENV`
- **Key Methods:** `getSupportedServices()`, `queryBalance()`, `verifyCustomer()`, `fulfillAirtime()`, `executeTransaction()`, `queryTransaction()`, `handleWebhook()`

