# Admin & HAMBAK MANUAL Fulfilment Specification — NECO NCEE

**Integration Target:** Existing `SuperAdminDashboard.tsx` → `HambakManualDashboard.tsx` → `ManualApplicationWorkspace.tsx` (`HambakManualController.php`, Domain `'neco_ncee'`)

---

## 1. Unified Admin Integration & Permission Enforcement
- **Zero Separate Admin Dashboard:** NECO manual orders appear natively alongside `nin_modification`, `bvn_modification`, `enrolment`, `verification`, and `additional_service` inside the existing **HAMBAK ADMIN DASHBOARD → HAMBAK MANUAL** menu:
  - `Overview`, `Application Queue`, `My Assigned Applications`, `Unassigned Applications`, `Document Review`, `Customer Information Requests`, `Result Verification`, `Completion Approval`, `Completed Applications`, `Rejected / Cancelled Applications`, `Application History`, `Staff Workload`.
- **Mandatory Backend RBAC (`Auth.php` + `HambakManualController.php`):**
  - `manual_fulfilment.view` — view queue & assigned batches (non-supervisors only inspect assigned or unassigned batches)
  - `manual_fulfilment.claim` — claim unassigned batch / accept assignment
  - `manual_fulfilment.assign` — supervisor assign/reassign batch to staff
  - `manual_fulfilment.process` — download candidate pack/passports, record NECO Remita quota/RRR reference, mark portal entry progress
  - `manual_fulfilment.query` — raise batch or candidate-level clarification (`query_required`)
  - `manual_fulfilment.upload_result` — upload per-candidate NECO Photo Card + NECO Examination Number
  - `manual_fulfilment.verify_result` — independent maker-checker verification (`verifier_id !== uploader_id` unless `superadmin`)
  - `manual_fulfilment.approve` + `SENIOR_APPROVAL_ROLES` (`manager`, `admin`, `superadmin`) — approve batch/candidate completion & release Photo Cards
  - `manual_fulfilment.reject` / `.cancel` — reject/cancel candidate or batch + trigger atomic refund.

---

## 2. Operator Manual Portal Fulfilment Workflow

### Step 1: Claim & Document Pre-Review
1. Operator opens NECO batch in `Unassigned Applications` and clicks **Claim** (`POST /api/admin/manual-fulfilment/orders/neco_ncee/:batchId/claim`).
2. Workspace displays:
   - School/Customer contact summary & SLA countdown (`sla_due_at`)
   - Candidate roster (`1..N`) with Passport thumbnails (`GET /api/neco/passport/:docId`), validation badges, 6 Unity College picks, and Exam Centre (`centre_code`, remaining capacity)
   - **Document Review Checklist** (`document_review_checklist` JSON): Verify passports have plain white background & clarity, confirm centre still has slots on `ncee.neco.gov.ng`, verify NIN format.

### Step 2: Purchasing Official Quota & Submitting on `ncee.neco.gov.ng`
1. Operator transitions batch to `processing` and optionally logs **NECO Remita Quota Reference (`remita_rrr` / `neco_quota_reference`)** + exact number of quota slots purchased (`₦5,940 × candidates`) inside internal notes/batch metadata.
2. Operator uses **Download Operator Data Sheet (CSV/JSON-safe)** + **Download Passports ZIP** from `ManualApplicationWorkspace` to efficiently submit each candidate on `https://ncee.neco.gov.ng/`.
   - **Security Guard:** Exported operator sheets mask sensitive audit columns when needed, pass all text values through `csvSafeCell()`, and never expose plaintext NIN in general audit logs (`AdminAuditService`).

### Step 3: Query / Clarification Handling (`query_required`)
- If `ncee.neco.gov.ng` rejects a candidate (e.g., blurred passport, centre hit 250 capacity, NIN/DOB discrepancy):
  - Operator raises `request-clarification` specifying affected `candidate_id`(s), correction instructions, and `clarification_deadline`.
  - Customer receives notification (`CustomerNotificationDispatcher`) and submits replacement passport or updated field via `submit-info`.
  - Operator reviews submission (`review-clarification`) and resumes `processing`.

### Step 4: Photo Card Upload (`upload-result`)
- For each registered candidate, operator enters `neco_exam_number` and uploads the official **NECO Candidate Photo Card** (PDF or high-res PNG/JPG):
  - **Mode A (Single Upload):** Upload directly on the candidate row (`candidate_id` targeted).
  - **Mode B (Bulk Photo Card Upload):** Upload multiple Photo Card files or a ZIP archive named by `{candidate_ref}` / `{neco_exam_number}`; server auto-matches files to candidates for operator confirmation before saving into `identity_result_documents` (`domain = 'neco_ncee'`, `verification_status = 'pending_verification'`, `release_status = 'locked'`).

### Step 5: Independent Maker-Checker Verification & Senior Completion Approval
1. **Verify Result (`verify-result`):**
   - A **different authorized reviewer** checks each uploaded Photo Card against the candidate's name, photo, exam centre, and `neco_exam_number`.
   - Enforces `uploaded_by !== reviewer_id` (except `superadmin`). Marks candidate & `identity_result_documents.verification_status = 'verified'` (or `'rejected'` forcing operator re-upload).
2. **Completion Approval (`approve-completion`):**
   - Senior authorized role (`manager`, `admin`, `superadmin`, not uploader/verifier unless `superadmin`) approves completion:
   - **Batch Completion Gate:** All active non-cancelled/non-refunded paid candidates in the batch MUST have `result_document_id`, verified SHA-256 checksum on disk, and `result_verification_status = 'verified'`.
   - **Note on Partial Release (Optional School UX):** Completed, verified, senior-approved candidates inside a long-running large batch can either be approved per-milestone or upon batch completion; in **every** case, `release_status = 'released'` occurs ONLY after senior approval + `ResultDocumentService::validateAndReleaseForCompletion()`.

---

## 3. NECO Catalog & Centre Governance (Admin Console)
Superadmin/Admin settings tab provides CRUD for:
- **`neco_exam_sessions`:** Session open/close dates, Sept age cutoff date, official NECO fee (`₦5,940.00`), customer individual selling price, customer bulk selling price per candidate, internal fulfilment cost, SLA hours.
- **`neco_exam_centres`:** CSV import/update of official NCEE centres, `portal_status` toggle (`open`, `nearly_full`, `full_locked`) when operators spot a centre locking on `ncee.neco.gov.ng`.
- **`neco_unity_colleges`:** Active Unity Colleges mapped to the 6 geopolitical zones.
