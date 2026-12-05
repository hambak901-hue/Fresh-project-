# Excel Bulk Import & Multi-Passport Upload Specification

**Hosting Constraint:** Zero Composer CLI dependency and zero Node.js server dependency in production. Must execute cleanly on standard cPanel **PHP 8.1+** using built-in `ext-zip` (`ZipArchive`), `ext-xml` (`SimpleXML` / `XMLReader`), and `ext-gd`. *(Client-side `.xlsx` preview libraries may optionally enrich UX, but all authoritative parsing and validation MUST run server-side in PHP.)*

---

## 1. Downloadable Import Template (`GET /api/neco/template?format=xlsx|csv`) — *Implemented in `NecoExcelParserService`*
- Offered in both **`.xlsx`** (generated cleanly in pure PHP via `ZipArchive` OpenXML worksheet — `Sheet 1: Candidates_Import` with Text `@` formatting on leading-zero columns & 500 pre-formatted rows + `Sheet 2: Reference_Codes` with live session metadata, active Exam Centres, 6-zone Unity Colleges, and official Nigeria states) and **`.csv`** fallback.
- **Exact Implemented Columns (Row 1 Header — 25 columns in `NecoExcelParserService::TEMPLATE_COLUMNS`):**
  1. `serial_no` (Optional school row reference used for passport auto-matching, e.g., `001`, `002`)
  2. `surname` (Required)
  3. `first_name` (Required)
  4. `middle_name` (Optional)
  5. `gender` (`M` or `F` / `Male` or `Female`)
  6. `date_of_birth` (`YYYY-MM-DD`, ISO normalized; accepts common Excel date serials & `DD/MM/YYYY`)
  7. `nin` (11-digit string; Excel template formats column as Text `@` so leading zeros are never stripped)
  8. `state_of_origin`
  9. `lga_of_origin`
  10. `residence_state`
  11. `residence_lga`
  12. `primary_school_name`
  13. `contact_address`
  14. `parent_phone`
  15. `guardian_name`
  16. `guardian_email`
  17. `disability_status` (`None` default)
  18. `exam_centre_code` (or exact `centre_name` in active session)
  19. `choice_nc_code` (North-Central Unity College code)
  20. `choice_ne_code` (North-East Unity College code)
  21. `choice_nw_code` (North-West Unity College code)
  22. `choice_se_code` (South-East Unity College code)
  23. `choice_ss_code` (South-South Unity College code)
  24. `choice_sw_code` (South-West Unity College code)
  25. `passport_filename` (Optional exact filename e.g. `001_adebayo_tunde.jpg` for instant auto-linking)

---

## 2. Secure Pure-PHP `.xlsx` / `.csv` Parser (`NecoExcelParserService`)
1. **Strict Resource & Security Limits:**
   - Allowed MIME/extensions: `.xlsx` (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`) and `.csv` (`text/plain`, `text/csv`). **Reject `.xls` binary macros, `.xlsm`, and formula-heavy workbooks.**
   - Max compressed file size: `5 MB`.
   - Max rows per import: `500` candidate rows (hard cap prevents PHP execution timeout on shared hosting).
   - **Anti-Zip-Bomb Protection:** Inspect `ZipArchive::statIndex()` uncompressed entry sizes before reading `xl/sharedStrings.xml` and `xl/worksheets/sheet1.xml`; abort if total uncompressed XML exceeds `25 MB` or compression ratio > `50:1`.
   - **Anti-XXE Protection:** Enable `libxml_use_internal_errors(true)` and strictly disable external entity/network loading (`LIBXML_NONET | LIBXML_NOCDATA`, reject any XML containing `<!DOCTYPE` or `<!ENTITY` before parsing).
   - **Formula Injection Neutralization:** Strip or reject leading spreadsheet formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`) on text fields at ingestion, and wrap all exported cells through `csvSafeCell()` on download.
2. **Dry-Run Preview Before Commit:**
   - Step 1 (`mode=preview` or atomic `import-excel` returning validation summary): Parses all rows, resolves Unity College codes & Centre codes, runs `NecoValidationService` on every row, detects duplicate NINs within the spreadsheet AND against existing paid candidates in the same `session_id`, and returns structured JSON:
     - `total_rows`, `valid_count`, `invalid_count`
     - `rows[]`: normalized candidate object + `status` (`valid` | `invalid`) + `errors[]` (`field`, `message`).
   - Step 2: School commits valid/editable draft rows into `neco_candidates` (`validation_status = 'needs_passport'` or `'invalid'`) where invalid rows remain highlighted in red for one-click inline editing.

---

## 3. Multiple Passport Upload & Matching Specification

### 3.1 cPanel PHP Upload Constraints & Chunked Upload Design
- Standard cPanel PHP defaults often enforce `max_file_uploads = 20` and `post_max_size = 8M–32M`.
- **Mandatory Solution:** Frontend multi-passport uploader automatically chunks selected images into **batches of 10 files (or < 5 MB per request)** sequentially (`2..3` concurrent max), displaying real-time progress (`Uploaded 45 / 120 passports`) — guaranteeing reliability for 300+ student cohorts without hitting PHP `max_file_uploads` or `post_max_size` limits!
- *(Optional Phase 2 enhancement: also accept a `.zip` passport bundle unpacked safely via `ZipArchive` with strict per-entry extension, `<1MB`, max `500` entries, and GD validation).*

### 3.2 Per-Image Validation Rules (`ResultDocumentService` + `NecoValidationService`)
- Allowed formats: `.jpg`, `.jpeg`, `.png` only (verified via `finfo`, magic bytes, and PHP GD `getimagesizefromstring()` + `imagecreatefromstring()`).
- Size rule: `10 KB <= size < 1 MB` (`1,024,000` bytes hard ceiling per official NECO portal manual).
- Dimension rule: `150x150` px minimum up to `2500x2500` px; non-corrupt RGB/truecolor image.
- Malware & spoofing blocks: reject double extensions (`photo.php.jpg`), `<svg`, `<?php`, `<script`, `<html`.
- Stored outside web `DOCUMENT_ROOT` in `PRIVATE_STORAGE_ROOT/neco_uploads/passports/` with SHA-256 hash in `uploaded_documents`.

### 3.3 Auto-Matching & Manual Fallback UI
When batch passports are uploaded:
1. **Priority 1 — Exact `passport_filename` Match:** Matches `neco_candidates.passport_filename` (case-insensitive basename).
2. **Priority 2 — `serial_no` / `candidate_ref` Prefix Match:** e.g., `001.jpg`, `001_suleiman.png`, or `NC-2027-000142-001.jpg`.
3. **Priority 3 — `NIN` Filename Match (Optional):** Only if filename strictly equals 11-digit NIN (`12345678901.jpg`); immediately renames stored filename to random UUID on disk so NIN is never exposed in filenames!
4. **Priority 4 — Normalized Name Token Match:** Exact single unambiguous match on `surname_firstname`.
5. **Unmatched Queue UI:** Any remaining unmatched thumbnails appear in a side-by-side **Visual Passport Assigner** where coordinator clicks a thumbnail and selects the candidate row (`Unmatched: 4` → `0`).
6. **Duplicate Photo Warning:** Compare SHA-256 hashes within the same batch; warn loudly if the identical passport image file is linked to two different candidates.
