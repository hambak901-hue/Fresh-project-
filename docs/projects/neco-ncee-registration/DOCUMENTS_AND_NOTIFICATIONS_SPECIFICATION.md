# Documents, Private Storage & Notifications Specification — NECO NCEE

**Authoritative Foundations Reused:** Phase 6B–6E `ResultDocumentService` (`PRIVATE_STORAGE_ROOT`, SHA-256 verification, version superseding, release gate) and `CustomerNotificationDispatcher` (`event_key` deduplication across `notifications`, `customer_messages`, `MailService`).

---

## 1. Private Storage Layout & Isolation
All NECO candidate passports and official NECO Photo Cards MUST reside inside the resolved private storage root (`PRIVATE_STORAGE_ROOT` / `STAGING_PRIVATE_STORAGE_ROOT` outside Apache `DOCUMENT_ROOT`):

```
<PRIVATE_STORAGE_ROOT>/
├── .htaccess                  # Require all denied / Deny from all
├── index.php                  # HTTP 403 blocker
├── uploads/                   # Existing supporting docs
├── results/                   # Existing NIN/BVN/enrolment results
├── neco_uploads/              # NEW: NECO candidate passports & bulk Excel temp staging
│   ├── passports/{YYYY}/{MM}/{uuid}.jpg|png
│   └── imports/{YYYY}/{MM}/{uuid}.xlsx|csv   (purged or retained strictly private)
└── neco_results/              # NEW: NECO Candidate Photo Cards
    └── photocards/{YYYY}/{MM}/{batch_id}/{uuid}.pdf|jpg|png
```

- **Zero Public Links:** No symlink or public URL may ever point inside `neco_uploads` or `neco_results`. Every preview/download flows through authenticated PHP endpoints (`X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`).

---

## 2. Passport & Photo Card Security Validation

### 2.1 Candidate Passports (`neco_uploads`)
- Accepted formats: `image/jpeg`, `image/png` only (magic bytes + `finfo` + PHP GD `getimagesizefromstring()` & `imagecreatefromstring()`).
- Size bounds: `10,240` bytes (`10 KB`) minimum to `1,024,000` bytes (`< 1 MB`) maximum.
- Filename hygiene: Original filename sanitized for metadata (`uploaded_documents.original_name`), stored under pure UUIDv4 filename (`stored_name`) so candidate NINs or student names never leak on disk.
- Script/polyglot defence: Block `<?php`, `<svg`, `<script`, `<html`, double extensions (`*.php.jpg`). Compute SHA-256 (`sha256_hash`).

### 2.2 Official NECO Photo Cards (`neco_results`)
- Accepted formats: `application/pdf` (`validatePdfBytes()` requiring `%PDF-`, `endobj`, `%%EOF`, max 15 MB) OR high-resolution `image/jpeg` / `image/png` (verified via GD, max 5 MB).
- Stored in `identity_result_documents` with:
  - `domain = 'neco_ncee'`
  - `record_id = candidate_id` *(enables exact 1:1 versioning, verification & release gate per candidate!)*
  - `version_number`, `is_current`, `supersedes_document_id`
  - `verification_status`: starts `'pending_verification'`, transitions to `'verified'` or `'rejected'`/`'superseded'`
  - `release_status`: strictly `'locked'` until senior completion approval passes `ResultDocumentService::validateAndReleaseForCompletion()` (re-reads disk bytes, verifies `sha256_hash` matches DB, flips `release_status = 'released'`, sets `released_at`).

---

## 3. Authenticated Download & Bulk ZIP Streaming
1. **Single Passport Preview (`GET /api/neco/passport/:docId`):**
   - Authorized ONLY if caller is the owning `user_id` OR verified console staff with `manual_fulfilment.view` permission (+ record assignment scope).
2. **Single Photo Card Download (`GET /api/neco/candidates/:candId/photocard`):**
   - Checks caller ownership OR console staff authorization.
   - **Customer Release Gate:** If caller is portal customer/school/agent, strictly enforces `candidate.fulfilment_status === 'completed'`, `doc.release_status === 'released'`, `doc.verification_status === 'verified'`, and verifies disk file SHA-256 integrity before streaming (`Content-Disposition: attachment; filename="NECO_PhotoCard_{candidate_ref}.pdf"`).
3. **School Bulk Photo Card ZIP (`GET /api/neco/batches/:id/photocards-zip`):**
   - Streams only candidates in that batch owned by caller where `release_status === 'released'` and checksum passes.
   - Builds temporary archive in `<PRIVATE_STORAGE_ROOT>/.tmp/`, streams to client, and `unlink()`s temp file immediately in `finally {}` block.

---

## 4. Deduplicated Notification Matrix (`CustomerNotificationDispatcher`)

| Event | Trigger | `event_key` Format | Channels |
|---|---|---|---|
| **Batch Paid & Queued** | Atomic payment commit | `neco_submitted_{payment_id}` | In-app + Inbox + Email |
| **Clarification Required** | Staff raises `query_required` | `neco_query_{batch_id}_{query_seq}` | In-app + Inbox + Email (with deadline & affected candidates) |
| **Candidate Photo Card Released** | Senior completion approval | `neco_cand_done_{candidate_id}_{doc_v}` | In-app + optional batch summary |
| **Entire Batch Completed** | All active paid candidates completed & released | `neco_batch_done_{batch_id}_v{n}` | In-app + Inbox + Email ("Download Photo Cards") |
| **Candidate / Batch Cancelled or Rejected & Refunded** | Atomic refund committed | `neco_refund_{refund_reference}` | In-app + Inbox + Email (exact NGN refund amount + ledger ref) |

- Every notification checks existing `(user_id, event_key)` uniqueness so retries or repeated webhook/cron runs never spam customers.
