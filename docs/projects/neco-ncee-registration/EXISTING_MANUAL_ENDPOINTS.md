# Existing Manual Fulfilment, Wallet & Admin Endpoints Inventory

**Verified Source:** `/backend/index.php` (737 lines) and `/backend/core/Auth.php` (617 lines)

---

## 1. Existing Customer Manual Service Endpoints (Reference Patterns)

### A. Identity Modifications (`ModificationController.php`)
- `GET /api/modifications/services` — Active NIN/BVN modification services + tiers (`Auth::requireVerifiedEmail()`)
- `GET /api/modifications/bvn-types` — Active BVN enrolment/modification types
- `POST /api/modifications/upload-document` — Pre-submit supporting document upload (`uploaded_documents`)
- `GET /api/modifications/document/:id` — Owner/staff secure inline stream
- `POST /api/modifications/submit` — Consent + idempotency + schema validation + KYC + PIN + atomic wallet debit + manual routing
- `GET /api/modifications/history` — Customer's modification requests
- `GET /api/modifications/:id/status` — Detailed status, history & clarification timeline
- `GET /api/modifications/:id/result-document` — Authenticated result download (gated by `release_status === 'released'`)
- `POST /api/modifications/:id/poll` — Provider status poll (for async provider orders)
- `POST /api/modifications/:id/submit-info` — Customer clarification reply + optional attachment

### B. Enrolment Orders (`EnrolmentController.php`)
- `GET /api/enrolments/services`
- `POST /api/enrolments/upload-document`
- `GET /api/enrolments/document/:id`
- `GET /api/enrolments/sample/:id`
- `POST /api/enrolments/submit`
- `GET /api/enrolments/history`
- `GET /api/enrolments/:id/status`
- `GET /api/enrolments/:id/result-document`
- `POST /api/enrolments/:id/submit-info`

### C. Additional Services (`AdditionalServicesController.php`)
- `GET /api/additional-services/catalog`
- `POST /api/additional-services/upload`
- `GET /api/additional-services/document/:id`
- `GET /api/additional-services/:id/result-document`
- `POST /api/additional-services/submit`
- `GET /api/additional-services/history`
- `GET /api/additional-services/:id/status`
- `POST /api/additional-services/:id/submit-info`

### D. Customer Self-Cancellation (`HambakManualController.php`)
- `POST /api/manual-orders/:domain/:id/cancel` — Cancels unclaimed/unassigned `pending` order and triggers atomic refund via `RefundGuardService` + `WalletService`.

---

## 2. Existing HAMBAK MANUAL Admin & Staff Desk (`HambakManualController.php`)

All endpoints require verified console session (`support`, `staff`, `manager`, `admin`, `superadmin`) plus exact `manual_fulfilment.*` RBAC permission check:

| Endpoint | HTTP | Purpose | Required Permission / Role |
|---|---|---|---|
| `/api/admin/manual-fulfilment/orders` | GET | Queue & KPI counters across domains (`all`, `nin_modification`, `bvn_modification`, `additional_service`, `enrolment`, `verification`; **will add `neco_ncee`**) | `manual_fulfilment.view` |
| `/api/admin/manual-fulfilment/orders/:domain/:id` | GET | Full workspace inspection (biodata, documents, checklist, notes, assignment & status history, result verification state) | `manual_fulfilment.view` (scoped if operator-only) |
| `/api/admin/manual-fulfilment/orders/:domain/:id/claim` | POST | Staff self-claims unassigned queue item | `manual_fulfilment.claim` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/assign` | POST | Supervisor assigns/reassigns order to staff | `manual_fulfilment.assign` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/accept` | POST | Assigned staff accepts/acknowledges assignment | `manual_fulfilment.claim` / assignee |
| `/api/admin/manual-fulfilment/orders/:domain/:id/notes` | GET/POST | Read or post private operator notes (`manual_fulfilment_notes`) | `manual_fulfilment.view` / `.process` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/checklist` | POST | Update supporting document review checklist | `manual_fulfilment.process` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/request-clarification` | POST | Move order to `query_required` with customer instructions & optional deadline | `manual_fulfilment.query` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/review-clarification` | POST | Resume `processing` after customer submits clarification | `manual_fulfilment.process` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/status` | POST | Update working fulfilment status (`under_review`, `processing`, etc.) | `manual_fulfilment.process` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/upload-result` | POST | Upload output document (`identity_result_documents`, status `pending_verification`, `locked`) | `manual_fulfilment.upload_result` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/verify-result` | POST | Maker-checker verification (`uploader !== verifier` unless `superadmin`) | `manual_fulfilment.verify_result` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/approve-completion` | POST | Senior completion approval (`manager`, `admin`, `superadmin`); releases doc & notifies customer | `manual_fulfilment.approve` + senior role |
| `/api/admin/manual-fulfilment/orders/:domain/:id/reject` | POST | Reject order with mandatory reason + optional atomic wallet refund | `manual_fulfilment.reject` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/cancel` | POST | Cancel order + optional atomic wallet refund | `manual_fulfilment.cancel` |
| `/api/admin/manual-fulfilment/orders/:domain/:id/history` | GET | Combined status, assignment & audit timeline | `manual_fulfilment.view` |

---

## 3. Existing Routing, Cost & Wallet Endpoints
- **Routing & Manual Cost Config (`/backend/controllers/AdminController.php`):**
  - `GET /api/admin/routing/services`, `PUT /api/admin/routing/services/:key`
  - `GET /api/admin/routing/audit-logs`
  - `GET/POST/PUT/DELETE /api/admin/routing/provider-mappings(/:id)`
  - `GET /api/admin/manual-costs`, `PUT /api/admin/manual-costs/:key`
- **Wallet & Payments (`/backend/controllers/WalletController.php`):**
  - `GET /api/wallet/summary`, `/api/wallet/transactions`, `/api/wallet/statement`, `/api/wallet/gateways`
  - `POST /api/wallet/fund/initiate`, `GET/POST /api/wallet/fund/verify`
  - `POST /api/wallet/paystack/webhook`, `/api/wallet/flutterwave/webhook`
  - `GET/POST /api/wallet/virtual-account` (Paystack DVA)

---

## 4. Implemented Phase 1 & Planned Phase 2–6 NECO NCEE Endpoints
- **Implemented in Phase 1 (`/backend/controllers/NecoNceeController.php` & `/backend/index.php`):**
  - `GET /api/neco/config` — Returns NECO service catalog routing (`NECO_NCEE_REGISTRATION`, `neco_ncee_individual`, `neco_ncee_bulk`), active sessions, Unity Colleges, and Exam Centres (`Auth::requireVerifiedEmail()`).
  - `GET /api/neco/sessions` — Lists configured `neco_exam_sessions` (`status <> 'archived'`).
  - `POST /api/neco/applications/individual` — Creates independent individual candidate draft (`batch_id = NULL`, encrypted NIN, HAMBAK MANUAL routing snapshot, audit history; zero wallet debit in Phase 1).
  - `GET /api/neco/applications` & `GET /api/neco/applications/:id` — Lists/retrieves caller-owned candidate applications (masked NIN + customer-visible status history).
  - `GET/POST/PUT /api/neco/school-profile` — Registers/updates authenticated user's `school_profiles` row.
  - `POST /api/neco/batches`, `GET /api/neco/batches`, `GET /api/neco/batches/:id` — Creates/lists/inspects caller-owned school bulk batches (`NCEE-BLK-*`).
  - `POST /api/neco/batches/:id/candidates` & `GET /api/neco/batches/:id/candidates` — Appends single or multiple independent candidate rows to owned draft batch inside row-locked transaction.
  - `GET/POST/PUT /api/admin/neco/sessions`, `GET/POST /api/admin/neco/unity-colleges`, `GET/POST /api/admin/neco/exam-centres` — Admin configuration endpoints (`Auth::requirePermission(..., 'services')`).
  - `HambakManualController` + `ResultDocumentService` extended with `'neco_ncee'` domain recognition (`neco_registration_batches`, `neco_status_history`, `/api/neco/batches/:id/photocards-zip` target).
- **Deferred to Phases 2–6 (Not Yet Active):**
  - Excel (`.xlsx`/`.csv`) template download, dry-run parser & import commit (`Phase 2`/`3`).
  - Multi-passport upload & matching (`Phase 2`/`3`).
  - Atomic wallet checkout, transaction PIN & selected-candidate payment split (`Phase 3`).
  - Photocard PDF download, batch ZIP streaming & notification dispatcher hooks (`Phase 6`).
