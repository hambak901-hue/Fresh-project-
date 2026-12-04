# Official NECO NCEE Requirements & Operational Specification

**Verified Primary Sources:**
- NECO Official NCEE Overview: `https://neco.gov.ng/exams/ncee`
- NECO Official NCEE Portal: `https://ncee.neco.gov.ng/`
- Official NECO National Common Entrance Examination Registration Portal Manual (`https://neco.gov.ng/NATIONAL%20COMMON%20ENTRANCE%20EXAMINATION%20Registration%20Portal%20Manual.pdf`)

> **Verification Discipline:** Items below are strictly separated into **(1) Verified Official Facts**, **(2) Derived Platform Rules**, and **(3) Unresolved Items Requiring Live Portal/Owner Confirmation Before Phase 1/2**.

---

## 1. Exam Purpose & Governance (Verified)
- **Examination:** National Common Entrance Examination (NCEE) conducted by the National Examinations Council (NECO).
- **Admission Scope:** Selection into Junior Secondary School 1 (JSS 1) across Federal Government Unity Colleges nationwide.
- **Admission Quota Basis (Official):** 60% National Merit, 30% Equality of States (State of Origin), 10% Exigency.
- **Eligibility Rule (Official):** Strictly open to final-year pupils of Primary Schools (Primary 6) who **will be at least 10 years old by September of the examination year** (`candidate_dob` validation against exam session cutoff year/month).

---

## 2. Official Fee & Quota Purchase Workflow (Verified)
- **Official Portal Account Setup (`ncee.neco.gov.ng`):**
  - Registration requires an activated portal account (Surname, First Name, Middle Name, Phone Number, Email as username, Country of Examination e.g. Nigeria / Togo / Benin Republic, Password) + email activation link.
- **Official Fee (`ncee.neco.gov.ng` Portal Manual):**
  - **₦5,940.00 per candidate** (Pay-as-You-Go quota model: *"Purchase Quota"*).
  - Payment runs exclusively through **Remita (NECO Treasury Single Account / TSA)** supporting Card, Bank Branch, USSD, Internet Banking, Wallet, and eNaira. Direct bank transfers outside Remita TSA are prohibited by NECO.
  - **HAMBAK Cost Separation:** ₦5,940.00 is HAMBAK's **official external NECO portal quota cost**, NOT the customer retail price. Customer selling price and HAMBAK manual handling cost remain configurable per exam session / service SKU.
- **Operator Fulfilment Sequence on Official Portal:**
  1. Log into HAMBAK's authorized NECO NCEE portal account.
  2. Click **Purchase Quota**, enter candidate count, pay exact Remita TSA invoice (`₦5,940 × count`), confirm quota credit.
  3. Open **Register Candidate** form (`Pay-as-You-Go` quota deducted 1 per completed candidate registration).
  4. Enter validated biodata, NIN, school, centre, 6 Unity College choices, disability/special needs declaration, and upload passport photograph.
  5. Submit candidate and download/print official **Candidate Photo Card**.

---

## 3. Candidate Required Biodata & Document Rules

| Field / Requirement | Verification Status | Rule & Constraint |
|---|---|---|
| Surname, First Name, Middle Name | Verified (Portal Manual / Standards) | Required (`Middle Name` optional if candidate has none; verify portal requirement). Must match official identity records. |
| Gender | Verified | Male / Female (`M` / `F`). |
| Date of Birth | Verified | **Must be >= 10 years old by September of exam year.** Server & client must compute age at `YYYY-09-30` (or exact Sept 1/30 cutoff — confirm with NECO circular). |
| NIN (National Identification Number) | Verified (Recent NECO NCEE Guidelines) | 11-digit numeric string. Required for domestic Nigerian candidates; confirm exception rules (if any) for underage or foreign/diaspora candidates. |
| Passport Photograph | Verified (Portal Manual) | **Plain white background**, unblurred, clear facial visibility, **file size < 1 MB** (recommended safe upload target 10 KB – 950 KB, JPEG/PNG verified via GD). |
| State of Origin & LGA of Origin | Verified | Valid Nigerian State + LGA belonging to that State (used for 30% State Equality quota). |
| Primary School Name & Address | Verified | Name of candidate's current Primary 6 school + contact address. |
| Contact Phone / Parent/Guardian Phone & Email | Derived Operational Best Practice | Required for candidate queries/clarification if school submits bulk or parent submits individual. |
| Examination Country, State, LGA & Centre | Verified | Nigeria or approved foreign centres (e.g., Togo, Benin Republic). |
| **Six (6) Federal Unity College Choices** | Verified | **Exactly 6 choices: strictly 1 Unity College from each of Nigeria's 6 geopolitical zones** (North-Central, North-East, North-West, South-East, South-South, South-West). Same zone cannot be picked twice. |
| Disability / Special Needs | Verified | Explicit declaration (`None` or specific disability category e.g., Visual, Hearing, Physical, etc. for exam accommodation). |

---

## 4. Centre Capacity & Post-Submission Restrictions (Verified)
1. **250-Candidate Centre Cap:** Each Examination Centre has an official maximum limit of **250 candidates**. Once a centre hits 250 on the NECO portal, NECO automatically locks the centre against further registrations.
   - **HAMBAK Protection Rule:** `neco_exam_centres` tracks HAMBAK reserved/committed slot counts AND `portal_reported_status` (`open`, `nearly_full`, `full_locked`) so customers do not pay for dead/full centres. If a centre fills up on `ncee.neco.gov.ng` before manual operator entry completes, operator triggers `query_required` to pick an alternate nearby centre or issues rejection/refund.
2. **Post-Submission Edit Prohibition:** Once finalized on `ncee.neco.gov.ng`, NECO strictly prohibits changing **Examination Centre, Candidate Name, and Passport Photograph simultaneously** (and limits modifications generally).
   - **HAMBAK Gate:** Customers can freely edit candidate drafts before payment/operator submission. Once `processing` starts (operator began portal entry), customer edits are locked unless operator returns `query_required`.
3. **Deliverable Artifact:** **NECO Candidate Photo Card** (PDF / high-resolution image downloaded from NECO portal containing Examination Number, Candidate Photo, Centre Details, and Exam Date/Time). Candidates without their printed Photo Card cannot sit the examination.

---

## 5. Unresolved Official Items Requiring Verification Prior to Phase 1/2
1. **Active Exam Session Dates:** Exact `YYYY` registration open date, late-registration penalty cutoff (if any), and examination date for the upcoming NCEE cycle.
2. **Official Examination Centre Directory:** Live export/copy of exact `Centre Code`, `Centre Name`, `State`, `LGA`, and `Country` directly from `https://ncee.neco.gov.ng/` (since lists update per session).
3. **Complete Official Federal Unity College List (~110–115+ Colleges):** Exact official NECO portal school codes and exact geopolitical zone mapping (`NC`, `NE`, `NW`, `SE`, `SS`, `SW`) for all approved Unity Colleges (including recently added Federal Science & Technical / Federal Government Colleges eligible for JSS 1 NCEE).
4. **Exact Bulk Upload Capabilities on Current `ncee.neco.gov.ng` Portal:** Verify whether current session provides a native Excel bulk uploader for school accounts or requires operator per-candidate submission using purchased quota. (HAMBAK's internal Excel bulk import works identically either way for customer intake, while admin fulfilment accommodates per-candidate entry or batch export.)
5. **Exact September Age Cutoff Day & Foreign/Under-16 NIN Waiver:** Confirm whether `ncee.neco.gov.ng` checks age `>= 10` as of `September 1` or `September 30` of the exam year, and whether foreign examination centres (Togo/Benin) exempt NIN.
6. **Exact Disability Dropdown Enum:** Confirm exact option strings on current portal (`None`, `Blind/Visually Impaired`, `Deaf/Hearing Impaired`, `Albinism`, `Physical`, etc.).
