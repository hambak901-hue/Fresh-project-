# School & Agent Bulk NECO NCEE Registration Specification

**Actors:** Verified Primary Schools / Tutorial Centres / Agents operating under existing HAMBAK accounts (`customer` / `agent` roles) linked to an optional `school_profiles` record.  
**Core Capability:** Manage `2..500` candidates in one structured workspace with mixed manual entry, Excel bulk import, bulk multi-passport matching, partial/selected-candidate payment, independent per-candidate fulfilment progress (`X of N` completed), ZIP Photo Card export, and printable school reports.

---

## 1. School Account Model (Unified Auth — No Separate Login)
- **Zero Separate Auth System:** Schools sign in through standard HAMBAK Login/Registration + Email Verification + Transaction PIN.
- **School Profile (`school_profiles`):**
  - First-time bulk users complete a one-time **School / Institution Profile** card (`School Name`, `School Type`, `NECO School Code` optional, `Principal Name`, `Coordinator Name`, `Coordinator Phone`, `Coordinator Email`, `State`, `LGA`, `Address`).
  - Profile auto-populates `primary_school_name`, default `exam_country`/`exam_state`/`exam_lga`, and contact details for new bulk candidates (editable per candidate if needed).
  - Admin console can view and mark `school_profiles.verification_status` (`verified` / `suspended`).

---

## 2. Draft Batch Workspace Lifecycle

### 2.1 Creating & Populating a Draft Batch
1. School creates a new draft batch (`registration_type = 'school_bulk'`, e.g., `"Primary 6 Cohort A - 2027"`), inheriting active `neco_exam_sessions`.
2. School can add candidates using **three interchangeable methods** within the same draft batch:
   - **Method A — Manual Inline Row Form:** Add/edit individual candidates in the interactive table.
   - **Method B — Excel / CSV Bulk Import:** Download official template, fill locally, upload `.xlsx`/`.csv` with dry-run validation & commit (see `EXCEL_AND_PASSPORT_IMPORT_SPECIFICATION.md`).
   - **Method C — Combined Workflow:** Import 150 rows via Excel, fix 6 flagged rows inline, and upload all 150 passports in batches of 20–30 files.
3. **Batch Summary KPI Strip (Live in Draft):**
   - `Total Rows` | `Ready to Pay (Valid + Passport)` | `Needs Fix` | `Missing Passport` | `Estimated Cost`.

### 2.2 Candidate Validation States
Every candidate row evaluates continuously via `NecoValidationService`:
- `valid`: All required fields pass (Sept 10+ DOB, valid 11-digit NIN without duplicate in session, valid State/LGA, active open centre with capacity, 6 unique geopolitical Unity Colleges) AND valid `<1MB` passport linked.
- `needs_passport`: Biodata/choices pass validation, awaiting `<1MB` passport match.
- `invalid`: One or more field/eligibility/duplicate errors stored in `validation_errors` JSON array with exact column & message (e.g., `"Row 14: Candidate DOB 2018-04-12 will be 9 years old in Sept 2027 (minimum 10 years required)."`).

---

## 3. Selected-Candidate & Partial Batch Payment Architecture
Schools frequently have some students pay fees earlier than others or have a few rows awaiting passport photos. The system must NOT force all-or-nothing payment:

1. **Candidate Selection:** Inside the draft batch UI, coordinator selects checkboxes for any subset of `valid` (`payment_status = 'unpaid'`) candidates (`1..N`, with quick-select `"Select All Ready Candidates (M)"`).
2. **Clean Batch-Split Submission Rule (Recommended Design):**
   - Suppose Draft Batch `#DRAFT-001` holds `100` candidates: `85` are `valid` and selected for payment, `15` are `needs_passport` / `invalid`.
   - Upon PIN confirmation + atomic wallet debit for the `85` selected candidates:
     - Server creates a **committed submitted batch** (`NECO-2027-000142`, `status = 'pending'`, `total_candidates = 85`, `paid_candidates = 85`) in `neco_registration_batches`.
     - Server moves those `85` candidate rows (`batch_id = committed_batch.id`, `payment_status = 'paid'`, `fulfilment_status = 'pending'`) inside the same SQL transaction, reserving exact slots on their respective `neco_exam_centres`.
     - The remaining `15` unpaid candidates stay intact inside `#DRAFT-001` (`status = 'draft'`) so the school can fix missing passports/NINs and submit them later as batch `NECO-2027-000143` without losing any work!
   - **Why This Design Works Best:** Every paid batch entering HAMBAK MANUAL has `100% paid` candidates, crisp SLA timers, clean operator assignment, unambiguous refund totals, and zero mutable draft interference while staff work on paid registrations.

---

## 4. Tracking Paid Bulk Batches, Partial Clarifications & Partial Completion
1. **Batch-Level Progress Bar:** Shows live breakdown (`45/85 Photo Cards Released`, `38 Processing`, `2 Action Required`).
2. **Per-Candidate Query (`query_required`):** If Candidate #23 of 85 has a blurred passport or NIN mismatch on `ncee.neco.gov.ng`, staff flags **only Candidate #23** (and puts the batch header in attention/query visibility) without halting portal registration for the other 84 candidates! School uploads Candidate #23's replacement passport directly on that row.
3. **Per-Candidate Cancellation / Refund:** If Candidate #67 cannot be registered (e.g., duplicate already registered elsewhere on NECO or unresolvable issue), authorized staff can reject/refund **that specific candidate** via `RefundGuardService` (`unit_price` credited back to school wallet) while the remaining 84 candidates complete normally.
4. **Deliverables & School Reports:**
   - **Individual Download:** Click any completed candidate row to download their Photo Card PDF/Image.
   - **Bulk ZIP Download:** One-click `"Download All Released Photo Cards (.zip)"` containing neatly named files (`{candidate_ref}_{surname}_{first_name}_{neco_exam_number}.pdf`).
   - **School Summary Report:** Filterable report (Browser Print / PDF / formula-safe CSV) showing Candidate Ref, Full Name, Gender, DOB, NIN (`****1234`), Exam Centre, 6 Unity College Choices, Payment Ref, Amount Paid/Refunded, Fulfilment Status, and Official NECO Examination Number.
