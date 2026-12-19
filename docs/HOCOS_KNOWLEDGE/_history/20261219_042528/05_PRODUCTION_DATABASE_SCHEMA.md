# 05 — Production Database Schema

> **Last Audited:** `2026-12-18T22:50:34Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

> **Preserved Live Snapshot:** No `--live-audit` JSON was passed to the `2026-12-19T04:24:56Z` static workspace refresh. Retaining last live-verified schema snapshot from `2026-12-18T22:50:34Z` (355 objects, 98 FKs).

## Database Summary `[LIVE-VERIFIED]`
- **Database Name:** `qfqzpeqx_hambak`
- **Engine / Version:** MySQL `8.0.42` (primarily InnoDB)
- **Charset / Collation:** `utf8mb4` / `utf8mb4_0900_ai_ci`
- **SQL Mode:** `STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION`
- **Total Objects:** **355** (353 base tables, **2 views**)
- **Foreign Keys:** **98** | **Triggers:** **0** | **Stored Procedures/Functions:** **0**
- **Migration Tracking Table:** None present in live DB (schema managed by `backend/core/SchemaSync.php` + **130** SQL files in `backend/database/migrations/`).
- **Privacy Guarantee:** Schema metadata and InnoDB approximate row counts ONLY. **Zero** customer rows, passwords, KYC data, or financial records exported.


## Tables by Module Domain
| Domain | Count |
|---|---:|
| Academy (HTDA LMS) | 21 |
| Accounting & Finance | 11 |
| CMS, Website & System Settings | 4 |
| HOCOS AI & Governance | 122 |
| Identity, NIN/BVN, KYC & Manual Desk | 23 |
| NECO / NCEE Exam Portal | 9 |
| Notifications, Comms & Support | 20 |
| Other / Shared | 47 |
| Printing & Orders | 12 |
| Providers, Catalogue & Routing | 21 |
| Referrals & Rewards | 8 |
| Telecom & VTU | 9 |
| Users, Auth, Security & Audit | 37 |
| Wallets, Payments & Ledger | 11 |


---

## Domain: Academy (HTDA LMS) (21 objects)


### `academy_account_invitations` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `application_id` | `varchar(36)` | NO | MUL | - | - |
| `email` | `varchar(191)` | NO | MUL | - | - |
| `full_name` | `varchar(191)` | NO | - | - | - |
| `phone` | `varchar(32)` | YES | - | - | - |
| `token_hash` | `varchar(64)` | NO | UNI | - | - |
| `expires_at` | `datetime` | NO | - | - | - |
| `used_at` | `datetime` | YES | - | - | - |
| `created_user_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('pending','accepted','expired','revoked')` | NO | - | - | `pending` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aai_app`(application_id,status), `idx_aai_email`(email), UNIQUE `PRIMARY`(id), UNIQUE `uk_aai_token`(token_hash)


### `academy_announcements` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `course_id` | `varchar(36)` | YES | MUL | - | - |
| `cohort_id` | `varchar(36)` | YES | - | - | - |
| `target_role` | `enum('all','student','instructor')` | NO | - | - | `all` |
| `title` | `varchar(191)` | NO | - | - | - |
| `message` | `text` | NO | - | - | - |
| `priority` | `enum('normal','important','urgent')` | NO | - | - | `normal` |
| `send_in_app` | `tinyint(1)` | NO | - | - | `1` |
| `send_email` | `tinyint(1)` | NO | - | - | `0` |
| `whatsapp_broadcast_text` | `text` | YES | - | - | - |
| `created_by` | `varchar(36)` | YES | - | - | - |
| `created_by_name` | `varchar(191)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aann_scope`(course_id,cohort_id,created_at), UNIQUE `PRIMARY`(id)


### `academy_application_events` (InnoDB · ~2 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `application_id` | `varchar(36)` | NO | MUL | - | - |
| `from_status` | `varchar(64)` | YES | - | - | - |
| `to_status` | `varchar(64)` | NO | MUL | - | - |
| `action` | `varchar(64)` | NO | - | - | - |
| `actor_user_id` | `varchar(36)` | YES | - | - | - |
| `actor_name` | `varchar(191)` | NO | - | - | `System` |
| `actor_role` | `varchar(50)` | NO | - | - | `system` |
| `notes` | `text` | YES | - | - | - |
| `metadata_json` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aae_app`(application_id,created_at), `idx_aae_status`(to_status,created_at), UNIQUE `PRIMARY`(id)


### `academy_applications` (InnoDB · ~2 rows · 16 KB data / 80 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `application_ref` | `varchar(64)` | NO | UNI | - | - |
| `user_id` | `varchar(36)` | YES | MUL | - | - |
| `course_id` | `varchar(36)` | NO | MUL | - | - |
| `full_name` | `varchar(191)` | NO | - | - | - |
| `email` | `varchar(191)` | NO | MUL | - | - |
| `phone` | `varchar(32)` | NO | - | - | - |
| `date_of_birth` | `date` | NO | - | - | - |
| `age_at_submission` | `int` | NO | - | - | `18` |
| `gender` | `varchar(24)` | NO | - | - | - |
| `address` | `text` | NO | - | - | - |
| `state` | `varchar(64)` | NO | - | - | - |
| `lga` | `varchar(64)` | NO | - | - | - |
| `qualification` | `varchar(120)` | YES | - | - | - |
| `study_mode` | `varchar(32)` | NO | - | - | `physical` |
| `preferred_schedule` | `varchar(32)` | NO | - | - | `weekday` |
| `guardian_name` | `varchar(191)` | YES | - | - | - |
| `guardian_phone` | `varchar(32)` | YES | - | - | - |
| `guardian_address` | `text` | YES | - | - | - |
| `guardian_relationship` | `varchar(64)` | YES | - | - | - |
| `emergency_contact_name` | `varchar(191)` | YES | - | - | - |
| `emergency_contact_phone` | `varchar(32)` | YES | - | - | - |
| `passport_url` | `text` | YES | - | - | - |
| `status` | `enum('pending','under_review','information_requested','approved','rejected','enrolled','withdrawn')` | NO | MUL | - | `pending` |
| `admin_notes` | `text` | YES | - | - | - |
| `info_request_message` | `text` | YES | - | - | - |
| `applicant_response` | `text` | YES | - | - | - |
| `applicant_responded_at` | `datetime` | YES | - | - | - |
| `resubmission_count` | `int` | NO | - | - | `0` |
| `resubmit_token_hash` | `varchar(64)` | YES | - | - | - |
| `resubmit_token_expires_at` | `datetime` | YES | - | - | - |
| `enrollment_requirements_met` | `tinyint(1)` | NO | - | - | `0` |
| `enrollment_exception` | `tinyint(1)` | NO | - | - | `0` |
| `enrollment_exception_reason` | `text` | YES | - | - | - |
| `enrollment_exception_by` | `varchar(36)` | YES | - | - | - |
| `enrolled_at` | `datetime` | YES | - | - | - |
| `enrolled_by` | `varchar(36)` | YES | - | - | - |
| `withdrawn_at` | `datetime` | YES | - | - | - |
| `withdrawal_reason` | `text` | YES | - | - | - |
| `account_link_status` | `enum('unlinked','invited','linked')` | NO | - | - | `unlinked` |
| `deleted_at` | `datetime` | YES | - | - | - |
| `reviewed_by` | `varchar(191)` | YES | - | - | - |
| `reviewed_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `application_ref`(application_ref), `idx_aa_course`(course_id), `idx_aa_email`(email), `idx_aa_status`(status), `idx_aa_user`(user_id), UNIQUE `PRIMARY`(id)


### `academy_assessments` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `course_id` | `varchar(36)` | NO | MUL | - | - |
| `cohort_id` | `varchar(36)` | YES | - | - | - |
| `module_id` | `varchar(36)` | YES | - | - | - |
| `instructor_id` | `varchar(36)` | YES | - | - | - |
| `assessment_type` | `enum('assignment','quiz','exam')` | NO | - | - | `assignment` |
| `title` | `varchar(191)` | NO | - | - | - |
| `instructions` | `text` | YES | - | - | - |
| `questions_json` | `json` | YES | - | - | - |
| `max_score` | `decimal(8,2)` | NO | - | - | `100.00` |
| `passing_score` | `decimal(8,2)` | NO | - | - | `60.00` |
| `weight_percent` | `decimal(5,2)` | NO | - | - | `100.00` |
| `duration_mins` | `int` | YES | - | - | - |
| `due_at` | `datetime` | YES | - | - | - |
| `is_published` | `tinyint(1)` | NO | - | - | `1` |
| `allow_resubmit` | `tinyint(1)` | NO | - | - | `0` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aa_course`(course_id,cohort_id,is_published), UNIQUE `PRIMARY`(id)


### `academy_attendance` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `cohort_id` | `varchar(36)` | NO | MUL | - | - |
| `class_date` | `date` | NO | - | - | - |
| `session_topic` | `varchar(255)` | YES | - | - | - |
| `student_id` | `varchar(36)` | NO | MUL | - | - |
| `status` | `enum('present','absent','late','excused')` | NO | - | - | `present` |
| `notes` | `varchar(255)` | YES | - | - | - |
| `marked_by` | `varchar(36)` | YES | - | - | - |
| `marked_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aatt_student`(student_id,class_date), UNIQUE `PRIMARY`(id), UNIQUE `uk_aatt_session_student`(cohort_id,class_date,student_id)


### `academy_certificates` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `certificate_no` | `varchar(64)` | NO | UNI | - | - |
| `student_id` | `varchar(36)` | NO | MUL | - | - |
| `course_id` | `varchar(36)` | NO | - | - | - |
| `cohort_id` | `varchar(36)` | YES | - | - | - |
| `qr_token` | `varchar(128)` | NO | UNI | - | - |
| `student_name_snapshot` | `varchar(191)` | NO | - | - | - |
| `course_title_snapshot` | `varchar(191)` | NO | - | - | - |
| `grade_label` | `varchar(40)` | NO | - | - | `Pass` |
| `final_score` | `decimal(5,2)` | NO | - | - | `0.00` |
| `attendance_rate` | `decimal(5,2)` | NO | - | - | `0.00` |
| `completion_rate` | `decimal(5,2)` | NO | - | - | `0.00` |
| `issued_by` | `varchar(36)` | YES | - | - | - |
| `issued_at` | `datetime` | NO | - | - | - |
| `status` | `enum('active','revoked')` | NO | - | - | `active` |
| `revoked_by` | `varchar(36)` | YES | - | - | - |
| `revoked_at` | `datetime` | YES | - | - | - |
| `revoke_reason` | `text` | YES | - | - | - |
| `override_eligibility` | `tinyint(1)` | NO | - | - | `0` |
| `override_reason` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `certificate_no`(certificate_no), `idx_acert_student`(student_id,status), UNIQUE `PRIMARY`(id), UNIQUE `qr_token`(qr_token)


### `academy_cohorts` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `course_id` | `varchar(36)` | NO | MUL | - | - |
| `instructor_id` | `varchar(36)` | YES | MUL | - | - |
| `cohort_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `delivery_mode` | `enum('physical','online','hybrid')` | NO | - | - | `physical` |
| `campus_venue` | `varchar(255)` | YES | - | - | - |
| `online_meeting_link` | `varchar(500)` | YES | - | - | - |
| `schedule_summary` | `varchar(255)` | YES | - | - | - |
| `timetable_json` | `json` | YES | - | - | - |
| `start_date` | `date` | YES | - | - | - |
| `end_date` | `date` | YES | - | - | - |
| `capacity` | `int` | NO | - | - | `30` |
| `status` | `enum('upcoming','active','completed','archived')` | NO | - | - | `active` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `cohort_code`(cohort_code), `idx_acoh_course`(course_id,status), `idx_acoh_instr`(instructor_id), UNIQUE `PRIMARY`(id)


### `academy_courses` (InnoDB · ~12 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `level` | `varchar(50)` | NO | - | - | - |
| `duration` | `varchar(50)` | NO | - | - | - |
| `modules_count` | `int` | NO | - | - | `1` |
| `price` | `decimal(15,2)` | YES | - | - | - |
| `description` | `text` | YES | - | - | - |
| `status` | `enum('draft','enrolling','active')` | NO | - | - | `enrolling` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `category` | `varchar(100)` | YES | - | - | `Digital Skills` |
| `curriculum_outline` | `text` | YES | - | - | - |
| `delivery_modes` | `varchar(120)` | NO | - | - | `physical,online,hybrid` |
| `prerequisites` | `text` | YES | - | - | - |
| `requirements_text` | `text` | YES | - | - | - |
| `passing_score_percent` | `decimal(5,2)` | NO | - | - | `60.00` |
| `min_attendance_percent` | `decimal(5,2)` | NO | - | - | `75.00` |
| `min_lesson_completion_percent` | `decimal(5,2)` | NO | - | - | `80.00` |
| `installment_allowed` | `tinyint(1)` | NO | - | - | `1` |
| `installment_min_percent` | `decimal(5,2)` | NO | - | - | `50.00` |
| `is_available` | `tinyint(1)` | NO | - | - | `1` |
| `admission_start_date` | `date` | YES | - | - | - |
| `admission_end_date` | `date` | YES | - | - | - |
| `display_order` | `int` | NO | - | - | `1` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `academy_instructors` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | YES | UNI | - | - |
| `instructor_code` | `varchar(40)` | NO | UNI | - | - |
| `full_name` | `varchar(191)` | NO | - | - | - |
| `email` | `varchar(191)` | NO | MUL | - | - |
| `phone` | `varchar(32)` | YES | - | - | - |
| `whatsapp_number` | `varchar(32)` | YES | - | - | - |
| `specialization` | `varchar(191)` | YES | - | - | - |
| `qualifications` | `text` | YES | - | - | - |
| `bio` | `text` | YES | - | - | - |
| `avatar_url` | `varchar(500)` | YES | - | - | - |
| `status` | `enum('active','inactive')` | NO | MUL | - | `active` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ai_email`(email), `idx_ai_status`(status), UNIQUE `instructor_code`(instructor_code), UNIQUE `PRIMARY`(id), UNIQUE `uk_ai_user`(user_id)


### `academy_labs` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `name` | `varchar(150)` | NO | - | - | - |
| `room_code` | `varchar(40)` | NO | UNI | - | - |
| `location` | `varchar(191)` | YES | - | - | - |
| `capacity` | `int` | NO | - | - | `20` |
| `equipment_summary` | `text` | YES | - | - | - |
| `status` | `enum('active','maintenance','inactive')` | NO | - | - | `active` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `room_code`(room_code)


### `academy_lesson_progress` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `student_id` | `varchar(36)` | NO | MUL | - | - |
| `lesson_id` | `varchar(36)` | NO | - | - | - |
| `course_id` | `varchar(36)` | NO | - | - | - |
| `status` | `enum('not_started','in_progress','completed')` | NO | - | - | `not_started` |
| `progress_percent` | `decimal(5,2)` | NO | - | - | `0.00` |
| `time_spent_mins` | `int` | NO | - | - | `0` |
| `completed_at` | `datetime` | YES | - | - | - |
| `last_accessed_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_alp_student_course`(student_id,course_id), UNIQUE `PRIMARY`(id), UNIQUE `uk_alp_student_lesson`(student_id,lesson_id)


### `academy_lessons` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `module_id` | `varchar(36)` | NO | MUL | - | - |
| `course_id` | `varchar(36)` | NO | MUL | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `topic_name` | `varchar(191)` | YES | - | - | - |
| `content_type` | `enum('text','video','pdf','practical','mixed')` | NO | - | - | `text` |
| `body_content` | `mediumtext` | YES | - | - | - |
| `video_url` | `varchar(500)` | YES | - | - | - |
| `resource_file_path` | `varchar(500)` | YES | - | - | - |
| `resource_file_name` | `varchar(255)` | YES | - | - | - |
| `duration_mins` | `int` | NO | - | - | `45` |
| `sort_order` | `int` | NO | - | - | `1` |
| `is_published` | `tinyint(1)` | NO | - | - | `1` |
| `created_by` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_al_course`(course_id,is_published), `idx_al_module`(module_id,sort_order), UNIQUE `PRIMARY`(id)


### `academy_modules` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `course_id` | `varchar(36)` | NO | MUL | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `subject_area` | `varchar(120)` | YES | - | - | - |
| `description` | `text` | YES | - | - | - |
| `sort_order` | `int` | NO | - | - | `1` |
| `is_published` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_am_course`(course_id,sort_order), UNIQUE `PRIMARY`(id)


### `academy_payments` (InnoDB · ~0 rows · 16 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `invoice_id` | `varchar(36)` | NO | MUL | - | - |
| `student_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | YES | - | - | - |
| `course_id` | `varchar(36)` | NO | - | - | - |
| `payment_ref` | `varchar(100)` | NO | UNI | - | - |
| `receipt_no` | `varchar(64)` | NO | UNI | - | - |
| `idempotency_key` | `varchar(120)` | YES | UNI | - | - |
| `amount` | `decimal(15,2)` | NO | - | - | - |
| `channel` | `enum('wallet','paystack','bank_transfer','manual')` | NO | - | - | `wallet` |
| `wallet_transaction_id` | `varchar(64)` | YES | - | - | - |
| `gateway_reference` | `varchar(120)` | YES | - | - | - |
| `proof_file_path` | `varchar(500)` | YES | - | - | - |
| `payer_name` | `varchar(191)` | YES | - | - | - |
| `notes` | `text` | YES | - | - | - |
| `status` | `enum('pending','confirmed','rejected','refunded')` | NO | MUL | - | `pending` |
| `verified_by` | `varchar(36)` | YES | - | - | - |
| `verified_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_apay_invoice`(invoice_id,status), `idx_apay_status`(status), `idx_apay_student`(student_id,created_at), UNIQUE `payment_ref`(payment_ref), UNIQUE `PRIMARY`(id), UNIQUE `receipt_no`(receipt_no), UNIQUE `uk_apay_idem`(idempotency_key)


### `academy_practical_bookings` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `workstation_id` | `varchar(36)` | NO | MUL | - | - |
| `lab_id` | `varchar(36)` | NO | - | - | - |
| `student_id` | `varchar(36)` | NO | MUL | - | - |
| `cohort_id` | `varchar(36)` | YES | - | - | - |
| `lesson_id` | `varchar(36)` | YES | - | - | - |
| `booking_date` | `date` | NO | - | - | - |
| `slot_label` | `varchar(64)` | NO | - | - | - |
| `purpose` | `varchar(255)` | YES | - | - | - |
| `status` | `enum('booked','checked_in','completed','cancelled','no_show')` | NO | - | - | `booked` |
| `completion_notes` | `text` | YES | - | - | - |
| `verified_by` | `varchar(36)` | YES | - | - | - |
| `verified_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_apb_slot`(workstation_id,booking_date,slot_label,status), `idx_apb_student`(student_id,booking_date), UNIQUE `PRIMARY`(id)


### `academy_students` (InnoDB · ~2 rows · 16 KB data / 80 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `student_id` | `varchar(64)` | NO | UNI | - | - |
| `application_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | YES | MUL | - | - |
| `course_id` | `varchar(36)` | NO | MUL | - | - |
| `cohort_id` | `varchar(36)` | YES | - | - | - |
| `instructor_id` | `varchar(36)` | YES | - | - | - |
| `delivery_mode` | `varchar(32)` | NO | - | - | `physical` |
| `tuition_total` | `decimal(15,2)` | NO | - | - | `0.00` |
| `tuition_paid` | `decimal(15,2)` | NO | - | - | `0.00` |
| `overall_progress_percent` | `decimal(5,2)` | NO | - | - | `0.00` |
| `attendance_percent` | `decimal(5,2)` | NO | - | - | `0.00` |
| `assessment_average_percent` | `decimal(5,2)` | NO | - | - | `0.00` |
| `certificate_eligible` | `tinyint(1)` | NO | - | - | `0` |
| `full_name` | `varchar(191)` | NO | - | - | - |
| `email` | `varchar(191)` | NO | - | - | - |
| `phone` | `varchar(32)` | NO | - | - | - |
| `photo_url` | `text` | YES | - | - | - |
| `enrollment_date` | `date` | NO | - | - | - |
| `completion_date` | `date` | YES | - | - | - |
| `academic_status` | `enum('active','graduated','suspended','withdrawn')` | NO | MUL | - | `active` |
| `withdrawn_at` | `datetime` | YES | - | - | - |
| `withdrawal_reason` | `text` | YES | - | - | - |
| `deleted_at` | `datetime` | YES | - | - | - |
| `id_card_issued_at` | `datetime` | YES | - | - | - |
| `qr_token` | `varchar(128)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_as_app`(application_id), `idx_as_course`(course_id), `idx_as_status`(academic_status), `idx_as_user`(user_id), UNIQUE `PRIMARY`(id), UNIQUE `student_id`(student_id)


### `academy_submissions` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `assessment_id` | `varchar(36)` | NO | MUL | - | - |
| `student_id` | `varchar(36)` | NO | MUL | - | - |
| `answers_json` | `json` | YES | - | - | - |
| `text_response` | `mediumtext` | YES | - | - | - |
| `attachment_path` | `varchar(500)` | YES | - | - | - |
| `attachment_name` | `varchar(255)` | YES | - | - | - |
| `auto_score` | `decimal(8,2)` | YES | - | - | - |
| `manual_score` | `decimal(8,2)` | YES | - | - | - |
| `final_score` | `decimal(8,2)` | YES | - | - | - |
| `max_score` | `decimal(8,2)` | NO | - | - | `100.00` |
| `feedback` | `text` | YES | - | - | - |
| `status` | `enum('draft','submitted','graded','returned')` | NO | - | - | `submitted` |
| `started_at` | `datetime` | YES | - | - | - |
| `submitted_at` | `datetime` | YES | - | - | - |
| `graded_by` | `varchar(36)` | YES | - | - | - |
| `graded_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_as_student`(student_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uk_as_assess_student`(assessment_id,student_id)


### `academy_timetable_sessions` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `cohort_id` | `varchar(36)` | NO | MUL | - | - |
| `course_id` | `varchar(36)` | NO | - | - | - |
| `instructor_id` | `varchar(36)` | YES | MUL | - | - |
| `day_of_week` | `enum('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday')` | NO | - | - | `Monday` |
| `session_date` | `date` | YES | - | - | - |
| `start_time` | `varchar(16)` | NO | - | - | `09:00` |
| `end_time` | `varchar(16)` | NO | - | - | `12:00` |
| `topic` | `varchar(255)` | NO | - | - | - |
| `delivery_mode` | `enum('physical','online','hybrid')` | NO | - | - | `physical` |
| `venue_or_link` | `varchar(500)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ats_cohort`(cohort_id,day_of_week), `idx_ats_instr`(instructor_id), UNIQUE `PRIMARY`(id)


### `academy_tuition_invoices` (InnoDB · ~2 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `invoice_no` | `varchar(64)` | NO | UNI | - | - |
| `student_id` | `varchar(36)` | NO | MUL | - | - |
| `application_id` | `varchar(36)` | YES | - | - | - |
| `course_id` | `varchar(36)` | NO | - | - | - |
| `cohort_id` | `varchar(36)` | YES | - | - | - |
| `total_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `paid_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `balance_due` | `decimal(15,2)` | NO | - | - | `0.00` |
| `installment_allowed` | `tinyint(1)` | NO | - | - | `1` |
| `min_initial_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `due_date` | `date` | YES | - | - | - |
| `status` | `enum('unpaid','partially_paid','paid','waived')` | NO | MUL | - | `unpaid` |
| `notes` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ati_status`(status), UNIQUE `invoice_no`(invoice_no), UNIQUE `PRIMARY`(id), UNIQUE `uk_ati_student_course`(student_id,course_id)


### `academy_workstations` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `lab_id` | `varchar(36)` | NO | MUL | - | - |
| `asset_tag` | `varchar(64)` | NO | UNI | - | - |
| `label` | `varchar(120)` | NO | - | - | - |
| `specs` | `varchar(255)` | YES | - | - | - |
| `status` | `enum('available','maintenance','retired')` | NO | - | - | `available` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `asset_tag`(asset_tag), `idx_aw_lab`(lab_id,status), UNIQUE `PRIMARY`(id)



---

## Domain: Accounting & Finance (11 objects)


### `accounting_accounts` (InnoDB · ~6 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `account_code` | `varchar(50)` | NO | UNI | - | - |
| `account_name` | `varchar(120)` | NO | - | - | - |
| `account_type` | `enum('cash','pos','bank','gateway','liability')` | NO | - | - | - |
| `bank_name` | `varchar(100)` | YES | - | - | - |
| `account_number` | `varchar(50)` | YES | - | - | - |
| `opening_balance` | `decimal(15,2)` | NO | - | - | `0.00` |
| `opening_date` | `date` | YES | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `notes` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `account_code`(account_code), UNIQUE `PRIMARY`(id)


### `accounting_adjustment_audit_logs` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `adjustment_id` | `varchar(36)` | NO | MUL | - | - |
| `adjustment_reference` | `varchar(64)` | NO | - | - | - |
| `action` | `enum('created','approved','posted','rejected','voided')` | NO | - | - | - |
| `actor_id` | `varchar(64)` | NO | MUL | - | - |
| `actor_name` | `varchar(160)` | YES | - | - | - |
| `actor_role` | `varchar(40)` | YES | - | - | - |
| `ip_address` | `varchar(64)` | YES | - | - | - |
| `note` | `varchar(500)` | YES | - | - | - |
| `before_snapshot` | `json` | YES | - | - | - |
| `after_snapshot` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aaal_actor`(actor_id,created_at), `idx_aaal_adj_created`(adjustment_id,created_at), UNIQUE `PRIMARY`(id)


### `accounting_adjustments` (InnoDB · ~0 rows · 16 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `adjustment_reference` | `varchar(64)` | NO | UNI | - | - |
| `idempotency_key` | `varchar(128)` | YES | UNI | - | - |
| `original_reference` | `varchar(140)` | NO | MUL | - | - |
| `original_entry_id` | `varchar(64)` | YES | - | - | - |
| `adjustment_type` | `enum('refund_correction','cost_separation','wallet_reconciliation','revenue_correction','provider_cost_correction','fee_correction','expense_correction','opening_balance_note')` | NO | MUL | - | - |
| `account_affected` | `varchar(100)` | NO | - | - | - |
| `user_id` | `varchar(64)` | YES | MUL | - | - |
| `original_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `corrected_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `delta_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `external_provider_cost` | `decimal(15,2)` | YES | - | - | - |
| `internal_fulfilment_cost` | `decimal(15,2)` | YES | - | - | - |
| `other_direct_cost` | `decimal(15,2)` | YES | - | - | - |
| `discrepancy_classification` | `varchar(64)` | YES | - | - | - |
| `reason` | `text` | NO | - | - | - |
| `supporting_evidence` | `text` | NO | - | - | - |
| `approval_status` | `enum('pending','approved','rejected','voided')` | NO | MUL | - | `pending` |
| `created_by` | `varchar(64)` | NO | - | - | - |
| `created_by_name` | `varchar(160)` | YES | - | - | - |
| `approved_by` | `varchar(64)` | YES | - | - | - |
| `approved_by_name` | `varchar(160)` | YES | - | - | - |
| `approved_at` | `datetime` | YES | - | - | - |
| `approval_note` | `varchar(500)` | YES | - | - | - |
| `posted_accounting_entry_id` | `varchar(64)` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aa_orig_ref`(original_reference), `idx_aa_status_created`(approval_status,created_at), `idx_aa_type`(adjustment_type), `idx_aa_user`(user_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_aa_adj_ref`(adjustment_reference), UNIQUE `uq_aa_idempotency`(idempotency_key)


### `accounting_entries` (InnoDB · ~155 rows · 192 KB data / 224 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `entry_number` | `varchar(64)` | NO | UNI | - | - |
| `entry_date` | `date` | NO | MUL | - | - |
| `occurred_at` | `datetime` | NO | MUL | - | - |
| `occurred_lagos` | `datetime` | NO | - | - | - |
| `source_origin` | `enum('website','physical','expense','income','inventory','reconciliation','adjustment')` | NO | MUL | - | - |
| `source_table` | `varchar(64)` | YES | MUL | - | - |
| `source_id` | `varchar(64)` | YES | - | - | - |
| `entry_category` | `varchar(64)` | NO | - | - | - |
| `service_domain` | `varchar(64)` | NO | MUL | - | `general` |
| `title` | `varchar(191)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `reference` | `varchar(120)` | YES | MUL | - | - |
| `gross_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `revenue_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `cost_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `fee_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `customer_borne_fee` | `decimal(15,2)` | NO | - | - | `0.00` |
| `expense_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `net_profit_impact` | `decimal(15,2)` | NO | - | - | `0.00` |
| `wallet_liability_delta` | `decimal(15,2)` | NO | - | - | `0.00` |
| `payment_channel` | `varchar(50)` | NO | MUL | - | `wallet` |
| `account_code` | `varchar(50)` | YES | - | - | - |
| `reconciliation_status` | `enum('unreconciled','reconciled','flagged','na')` | NO | MUL | - | `na` |
| `reconciliation_id` | `varchar(36)` | YES | - | - | - |
| `customer_id` | `varchar(36)` | YES | - | - | - |
| `customer_name` | `varchar(191)` | YES | - | - | - |
| `staff_user_id` | `varchar(36)` | YES | - | - | - |
| `staff_name` | `varchar(191)` | YES | - | - | - |
| `is_reversed` | `tinyint(1)` | NO | - | - | `0` |
| `reversal_of_entry_id` | `varchar(36)` | YES | - | - | - |
| `reversed_by` | `varchar(36)` | YES | - | - | - |
| `reversed_at` | `datetime` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `entry_number`(entry_number), `idx_ae_channel`(payment_channel,account_code), `idx_ae_date`(entry_date), `idx_ae_domain`(service_domain), `idx_ae_domain_occurred`(service_domain,occurred_at), `idx_ae_occurred_at`(occurred_at), `idx_ae_origin_cat`(source_origin,entry_category), `idx_ae_origin_occurred`(source_origin,occurred_at), `idx_ae_recon_occurred`(reconciliation_status,occurred_at), `idx_ae_reconcile`(reconciliation_status,entry_date)


### `accounting_expenses_income` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `voucher_number` | `varchar(64)` | NO | UNI | - | - |
| `record_type` | `enum('expense','other_income')` | NO | - | - | - |
| `entry_date` | `date` | NO | MUL | - | - |
| `occurred_at` | `datetime` | NO | - | - | - |
| `category` | `varchar(64)` | NO | MUL | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `party_name` | `varchar(191)` | YES | - | - | - |
| `amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `fee_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `payment_method` | `enum('cash','pos','bank_transfer','wallet','other')` | NO | - | - | `cash` |
| `account_code` | `varchar(50)` | YES | - | - | - |
| `reference` | `varchar(120)` | YES | - | - | - |
| `attachment_note` | `varchar(255)` | YES | - | - | - |
| `recorded_by` | `varchar(36)` | YES | - | - | - |
| `recorded_by_name` | `varchar(191)` | YES | - | - | - |
| `status` | `enum('active','voided')` | NO | - | - | `active` |
| `void_reason` | `text` | YES | - | - | - |
| `voided_by` | `varchar(36)` | YES | - | - | - |
| `voided_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aei_cat`(category), `idx_aei_date`(entry_date,record_type,status), UNIQUE `PRIMARY`(id), UNIQUE `voucher_number`(voucher_number)


### `accounting_inventory_items` (InnoDB · ~1 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `sku` | `varchar(64)` | NO | UNI | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `category` | `varchar(64)` | NO | - | - | `consumable` |
| `unit_label` | `varchar(40)` | NO | - | - | `pcs` |
| `current_stock` | `decimal(12,2)` | NO | - | - | `0.00` |
| `reorder_level` | `decimal(12,2)` | NO | - | - | `5.00` |
| `average_unit_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `default_selling_price` | `decimal(15,2)` | NO | - | - | `0.00` |
| `supplier_name` | `varchar(191)` | YES | - | - | - |
| `is_active` | `tinyint(1)` | NO | MUL | - | `1` |
| `notes` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aii_active`(is_active,category), UNIQUE `PRIMARY`(id), UNIQUE `sku`(sku)


### `accounting_inventory_movements` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `item_id` | `varchar(36)` | NO | MUL | - | - |
| `movement_type` | `enum('purchase','sale_deduction','usage','adjustment_in','adjustment_out','wastage')` | NO | MUL | - | - |
| `quantity_delta` | `decimal(12,2)` | NO | - | - | - |
| `unit_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `total_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `selling_total` | `decimal(15,2)` | NO | - | - | `0.00` |
| `stock_before` | `decimal(12,2)` | NO | - | - | `0.00` |
| `stock_after` | `decimal(12,2)` | NO | - | - | `0.00` |
| `payment_method` | `varchar(32)` | YES | - | - | - |
| `account_code` | `varchar(50)` | YES | - | - | - |
| `supplier_name` | `varchar(191)` | YES | - | - | - |
| `reference` | `varchar(120)` | YES | - | - | - |
| `notes` | `text` | YES | - | - | - |
| `recorded_by` | `varchar(36)` | YES | - | - | - |
| `recorded_by_name` | `varchar(191)` | YES | - | - | - |
| `entry_date` | `date` | NO | - | - | - |
| `occurred_at` | `datetime` | NO | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aim_item`(item_id,entry_date), `idx_aim_type`(movement_type,entry_date), UNIQUE `PRIMARY`(id)


### `accounting_periodic_report_logs` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `report_key` | `varchar(80)` | NO | UNI | - | - |
| `period_type` | `enum('daily','weekly','monthly','yearly')` | NO | MUL | - | - |
| `period_start` | `date` | NO | - | - | - |
| `period_end` | `date` | NO | - | - | - |
| `timezone` | `varchar(40)` | NO | - | - | `Africa/Lagos` |
| `triggered_by` | `varchar(64)` | NO | - | - | `cron` |
| `recipients` | `text` | YES | - | - | - |
| `status` | `enum('sent','skipped','failed')` | NO | - | - | `sent` |
| `summary_snapshot` | `json` | YES | - | - | - |
| `error_message` | `varchar(500)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aprl_type_created`(period_type,created_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_aprl_report_key`(report_key)


### `accounting_physical_sales` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `receipt_number` | `varchar(64)` | NO | UNI | - | - |
| `sale_date` | `date` | NO | MUL | - | - |
| `occurred_at` | `datetime` | NO | - | - | - |
| `customer_name` | `varchar(191)` | YES | - | - | - |
| `customer_phone` | `varchar(30)` | YES | - | - | - |
| `service_category` | `varchar(64)` | NO | MUL | - | - |
| `service_name` | `varchar(191)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `quantity` | `decimal(10,2)` | NO | - | - | `1.00` |
| `unit_price` | `decimal(15,2)` | NO | - | - | `0.00` |
| `gross_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `discount_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `net_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `direct_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `inventory_item_id` | `varchar(36)` | YES | - | - | - |
| `inventory_qty_used` | `decimal(10,2)` | NO | - | - | `0.00` |
| `payment_mode` | `enum('cash','pos','transfer','split')` | NO | - | - | `cash` |
| `cash_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `pos_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `transfer_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `pos_fee` | `decimal(15,2)` | NO | - | - | `0.00` |
| `pos_rrn` | `varchar(100)` | YES | - | - | - |
| `bank_reference` | `varchar(120)` | YES | - | - | - |
| `attendant_user_id` | `varchar(36)` | YES | MUL | - | - |
| `attendant_name` | `varchar(191)` | YES | - | - | - |
| `status` | `enum('completed','voided','refunded')` | NO | - | - | `completed` |
| `void_reason` | `text` | YES | - | - | - |
| `voided_by` | `varchar(36)` | YES | - | - | - |
| `voided_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aps_cat`(service_category), `idx_aps_date`(sale_date,status), `idx_aps_staff`(attendant_user_id), UNIQUE `PRIMARY`(id), UNIQUE `receipt_number`(receipt_number)


### `accounting_reconciliations` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `reconcile_number` | `varchar(64)` | NO | UNI | - | - |
| `reconcile_date` | `date` | NO | MUL | - | - |
| `account_code` | `varchar(50)` | NO | - | - | - |
| `channel_name` | `varchar(100)` | NO | - | - | - |
| `opening_balance` | `decimal(15,2)` | NO | - | - | `0.00` |
| `expected_inflow` | `decimal(15,2)` | NO | - | - | `0.00` |
| `expected_outflow` | `decimal(15,2)` | NO | - | - | `0.00` |
| `expected_fees` | `decimal(15,2)` | NO | - | - | `0.00` |
| `expected_closing` | `decimal(15,2)` | NO | - | - | `0.00` |
| `actual_counted` | `decimal(15,2)` | NO | - | - | `0.00` |
| `variance_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `status` | `enum('balanced','shortage','surplus','pending_review','approved')` | NO | - | - | `balanced` |
| `notes` | `text` | YES | - | - | - |
| `submitted_by` | `varchar(36)` | YES | - | - | - |
| `submitted_by_name` | `varchar(191)` | YES | - | - | - |
| `approved_by` | `varchar(36)` | YES | - | - | - |
| `approved_by_name` | `varchar(191)` | YES | - | - | - |
| `approved_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ar_date_acc`(reconcile_date,account_code), UNIQUE `PRIMARY`(id), UNIQUE `reconcile_number`(reconcile_number)


### `accounting_report_logs` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `report_key` | `varchar(120)` | NO | UNI | - | - |
| `report_type` | `enum('daily_midday','manual_preview','manual_send')` | NO | - | - | `daily_midday` |
| `lagos_report_date` | `date` | NO | MUL | - | - |
| `prev_day_date` | `date` | NO | - | - | - |
| `cutoff_time_lagos` | `varchar(20)` | NO | - | - | `11:59:59` |
| `recipients` | `text` | NO | - | - | - |
| `status` | `enum('sent','failed','skipped')` | NO | - | - | `sent` |
| `error_message` | `text` | YES | - | - | - |
| `summary_snapshot` | `json` | YES | - | - | - |
| `triggered_by` | `varchar(64)` | NO | - | - | `cron` |
| `sent_at` | `datetime` | NO | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_arl_date`(lagos_report_date,report_type), UNIQUE `PRIMARY`(id), UNIQUE `report_key`(report_key)



---

## Domain: CMS, Website & System Settings (4 objects)


### `cms_pages` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `slug` | `varchar(100)` | NO | UNI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `content` | `longtext` | YES | - | - | - |
| `meta_title` | `varchar(255)` | YES | - | - | - |
| `meta_description` | `text` | YES | - | - | - |
| `is_published` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `slug`(slug)


### `cms_sections` (InnoDB · ~14 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `section_key` | `varchar(50)` | NO | UNI | - | - |
| `section_data` | `json` | NO | - | - | - |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `section_key`(section_key)


### `system_settings` (InnoDB · ~30 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `setting_key` | `varchar(100)` | NO | UNI | - | - |
| `setting_value` | `longtext` | NO | - | - | - |
| `category` | `varchar(50)` | NO | - | - | `general` |
| `description` | `text` | YES | - | - | - |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `setting_key`(setting_key)


### `website_branding` (InnoDB · ~0 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `company_name` | `varchar(191)` | NO | - | - | - |
| `tagline` | `varchar(255)` | YES | - | - | - |
| `logo_url` | `varchar(500)` | YES | - | - | - |
| `favicon_url` | `varchar(500)` | YES | - | - | - |
| `primary_color` | `varchar(20)` | NO | - | - | `#10b981` |
| `secondary_color` | `varchar(20)` | NO | - | - | `#0284c7` |
| `font_family` | `varchar(50)` | NO | - | - | `Plus Jakarta Sans` |
| `support_phone` | `varchar(50)` | NO | - | - | - |
| `support_email` | `varchar(191)` | NO | - | - | - |
| `office_address` | `text` | NO | - | - | - |
| `whatsapp_number` | `varchar(50)` | NO | - | - | - |
| `social_links` | `json` | YES | - | - | - |
| `footer_text` | `text` | YES | - | - | - |
| `copyright_text` | `varchar(255)` | YES | - | - | - |
| `seo_title` | `varchar(255)` | YES | - | - | - |
| `seo_description` | `text` | YES | - | - | - |
| `seo_keywords` | `text` | YES | - | - | - |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `short_brand_name` | `varchar(100)` | YES | - | - | `HAMBAKTECH` |
| `business_reg_number` | `varchar(100)` | YES | - | - | `BN 9284726` |
| `founded_year` | `varchar(20)` | YES | - | - | `2024` |
| `business_phone` | `varchar(50)` | YES | - | - | `08147837664` |
| `info_email` | `varchar(191)` | YES | - | - | `info@hambaktech.com.ng` |


**Indexes:** UNIQUE `PRIMARY`(id)



---

## Domain: HOCOS AI & Governance (122 objects)


### `hacos_access_reviews` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `review_code` | `varchar(64)` | NO | UNI | - | - |
| `target_type` | `enum('human_user','ai_employee','api_account','service_role')` | NO | MUL | - | `human_user` |
| `target_id` | `varchar(64)` | NO | - | - | - |
| `target_label` | `varchar(160)` | NO | - | - | - |
| `department_code` | `varchar(32)` | NO | - | - | `SEC` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `reviewer_user_id` | `varchar(36)` | YES | - | - | - |
| `reviewer_name` | `varchar(120)` | YES | - | - | - |
| `decision` | `enum('pending','certified','revoke_recommended','remediate')` | NO | MUL | - | `pending` |
| `findings_summary` | `text` | NO | - | - | - |
| `reviewed_at` | `datetime` | YES | - | - | - |
| `next_due_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_harv_decision`(decision), `idx_harv_target`(target_type,target_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_harv_code`(review_code)


### `hacos_ai_employee_permissions` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `ai_employee_id` | `varchar(36)` | NO | MUL | - | - |
| `permission_key` | `varchar(96)` | NO | - | - | - |
| `effect` | `enum('allow','deny')` | NO | - | - | `allow` |
| `scope_json` | `json` | YES | - | - | - |
| `granted_by_user_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('active','revoked')` | NO | MUL | - | `active` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_haep_status`(status,effect), UNIQUE `PRIMARY`(id), UNIQUE `uq_haep_emp_perm`(ai_employee_id,permission_key)


### `hacos_ai_employee_tools` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `ai_employee_id` | `varchar(36)` | NO | MUL | - | - |
| `tool_id` | `varchar(36)` | NO | MUL | - | - |
| `tool_key` | `varchar(64)` | NO | MUL | - | - |
| `max_calls_per_run` | `int` | NO | - | - | `3` |
| `requires_approval_override` | `tinyint(1)` | YES | - | - | - |
| `param_constraints_json` | `json` | YES | - | - | - |
| `assigned_by_user_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('active','revoked')` | NO | - | - | `active` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `fk_haet_tool`(tool_id), `idx_haet_tool_key`(tool_key,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_haet_emp_tool`(ai_employee_id,tool_id)


### `hacos_ai_employees` (InnoDB · ~1 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `employee_code` | `varchar(48)` | NO | UNI | - | - |
| `identity_registry_id` | `varchar(36)` | YES | - | - | - |
| `display_name` | `varchar(150)` | NO | - | - | - |
| `job_title` | `varchar(120)` | NO | - | - | - |
| `tenant_id` | `varchar(36)` | NO | - | - | `hambak_ng` |
| `country_code` | `char(2)` | NO | - | - | `NG` |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `position_id` | `varchar(36)` | YES | - | - | - |
| `supervisor_user_id` | `varchar(36)` | YES | MUL | - | - |
| `provider_id` | `varchar(36)` | YES | - | - | - |
| `primary_model_id` | `varchar(36)` | YES | MUL | - | - |
| `fallback_model_id` | `varchar(36)` | YES | - | - | - |
| `system_instructions` | `text` | YES | - | - | - |
| `responsibilities_json` | `json` | YES | - | - | - |
| `data_access_scopes_json` | `json` | YES | - | - | - |
| `permission_ceiling_json` | `json` | YES | - | - | - |
| `budget_daily_usd` | `decimal(12,4)` | NO | - | - | `5.0000` |
| `budget_monthly_usd` | `decimal(12,4)` | NO | - | - | `100.0000` |
| `daily_request_limit` | `int` | YES | - | - | - |
| `monthly_request_limit` | `int` | YES | - | - | - |
| `max_tokens_per_run` | `int` | NO | - | - | `8000` |
| `max_steps_per_run` | `int` | NO | - | - | `8` |
| `max_concurrent_tasks` | `int` | NO | - | - | `2` |
| `timeout_sec` | `int` | NO | - | - | `45` |
| `retry_limit` | `tinyint` | NO | - | - | `1` |
| `schedule_cron` | `varchar(64)` | YES | - | - | - |
| `approval_required_risk_level` | `enum('low','medium','high','critical')` | NO | - | - | `medium` |
| `status` | `enum('draft','active','paused','suspended','disabled','archived')` | NO | - | - | `draft` |
| `login_blocked` | `tinyint(1)` | NO | - | - | `1` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hae_dept_status`(department_code,status), `idx_hae_model`(primary_model_id), `idx_hae_supervisor`(supervisor_user_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hae_emp_code`(employee_code)


### `hacos_ai_gateway_jobs` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_id` | `varchar(120)` | NO | MUL | - | - |
| `task_uuid` | `varchar(64)` | NO | UNI | - | - |
| `provider_id` | `varchar(36)` | NO | MUL | - | - |
| `model_id` | `varchar(36)` | NO | MUL | - | - |
| `cost_snapshot_id` | `varchar(36)` | YES | - | - | - |
| `pricing_version` | `int` | YES | - | - | - |
| `ai_employee_id` | `varchar(36)` | YES | - | - | - |
| `department_code` | `varchar(24)` | NO | - | - | `EXEC` |
| `category` | `enum('text','image','video','audio_tts','audio_stt','embedding','multimodal')` | NO | - | - | `text` |
| `status` | `enum('queued','processing','completed','failed')` | NO | - | - | `queued` |
| `retry_count` | `tinyint` | NO | - | - | `0` |
| `finish_reason` | `varchar(64)` | YES | - | - | - |
| `input_tokens` | `int` | NO | - | - | `0` |
| `output_tokens` | `int` | NO | - | - | `0` |
| `media_units` | `int` | NO | - | - | `0` |
| `usage_units` | `decimal(14,4)` | NO | - | - | `0.0000` |
| `usage_unit_type` | `varchar(32)` | YES | - | - | - |
| `estimated_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `actual_cost_usd` | `decimal(12,6)` | YES | - | - | - |
| `cost_basis` | `enum('estimated','provider_reported','reconciled','unknown')` | NO | - | - | `estimated` |
| `pricing_source` | `varchar(64)` | YES | - | - | - |
| `latency_ms` | `int` | NO | - | - | `0` |
| `http_status` | `int` | YES | - | - | - |
| `output_preview` | `text` | YES | - | - | - |
| `media_metadata_json` | `json` | YES | - | - | - |
| `error_code` | `varchar(64)` | YES | - | - | - |
| `error_message` | `varchar(255)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `fk_hagj_model`(model_id), `idx_hagj_prov_status`(provider_id,status,created_at), `idx_hagj_req`(request_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hagj_task_uuid`(task_uuid)


### `hacos_ai_identity_registry` (InnoDB · ~1 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `employee_code` | `varchar(48)` | NO | UNI | - | - |
| `display_name` | `varchar(120)` | NO | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `country_code` | `char(2)` | NO | - | - | `NG` |
| `supervisor_user_id` | `varchar(36)` | YES | - | - | - |
| `permission_ceiling_json` | `json` | NO | - | - | - |
| `login_blocked` | `tinyint(1)` | NO | - | - | `1` |
| `status` | `enum('locked_phase_d','inactive','active','suspended','retired')` | NO | - | - | `locked_phase_d` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hair_dept_status`(department_code,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hair_employee_code`(employee_code)


### `hacos_ai_models` (InnoDB · ~12 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_id` | `varchar(36)` | NO | MUL | - | - |
| `provider_model_id` | `varchar(120)` | NO | - | - | - |
| `display_name` | `varchar(150)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `category` | `enum('text','image','video','audio_tts','audio_stt','embedding','multimodal')` | NO | MUL | - | `text` |
| `capabilities_json` | `json` | NO | - | - | - |
| `input_modalities_json` | `json` | YES | - | - | - |
| `output_modalities_json` | `json` | YES | - | - | - |
| `model_schema_json` | `json` | YES | - | - | - |
| `supported_parameters_json` | `json` | YES | - | - | - |
| `context_window_tokens` | `int` | NO | - | - | `128000` |
| `max_input_tokens` | `int` | NO | - | - | `100000` |
| `max_output_tokens` | `int` | NO | - | - | `8192` |
| `supports_tool_calling` | `tinyint(1)` | NO | - | - | `1` |
| `supports_structured_output` | `tinyint(1)` | NO | - | - | `1` |
| `pricing_unit` | `varchar(32)` | NO | - | - | `per_1m_tokens` |
| `cost_currency` | `char(3)` | NO | - | - | `USD` |
| `pricing_basis` | `varchar(48)` | NO | - | - | `per_1m_tokens` |
| `pricing_source` | `varchar(64)` | NO | - | - | `manual_verified` |
| `input_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `output_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `unit_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `rpm_limit` | `int` | YES | - | - | - |
| `tpm_limit` | `int` | YES | - | - | - |
| `daily_request_limit` | `int` | YES | - | - | - |
| `monthly_request_limit` | `int` | YES | - | - | - |
| `pricing_notes` | `varchar(255)` | YES | - | - | - |
| `pricing_verified` | `tinyint(1)` | NO | - | - | `0` |
| `capabilities_verified` | `tinyint(1)` | NO | - | - | `0` |
| `capabilities_verified_at` | `datetime` | YES | - | - | - |
| `capabilities_verified_by` | `varchar(36)` | YES | - | - | - |
| `capability_source` | `varchar(64)` | YES | - | - | - |
| `pricing_version` | `int` | NO | - | - | `1` |
| `pricing_effective_date` | `date` | YES | - | - | - |
| `schema_pricing_rules_json` | `json` | YES | - | - | - |
| `is_default_for_category` | `tinyint(1)` | NO | - | - | `0` |
| `availability_status` | `enum('available','degraded','unavailable','deprecated')` | NO | - | - | `available` |
| `health_status` | `enum('unknown','healthy','degraded','unhealthy')` | NO | - | - | `unknown` |
| `last_health_check_at` | `datetime` | YES | - | - | - |
| `last_health_message` | `varchar(255)` | YES | - | - | - |
| `consecutive_failures` | `int` | NO | - | - | `0` |
| `avg_latency_ms` | `int` | NO | - | - | `0` |
| `total_requests` | `int` | NO | - | - | `0` |
| `total_failures` | `int` | NO | - | - | `0` |
| `last_synced_at` | `datetime` | YES | - | - | - |
| `provider_sync_source` | `varchar(64)` | YES | - | - | - |
| `discovery_metadata_json` | `json` | YES | - | - | - |
| `status` | `enum('active','paused','disabled')` | NO | - | - | `active` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ham_cat_status`(category,status,availability_status), UNIQUE `PRIMARY`(id), UNIQUE `uq_ham_provider_model`(provider_id,provider_model_id)


### `hacos_ai_provider_circuits` (InnoDB · ~1 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `provider_id` | `varchar(36)` | NO | PRI | - | - |
| `circuit_state` | `enum('closed','open','half_open')` | NO | MUL | - | `closed` |
| `consecutive_failures` | `int` | NO | - | - | `0` |
| `failure_threshold` | `int` | NO | - | - | `5` |
| `open_until` | `datetime` | YES | - | - | - |
| `last_error_code` | `varchar(64)` | YES | - | - | - |
| `last_error_message` | `varchar(255)` | YES | - | - | - |
| `last_latency_ms` | `int` | NO | - | - | `0` |
| `total_requests` | `int` | NO | - | - | `0` |
| `total_failures` | `int` | NO | - | - | `0` |
| `rpm_window_start` | `datetime` | YES | - | - | - |
| `rpm_window_count` | `int` | NO | - | - | `0` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hapc_state`(circuit_state,open_until), UNIQUE `PRIMARY`(provider_id)


### `hacos_ai_providers` (InnoDB · ~1 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_code` | `varchar(48)` | NO | UNI | - | - |
| `display_name` | `varchar(120)` | NO | - | - | - |
| `vendor_type` | `varchar(48)` | NO | - | - | `custom_http` |
| `base_url` | `varchar(255)` | NO | - | - | - |
| `auth_mode` | `enum('bearer','header_key','query_key','none')` | NO | - | - | `bearer` |
| `auth_header_name` | `varchar(64)` | YES | - | - | - |
| `api_key_encrypted` | `text` | YES | - | - | - |
| `key_version` | `int` | NO | - | - | `1` |
| `key_fingerprint` | `char(64)` | YES | - | - | - |
| `secret_masked` | `varchar(64)` | YES | - | - | - |
| `modalities_json` | `json` | NO | - | - | - |
| `rpm_limit` | `int` | NO | - | - | `60` |
| `tpm_limit` | `int` | NO | - | - | `120000` |
| `timeout_sec` | `int` | NO | - | - | `30` |
| `data_retention_policy` | `varchar(160)` | NO | - | - | `Zero training retention` |
| `health_status` | `enum('unknown','healthy','degraded','unhealthy')` | NO | - | - | `unknown` |
| `last_health_check_at` | `datetime` | YES | - | - | - |
| `last_health_message` | `varchar(255)` | YES | - | - | - |
| `status` | `enum('active','paused','disabled')` | NO | MUL | - | `active` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hap_status`(status,health_status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hap_provider_code`(provider_code)


### `hacos_ai_routing_rules` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `rule_code` | `varchar(64)` | NO | UNI | - | - |
| `name` | `varchar(150)` | NO | - | - | - |
| `priority` | `int` | NO | - | - | `100` |
| `tenant_id` | `varchar(36)` | NO | - | - | `hambak_ng` |
| `country_code` | `char(2)` | NO | - | - | `*` |
| `department_code` | `varchar(24)` | NO | - | - | `*` |
| `ai_employee_id` | `varchar(36)` | YES | MUL | - | - |
| `task_type` | `varchar(64)` | NO | - | - | `*` |
| `task_category` | `varchar(32)` | NO | - | - | `text` |
| `routing_strategy` | `enum('priority_order','lowest_cost','lowest_latency','capability_match')` | NO | - | - | `priority_order` |
| `primary_model_id` | `varchar(36)` | YES | - | - | - |
| `fallback_model_ids_json` | `json` | YES | - | - | - |
| `required_capabilities_json` | `json` | YES | - | - | - |
| `required_input_modalities_json` | `json` | YES | - | - | - |
| `required_output_modalities_json` | `json` | YES | - | - | - |
| `require_tool_calling` | `tinyint(1)` | NO | - | - | `0` |
| `require_structured_output` | `tinyint(1)` | NO | - | - | `0` |
| `max_tokens_cap` | `int` | NO | - | - | `8192` |
| `temperature_cap` | `decimal(3,2)` | NO | - | - | `0.70` |
| `status` | `enum('active','paused','disabled')` | NO | MUL | - | `active` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_harr_emp`(ai_employee_id), `idx_harr_match`(status,task_category,department_code,task_type,priority), UNIQUE `PRIMARY`(id), UNIQUE `uq_harr_rule_code`(rule_code)


### `hacos_ai_task_runs` (InnoDB · ~2 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `run_code` | `varchar(48)` | NO | UNI | - | - |
| `ai_employee_id` | `varchar(36)` | NO | MUL | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `country_code` | `char(2)` | NO | - | - | `NG` |
| `initiated_by_user_id` | `varchar(36)` | YES | - | - | - |
| `provider_id` | `varchar(36)` | YES | - | - | - |
| `model_id` | `varchar(36)` | YES | - | - | - |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `task_title` | `varchar(180)` | NO | - | - | - |
| `input_summary` | `text` | YES | - | - | - |
| `output_summary` | `text` | YES | - | - | - |
| `status` | `enum('queued','running','pending_approval','completed','failed','cancelled','blocked')` | NO | - | - | `queued` |
| `steps_taken` | `int` | NO | - | - | `0` |
| `tool_calls_count` | `int` | NO | - | - | `0` |
| `tokens_used` | `int` | NO | - | - | `0` |
| `estimated_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `actual_cost_usd` | `decimal(12,6)` | YES | - | - | - |
| `duration_ms` | `int` | NO | - | - | `0` |
| `error_code` | `varchar(64)` | YES | - | - | - |
| `error_message` | `varchar(255)` | YES | - | - | - |
| `started_at` | `datetime` | YES | - | - | - |
| `finished_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hatr_dept_time`(department_code,created_at), `idx_hatr_emp_status`(ai_employee_id,status,created_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hatr_run_code`(run_code)


### `hacos_ai_tool_execution_logs` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_id` | `varchar(120)` | NO | - | - | - |
| `run_id` | `varchar(36)` | YES | - | - | - |
| `ai_employee_id` | `varchar(36)` | NO | MUL | - | - |
| `tool_id` | `varchar(36)` | YES | - | - | - |
| `tool_key` | `varchar(64)` | NO | MUL | - | - |
| `department_code` | `varchar(24)` | NO | - | - | - |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `actor_user_id` | `varchar(36)` | YES | - | - | - |
| `input_summary_json` | `json` | YES | - | - | - |
| `output_summary_json` | `json` | YES | - | - | - |
| `result_status` | `enum('success','denied','failed','blocked','pending_approval')` | NO | - | - | `denied` |
| `error_code` | `varchar(64)` | YES | - | - | - |
| `error_message` | `varchar(255)` | YES | - | - | - |
| `duration_ms` | `int` | NO | - | - | `0` |
| `executed_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hatel_emp_time`(ai_employee_id,executed_at), `idx_hatel_tool_status`(tool_key,result_status,executed_at), UNIQUE `PRIMARY`(id)


### `hacos_ai_tools` (InnoDB · ~8 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `tool_key` | `varchar(64)` | NO | UNI | - | - |
| `display_name` | `varchar(120)` | NO | - | - | - |
| `category` | `varchar(48)` | NO | MUL | - | `analysis` |
| `description` | `text` | YES | - | - | - |
| `required_permission_key` | `varchar(96)` | NO | - | - | - |
| `permitted_departments_json` | `json` | NO | - | - | - |
| `risk_classification` | `enum('low','medium','high','critical')` | NO | - | - | `low` |
| `requires_human_approval` | `tinyint(1)` | NO | - | - | `0` |
| `approval_tier` | `tinyint` | NO | - | - | `1` |
| `rate_limit_per_hour` | `int` | NO | - | - | `60` |
| `timeout_sec` | `int` | NO | - | - | `30` |
| `is_hard_blocked` | `tinyint(1)` | NO | - | - | `0` |
| `availability_status` | `enum('available','maintenance','disabled')` | NO | - | - | `available` |
| `status` | `enum('active','paused','disabled')` | NO | - | - | `active` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hat_cat_risk`(category,risk_classification,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hat_tool_key`(tool_key)


### `hacos_ai_usage_logs` (InnoDB · ~11 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_id` | `varchar(120)` | NO | - | - | - |
| `run_id` | `varchar(36)` | YES | - | - | - |
| `ai_employee_id` | `varchar(36)` | YES | MUL | - | - |
| `triggered_by_user_id` | `varchar(64)` | YES | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `country_code` | `char(2)` | NO | - | - | `NG` |
| `provider_id` | `varchar(36)` | YES | MUL | - | - |
| `model_id` | `varchar(36)` | YES | - | - | - |
| `cost_snapshot_id` | `varchar(36)` | YES | - | - | - |
| `pricing_version` | `int` | YES | - | - | - |
| `capability` | `varchar(32)` | NO | - | - | `text` |
| `input_tokens` | `int` | NO | - | - | `0` |
| `output_tokens` | `int` | NO | - | - | `0` |
| `cached_tokens` | `int unsigned` | NO | - | - | `0` |
| `total_tokens` | `int` | NO | - | - | `0` |
| `media_units` | `int` | NO | - | - | `0` |
| `usage_units` | `decimal(14,4)` | NO | - | - | `0.0000` |
| `usage_unit_type` | `varchar(32)` | YES | - | - | - |
| `estimated_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `actual_cost_usd` | `decimal(12,6)` | YES | - | - | - |
| `cost_basis` | `enum('estimated','provider_reported','reconciled','unknown')` | NO | - | - | `estimated` |
| `pricing_basis` | `varchar(48)` | YES | - | - | - |
| `pricing_source` | `varchar(64)` | YES | - | - | - |
| `fallback_used` | `tinyint(1)` | NO | - | - | `0` |
| `currency_code` | `char(3)` | NO | - | - | `USD` |
| `latency_ms` | `int` | NO | - | - | `0` |
| `http_status` | `int` | YES | - | - | - |
| `status` | `enum('success','failed','blocked','budget_blocked')` | NO | - | - | `success` |
| `error_code` | `varchar(64)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_haul_dept_time`(department_code,created_at), `idx_haul_emp_time`(ai_employee_id,created_at), `idx_haul_prov_mod`(provider_id,model_id,created_at), UNIQUE `PRIMARY`(id)


### `hacos_approval_history` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `approval_id` | `varchar(36)` | NO | MUL | - | - |
| `from_status` | `varchar(32)` | YES | - | - | - |
| `to_status` | `varchar(32)` | NO | - | - | - |
| `actor_type` | `enum('human','ai_employee','system')` | NO | - | - | `human` |
| `actor_user_id` | `varchar(36)` | YES | - | - | - |
| `note` | `varchar(500)` | YES | - | - | - |
| `audit_ref` | `varchar(120)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hah_approval_time`(approval_id,created_at), UNIQUE `PRIMARY`(id)


### `hacos_approvals` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `approval_code` | `varchar(48)` | NO | UNI | - | - |
| `tier` | `tinyint` | NO | - | - | `3` |
| `action_type` | `varchar(96)` | NO | - | - | - |
| `resource_type` | `varchar(64)` | NO | - | - | - |
| `resource_id` | `varchar(128)` | YES | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `country_code` | `char(2)` | NO | - | - | `NG` |
| `risk_level` | `enum('low','medium','high','critical')` | NO | - | - | `high` |
| `reason` | `varchar(500)` | NO | - | - | - |
| `plain_summary_json` | `json` | YES | - | - | - |
| `requested_by_type` | `enum('human','ai_employee','system')` | NO | - | - | `human` |
| `requested_by_user_id` | `varchar(36)` | YES | - | - | - |
| `requested_by_ai_id` | `varchar(36)` | YES | - | - | - |
| `required_role` | `varchar(48)` | NO | - | - | `ceo` |
| `payload_snapshot_json` | `json` | NO | - | - | - |
| `payload_sha256` | `char(64)` | NO | - | - | - |
| `status` | `enum('pending','clarification_requested','approved','rejected','cancelled','expired','executed','failed')` | NO | MUL | - | `pending` |
| `decided_by_user_id` | `varchar(36)` | YES | - | - | - |
| `decision_note` | `varchar(500)` | YES | - | - | - |
| `decision_channel` | `varchar(32)` | NO | - | - | `queue_ui` |
| `original_phrase` | `text` | YES | - | - | - |
| `interpreted_action` | `varchar(64)` | YES | - | - | - |
| `decision_language` | `varchar(24)` | NO | - | - | `en` |
| `clarification_question` | `text` | YES | - | - | - |
| `clarification_response` | `text` | YES | - | - | - |
| `decided_at` | `datetime` | YES | - | - | - |
| `expires_at` | `datetime` | NO | - | - | - |
| `executed_by_user_id` | `varchar(36)` | YES | - | - | - |
| `executed_at` | `datetime` | YES | - | - | - |
| `execution_result_json` | `json` | YES | - | - | - |
| `audit_ref` | `varchar(120)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hap_status_tier_created`(status,tier,created_at), `idx_happr_dept_status`(department_code,status), `idx_happr_status_tier`(status,tier,expires_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_happr_code`(approval_code)


### `hacos_audit_events` (InnoDB · ~47 rows · 48 KB data / 80 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `seq_no` | `bigint` | NO | UNI | auto_increment | - |
| `id` | `varchar(36)` | NO | PRI | - | - |
| `actor_type` | `enum('human','ai_employee','system','worker')` | NO | - | - | `human` |
| `human_user_id` | `varchar(36)` | YES | - | - | - |
| `employee_id` | `varchar(64)` | YES | - | - | - |
| `department_id` | `varchar(36)` | YES | MUL | - | - |
| `country_code` | `char(2)` | NO | MUL | - | `NG` |
| `action` | `varchar(100)` | NO | MUL | - | - |
| `resource_type` | `varchar(64)` | NO | - | - | `hacos` |
| `resource_id` | `varchar(128)` | YES | - | - | - |
| `request_id` | `varchar(120)` | NO | MUL | - | - |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `before_after_diff_json` | `json` | YES | - | - | - |
| `result_status` | `enum('success','denied','failed','escalated','blocked')` | NO | - | - | `success` |
| `ip_address` | `varchar(64)` | YES | - | - | - |
| `prev_hash` | `char(64)` | NO | - | - | - |
| `event_hash` | `char(64)` | NO | - | - | - |
| `created_at_utc` | `datetime` | NO | - | - | - |


**Indexes:** `idx_hae_action_status`(action,result_status), `idx_hae_country_status_time`(country_code,result_status,created_at_utc), `idx_hae_dept_time`(department_id,created_at_utc), `idx_hae_request`(request_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hae_seq_no`(seq_no)


### `hacos_automation_runs` (InnoDB · ~2 rows · 16 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `run_code` | `varchar(64)` | NO | UNI | - | - |
| `workflow_id` | `varchar(36)` | YES | MUL | - | - |
| `schedule_id` | `varchar(36)` | YES | MUL | - | - |
| `idempotency_key` | `varchar(140)` | NO | UNI | - | - |
| `trigger_source` | `enum('manual','schedule_catchup','schedule_window','event_trigger','dlq_replay')` | NO | - | - | `manual` |
| `department_code` | `varchar(32)` | NO | MUL | - | `EXEC` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `status` | `enum('pending_approval','queued','running','completed','retrying','dead_lettered','blocked','cancelled')` | NO | MUL | - | `queued` |
| `attempt_count` | `tinyint unsigned` | NO | - | - | `0` |
| `max_attempts` | `tinyint unsigned` | NO | - | - | `3` |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `approval_status` | `varchar(32)` | YES | - | - | - |
| `estimated_cost_usd` | `decimal(12,4)` | NO | - | - | `0.0000` |
| `input_payload_json` | `json` | NO | - | - | - |
| `output_summary_json` | `json` | YES | - | - | - |
| `error_message` | `text` | YES | - | - | - |
| `started_at` | `datetime` | YES | - | - | - |
| `completed_at` | `datetime` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_har_dept_status_created`(department_code,status,created_at), `idx_har_sched`(schedule_id), `idx_har_status`(status), `idx_har_wf`(workflow_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_har_code`(run_code), UNIQUE `uq_har_idempotency`(idempotency_key)


### `hacos_automation_schedules` (InnoDB · ~2 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `schedule_code` | `varchar(64)` | NO | UNI | - | - |
| `name` | `varchar(160)` | NO | - | - | - |
| `schedule_kind` | `enum('report_generation','workflow_trigger','compliance_check')` | NO | - | - | `report_generation` |
| `target_id` | `varchar(64)` | NO | - | - | - |
| `department_code` | `varchar(32)` | NO | MUL | - | `EXEC` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `cadence` | `enum('daily','weekly','monthly','interval_minutes','event_driven')` | NO | - | - | `daily` |
| `cron_expression` | `varchar(64)` | NO | - | - | `0 8 * * *` |
| `timezone` | `varchar(64)` | NO | - | - | `Africa/Lagos` |
| `run_hour` | `tinyint unsigned` | NO | - | - | `8` |
| `run_minute` | `tinyint unsigned` | NO | - | - | `0` |
| `day_of_week` | `tinyint unsigned` | YES | - | - | - |
| `day_of_month` | `tinyint unsigned` | YES | - | - | - |
| `interval_minutes` | `int` | YES | - | - | - |
| `missed_job_policy` | `enum('run_once_catchup','skip_to_next')` | NO | - | - | `run_once_catchup` |
| `missed_runs_recovered` | `int` | NO | - | - | `0` |
| `last_period_window_key` | `varchar(64)` | YES | - | - | - |
| `last_run_at_utc` | `datetime` | YES | - | - | - |
| `next_run_at_utc` | `datetime` | YES | MUL | - | - |
| `status` | `enum('active','paused','archived')` | NO | - | - | `active` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_has_dept_status`(department_code,status), `idx_has_next_run`(next_run_at_utc,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_has_code`(schedule_code)


### `hacos_automation_workflows` (InnoDB · ~2 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `workflow_code` | `varchar(64)` | NO | UNI | - | - |
| `name` | `varchar(160)` | NO | - | - | - |
| `version` | `int` | NO | - | - | `1` |
| `owner_user_id` | `varchar(36)` | YES | - | - | - |
| `owner_role` | `varchar(64)` | YES | - | - | - |
| `department_code` | `varchar(32)` | NO | MUL | - | `EXEC` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `trigger_type` | `enum('manual','scheduled','event_driven')` | NO | - | - | `manual` |
| `action_type` | `varchar(64)` | NO | - | - | `generate_brief` |
| `input_schema_json` | `json` | NO | - | - | - |
| `required_permission` | `varchar(100)` | NO | - | - | `hacos.automation.execute` |
| `requires_approval` | `tinyint(1)` | NO | - | - | `1` |
| `approval_tier` | `tinyint unsigned` | NO | - | - | `2` |
| `ai_governed` | `tinyint(1)` | NO | - | - | `0` |
| `ai_guardrail_mode` | `enum('advisory_only','approval_required','restricted_block')` | NO | - | - | `approval_required` |
| `retry_max_attempts` | `tinyint unsigned` | NO | - | - | `3` |
| `timeout_seconds` | `int` | NO | - | - | `30` |
| `budget_cap_usd` | `decimal(12,4)` | NO | - | - | `0.2500` |
| `failure_route` | `enum('dead_letter','escalate_cos','halt')` | NO | - | - | `dead_letter` |
| `status` | `enum('active','paused','archived')` | NO | - | - | `active` |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_haw_dept_status`(department_code,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_haw_code`(workflow_code)


### `hacos_billing_usage_records` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `api_account_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `source_request_id` | `varchar(64)` | NO | - | - | - |
| `service_code` | `varchar(80)` | NO | - | - | - |
| `period_key` | `varchar(16)` | NO | - | - | - |
| `units_consumed` | `int` | NO | - | - | `1` |
| `covered_by_allowance` | `tinyint(1)` | NO | - | - | `0` |
| `billing_mode` | `enum('sandbox_dry_run','live_wallet','statement_only')` | NO | - | - | `sandbox_dry_run` |
| `external_provider_cost_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `internal_operational_cost_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `gross_list_price_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `discount_amount_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `net_billable_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `gross_margin_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `wallet_transaction_id` | `varchar(64)` | YES | MUL | - | - |
| `invoice_id` | `varchar(36)` | YES | MUL | - | - |
| `reconciliation_status` | `enum('unbilled','sandbox_exempt','invoiced','reconciled','variance_flagged')` | NO | - | - | `unbilled` |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hbur_invoice`(invoice_id), `idx_hbur_tx`(wallet_transaction_id), `idx_hbur_user_period`(user_id,period_key), UNIQUE `PRIMARY`(id), UNIQUE `uq_hbur_acct_req`(api_account_id,source_request_id)


### `hacos_budget_alerts` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `budget_id` | `varchar(36)` | YES | - | - | - |
| `budget_code` | `varchar(64)` | YES | - | - | - |
| `scope_type` | `varchar(24)` | NO | MUL | - | `ai_employee` |
| `scope_id` | `varchar(64)` | NO | - | - | - |
| `ai_employee_id` | `varchar(36)` | YES | MUL | - | - |
| `department_code` | `varchar(24)` | YES | - | - | - |
| `alert_type` | `enum('warning_threshold','hard_stop_blocked','employee_limit_exceeded','request_limit_exceeded')` | NO | - | - | `warning_threshold` |
| `utilization_pct` | `decimal(7,2)` | NO | - | - | `0.00` |
| `limit_usd` | `decimal(12,4)` | NO | - | - | `0.0000` |
| `spent_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `message` | `varchar(500)` | NO | - | - | - |
| `status` | `enum('unread','acknowledged')` | NO | MUL | - | `unread` |
| `acknowledged_by_user_id` | `varchar(36)` | YES | - | - | - |
| `acknowledged_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hba_emp`(ai_employee_id,created_at), `idx_hba_scope`(scope_type,scope_id,alert_type), `idx_hba_status_time`(status,created_at), UNIQUE `PRIMARY`(id)


### `hacos_budget_reservations` (InnoDB · ~9 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_id` | `varchar(120)` | NO | UNI | - | - |
| `idempotency_key` | `varchar(120)` | YES | UNI | - | - |
| `ai_employee_id` | `varchar(36)` | YES | MUL | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | `EXEC` |
| `provider_id` | `varchar(36)` | YES | - | - | - |
| `model_id` | `varchar(36)` | YES | - | - | - |
| `reserved_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `settled_estimated_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `settled_actual_usd` | `decimal(12,6)` | YES | - | - | - |
| `status` | `enum('reserved','settled','released','expired')` | NO | - | - | `reserved` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hbr_dept_status`(department_code,status,created_at), `idx_hbr_emp_status`(ai_employee_id,status,created_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hbr_idempotency_key`(idempotency_key), UNIQUE `uq_hbr_request_id`(request_id)


### `hacos_budgets` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `budget_code` | `varchar(64)` | NO | UNI | - | - |
| `scope_type` | `enum('global','department','ai_employee','provider','model')` | NO | MUL | - | `department` |
| `scope_id` | `varchar(64)` | NO | - | - | - |
| `period_type` | `enum('daily','monthly')` | NO | - | - | `monthly` |
| `period_key` | `varchar(16)` | NO | - | - | - |
| `currency_code` | `char(3)` | NO | - | - | `USD` |
| `limit_usd` | `decimal(12,4)` | NO | - | - | `50.0000` |
| `spent_estimated_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `spent_actual_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `reserved_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `warning_threshold_pct` | `tinyint` | NO | - | - | `80` |
| `hard_stop_enabled` | `tinyint(1)` | NO | - | - | `1` |
| `status` | `enum('active','paused','locked','archived')` | NO | MUL | - | `active` |
| `last_warning_at` | `datetime` | YES | - | - | - |
| `updated_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hb_status`(status,period_type), UNIQUE `PRIMARY`(id), UNIQUE `uq_hb_budget_code`(budget_code), UNIQUE `uq_hb_scope_period`(scope_type,scope_id,period_type,period_key)


### `hacos_business_action_proposals` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `proposal_code` | `varchar(64)` | NO | UNI | - | - |
| `adapter_key` | `varchar(64)` | NO | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `action_type` | `varchar(80)` | NO | - | - | - |
| `target_ref` | `varchar(120)` | YES | - | - | - |
| `rationale` | `text` | NO | - | - | - |
| `proposed_payload_json` | `json` | YES | - | - | - |
| `approval_tier` | `tinyint unsigned` | NO | - | - | `3` |
| `approval_id` | `varchar(36)` | YES | MUL | - | - |
| `status` | `enum('awaiting_approval','approved','rejected','executed','cancelled')` | NO | - | - | `awaiting_approval` |
| `proposed_by_user_id` | `varchar(36)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hbap_approval`(approval_id), `idx_hbap_dept_status`(department_code,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hbap_code`(proposal_code)


### `hacos_business_integration_adapters` (InnoDB · ~8 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `adapter_key` | `varchar(64)` | NO | UNI | - | - |
| `domain_name` | `varchar(120)` | NO | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `source_table` | `varchar(80)` | NO | - | - | - |
| `read_only` | `tinyint(1)` | NO | - | - | `1` |
| `pii_masking_enabled` | `tinyint(1)` | NO | - | - | `1` |
| `is_enabled` | `tinyint(1)` | NO | - | - | `1` |
| `last_synced_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hbia_dept`(department_code,is_enabled), UNIQUE `PRIMARY`(id), UNIQUE `uq_hbia_key`(adapter_key)


### `hacos_business_integration_snapshots` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `adapter_key` | `varchar(64)` | NO | MUL | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `summary_metrics_json` | `json` | NO | - | - | - |
| `masked_sample_json` | `json` | YES | - | - | - |
| `captured_by_user_id` | `varchar(36)` | NO | - | - | - |
| `captured_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hbis_adapter_time`(adapter_key,captured_at), `idx_hbis_dept`(department_code,captured_at), UNIQUE `PRIMARY`(id)


### `hacos_ceo_appointments` (InnoDB · ~3 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `tenant_id` | `varchar(36)` | NO | - | - | `hambak_ng` |
| `country_code` | `varchar(4)` | NO | MUL | - | `*` |
| `appointment_type` | `enum('bootstrap_superadmin','appointed_ceo','regional_ceo')` | NO | - | - | `appointed_ceo` |
| `title` | `varchar(120)` | NO | - | - | `Chief Executive Officer` |
| `appointed_by_user_id` | `varchar(36)` | YES | - | - | - |
| `is_primary` | `tinyint(1)` | NO | - | - | `0` |
| `status` | `enum('active','suspended','revoked')` | NO | MUL | - | `active` |
| `effective_from` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `expires_at` | `datetime` | YES | - | - | - |
| `revoked_by_user_id` | `varchar(36)` | YES | - | - | - |
| `revoked_at` | `datetime` | YES | - | - | - |
| `notes` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hca_country_status`(country_code,status), `idx_hca_status_primary`(status,is_primary), UNIQUE `PRIMARY`(id), UNIQUE `uq_hca_user_tenant_country`(user_id,tenant_id,country_code)


### `hacos_change_records` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `change_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(180)` | NO | - | - | - |
| `change_type` | `enum('config','migration','deployment','security_patch','ai_policy')` | NO | - | - | `config` |
| `target_environment` | `enum('local','staging','production')` | NO | MUL | - | `staging` |
| `risk_level` | `enum('low','medium','high','critical')` | NO | - | - | `medium` |
| `department_code` | `varchar(32)` | NO | MUL | - | `TECH` |
| `rollback_plan` | `text` | NO | - | - | - |
| `verification_evidence` | `text` | YES | - | - | - |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `approval_tier` | `tinyint unsigned` | NO | - | - | `2` |
| `approval_status` | `enum('not_required','pending','approved','rejected')` | NO | - | - | `not_required` |
| `status` | `enum('draft','pending_approval','approved','executed','rolled_back','rejected')` | NO | - | - | `draft` |
| `requested_by_user_id` | `varchar(36)` | YES | - | - | - |
| `executed_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcr_dept`(department_code), `idx_hcr_env_status`(target_environment,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcr_code`(change_code)


### `hacos_commercial_authorizations` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `policy_key` | `varchar(64)` | NO | UNI | - | - |
| `customer_api_access_enabled` | `tinyint(1)` | NO | - | - | `0` |
| `live_wallet_billing_enabled` | `tinyint(1)` | NO | - | - | `0` |
| `runware_standalone_api_blocked` | `tinyint(1)` | NO | - | - | `1` |
| `runware_written_permission_verified` | `tinyint(1)` | NO | - | - | `0` |
| `written_permission_reference` | `varchar(160)` | YES | - | - | - |
| `terms_review_notes` | `text` | YES | - | - | - |
| `approved_by_ceo_user_id` | `varchar(36)` | YES | - | - | - |
| `approved_at` | `datetime` | YES | - | - | - |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `uq_hca_policy_key`(policy_key)


### `hacos_commercial_customer_overrides` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `service_id` | `varchar(36)` | NO | MUL | - | - |
| `custom_price_usd` | `decimal(12,6)` | YES | - | - | - |
| `custom_price_ngn` | `decimal(14,2)` | YES | - | - | - |
| `custom_min_charge_usd` | `decimal(12,6)` | YES | - | - | - |
| `custom_usage_allowance` | `int` | YES | - | - | - |
| `custom_usage_limit` | `int` | YES | - | - | - |
| `discount_pct` | `decimal(5,2)` | NO | - | - | `0.00` |
| `effective_date` | `date` | NO | - | - | - |
| `expires_at` | `datetime` | YES | - | - | - |
| `status` | `enum('active','paused','revoked')` | NO | - | - | `active` |
| `notes` | `varchar(255)` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcco_srv_status`(service_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcco_user_srv`(user_id,service_id)


### `hacos_commercial_invoice_items` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `invoice_id` | `varchar(36)` | NO | MUL | - | - |
| `line_type` | `enum('base_fee','usage_overage','discount','adjustment')` | NO | - | - | `usage_overage` |
| `service_code` | `varchar(80)` | NO | - | - | - |
| `description` | `varchar(255)` | NO | - | - | - |
| `quantity` | `int` | NO | - | - | `1` |
| `unit_price_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `line_total_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcii_invoice`(invoice_id), UNIQUE `PRIMARY`(id)


### `hacos_commercial_invoices` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `invoice_number` | `varchar(64)` | NO | UNI | - | - |
| `api_account_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `period_key` | `varchar(16)` | NO | - | - | - |
| `currency_code` | `char(3)` | NO | - | - | `NGN` |
| `base_fee_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `usage_subtotal_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `discount_total_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `net_total_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `provider_cost_total_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `internal_cost_total_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `gross_margin_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `wallet_settled_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `authoritative_wallet_tx_id` | `varchar(64)` | YES | - | - | - |
| `status` | `enum('draft','issued','paid','void')` | NO | MUL | - | `draft` |
| `issued_at` | `datetime` | YES | - | - | - |
| `paid_at` | `datetime` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hci_acct_period`(api_account_id,period_key), `idx_hci_status`(status), `idx_hci_user`(user_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hci_number`(invoice_number)


### `hacos_commercial_plans` (InnoDB · ~3 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `plan_code` | `varchar(64)` | NO | UNI | - | - |
| `plan_name` | `varchar(120)` | NO | - | - | - |
| `description` | `varchar(255)` | YES | - | - | - |
| `billing_cycle` | `enum('monthly','quarterly','annual','payg')` | NO | - | - | `monthly` |
| `base_fee_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `included_requests` | `int` | NO | - | - | `0` |
| `overage_unit_ngn` | `decimal(12,2)` | NO | - | - | `25.00` |
| `default_discount_pct` | `decimal(5,2)` | NO | - | - | `0.00` |
| `rpm_limit` | `int` | NO | - | - | `30` |
| `status` | `enum('draft','active','paused','archived')` | NO | MUL | - | `paused` |
| `effective_date` | `date` | NO | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcpl_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcpl_code`(plan_code)


### `hacos_commercial_pricing_versions` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `service_id` | `varchar(36)` | NO | MUL | - | - |
| `version_number` | `int` | NO | - | - | `1` |
| `pricing_unit` | `varchar(32)` | NO | - | - | - |
| `internal_provider_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `customer_price_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `customer_price_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `min_charge_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `usage_allowance` | `int` | NO | - | - | `0` |
| `usage_limit` | `int` | YES | - | - | - |
| `effective_date` | `date` | NO | - | - | - |
| `change_reason` | `varchar(255)` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcpv_srv_time`(service_id,created_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcpv_srv_ver`(service_id,version_number)


### `hacos_commercial_services` (InnoDB · ~6 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `service_code` | `varchar(64)` | NO | UNI | - | - |
| `service_name` | `varchar(150)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `category` | `enum('text','image','video','audio_tts','audio_stt','embedding','multimodal','telecom','bills','education','identity','printing')` | NO | MUL | - | `text` |
| `provider_id` | `varchar(36)` | YES | - | - | - |
| `model_id` | `varchar(36)` | YES | - | - | - |
| `plan_tier` | `varchar(48)` | NO | - | - | `payg` |
| `package_name` | `varchar(100)` | YES | - | - | - |
| `pricing_unit` | `varchar(32)` | NO | - | - | `per_request` |
| `internal_provider_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `customer_price_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `customer_price_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `min_charge_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `usage_allowance` | `int` | NO | - | - | `0` |
| `usage_limit` | `int` | YES | - | - | - |
| `currency_code` | `char(3)` | NO | - | - | `USD` |
| `availability_status` | `enum('available','paused','disabled')` | NO | - | - | `paused` |
| `current_version` | `int` | NO | - | - | `1` |
| `effective_date` | `date` | NO | - | - | - |
| `updated_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcs_cat_avail`(category,availability_status,plan_tier), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcs_code`(service_code)


### `hacos_commercial_subscriptions` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `api_account_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `plan_id` | `varchar(36)` | NO | MUL | - | - |
| `plan_code` | `varchar(64)` | NO | - | - | - |
| `period_key` | `varchar(16)` | NO | - | - | - |
| `included_requests_snapshot` | `int` | NO | - | - | `0` |
| `requests_consumed` | `int` | NO | - | - | `0` |
| `overage_requests` | `int` | NO | - | - | `0` |
| `custom_discount_pct` | `decimal(5,2)` | NO | - | - | `0.00` |
| `status` | `enum('active','paused','cancelled','expired')` | NO | - | - | `active` |
| `started_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `expires_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcs_plan`(plan_id), `idx_hcs_user`(user_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcs_acct_period`(api_account_id,period_key)


### `hacos_compliance_evidence` (InnoDB · ~3 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `evidence_code` | `varchar(64)` | NO | UNI | - | - |
| `framework` | `enum('NDPA_NG','CBN_FIN','ISO_27001','OWASP_ASVS','INTERNAL_GOV')` | NO | MUL | - | `NDPA_NG` |
| `control_ref` | `varchar(64)` | NO | - | - | - |
| `title` | `varchar(180)` | NO | - | - | - |
| `owner_role` | `varchar(64)` | NO | - | - | `compliance_officer` |
| `department_code` | `varchar(32)` | NO | MUL | - | `COMP` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `verification_status` | `enum('verified','in_review','gap_flagged','expired')` | NO | - | - | `in_review` |
| `evidence_summary` | `text` | NO | - | - | - |
| `artifact_ref` | `varchar(255)` | YES | - | - | - |
| `verified_by_user_id` | `varchar(36)` | YES | - | - | - |
| `verified_at` | `datetime` | YES | - | - | - |
| `next_review_due_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hce_dept`(department_code), `idx_hce_fw_status`(framework,verification_status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hce_code`(evidence_code)


### `hacos_cos_messages` (InnoDB · ~18 rows · 64 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `thread_id` | `varchar(36)` | NO | MUL | - | - |
| `sender_role` | `enum('executive','chief_of_staff','system')` | NO | - | - | `executive` |
| `sender_user_id` | `varchar(36)` | YES | - | - | - |
| `message_text` | `longtext` | NO | - | - | - |
| `routing_mode` | `varchar(48)` | NO | - | - | `hybrid` |
| `model_used` | `varchar(160)` | YES | - | - | - |
| `model_invocation_status` | `varchar(48)` | NO | - | - | `grounded_synthesis` |
| `detected_language` | `varchar(24)` | NO | - | - | `en` |
| `response_language` | `varchar(24)` | NO | - | - | `en` |
| `intent_key` | `varchar(64)` | YES | - | - | - |
| `verified_facts_json` | `json` | YES | - | - | - |
| `missing_data_gaps_json` | `json` | YES | - | - | - |
| `recommended_actions_json` | `json` | YES | - | - | - |
| `citations_json` | `json` | YES | - | - | - |
| `tool_trace_json` | `json` | YES | - | - | - |
| `action_preview_json` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `seq_no` | `bigint unsigned` | NO | UNI | auto_increment | - |


**Indexes:** `idx_hcm_thread_order`(thread_id,created_at,seq_no), `idx_hcm_thread_time`(thread_id,created_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcm_seq`(seq_no)


### `hacos_cos_threads` (InnoDB · ~2 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `thread_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(200)` | NO | - | - | - |
| `department_scope` | `varchar(24)` | NO | MUL | - | `*` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `brief_mode` | `enum('interactive','advisory','daily_brief','weekly_brief','monthly_brief','risk_review','incident_triage')` | NO | - | - | `interactive` |
| `status` | `enum('active','archived')` | NO | - | - | `active` |
| `created_by_user_id` | `varchar(36)` | NO | MUL | - | - |
| `last_message_at` | `datetime` | YES | - | - | - |
| `message_count` | `int` | NO | - | - | `0` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hct_creator`(created_by_user_id,last_message_at), `idx_hct_scope_status`(department_scope,country_code,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hct_thread_code`(thread_code)


### `hacos_countries` (InnoDB · ~3 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `country_code` | `varchar(10)` | NO | UNI | - | - |
| `country_name` | `varchar(120)` | NO | - | - | - |
| `currency_code` | `varchar(8)` | NO | - | - | - |
| `currency_precision` | `tinyint unsigned` | NO | - | - | `2` |
| `timezone` | `varchar(64)` | NO | - | - | `Africa/Lagos` |
| `date_format` | `varchar(32)` | NO | - | - | `d/m/Y` |
| `time_format` | `varchar(32)` | NO | - | - | `H:i` |
| `locale` | `varchar(24)` | NO | - | - | `en_NG` |
| `tax_config_json` | `json` | NO | - | - | - |
| `available_services_json` | `json` | NO | - | - | - |
| `payment_providers_json` | `json` | NO | - | - | - |
| `legal_compliance_json` | `json` | NO | - | - | - |
| `regulatory_approved` | `tinyint(1)` | NO | - | - | `0` |
| `status` | `enum('draft','active','disabled')` | NO | MUL | - | `draft` |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hctry_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hctry_code`(country_code)


### `hacos_country_configs` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `tenant_id` | `varchar(36)` | NO | MUL | - | `hambak_ng` |
| `country_code` | `char(2)` | NO | - | - | - |
| `country_name` | `varchar(100)` | NO | - | - | - |
| `currency_code` | `char(3)` | NO | - | - | `NGN` |
| `timezone` | `varchar(64)` | NO | - | - | `Africa/Lagos` |
| `regulatory_profile` | `varchar(120)` | NO | - | - | `NDPA / NIMC Nigeria Baseline` |
| `status` | `enum('active','planned','paused')` | NO | - | - | `active` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `uq_hcc_tenant_country`(tenant_id,country_code)


### `hacos_cs_escalations` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `escalation_code` | `varchar(64)` | NO | UNI | - | - |
| `ticket_id` | `varchar(64)` | NO | - | - | - |
| `from_department_code` | `varchar(24)` | NO | - | - | `CS` |
| `target_department_code` | `varchar(24)` | NO | MUL | - | - |
| `severity` | `enum('medium','high','critical')` | NO | - | - | `high` |
| `reason` | `text` | NO | - | - | - |
| `linked_alert_id` | `varchar(36)` | YES | - | - | - |
| `linked_task_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('open','acknowledged','resolved')` | NO | - | - | `open` |
| `escalated_by_user_id` | `varchar(36)` | NO | - | - | - |
| `resolved_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcse_target_status`(target_department_code,status,severity), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcse_code`(escalation_code)


### `hacos_cs_reply_drafts` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `draft_code` | `varchar(64)` | NO | UNI | - | - |
| `ticket_id` | `varchar(64)` | NO | MUL | - | - |
| `department_code` | `varchar(24)` | NO | - | - | `CS` |
| `draft_text` | `longtext` | NO | - | - | - |
| `citations_json` | `json` | YES | - | - | - |
| `model_id` | `varchar(36)` | YES | - | - | - |
| `model_name` | `varchar(160)` | YES | - | - | - |
| `request_id` | `varchar(80)` | YES | - | - | - |
| `generation_mode` | `varchar(32)` | NO | - | - | `grounded_template` |
| `estimated_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `requires_human_review` | `tinyint(1)` | NO | - | - | `1` |
| `status` | `enum('pending_approval','approved_sent','rejected','superseded')` | NO | MUL | - | `pending_approval` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_by_ai_id` | `varchar(36)` | YES | - | - | - |
| `reviewed_by_user_id` | `varchar(36)` | YES | - | - | - |
| `review_notes` | `varchar(500)` | YES | - | - | - |
| `reviewed_at` | `datetime` | YES | - | - | - |
| `dispatched_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcrd_status`(status,department_code), `idx_hcrd_ticket_status`(ticket_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcrd_code`(draft_code)


### `hacos_cs_ticket_analyses` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `ticket_id` | `varchar(64)` | NO | MUL | - | - |
| `ticket_reference` | `varchar(64)` | YES | - | - | - |
| `department_code` | `varchar(24)` | NO | - | - | `CS` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `intent_category` | `varchar(80)` | NO | - | - | - |
| `sentiment` | `enum('calm','concerned','frustrated','urgent')` | NO | - | - | `concerned` |
| `sla_risk` | `enum('low','medium','high','critical')` | NO | MUL | - | `medium` |
| `masked_customer_label` | `varchar(120)` | NO | - | - | - |
| `grounded_summary` | `text` | NO | - | - | - |
| `citations_json` | `json` | YES | - | - | - |
| `analyzed_by_user_id` | `varchar(36)` | YES | - | - | - |
| `analyzed_by_ai_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcta_risk`(sla_risk,department_code), `idx_hcta_ticket`(ticket_id,created_at), UNIQUE `PRIMARY`(id)


### `hacos_customer_api_accounts` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | UNI | - | - |
| `account_code` | `varchar(48)` | NO | UNI | - | - |
| `plan_tier` | `varchar(48)` | NO | - | - | `payg` |
| `allowed_service_codes_json` | `json` | NO | - | - | - |
| `rpm_limit` | `int` | NO | - | - | `30` |
| `daily_request_limit` | `int` | NO | - | - | `500` |
| `monthly_request_limit` | `int` | NO | - | - | `10000` |
| `monthly_spend_cap_ngn` | `decimal(14,2)` | NO | - | - | `50000.00` |
| `status` | `enum('disabled','active','suspended','revoked')` | NO | MUL | - | `disabled` |
| `notes` | `varchar(255)` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcaa_status`(status,plan_tier), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcaa_code`(account_code), UNIQUE `uq_hcaa_user`(user_id)


### `hacos_customer_api_keys` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `api_account_id` | `varchar(36)` | NO | MUL | - | - |
| `app_id` | `varchar(36)` | YES | - | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `key_label` | `varchar(100)` | NO | - | - | - |
| `key_prefix` | `varchar(24)` | NO | - | - | - |
| `key_hash` | `char(64)` | NO | UNI | - | - |
| `secret_masked` | `varchar(48)` | NO | - | - | - |
| `environment` | `enum('sandbox','production')` | NO | - | - | `sandbox` |
| `allowed_service_codes_json` | `json` | YES | - | - | - |
| `scopes_json` | `json` | YES | - | - | - |
| `ip_allowlist_json` | `json` | YES | - | - | - |
| `rpm_limit_override` | `int` | YES | - | - | - |
| `status` | `enum('active','revoked','expired')` | NO | - | - | `active` |
| `last_used_at` | `datetime` | YES | - | - | - |
| `expires_at` | `datetime` | YES | - | - | - |
| `revoked_by_user_id` | `varchar(36)` | YES | - | - | - |
| `revoked_at` | `datetime` | YES | - | - | - |
| `rotated_from_key_id` | `varchar(36)` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcak_acct_status`(api_account_id,status), `idx_hcak_user`(user_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcak_hash`(key_hash)


### `hacos_customer_api_usage_logs` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_id` | `varchar(120)` | NO | UNI | - | - |
| `idempotency_key` | `varchar(120)` | YES | UNI | - | - |
| `api_account_id` | `varchar(36)` | NO | - | - | - |
| `api_key_id` | `varchar(36)` | YES | - | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `service_id` | `varchar(36)` | NO | MUL | - | - |
| `pricing_version_id` | `varchar(36)` | YES | - | - | - |
| `provider_id` | `varchar(36)` | YES | - | - | - |
| `model_id` | `varchar(36)` | YES | - | - | - |
| `cost_snapshot_id` | `varchar(36)` | YES | - | - | - |
| `units_consumed` | `int` | NO | - | - | `1` |
| `internal_provider_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `customer_selling_price_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `customer_charged_amount_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `actual_provider_cost_usd` | `decimal(12,6)` | YES | - | - | - |
| `gross_margin_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `wallet_transaction_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('success','blocked','failed','dry_run')` | NO | - | - | `blocked` |
| `block_reason` | `varchar(160)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hcaul_srv_status`(service_id,status,created_at), `idx_hcaul_user_time`(user_id,created_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hcaul_idem`(idempotency_key), UNIQUE `uq_hcaul_req`(request_id)


### `hacos_department_model_policies` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `tenant_id` | `varchar(36)` | NO | MUL | - | `hambak_ng` |
| `country_code` | `char(2)` | NO | - | - | `NG` |
| `department_code` | `varchar(24)` | NO | - | - | - |
| `task_category` | `varchar(48)` | NO | - | - | `text` |
| `primary_model_id` | `varchar(36)` | YES | MUL | - | - |
| `fallback_model_id` | `varchar(36)` | YES | MUL | - | - |
| `max_tokens_cap` | `int` | NO | - | - | `4096` |
| `temperature_cap` | `decimal(3,2)` | NO | - | - | `0.70` |
| `require_human_review` | `tinyint(1)` | NO | - | - | `0` |
| `allowed_model_ids_json` | `json` | YES | - | - | - |
| `status` | `enum('active','paused')` | NO | - | - | `active` |
| `updated_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdmp_fallback`(fallback_model_id), `idx_hdmp_primary`(primary_model_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdmp_dept_cat`(tenant_id,country_code,department_code,task_category)


### `hacos_department_reports` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `report_code` | `varchar(64)` | NO | UNI | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `period_type` | `enum('daily','weekly','monthly')` | NO | - | - | `daily` |
| `period_label` | `varchar(64)` | NO | - | - | - |
| `summary` | `text` | NO | - | - | - |
| `kpi_highlights_json` | `json` | YES | - | - | - |
| `blockers_json` | `json` | YES | - | - | - |
| `risk_status` | `enum('green','amber','red')` | NO | - | - | `green` |
| `submitted_by_user_id` | `varchar(36)` | NO | - | - | - |
| `submitted_at` | `timestamp` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdr_dept_period`(department_code,period_type,period_label,country_code), `idx_hdr_submitted`(submitted_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdr_report_code`(report_code)


### `hacos_department_tasks` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `task_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(200)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | `EXEC` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `priority` | `enum('low','medium','high','critical')` | NO | - | - | `medium` |
| `status` | `enum('open','in_progress','blocked','awaiting_approval','escalated','completed','cancelled')` | NO | MUL | - | `open` |
| `assigned_to_user_id` | `varchar(36)` | YES | - | - | - |
| `assigned_ai_employee_id` | `varchar(36)` | YES | - | - | - |
| `due_at` | `datetime` | YES | - | - | - |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `escalation_reason` | `varchar(500)` | YES | - | - | - |
| `resolution_notes` | `text` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | NO | - | - | - |
| `completed_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdt_dept_status`(department_code,country_code,status,priority), `idx_hdt_due`(status,due_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdt_task_code`(task_code)


### `hacos_department_workflow_runs` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `run_code` | `varchar(64)` | NO | UNI | - | - |
| `workflow_id` | `varchar(36)` | NO | MUL | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `current_step_order` | `int` | NO | - | - | `1` |
| `status` | `enum('running','awaiting_approval','completed','failed','cancelled')` | NO | - | - | `running` |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `context_payload_json` | `json` | YES | - | - | - |
| `started_by_user_id` | `varchar(36)` | NO | - | - | - |
| `completed_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdwr_dept_status`(department_code,status), `idx_hdwr_workflow`(workflow_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdwr_code`(run_code)


### `hacos_department_workflow_steps` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `workflow_id` | `varchar(36)` | NO | MUL | - | - |
| `step_order` | `int` | NO | - | - | `1` |
| `step_title` | `varchar(160)` | NO | - | - | - |
| `owner_template_code` | `varchar(64)` | YES | - | - | - |
| `actor_type` | `enum('human','ai_employee','human_approval')` | NO | - | - | `human` |
| `requires_approval` | `tinyint(1)` | NO | - | - | `0` |
| `approval_tier` | `tinyint unsigned` | NO | - | - | `2` |
| `instructions` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdws_workflow`(workflow_id,step_order), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdws_order`(workflow_id,step_order)


### `hacos_department_workflows` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `workflow_code` | `varchar(64)` | NO | UNI | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `name` | `varchar(160)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `trigger_type` | `enum('manual','ticket_event','discrepancy_event','scheduled_review','project_milestone')` | NO | - | - | `manual` |
| `sla_hours` | `int` | NO | - | - | `24` |
| `status` | `enum('draft','active','paused','archived')` | NO | - | - | `active` |
| `created_by_user_id` | `varchar(36)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdw_dept_status`(department_code,country_code,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdw_code`(workflow_code)


### `hacos_departments` (InnoDB · ~12 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `tenant_id` | `varchar(36)` | NO | MUL | - | `hambak_ng` |
| `country_code` | `char(2)` | NO | - | - | `NG` |
| `dept_code` | `varchar(24)` | NO | - | - | - |
| `name` | `varchar(120)` | NO | - | - | - |
| `mission` | `text` | YES | - | - | - |
| `reporting_line` | `varchar(120)` | NO | - | - | `Chief of Staff -> CEO` |
| `head_user_id` | `varchar(36)` | YES | MUL | - | - |
| `parent_dept_id` | `varchar(36)` | YES | - | - | - |
| `is_independent_oversight` | `tinyint(1)` | NO | - | - | `0` |
| `kpi_summary_json` | `json` | YES | - | - | - |
| `display_order` | `int` | NO | - | - | `1` |
| `status` | `enum('active','paused','disabled')` | NO | MUL | - | `active` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hd_head_user`(head_user_id), `idx_hd_status_order`(status,display_order), UNIQUE `PRIMARY`(id), UNIQUE `uq_hd_tenant_country_code`(tenant_id,country_code,dept_code)


### `hacos_dev_change_requests` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `cr_code` | `varchar(48)` | NO | UNI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `summary` | `text` | NO | - | - | - |
| `developer_task_id` | `varchar(36)` | YES | MUL | - | - |
| `project_task_id` | `varchar(36)` | YES | - | - | - |
| `repository_id` | `varchar(36)` | YES | MUL | - | - |
| `branch_name` | `varchar(120)` | NO | - | - | - |
| `base_branch` | `varchar(80)` | NO | - | - | `staging` |
| `base_commit_sha` | `varchar(64)` | YES | - | - | - |
| `head_commit_sha` | `varchar(64)` | YES | - | - | - |
| `target_environment` | `enum('local','staging','production_plan_only')` | NO | - | - | `staging` |
| `current_stage` | `enum('request','analysis','plan','approval','implementation','automated_tests','code_review','security_review','staging_validation','release_approval','released','rejected','rolled_back')` | NO | MUL | - | `request` |
| `stage_history_json` | `longtext` | NO | - | - | - |
| `affected_files_json` | `longtext` | NO | - | - | - |
| `diff_patch` | `longtext` | YES | - | - | - |
| `rollback_plan` | `text` | NO | - | - | - |
| `proposed_by_type` | `enum('human','ai_employee')` | NO | - | - | `human` |
| `proposed_by_user_id` | `varchar(36)` | YES | - | - | - |
| `proposed_by_ai_id` | `varchar(36)` | YES | - | - | - |
| `plan_approval_id` | `varchar(36)` | YES | - | - | - |
| `release_approval_id` | `varchar(36)` | YES | - | - | - |
| `mandatory_tests_passed` | `tinyint(1)` | NO | - | - | `0` |
| `code_review_status` | `enum('pending','approved','changes_requested','rejected')` | NO | - | - | `pending` |
| `security_review_status` | `enum('pending','approved','changes_requested','rejected')` | NO | - | - | `pending` |
| `staging_validated` | `tinyint(1)` | NO | - | - | `0` |
| `release_status` | `enum('not_ready','awaiting_release_approval','ready_for_release','released','rolled_back')` | NO | - | - | `not_ready` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdcr_repo`(repository_id), `idx_hdcr_stage`(current_stage,target_environment), `idx_hdcr_task`(developer_task_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdcr_code`(cr_code)


### `hacos_dev_change_reviews` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `change_request_id` | `varchar(36)` | NO | MUL | - | - |
| `review_type` | `enum('code_review','security_review')` | NO | - | - | - |
| `decision` | `enum('approved','changes_requested','rejected')` | NO | - | - | - |
| `reviewer_user_id` | `varchar(36)` | NO | MUL | - | - |
| `reviewer_role_code` | `varchar(64)` | YES | - | - | - |
| `comments` | `text` | NO | - | - | - |
| `checklist_json` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdcrv_cr`(change_request_id,review_type), `idx_hdcrv_reviewer`(reviewer_user_id), UNIQUE `PRIMARY`(id)


### `hacos_dev_repositories` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `repo_slug` | `varchar(120)` | NO | UNI | - | - |
| `provider` | `varchar(48)` | NO | - | - | `github` |
| `remote_url` | `varchar(255)` | YES | - | - | - |
| `default_branch` | `varchar(80)` | NO | - | - | `main` |
| `staging_branch` | `varchar(80)` | NO | - | - | `staging` |
| `production_branch` | `varchar(80)` | NO | - | - | `main` |
| `protected_branches_json` | `json` | NO | - | - | - |
| `require_mandatory_tests` | `tinyint(1)` | NO | - | - | `1` |
| `require_code_review` | `tinyint(1)` | NO | - | - | `1` |
| `require_security_review` | `tinyint(1)` | NO | - | - | `1` |
| `require_ceo_release_approval` | `tinyint(1)` | NO | - | - | `1` |
| `ai_direct_production_blocked` | `tinyint(1)` | NO | - | - | `1` |
| `last_commit_sha` | `varchar(64)` | YES | - | - | - |
| `status` | `enum('active','read_only','archived')` | NO | MUL | - | `active` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdrepo_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdrepo_slug`(repo_slug)


### `hacos_dev_roles` (InnoDB · ~12 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `role_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(120)` | NO | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | `DEV` |
| `position_template_code` | `varchar(64)` | NO | - | - | `DEV_BACKEND` |
| `actor_class` | `enum('human','ai_assisted')` | NO | - | - | `human` |
| `reporting_to_role_code` | `varchar(64)` | YES | - | - | - |
| `hierarchy_order` | `tinyint unsigned` | NO | - | - | `5` |
| `responsibilities_json` | `json` | NO | - | - | - |
| `permissions_json` | `json` | NO | - | - | - |
| `can_approve_code_review` | `tinyint(1)` | NO | - | - | `0` |
| `can_approve_security_review` | `tinyint(1)` | NO | - | - | `0` |
| `can_approve_release` | `tinyint(1)` | NO | - | - | `0` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `is_system_locked` | `tinyint(1)` | NO | - | - | `1` |
| `assigned_user_id` | `varchar(36)` | YES | - | - | - |
| `assigned_ai_employee_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdr_dept`(department_code,hierarchy_order), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdr_code`(role_code)


### `hacos_dev_test_runs` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `run_code` | `varchar(48)` | NO | UNI | - | - |
| `change_request_id` | `varchar(36)` | YES | MUL | - | - |
| `developer_task_id` | `varchar(36)` | YES | MUL | - | - |
| `commit_sha` | `varchar(64)` | YES | - | - | - |
| `test_category` | `enum('unit','integration','api','migration','regression','build_typecheck','security','dependency','browser','release_acceptance')` | NO | - | - | `unit` |
| `test_suite_name` | `varchar(160)` | NO | - | - | - |
| `command_or_scope` | `varchar(255)` | NO | - | - | - |
| `environment` | `enum('local','ci','staging')` | NO | - | - | `local` |
| `is_mandatory` | `tinyint(1)` | NO | - | - | `1` |
| `status` | `enum('passed','failed','blocked','skipped')` | NO | - | - | `passed` |
| `passed_count` | `int unsigned` | NO | - | - | `0` |
| `failed_count` | `int unsigned` | NO | - | - | `0` |
| `skipped_count` | `int unsigned` | NO | - | - | `0` |
| `duration_ms` | `int unsigned` | NO | - | - | `0` |
| `evidence_summary` | `text` | NO | - | - | - |
| `artifacts_json` | `json` | YES | - | - | - |
| `executed_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdtr_cr_cat`(change_request_id,test_category,status), `idx_hdtr_task`(developer_task_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdtr_code`(run_code)


### `hacos_developer_audit_snapshots` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `audit_type` | `varchar(64)` | NO | - | - | `knowledge_coverage` |
| `total_files_scanned` | `int` | NO | - | - | `0` |
| `code_files_count` | `int` | NO | - | - | `0` |
| `docs_files_count` | `int` | NO | - | - | `0` |
| `secrets_excluded_count` | `int` | NO | - | - | `0` |
| `coverage_score` | `decimal(5,2)` | NO | - | - | `0.00` |
| `findings_json` | `longtext` | NO | - | - | - |
| `summary_json` | `longtext` | NO | - | - | - |
| `created_by` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hda_created`(created_at), UNIQUE `PRIMARY`(id)


### `hacos_developer_doc_feedback` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `endpoint_key` | `varchar(120)` | YES | MUL | - | - |
| `rating` | `tinyint` | NO | - | - | - |
| `category` | `enum('clarity','accuracy','bug_report','feature_request','support')` | NO | - | - | `clarity` |
| `comment` | `text` | YES | - | - | - |
| `support_ticket_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('open','reviewed','resolved')` | NO | MUL | - | `open` |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hddf_endpoint`(endpoint_key), `idx_hddf_status`(status), `idx_hddf_user`(user_id), UNIQUE `PRIMARY`(id)


### `hacos_developer_escalations` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `task_id` | `varchar(36)` | YES | MUL | - | - |
| `severity` | `enum('low','medium','high','critical')` | NO | MUL | - | `high` |
| `category` | `varchar(64)` | NO | - | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `summary` | `text` | NO | - | - | - |
| `recommended_action` | `text` | YES | - | - | - |
| `escalated_to_role` | `varchar(48)` | NO | - | - | `superadmin` |
| `status` | `enum('open','acknowledged','resolved','rejected')` | NO | MUL | - | `open` |
| `resolution_notes` | `text` | YES | - | - | - |
| `created_by` | `varchar(36)` | YES | - | - | - |
| `resolved_by` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `resolved_at` | `datetime` | YES | - | - | - |


**Indexes:** `idx_hde_severity`(severity), `idx_hde_status`(status), `idx_hde_task`(task_id), UNIQUE `PRIMARY`(id)


### `hacos_developer_portal_profiles` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | UNI | - | - |
| `api_account_id` | `varchar(36)` | YES | MUL | - | - |
| `organization_name` | `varchar(160)` | YES | - | - | - |
| `website_url` | `varchar(255)` | YES | - | - | - |
| `primary_use_case` | `varchar(255)` | YES | - | - | - |
| `technical_contact_email` | `varchar(191)` | YES | - | - | - |
| `webhook_default_url` | `varchar(255)` | YES | - | - | - |
| `terms_version` | `varchar(32)` | NO | - | - | `2026-12-v1` |
| `terms_accepted_at` | `datetime` | YES | - | - | - |
| `onboarding_step` | `enum('profile','terms','sandbox_app','ready')` | NO | - | - | `profile` |
| `portal_status` | `enum('pending','sandbox_active','production_requested','suspended')` | NO | MUL | - | `pending` |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdpp_acct`(api_account_id), `idx_hdpp_status`(portal_status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdpp_user`(user_id)


### `hacos_developer_tasks` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `task_code` | `varchar(32)` | NO | UNI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `objective` | `text` | NO | - | - | - |
| `task_category` | `varchar(64)` | NO | - | - | `development_request` |
| `department_code` | `varchar(24)` | NO | - | - | `DEV` |
| `project_id` | `varchar(36)` | YES | - | - | - |
| `project_task_id` | `varchar(36)` | YES | - | - | - |
| `target_area` | `varchar(80)` | NO | - | - | `platform` |
| `target_environment` | `enum('local','staging','production_plan_only')` | NO | MUL | - | `staging` |
| `risk_level` | `enum('low','medium','high','critical')` | NO | - | - | `medium` |
| `priority` | `enum('low','medium','high','critical')` | NO | - | - | `medium` |
| `current_step` | `tinyint unsigned` | NO | MUL | - | `1` |
| `step_states_json` | `longtext` | NO | - | - | - |
| `affected_files_json` | `text` | YES | - | - | - |
| `acceptance_criteria_json` | `longtext` | YES | - | - | - |
| `defect_severity` | `varchar(32)` | YES | - | - | - |
| `reproduction_steps` | `text` | YES | - | - | - |
| `release_tag` | `varchar(64)` | YES | - | - | - |
| `verification_evidence_json` | `longtext` | YES | - | - | - |
| `status` | `enum('open','in_progress','awaiting_approval','escalated','verified','closed','blocked')` | NO | MUL | - | `open` |
| `escalation_reason` | `text` | YES | - | - | - |
| `assigned_user_id` | `varchar(36)` | YES | - | - | - |
| `owner_type` | `enum('human','ai_employee')` | NO | - | - | `human` |
| `owner_ai_employee_id` | `varchar(36)` | YES | - | - | - |
| `created_by` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hdw_task_env`(target_environment), `idx_hdw_task_status`(status), `idx_hdw_task_step`(current_step), UNIQUE `PRIMARY`(id), UNIQUE `uq_hdw_task_code`(task_code)


### `hacos_employee_roles` (InnoDB · ~9 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `role_slug` | `varchar(48)` | NO | UNI | - | - |
| `display_name` | `varchar(100)` | NO | - | - | - |
| `actor_class` | `enum('human','ai_employee')` | NO | MUL | - | `human` |
| `hierarchy_rank` | `int` | NO | - | - | `50` |
| `description` | `text` | YES | - | - | - |
| `default_permissions_json` | `json` | NO | - | - | - |
| `restrictions_json` | `json` | YES | - | - | - |
| `is_system_locked` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_her_actor_rank`(actor_class,hierarchy_rank), UNIQUE `PRIMARY`(id), UNIQUE `uq_her_role_slug`(role_slug)


### `hacos_employee_transfers` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `employee_type` | `enum('human','ai_employee')` | NO | MUL | - | `human` |
| `employee_id` | `varchar(36)` | NO | - | - | - |
| `user_id` | `varchar(36)` | YES | - | - | - |
| `from_department_code` | `varchar(24)` | YES | MUL | - | - |
| `to_department_code` | `varchar(24)` | NO | - | - | - |
| `from_position_id` | `varchar(36)` | YES | - | - | - |
| `to_position_id` | `varchar(36)` | YES | - | - | - |
| `from_manager_id` | `varchar(36)` | YES | - | - | - |
| `to_manager_id` | `varchar(36)` | YES | - | - | - |
| `reason` | `varchar(500)` | NO | - | - | - |
| `authorized_by_user_id` | `varchar(36)` | YES | - | - | - |
| `before_snapshot_json` | `json` | YES | - | - | - |
| `after_snapshot_json` | `json` | YES | - | - | - |
| `request_id` | `varchar(120)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_het_depts`(from_department_code,to_department_code), `idx_het_employee_time`(employee_type,employee_id,created_at), UNIQUE `PRIMARY`(id)


### `hacos_executive_alerts` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `alert_code` | `varchar(64)` | NO | UNI | - | - |
| `source_module` | `varchar(64)` | NO | - | - | `command_centre` |
| `department_code` | `varchar(24)` | NO | - | - | `EXEC` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `severity` | `enum('info','warning','high','critical')` | NO | - | - | `warning` |
| `title` | `varchar(200)` | NO | - | - | - |
| `details` | `text` | YES | - | - | - |
| `status` | `enum('open','acknowledged','resolved')` | NO | MUL | - | `open` |
| `acknowledged_by_user_id` | `varchar(36)` | YES | - | - | - |
| `acknowledged_at` | `datetime` | YES | - | - | - |
| `resolved_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hea_created`(created_at), `idx_hea_status_sev`(status,severity,department_code), UNIQUE `PRIMARY`(id), UNIQUE `uq_hea_alert_code`(alert_code)


### `hacos_executive_briefs` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `brief_code` | `varchar(64)` | NO | UNI | - | - |
| `period_type` | `enum('daily','weekly','monthly','ad_hoc')` | NO | MUL | - | `daily` |
| `period_label` | `varchar(64)` | NO | - | - | - |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `department_scope` | `varchar(24)` | NO | - | - | `*` |
| `generated_by_user_id` | `varchar(36)` | NO | - | - | - |
| `executive_summary` | `longtext` | NO | - | - | - |
| `verified_facts_json` | `json` | YES | - | - | - |
| `missing_reports_json` | `json` | YES | - | - | - |
| `active_alerts_snapshot_json` | `json` | YES | - | - | - |
| `recommended_actions_json` | `json` | YES | - | - | - |
| `citations_json` | `json` | YES | - | - | - |
| `model_used` | `varchar(160)` | YES | - | - | - |
| `status` | `enum('draft','published','generated','reviewed','archived')` | NO | - | - | `published` |
| `created_at` | `timestamp` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_heb_created`(created_at), `idx_heb_period`(period_type,period_label,country_code), UNIQUE `PRIMARY`(id), UNIQUE `uq_heb_brief_code`(brief_code)


### `hacos_executive_decisions` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `decision_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(200)` | NO | - | - | - |
| `decision_summary` | `text` | NO | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | `EXEC` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `risk_level` | `enum('low','medium','high','critical')` | NO | - | - | `medium` |
| `status` | `enum('proposed','awaiting_approval','approved','rejected','executed')` | NO | - | - | `proposed` |
| `approval_id` | `varchar(36)` | YES | MUL | - | - |
| `payload_snapshot_json` | `json` | YES | - | - | - |
| `decided_by_user_id` | `varchar(36)` | YES | - | - | - |
| `decided_at` | `datetime` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hed_approval`(approval_id), `idx_hed_dept_status`(department_code,status,risk_level), UNIQUE `PRIMARY`(id), UNIQUE `uq_hed_decision_code`(decision_code)


### `hacos_finance_audit_briefs` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `brief_code` | `varchar(64)` | NO | UNI | - | - |
| `period_label` | `varchar(64)` | NO | MUL | - | - |
| `department_code` | `varchar(24)` | NO | - | - | `FIN` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `summary_text` | `longtext` | NO | - | - | - |
| `metrics_snapshot_json` | `json` | NO | - | - | - |
| `discrepancy_count` | `int` | NO | - | - | `0` |
| `ai_budget_usd_used` | `decimal(12,4)` | NO | - | - | `0.0000` |
| `generated_by_user_id` | `varchar(36)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hfab_period`(period_label,created_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hfab_code`(brief_code)


### `hacos_finance_correction_proposals` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `proposal_code` | `varchar(64)` | NO | UNI | - | - |
| `discrepancy_id` | `varchar(36)` | YES | - | - | - |
| `department_code` | `varchar(24)` | NO | - | - | `FIN` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `adjustment_type` | `varchar(64)` | NO | - | - | - |
| `account_code` | `varchar(64)` | NO | - | - | - |
| `amount_ngn` | `decimal(15,2)` | NO | - | - | `0.00` |
| `rationale` | `text` | NO | - | - | - |
| `payload_snapshot_json` | `json` | YES | - | - | - |
| `approval_tier` | `tinyint unsigned` | NO | - | - | `3` |
| `approval_id` | `varchar(36)` | YES | MUL | - | - |
| `accounting_adjustment_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('awaiting_approval','approved','rejected','executed')` | NO | MUL | - | `awaiting_approval` |
| `proposed_by_user_id` | `varchar(36)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hfcp_approval`(approval_id), `idx_hfcp_status`(status,department_code), UNIQUE `PRIMARY`(id), UNIQUE `uq_hfcp_code`(proposal_code)


### `hacos_finance_discrepancies` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `discrepancy_code` | `varchar(64)` | NO | UNI | - | - |
| `source_check` | `varchar(80)` | NO | - | - | - |
| `department_code` | `varchar(24)` | NO | - | - | `FIN` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `severity` | `enum('low','medium','high','critical')` | NO | - | - | `high` |
| `classification` | `varchar(64)` | NO | - | - | `unresolved` |
| `amount_ngn` | `decimal(15,2)` | NO | - | - | `0.00` |
| `description` | `text` | NO | - | - | - |
| `reference_entity` | `varchar(120)` | YES | - | - | - |
| `status` | `enum('open','investigating','proposal_submitted','resolved','dismissed')` | NO | MUL | - | `open` |
| `linked_task_id` | `varchar(36)` | YES | MUL | - | - |
| `detected_by_user_id` | `varchar(36)` | YES | - | - | - |
| `resolved_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hfd_status_sev`(status,severity,department_code), `idx_hfd_task`(linked_task_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hfd_code`(discrepancy_code)


### `hacos_human_employees` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `employee_code` | `varchar(48)` | NO | UNI | - | - |
| `user_id` | `varchar(36)` | YES | UNI | - | - |
| `tenant_id` | `varchar(36)` | NO | - | - | `hambak_ng` |
| `country_code` | `char(2)` | NO | - | - | `NG` |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `position_id` | `varchar(36)` | YES | - | - | - |
| `manager_employee_id` | `varchar(36)` | YES | MUL | - | - |
| `full_name` | `varchar(150)` | NO | - | - | - |
| `work_email` | `varchar(191)` | NO | - | - | - |
| `job_title` | `varchar(120)` | NO | - | - | - |
| `employment_status` | `enum('active','suspended','on_leave','archived')` | NO | - | - | `active` |
| `hired_at` | `date` | YES | - | - | - |
| `suspended_at` | `datetime` | YES | - | - | - |
| `archived_at` | `datetime` | YES | - | - | - |
| `notes` | `text` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hhe_dept_status`(department_code,employment_status), `idx_hhe_manager`(manager_employee_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hhe_employee_code`(employee_code), UNIQUE `uq_hhe_user_id`(user_id)


### `hacos_integration_contracts` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `contract_code` | `varchar(64)` | NO | UNI | - | - |
| `tenant_id` | `varchar(36)` | NO | MUL | - | `tnt_hambaktech` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `business_unit` | `varchar(64)` | NO | - | - | `digital_services` |
| `service_category` | `varchar(64)` | NO | - | - | - |
| `adapter_class` | `varchar(120)` | NO | - | - | - |
| `provider_key` | `varchar(64)` | NO | - | - | - |
| `config_json` | `json` | NO | - | - | - |
| `rate_limit_rpm` | `int` | NO | - | - | `60` |
| `pricing_config_json` | `json` | NO | - | - | - |
| `health_status` | `enum('unknown','healthy','degraded','unhealthy')` | NO | - | - | `unknown` |
| `approval_required` | `tinyint(1)` | NO | - | - | `1` |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('draft','active','paused','disabled')` | NO | - | - | `active` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hic_tenant_country_status`(tenant_id,country_code,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hic_code`(contract_code)


### `hacos_job_dead_letters` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `dlq_code` | `varchar(64)` | NO | UNI | - | - |
| `source_type` | `enum('automation_run','schedule_dispatch','report_export')` | NO | - | - | `automation_run` |
| `source_run_id` | `varchar(36)` | YES | MUL | - | - |
| `workflow_id` | `varchar(36)` | YES | - | - | - |
| `schedule_id` | `varchar(36)` | YES | - | - | - |
| `department_code` | `varchar(32)` | NO | MUL | - | `EXEC` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `error_code` | `varchar(64)` | NO | - | - | - |
| `error_message` | `text` | NO | - | - | - |
| `payload_snapshot_json` | `json` | NO | - | - | - |
| `attempt_count` | `int` | NO | - | - | `1` |
| `status` | `enum('open','replayed','resolved','discarded')` | NO | MUL | - | `open` |
| `replayed_run_id` | `varchar(36)` | YES | - | - | - |
| `resolved_by_user_id` | `varchar(36)` | YES | - | - | - |
| `resolved_notes` | `text` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hjdl_dept`(department_code), `idx_hjdl_run`(source_run_id), `idx_hjdl_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hjdl_code`(dlq_code)


### `hacos_knowledge_chunks` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `document_id` | `varchar(36)` | NO | MUL | - | - |
| `version_number` | `int` | NO | - | - | `1` |
| `chunk_index` | `int` | NO | - | - | `0` |
| `heading_path` | `varchar(255)` | YES | - | - | - |
| `content_text` | `longtext` | NO | MUL | - | - |
| `token_count` | `int` | NO | - | - | `0` |
| `keywords_json` | `json` | YES | - | - | - |
| `embedding_vector_json` | `json` | YES | - | - | - |
| `embedding_model_id` | `varchar(36)` | YES | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | `EXEC` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `classification` | `enum('public','internal','confidential','restricted')` | NO | - | - | `internal` |
| `audience_scope` | `enum('internal_staff','customer_approved','executive_only')` | NO | - | - | `internal_staff` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hkc_doc_ver`(document_id,version_number,chunk_index), `idx_hkc_scope`(department_code,country_code,classification,audience_scope), `idx_hkc_text`(content_text,heading_path), UNIQUE `PRIMARY`(id)


### `hacos_knowledge_conflicts` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `document_id` | `varchar(36)` | NO | MUL | - | - |
| `conflicting_document_id` | `varchar(36)` | NO | - | - | - |
| `conflict_type` | `varchar(64)` | NO | - | - | `overlapping_topic` |
| `severity` | `enum('low','medium','high')` | NO | - | - | `medium` |
| `summary` | `varchar(255)` | NO | - | - | - |
| `status` | `enum('open','resolved','dismissed')` | NO | MUL | - | `open` |
| `resolution_notes` | `varchar(255)` | YES | - | - | - |
| `resolved_by_user_id` | `varchar(36)` | YES | - | - | - |
| `resolved_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hkcf_doc`(document_id), `idx_hkcf_status`(status,created_at), UNIQUE `PRIMARY`(id)


### `hacos_knowledge_documents` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `doc_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(200)` | NO | - | - | - |
| `summary` | `text` | YES | - | - | - |
| `source_type` | `enum('upload','markdown','text','csv','json','html','pdf','docx','policy','manual')` | NO | - | - | `upload` |
| `original_filename` | `varchar(255)` | YES | - | - | - |
| `mime_type` | `varchar(120)` | YES | - | - | - |
| `file_size_bytes` | `int unsigned` | NO | - | - | `0` |
| `storage_ref` | `varchar(255)` | YES | - | - | - |
| `source_checksum` | `char(64)` | NO | - | - | - |
| `topic_key` | `varchar(96)` | YES | MUL | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | `EXEC` |
| `shared_departments_json` | `json` | YES | - | - | - |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `classification` | `enum('public','internal','confidential','restricted')` | NO | - | - | `internal` |
| `audience_scope` | `enum('internal_staff','customer_approved','executive_only')` | NO | MUL | - | `internal_staff` |
| `owner_user_id` | `varchar(36)` | YES | - | - | - |
| `approved_by_user_id` | `varchar(36)` | YES | - | - | - |
| `approved_at` | `datetime` | YES | - | - | - |
| `published_at` | `datetime` | YES | - | - | - |
| `review_due_at` | `datetime` | YES | - | - | - |
| `expires_at` | `datetime` | YES | - | - | - |
| `current_version` | `int` | NO | - | - | `1` |
| `processing_status` | `enum('uploaded','validating','extracting','chunking','indexed','failed')` | NO | - | - | `uploaded` |
| `lifecycle_status` | `enum('draft','pending_approval','published','stale','archived','rejected')` | NO | - | - | `draft` |
| `prompt_injection_flagged` | `tinyint(1)` | NO | - | - | `0` |
| `injection_findings_json` | `json` | YES | - | - | - |
| `conflict_count` | `int` | NO | - | - | `0` |
| `tags_json` | `json` | YES | - | - | - |
| `extraction_error` | `text` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `updated_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hkd_audience_pub`(audience_scope,lifecycle_status,expires_at), `idx_hkd_scope_status`(department_code,country_code,classification,lifecycle_status), `idx_hkd_topic`(topic_key,lifecycle_status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hkd_doc_code`(doc_code)


### `hacos_knowledge_ingestion_jobs` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `document_id` | `varchar(36)` | NO | MUL | - | - |
| `version_number` | `int` | NO | - | - | `1` |
| `stage` | `enum('uploaded','validated','extracted','classified','chunked','indexed','completed','failed')` | NO | - | - | `uploaded` |
| `status` | `enum('running','completed','failed')` | NO | - | - | `running` |
| `extracted_chars` | `int` | NO | - | - | `0` |
| `chunks_created` | `int` | NO | - | - | `0` |
| `injection_flagged` | `tinyint(1)` | NO | - | - | `0` |
| `duration_ms` | `int` | NO | - | - | `0` |
| `error_message` | `text` | YES | - | - | - |
| `triggered_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hkij_doc_time`(document_id,created_at), UNIQUE `PRIMARY`(id)


### `hacos_knowledge_retrieval_logs` (InnoDB · ~10 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_id` | `varchar(120)` | NO | - | - | - |
| `actor_type` | `enum('human','ai_employee','customer')` | NO | MUL | - | `human` |
| `actor_id` | `varchar(36)` | YES | - | - | - |
| `department_code` | `varchar(24)` | YES | - | - | - |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `routing_class` | `enum('structured_db','live_api','knowledge_rag')` | NO | - | - | `knowledge_rag` |
| `query_text` | `varchar(500)` | NO | - | - | - |
| `matched_doc_ids_json` | `json` | YES | - | - | - |
| `citations_json` | `json` | YES | - | - | - |
| `result_count` | `int` | NO | - | - | `0` |
| `injection_blocked_count` | `int` | NO | - | - | `0` |
| `latency_ms` | `int` | NO | - | - | `0` |
| `created_at` | `timestamp` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hkrl_actor_route`(actor_type,routing_class), `idx_hkrl_time`(created_at), UNIQUE `PRIMARY`(id)


### `hacos_knowledge_versions` (InnoDB · ~1 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `document_id` | `varchar(36)` | NO | MUL | - | - |
| `version_number` | `int` | NO | - | - | `1` |
| `extracted_text` | `longtext` | NO | - | - | - |
| `content_checksum` | `char(64)` | NO | - | - | - |
| `chunk_count` | `int` | NO | - | - | `0` |
| `change_notes` | `varchar(255)` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `approved_by_user_id` | `varchar(36)` | YES | - | - | - |
| `approved_at` | `datetime` | YES | - | - | - |
| `status` | `enum('draft','pending_approval','published','superseded','archived')` | NO | - | - | `draft` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hkv_status`(document_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hkv_doc_ver`(document_id,version_number)


### `hacos_learning_lessons` (InnoDB · ~1 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `lesson_code` | `varchar(64)` | NO | UNI | - | - |
| `source_type` | `enum('ai_task_run','cos_feedback','cos_conversation','incident_resolution','customer_support','manual_lesson')` | NO | MUL | - | `manual_lesson` |
| `source_ref_id` | `varchar(80)` | YES | - | - | - |
| `department_code` | `varchar(32)` | NO | - | - | `EXEC` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `topic_key` | `varchar(96)` | YES | MUL | - | - |
| `title` | `varchar(200)` | NO | - | - | - |
| `lesson_text` | `text` | NO | - | - | - |
| `classification` | `enum('public','internal','confidential','restricted')` | NO | - | - | `internal` |
| `audience_scope` | `enum('internal_staff','customer_approved','executive_only')` | NO | - | - | `internal_staff` |
| `prompt_injection_flagged` | `tinyint(1)` | NO | - | - | `0` |
| `pii_redacted` | `tinyint(1)` | NO | - | - | `0` |
| `status` | `enum('pending_approval','approved_published','rejected','withdrawn')` | NO | MUL | - | `pending_approval` |
| `published_document_id` | `varchar(64)` | YES | - | - | - |
| `distillation_mode` | `enum('deterministic','live_gateway')` | NO | - | - | `deterministic` |
| `helpful_count` | `int unsigned` | NO | - | - | `0` |
| `needs_revision_count` | `int unsigned` | NO | - | - | `0` |
| `created_by_user_id` | `varchar(64)` | NO | - | - | - |
| `reviewed_by_user_id` | `varchar(64)` | YES | - | - | - |
| `review_note` | `varchar(500)` | YES | - | - | - |
| `reviewed_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hll_source`(source_type,source_ref_id), `idx_hll_status_dept`(status,department_code), `idx_hll_topic`(topic_key), UNIQUE `PRIMARY`(id), UNIQUE `uq_hll_code`(lesson_code)


### `hacos_mobile_devices` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `tenant_id` | `varchar(36)` | NO | MUL | - | `tnt_hambaktech` |
| `user_id` | `varchar(36)` | NO | - | - | - |
| `device_uuid` | `varchar(128)` | NO | - | - | - |
| `platform` | `enum('android','ios','web')` | NO | - | - | `android` |
| `device_label` | `varchar(120)` | NO | - | - | - |
| `app_version` | `varchar(32)` | NO | - | - | `1.0.1` |
| `min_supported_version` | `varchar(32)` | NO | - | - | `1.0.0` |
| `push_channel` | `enum('fcm','apns','webpush','none')` | NO | - | - | `none` |
| `push_token_masked` | `varchar(96)` | YES | - | - | - |
| `token_version` | `int unsigned` | NO | - | - | `1` |
| `session_jti` | `varchar(128)` | YES | - | - | - |
| `api_version` | `varchar(16)` | NO | - | - | `v1` |
| `status` | `enum('active','revoked','upgrade_required')` | NO | - | - | `active` |
| `last_seen_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hmd_tenant_user_status`(tenant_id,user_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hmd_tenant_user_dev`(tenant_id,user_id,device_uuid)


### `hacos_notification_logs` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `event_type` | `varchar(64)` | NO | MUL | - | - |
| `channel` | `enum('in_app','email','sms','web_push')` | NO | MUL | - | - |
| `recipient_user_id` | `varchar(36)` | YES | MUL | - | - |
| `recipient_contact_masked` | `varchar(120)` | YES | - | - | - |
| `department_code` | `varchar(24)` | YES | - | - | - |
| `severity` | `enum('info','warning','high','critical')` | NO | - | - | `info` |
| `title` | `varchar(180)` | NO | - | - | - |
| `status` | `enum('sent','skipped','failed')` | NO | - | - | `sent` |
| `error_message` | `varchar(240)` | YES | - | - | - |
| `resource_type` | `varchar(64)` | YES | - | - | - |
| `resource_id` | `varchar(64)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hnl_channel_status`(channel,status), `idx_hnl_event_time`(event_type,created_at), `idx_hnl_user`(recipient_user_id,created_at), UNIQUE `PRIMARY`(id)


### `hacos_ops_incidents` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `incident_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(180)` | NO | - | - | - |
| `severity` | `enum('sev1','sev2','sev3','sev4')` | NO | MUL | - | `sev3` |
| `status` | `enum('open','investigating','mitigated','resolved','closed')` | NO | - | - | `open` |
| `department_code` | `varchar(32)` | NO | MUL | - | `OPS` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `affected_component` | `varchar(120)` | NO | - | - | - |
| `summary` | `text` | NO | - | - | - |
| `postmortem_id` | `varchar(36)` | YES | - | - | - |
| `postmortem_required` | `tinyint(1)` | NO | - | - | `0` |
| `opened_by_user_id` | `varchar(36)` | YES | - | - | - |
| `resolved_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hoi_dept`(department_code), `idx_hoi_sev_status`(severity,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hoi_code`(incident_code)


### `hacos_ops_postmortems` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `postmortem_code` | `varchar(64)` | NO | UNI | - | - |
| `incident_id` | `varchar(36)` | NO | MUL | - | - |
| `title` | `varchar(180)` | NO | - | - | - |
| `department_code` | `varchar(32)` | NO | MUL | - | `OPS` |
| `root_cause_summary` | `text` | NO | - | - | - |
| `impact_summary` | `text` | NO | - | - | - |
| `action_items_json` | `json` | NO | - | - | - |
| `blameless_verified` | `tinyint(1)` | NO | - | - | `1` |
| `status` | `enum('draft','review','published')` | NO | - | - | `published` |
| `author_user_id` | `varchar(36)` | YES | - | - | - |
| `published_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hop_dept`(department_code), `idx_hop_incident`(incident_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hop_code`(postmortem_code)


### `hacos_outbound_provider_logs` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_id` | `varchar(64)` | NO | MUL | - | - |
| `idempotency_key` | `varchar(120)` | YES | - | - | - |
| `business_service_key` | `varchar(80)` | NO | MUL | - | - |
| `operation` | `varchar(80)` | NO | - | - | - |
| `provider_key` | `varchar(64)` | NO | MUL | - | - |
| `fallback_from_provider_key` | `varchar(64)` | YES | - | - | - |
| `attempt_number` | `tinyint unsigned` | NO | - | - | `1` |
| `execution_mode` | `enum('simulated_sandbox','live_provider','dry_run','health_probe')` | NO | - | - | `simulated_sandbox` |
| `environment_assignment` | `enum('sandbox','staging','production')` | NO | - | - | `sandbox` |
| `status` | `enum('success','failed','replayed','circuit_open','rate_limited','blocked','unconfigured')` | NO | MUL | - | `success` |
| `normalized_error_code` | `varchar(64)` | YES | - | - | - |
| `http_status` | `int` | YES | - | - | - |
| `latency_ms` | `int unsigned` | NO | - | - | `0` |
| `usage_units` | `decimal(12,4)` | NO | - | - | `1.0000` |
| `estimated_cost_ngn` | `decimal(15,4)` | NO | - | - | `0.0000` |
| `estimated_cost_usd` | `decimal(15,6)` | NO | - | - | `0.000000` |
| `request_summary_json` | `json` | YES | - | - | - |
| `response_summary_json` | `json` | YES | - | - | - |
| `actor_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hopl_provider_time`(provider_key,created_at), `idx_hopl_req`(request_id), `idx_hopl_status`(status,execution_mode), UNIQUE `PRIMARY`(id), UNIQUE `uq_hopl_idem`(business_service_key,idempotency_key)


### `hacos_outbound_provider_proposals` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `proposal_code` | `varchar(64)` | NO | UNI | - | - |
| `provider_key` | `varchar(64)` | NO | - | - | - |
| `change_type` | `varchar(64)` | NO | - | - | - |
| `department_code` | `varchar(24)` | NO | - | - | `TECH` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `rationale` | `text` | NO | - | - | - |
| `requested_changes_json` | `json` | NO | - | - | - |
| `approval_tier` | `tinyint unsigned` | NO | - | - | `3` |
| `approval_id` | `varchar(36)` | YES | MUL | - | - |
| `status` | `enum('awaiting_approval','approved','rejected','executed')` | NO | MUL | - | `awaiting_approval` |
| `proposed_by_user_id` | `varchar(36)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hopp_approval`(approval_id), `idx_hopp_status`(status,provider_key), UNIQUE `PRIMARY`(id), UNIQUE `uq_hopp_code`(proposal_code)


### `hacos_outbound_providers` (InnoDB · ~9 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_key` | `varchar(64)` | NO | UNI | - | - |
| `display_name` | `varchar(120)` | NO | - | - | - |
| `category` | `enum('telecom','payment','identity','messaging_sms','messaging_email','ai','education','storage_media','custom_http')` | NO | MUL | - | `custom_http` |
| `service_description` | `text` | YES | - | - | - |
| `adapter_class` | `varchar(160)` | NO | - | - | `GenericHttpOutboundAdapter` |
| `base_url` | `varchar(255)` | NO | - | - | - |
| `auth_method` | `enum('bearer','header_key','basic','hmac','query_key','smtp_auth','none')` | NO | - | - | `bearer` |
| `auth_header_name` | `varchar(64)` | NO | - | - | `Authorization` |
| `api_version` | `varchar(32)` | NO | - | - | `v1` |
| `supported_operations_json` | `json` | NO | - | - | - |
| `supported_countries_json` | `json` | NO | - | - | - |
| `capabilities_json` | `json` | NO | - | - | - |
| `timeout_ms` | `int unsigned` | NO | - | - | `30000` |
| `retry_max` | `tinyint unsigned` | NO | - | - | `2` |
| `retry_backoff_ms` | `int unsigned` | NO | - | - | `350` |
| `rate_limit_rpm` | `int unsigned` | NO | - | - | `120` |
| `health_status` | `enum('unknown','healthy','degraded','unhealthy')` | NO | MUL | - | `unknown` |
| `availability_status` | `enum('active','paused','degraded','disabled','maintenance')` | NO | - | - | `paused` |
| `environment_assignment` | `enum('sandbox','staging','production')` | NO | - | - | `sandbox` |
| `pricing_metadata_json` | `json` | NO | - | - | - |
| `docs_ref` | `varchar(255)` | YES | - | - | - |
| `operational_limits_json` | `json` | NO | - | - | - |
| `linked_core_provider_id` | `varchar(50)` | YES | - | - | - |
| `linked_ai_provider_id` | `varchar(36)` | YES | - | - | - |
| `credentials_encrypted` | `longtext` | YES | - | - | - |
| `key_version` | `int unsigned` | NO | - | - | `1` |
| `key_fingerprint` | `varchar(128)` | YES | - | - | - |
| `secret_masked` | `varchar(64)` | YES | - | - | - |
| `last_rotated_at` | `datetime` | YES | - | - | - |
| `revoked_at` | `datetime` | YES | - | - | - |
| `circuit_state` | `enum('closed','open','half_open')` | NO | - | - | `closed` |
| `consecutive_failures` | `int unsigned` | NO | - | - | `0` |
| `circuit_opened_at` | `datetime` | YES | - | - | - |
| `last_health_check_at` | `datetime` | YES | - | - | - |
| `last_health_message` | `varchar(255)` | YES | - | - | - |
| `last_latency_ms` | `int unsigned` | NO | - | - | `0` |
| `department_code` | `varchar(24)` | NO | - | - | `TECH` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hop_cat_status`(category,availability_status,environment_assignment), `idx_hop_health`(health_status,circuit_state), UNIQUE `PRIMARY`(id), UNIQUE `uq_hop_provider_key`(provider_key)


### `hacos_performance_benchmarks` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `benchmark_code` | `varchar(64)` | NO | UNI | - | - |
| `workload_name` | `varchar(140)` | NO | MUL | - | - |
| `department_code` | `varchar(32)` | NO | MUL | - | `TECH` |
| `concurrency` | `int` | NO | - | - | `1` |
| `total_requests` | `int` | NO | - | - | `1` |
| `success_count` | `int` | NO | - | - | `0` |
| `shed_count` | `int` | NO | - | - | `0` |
| `p50_ms` | `decimal(10,3)` | NO | - | - | `0.000` |
| `p95_ms` | `decimal(10,3)` | NO | - | - | `0.000` |
| `p99_ms` | `decimal(10,3)` | NO | - | - | `0.000` |
| `throughput_rps` | `decimal(12,2)` | NO | - | - | `0.00` |
| `memory_mb` | `decimal(10,2)` | NO | - | - | `0.00` |
| `environment` | `enum('local','ci','staging')` | NO | - | - | `local` |
| `executed_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hpb_dept`(department_code), `idx_hpb_workload`(workload_name), UNIQUE `PRIMARY`(id), UNIQUE `uq_hpb_code`(benchmark_code)


### `hacos_periodic_reviews` (InnoDB · ~3 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `review_code` | `varchar(64)` | NO | UNI | - | - |
| `review_type` | `enum('access_audit','ai_provider_audit','backup_restore_drill','cost_efficiency','security_posture')` | NO | MUL | - | `access_audit` |
| `title` | `varchar(180)` | NO | - | - | - |
| `department_code` | `varchar(32)` | NO | MUL | - | `OPS` |
| `owner_role` | `varchar(64)` | NO | - | - | `chief_of_staff` |
| `cadence_days` | `int` | NO | - | - | `30` |
| `last_completed_at` | `datetime` | YES | - | - | - |
| `next_due_at` | `datetime` | NO | - | - | - |
| `status` | `enum('scheduled','due_soon','overdue','completed')` | NO | - | - | `scheduled` |
| `findings_notes` | `text` | YES | - | - | - |
| `completed_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hpr_dept`(department_code), `idx_hpr_type_status`(review_type,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hpr_code`(review_code)


### `hacos_permission_history` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `seq_no` | `bigint` | NO | UNI | auto_increment | - |
| `id` | `varchar(36)` | NO | PRI | - | - |
| `target_user_id` | `varchar(36)` | YES | MUL | - | - |
| `actor_user_id` | `varchar(36)` | YES | MUL | - | - |
| `change_type` | `varchar(64)` | NO | MUL | - | - |
| `role_slug` | `varchar(48)` | YES | - | - | - |
| `permission_key` | `varchar(96)` | YES | - | - | - |
| `country_code` | `varchar(4)` | NO | - | - | `NG` |
| `department_code` | `varchar(24)` | YES | - | - | - |
| `before_json` | `json` | YES | - | - | - |
| `after_json` | `json` | YES | - | - | - |
| `reason` | `varchar(255)` | YES | - | - | - |
| `request_id` | `varchar(120)` | NO | - | - | - |
| `ip_address` | `varchar(64)` | YES | - | - | - |
| `created_at_utc` | `datetime` | NO | - | - | - |


**Indexes:** `idx_hph_actor_time`(actor_user_id,created_at_utc), `idx_hph_change_type`(change_type,created_at_utc), `idx_hph_target_time`(target_user_id,created_at_utc), UNIQUE `PRIMARY`(id), UNIQUE `uq_hph_seq_no`(seq_no)


### `hacos_position_templates` (InnoDB · ~40 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `template_code` | `varchar(64)` | NO | UNI | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `title` | `varchar(160)` | NO | - | - | - |
| `actor_class` | `enum('human','ai_employee','hybrid')` | NO | - | - | `human` |
| `hierarchy_level` | `tinyint unsigned` | NO | - | - | `3` |
| `reports_to_template_code` | `varchar(64)` | YES | - | - | - |
| `default_permissions_json` | `json` | YES | - | - | - |
| `responsibilities_json` | `json` | YES | - | - | - |
| `restrictions_json` | `json` | YES | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hptpl_dept`(department_code,hierarchy_level,is_active), UNIQUE `PRIMARY`(id), UNIQUE `uq_hptpl_code`(template_code)


### `hacos_positions` (InnoDB · ~9 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `tenant_id` | `varchar(36)` | NO | - | - | `hambak_ng` |
| `country_code` | `char(2)` | NO | - | - | `NG` |
| `position_code` | `varchar(48)` | NO | UNI | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `title` | `varchar(120)` | NO | - | - | - |
| `level_rank` | `int` | NO | - | - | `5` |
| `reports_to_position_id` | `varchar(36)` | YES | MUL | - | - |
| `employment_type` | `enum('human','ai_employee','hybrid')` | NO | - | - | `human` |
| `description` | `text` | YES | - | - | - |
| `is_head_position` | `tinyint(1)` | NO | - | - | `0` |
| `status` | `enum('active','paused','archived')` | NO | - | - | `active` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hp_dept_status`(department_code,status), `idx_hp_reports_to`(reports_to_position_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_hp_position_code`(position_code)


### `hacos_privacy_data_flows` (InnoDB · ~3 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `flow_code` | `varchar(64)` | NO | UNI | - | - |
| `name` | `varchar(160)` | NO | - | - | - |
| `source_table` | `varchar(80)` | NO | - | - | - |
| `destination_type` | `enum('internal_console','ai_vendor','customer_portal','audit_ledger','export_bundle')` | NO | MUL | - | `internal_console` |
| `pii_fields_json` | `json` | NO | - | - | - |
| `redaction_mode` | `enum('mask_partial','strict_redact','block_transmission','read_only_masked')` | NO | - | - | `strict_redact` |
| `ai_vendor_pii_blocked` | `tinyint(1)` | NO | - | - | `1` |
| `retention_days` | `int` | NO | - | - | `365` |
| `lawful_basis` | `varchar(120)` | NO | - | - | `NDPA Art. 25 Contract & Legal Ob` |
| `department_code` | `varchar(32)` | NO | - | - | `COMP` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `status` | `enum('active','paused','archived')` | NO | MUL | - | `active` |
| `last_verified_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hpdf_dest`(destination_type), `idx_hpdf_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hpdf_code`(flow_code)


### `hacos_project_tasks` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `project_id` | `varchar(36)` | YES | MUL | - | - |
| `task_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(200)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | `EXEC` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `priority` | `enum('low','medium','high','critical')` | NO | - | - | `medium` |
| `status` | `enum('draft','queued','blocked','assigned','in_progress','awaiting_approval','completed_pending_verify','revision_requested','verified','rejected','failed','cancelled','archived')` | NO | - | - | `draft` |
| `assignee_type` | `enum('unassigned','human','ai_employee')` | NO | MUL | - | `unassigned` |
| `assignee_user_id` | `varchar(36)` | YES | - | - | - |
| `assignee_ai_employee_id` | `varchar(36)` | YES | - | - | - |
| `requires_approval` | `tinyint(1)` | NO | - | - | `0` |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `deliverable_summary` | `text` | YES | - | - | - |
| `verification_notes` | `text` | YES | - | - | - |
| `verified_by_user_id` | `varchar(36)` | YES | - | - | - |
| `verified_at` | `datetime` | YES | - | - | - |
| `due_at` | `datetime` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hpt_assignee`(assignee_type,assignee_user_id,assignee_ai_employee_id), `idx_hpt_dept_status`(department_code,country_code,status), `idx_hpt_project_status`(project_id,status,priority), UNIQUE `PRIMARY`(id), UNIQUE `uq_hpt_task_code`(task_code)


### `hacos_projects` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `project_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(200)` | NO | - | - | - |
| `objective` | `text` | YES | - | - | - |
| `department_code` | `varchar(24)` | NO | MUL | - | `EXEC` |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `priority` | `enum('low','medium','high','critical')` | NO | - | - | `medium` |
| `status` | `enum('draft','active','blocked','completed','cancelled','archived')` | NO | - | - | `active` |
| `owner_user_id` | `varchar(36)` | YES | MUL | - | - |
| `target_date` | `datetime` | YES | - | - | - |
| `completed_at` | `datetime` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hp_dept_status`(department_code,country_code,status), `idx_hp_owner`(owner_user_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hp_project_code`(project_code)


### `hacos_provider_cost_snapshots` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `model_id` | `varchar(36)` | NO | MUL | - | - |
| `provider_id` | `varchar(36)` | NO | MUL | - | - |
| `version_number` | `int` | NO | - | - | `1` |
| `cost_currency` | `char(3)` | NO | - | - | `USD` |
| `pricing_unit` | `varchar(32)` | NO | - | - | `per_1m_tokens` |
| `pricing_basis` | `varchar(48)` | NO | - | - | `per_1m_tokens` |
| `input_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `output_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `unit_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `schema_pricing_rules_json` | `json` | YES | - | - | - |
| `pricing_source` | `varchar(64)` | NO | - | - | `manual_verified` |
| `pricing_notes` | `varchar(255)` | YES | - | - | - |
| `pricing_verified` | `tinyint(1)` | NO | - | - | `0` |
| `effective_date` | `date` | NO | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hpcs_provider_time`(provider_id,created_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hpcs_model_ver`(model_id,version_number)


### `hacos_public_api_abuse_counters` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `subject_key` | `varchar(128)` | NO | UNI | - | - |
| `failure_count` | `int` | NO | - | - | `0` |
| `window_started_at` | `datetime` | NO | - | - | - |
| `blocked_until` | `datetime` | YES | MUL | - | - |
| `last_error_code` | `varchar(80)` | YES | - | - | - |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hpaac_blocked`(blocked_until), UNIQUE `PRIMARY`(id), UNIQUE `uq_hpaac_subject`(subject_key)


### `hacos_public_api_apps` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `api_account_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `app_code` | `varchar(48)` | NO | UNI | - | - |
| `app_name` | `varchar(120)` | NO | - | - | - |
| `description` | `varchar(500)` | YES | - | - | - |
| `environment` | `enum('sandbox','production')` | NO | - | - | `sandbox` |
| `allowed_scopes_json` | `json` | NO | - | - | - |
| `ip_allowlist_json` | `json` | NO | - | - | - |
| `webhook_url` | `varchar(255)` | YES | - | - | - |
| `max_payload_bytes` | `int` | NO | - | - | `65536` |
| `status` | `enum('pending_approval','active','suspended','revoked')` | NO | - | - | `pending_approval` |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `terms_accepted_at` | `datetime` | YES | - | - | - |
| `approved_by_user_id` | `varchar(36)` | YES | - | - | - |
| `approved_at` | `datetime` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hpaa_acct_status`(api_account_id,status), `idx_hpaa_user_status`(user_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hpaa_code`(app_code)


### `hacos_public_api_endpoints` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `endpoint_key` | `varchar(64)` | NO | UNI | - | - |
| `http_method` | `enum('GET','POST')` | NO | MUL | - | `GET` |
| `path_pattern` | `varchar(120)` | NO | - | - | - |
| `service_category` | `varchar(32)` | NO | MUL | - | `system` |
| `summary` | `varchar(150)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `required_scope` | `varchar(64)` | NO | - | - | - |
| `outbound_service_code` | `varchar(64)` | YES | - | - | - |
| `linked_commercial_service_code` | `varchar(64)` | YES | - | - | - |
| `requires_wallet_billing` | `tinyint(1)` | NO | - | - | `0` |
| `is_runware_derived` | `tinyint(1)` | NO | - | - | `0` |
| `sandbox_supported` | `tinyint(1)` | NO | - | - | `1` |
| `production_supported` | `tinyint(1)` | NO | - | - | `0` |
| `is_enabled` | `tinyint(1)` | NO | - | - | `1` |
| `rate_limit_rpm` | `int` | NO | - | - | `30` |
| `max_payload_bytes` | `int` | NO | - | - | `65536` |
| `request_schema_json` | `json` | YES | - | - | - |
| `response_example_json` | `json` | YES | - | - | - |
| `error_codes_json` | `json` | YES | - | - | - |
| `updated_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hpae_cat_enabled`(service_category,is_enabled), UNIQUE `PRIMARY`(id), UNIQUE `uq_hpae_key`(endpoint_key), UNIQUE `uq_hpae_method_path`(http_method,path_pattern)


### `hacos_public_api_requests` (InnoDB · ~3 rows · 16 KB data / 80 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_id` | `varchar(64)` | NO | UNI | - | - |
| `idempotency_key` | `varchar(120)` | YES | - | - | - |
| `payload_sha256` | `char(64)` | YES | - | - | - |
| `api_account_id` | `varchar(36)` | YES | MUL | - | - |
| `api_key_id` | `varchar(36)` | YES | MUL | - | - |
| `app_id` | `varchar(36)` | YES | - | - | - |
| `user_id` | `varchar(36)` | YES | - | - | - |
| `endpoint_key` | `varchar(64)` | YES | - | - | - |
| `http_method` | `varchar(12)` | NO | - | - | - |
| `request_path` | `varchar(191)` | NO | - | - | - |
| `environment` | `enum('sandbox','production')` | NO | - | - | `sandbox` |
| `billing_mode` | `enum('none','sandbox_dry_run','live_wallet')` | NO | - | - | `none` |
| `sandbox_simulated` | `tinyint(1)` | NO | - | - | `1` |
| `status` | `enum('success','blocked','failed','rate_limited')` | NO | MUL | - | `blocked` |
| `http_status` | `int` | NO | - | - | `403` |
| `latency_ms` | `int` | NO | - | - | `0` |
| `request_bytes` | `int` | NO | - | - | `0` |
| `error_code` | `varchar(80)` | YES | - | - | - |
| `client_ip_hash` | `char(64)` | NO | - | - | - |
| `units_consumed` | `int` | NO | - | - | `1` |
| `charged_amount_ngn` | `decimal(14,2)` | NO | - | - | `0.00` |
| `wallet_transaction_id` | `varchar(36)` | YES | - | - | - |
| `response_snapshot_json` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hpar_acct_time`(api_account_id,created_at), `idx_hpar_key_time`(api_key_id,created_at), `idx_hpar_status_time`(status,created_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hpar_acct_idem`(api_account_id,idempotency_key), UNIQUE `uq_hpar_req`(request_id)


### `hacos_release_records` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `release_code` | `varchar(64)` | NO | UNI | - | - |
| `version_tag` | `varchar(64)` | NO | - | - | - |
| `target_environment` | `enum('staging','production')` | NO | MUL | - | `staging` |
| `change_record_id` | `varchar(36)` | YES | MUL | - | - |
| `department_code` | `varchar(32)` | NO | - | - | `TECH` |
| `test_suite_summary` | `text` | NO | - | - | - |
| `tests_passed_count` | `int` | NO | - | - | `0` |
| `tests_failed_count` | `int` | NO | - | - | `0` |
| `rollback_snapshot_ref` | `varchar(160)` | YES | - | - | - |
| `status` | `enum('prepared','staged','verified','approved','released','rolled_back')` | NO | - | - | `prepared` |
| `released_by_user_id` | `varchar(36)` | YES | - | - | - |
| `released_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hrr_change`(change_record_id), `idx_hrr_env_status`(target_environment,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hrr_code`(release_code)


### `hacos_report_definitions` (InnoDB · ~3 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `definition_code` | `varchar(64)` | NO | UNI | - | - |
| `title` | `varchar(160)` | NO | - | - | - |
| `audience` | `enum('executive','department','finance','operations','compliance','technology')` | NO | - | - | `executive` |
| `cadence` | `enum('daily','weekly','monthly','event_driven','custom')` | NO | - | - | `daily` |
| `department_code` | `varchar(32)` | YES | MUL | - | - |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `selected_metrics_json` | `json` | NO | - | - | - |
| `recipients_json` | `json` | YES | - | - | - |
| `export_formats_json` | `json` | NO | - | - | - |
| `status` | `enum('active','paused','archived')` | NO | MUL | - | `active` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hrd_dept`(department_code), `idx_hrd_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hrd_code`(definition_code)


### `hacos_reports` (InnoDB · ~2 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `report_code` | `varchar(64)` | NO | UNI | - | - |
| `definition_id` | `varchar(36)` | YES | MUL | - | - |
| `title` | `varchar(180)` | NO | - | - | - |
| `report_type` | `enum('executive_daily','executive_weekly','executive_monthly','department_report','event_driven','custom_builder')` | NO | MUL | - | `executive_daily` |
| `audience` | `enum('executive','department','finance','operations','compliance','technology')` | NO | - | - | `executive` |
| `department_code` | `varchar(32)` | YES | MUL | - | - |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `period_key` | `varchar(32)` | NO | - | - | - |
| `timezone` | `varchar(64)` | NO | - | - | `Africa/Lagos` |
| `summary_markdown` | `mediumtext` | NO | - | - | - |
| `metrics_snapshot_json` | `json` | NO | - | - | - |
| `citations_json` | `json` | NO | - | - | - |
| `missing_data_flags_json` | `json` | NO | - | - | - |
| `schedule_id` | `varchar(36)` | YES | - | - | - |
| `generated_by_user_id` | `varchar(36)` | YES | - | - | - |
| `generated_by_name` | `varchar(120)` | YES | - | - | - |
| `export_count` | `int` | NO | - | - | `0` |
| `last_exported_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hr_def`(definition_id), `idx_hr_dept_period`(department_code,period_key), `idx_hr_type`(report_type), UNIQUE `PRIMARY`(id), UNIQUE `uq_hr_code`(report_code)


### `hacos_resilience_drills` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `drill_code` | `varchar(64)` | NO | UNI | - | - |
| `drill_type` | `enum('circuit_breaker','backpressure_shed','graceful_degradation','queue_recovery')` | NO | MUL | - | `circuit_breaker` |
| `target_component` | `varchar(96)` | NO | - | - | - |
| `department_code` | `varchar(32)` | NO | MUL | - | `TECH` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `injected_fault_rate` | `decimal(5,2)` | NO | - | - | `0.00` |
| `requests_total` | `int` | NO | - | - | `0` |
| `requests_shed` | `int` | NO | - | - | `0` |
| `recovered_cleanly` | `tinyint(1)` | NO | - | - | `1` |
| `degraded_mode_active` | `tinyint(1)` | NO | - | - | `0` |
| `notes` | `text` | NO | - | - | - |
| `executed_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hrd_v_dept`(department_code), `idx_hrd_v_type`(drill_type), UNIQUE `PRIMARY`(id), UNIQUE `uq_hrd_v_code`(drill_code)


### `hacos_retention_requests` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_code` | `varchar(64)` | NO | UNI | - | - |
| `request_type` | `enum('dsar_export','anonymize','retention_archive','legal_hold')` | NO | MUL | - | `dsar_export` |
| `subject_user_id` | `varchar(36)` | YES | MUL | - | - |
| `subject_email_masked` | `varchar(160)` | NO | - | - | - |
| `department_code` | `varchar(32)` | NO | - | - | `COMP` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `lawful_basis` | `varchar(160)` | NO | - | - | - |
| `status` | `enum('pending_approval','approved','completed','rejected','blocked_legal_hold')` | NO | MUL | - | `pending_approval` |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `approval_status` | `varchar(32)` | YES | - | - | - |
| `redacted_export_json` | `json` | YES | - | - | - |
| `requested_by_user_id` | `varchar(36)` | YES | - | - | - |
| `completed_by_user_id` | `varchar(36)` | YES | - | - | - |
| `notes` | `text` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hrr_status`(status), `idx_hrr_subject`(subject_user_id), `idx_hrr_type`(request_type), UNIQUE `PRIMARY`(id), UNIQUE `uq_hrr_code`(request_code)


### `hacos_security_events` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `event_code` | `varchar(64)` | NO | UNI | - | - |
| `category` | `enum('secret_redaction','pii_exfiltration_block','prompt_injection','rbac_violation','session_anomaly','posture_scan')` | NO | MUL | - | `posture_scan` |
| `severity` | `enum('low','medium','high','critical')` | NO | - | - | `medium` |
| `action_taken` | `enum('blocked','redacted','flagged','allowed_sanitized')` | NO | - | - | `blocked` |
| `department_code` | `varchar(32)` | NO | MUL | - | `SEC` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `actor_user_id` | `varchar(36)` | YES | - | - | - |
| `summary` | `varchar(255)` | NO | - | - | - |
| `redacted_payload_json` | `json` | NO | - | - | - |
| `status` | `enum('open','mitigated','resolved')` | NO | MUL | - | `open` |
| `resolved_by_user_id` | `varchar(36)` | YES | - | - | - |
| `resolved_at` | `datetime` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hse_cat_sev`(category,severity), `idx_hse_dept`(department_code), `idx_hse_dept_status_created`(department_code,status,created_at), `idx_hse_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hse_code`(event_code)


### `hacos_service_provider_routes` (InnoDB · ~12 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `route_code` | `varchar(64)` | NO | UNI | - | - |
| `business_service_key` | `varchar(80)` | NO | MUL | - | - |
| `linked_adapter_key` | `varchar(64)` | NO | MUL | - | - |
| `country_code` | `varchar(8)` | NO | - | - | `NG` |
| `provider_key` | `varchar(64)` | NO | - | - | - |
| `priority_order` | `int unsigned` | NO | - | - | `1` |
| `is_primary` | `tinyint(1)` | NO | - | - | `0` |
| `is_enabled` | `tinyint(1)` | NO | - | - | `1` |
| `failover_enabled` | `tinyint(1)` | NO | - | - | `1` |
| `operational_limits_json` | `json` | NO | - | - | - |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hspr_adapter`(linked_adapter_key), `idx_hspr_lookup`(business_service_key,country_code,is_enabled,priority_order), UNIQUE `PRIMARY`(id), UNIQUE `uq_hspr_code`(route_code), UNIQUE `uq_hspr_service_provider_country`(business_service_key,provider_key,country_code)


### `hacos_session_policies` (InnoDB · ~2 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `policy_key` | `varchar(64)` | NO | UNI | - | - |
| `display_name` | `varchar(120)` | NO | - | - | - |
| `idle_timeout_minutes` | `int` | NO | - | - | `60` |
| `max_concurrent_sessions` | `int` | NO | - | - | `3` |
| `require_mfa_for_ceo_actions` | `tinyint(1)` | NO | - | - | `1` |
| `require_ua_binding` | `tinyint(1)` | NO | - | - | `1` |
| `revoke_on_role_change` | `tinyint(1)` | NO | - | - | `1` |
| `allow_ai_interactive_login` | `tinyint(1)` | NO | - | - | `0` |
| `updated_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `uq_hsp_policy_key`(policy_key)


### `hacos_staff_model_assignments` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `assignment_code` | `varchar(48)` | NO | UNI | - | - |
| `assignment_scope` | `enum('department','role','human_user','ai_employee')` | NO | MUL | - | `department` |
| `department_code` | `varchar(24)` | NO | - | - | `EXEC` |
| `role_slug` | `varchar(48)` | YES | - | - | - |
| `user_id` | `varchar(36)` | YES | MUL | - | - |
| `ai_employee_id` | `varchar(36)` | YES | MUL | - | - |
| `task_category` | `varchar(32)` | NO | - | - | `text` |
| `provider_id` | `varchar(36)` | YES | - | - | - |
| `primary_model_id` | `varchar(36)` | NO | - | - | - |
| `fallback_model_ids_json` | `json` | YES | - | - | - |
| `required_capabilities_json` | `json` | YES | - | - | - |
| `max_tokens_cap` | `int` | NO | - | - | `8192` |
| `temperature_cap` | `decimal(3,2)` | NO | - | - | `0.70` |
| `budget_daily_usd` | `decimal(12,4)` | YES | - | - | - |
| `budget_monthly_usd` | `decimal(12,4)` | YES | - | - | - |
| `daily_request_limit` | `int` | YES | - | - | - |
| `monthly_request_limit` | `int` | YES | - | - | - |
| `require_human_review` | `tinyint(1)` | NO | - | - | `0` |
| `workflow_step` | `enum('catalogue','model_selected','department_assigned','employee_assigned','budget_configured','activated')` | NO | - | - | `activated` |
| `workflow_stage` | `varchar(48)` | NO | - | - | `activated` |
| `status` | `enum('draft','active','paused','disabled')` | NO | - | - | `active` |
| `activation_readiness_json` | `json` | YES | - | - | - |
| `notes` | `varchar(500)` | YES | - | - | - |
| `staff_selection_reason` | `varchar(255)` | YES | - | - | - |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `updated_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hsma_ai_emp`(ai_employee_id,status), `idx_hsma_scope_dept`(assignment_scope,department_code,task_category,status), `idx_hsma_user`(user_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_hsma_code`(assignment_code)


### `hacos_task_attachments` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `task_id` | `varchar(36)` | NO | MUL | - | - |
| `file_name` | `varchar(255)` | NO | - | - | - |
| `artifact_type` | `varchar(64)` | NO | - | - | `report` |
| `storage_ref` | `varchar(500)` | NO | - | - | - |
| `sha256_checksum` | `varchar(64)` | YES | - | - | - |
| `uploaded_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hta_task`(task_id,created_at), UNIQUE `PRIMARY`(id)


### `hacos_task_comments` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `task_id` | `varchar(36)` | NO | MUL | - | - |
| `author_type` | `enum('human','ai_employee','system')` | NO | - | - | `human` |
| `author_user_id` | `varchar(36)` | YES | - | - | - |
| `author_ai_employee_id` | `varchar(36)` | YES | - | - | - |
| `comment_text` | `text` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_htc_task_time`(task_id,created_at), UNIQUE `PRIMARY`(id)


### `hacos_task_dependencies` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `task_id` | `varchar(36)` | NO | MUL | - | - |
| `depends_on_task_id` | `varchar(36)` | NO | MUL | - | - |
| `dependency_type` | `enum('finish_to_start','approval_gate')` | NO | - | - | `finish_to_start` |
| `created_by_user_id` | `varchar(36)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_htd_upstream`(depends_on_task_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_htd_edge`(task_id,depends_on_task_id)


### `hacos_task_execution_runs` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `task_id` | `varchar(36)` | NO | MUL | - | - |
| `ai_employee_id` | `varchar(36)` | YES | MUL | - | - |
| `provider_id` | `varchar(36)` | YES | - | - | - |
| `model_id` | `varchar(36)` | YES | - | - | - |
| `model_name` | `varchar(160)` | YES | - | - | - |
| `request_id` | `varchar(80)` | YES | MUL | - | - |
| `idempotency_key` | `varchar(128)` | YES | UNI | - | - |
| `prompt_summary` | `text` | YES | - | - | - |
| `output_summary` | `longtext` | YES | - | - | - |
| `citations_json` | `json` | YES | - | - | - |
| `input_tokens` | `int unsigned` | NO | - | - | `0` |
| `output_tokens` | `int unsigned` | NO | - | - | `0` |
| `tokens_used` | `int unsigned` | NO | - | - | `0` |
| `estimated_cost_usd` | `decimal(12,6)` | NO | - | - | `0.000000` |
| `actual_cost_usd` | `decimal(12,6)` | YES | - | - | - |
| `cost_basis` | `varchar(32)` | NO | - | - | `estimated` |
| `latency_ms` | `int unsigned` | NO | - | - | `0` |
| `status` | `enum('queued','running','completed','failed','blocked')` | NO | - | - | `completed` |
| `error_code` | `varchar(80)` | YES | - | - | - |
| `error_message` | `varchar(500)` | YES | - | - | - |
| `triggered_by_user_id` | `varchar(36)` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hter_ai_emp`(ai_employee_id,status), `idx_hter_req`(request_id), `idx_hter_task_time`(task_id,created_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_hter_idem_key`(idempotency_key)


### `hacos_tenant_country_pricing` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `pricing_code` | `varchar(64)` | NO | MUL | - | - |
| `tenant_id` | `varchar(36)` | NO | MUL | - | - |
| `country_code` | `varchar(10)` | NO | - | - | - |
| `service_code` | `varchar(64)` | NO | - | - | - |
| `service_name` | `varchar(160)` | NO | - | - | - |
| `currency_code` | `varchar(8)` | NO | - | - | - |
| `upstream_provider_cost` | `decimal(18,6)` | NO | - | - | `0.000000` |
| `upstream_cost_currency` | `varchar(8)` | NO | - | - | `USD` |
| `customer_price` | `decimal(18,6)` | NO | - | - | `0.000000` |
| `exchange_rate_ref` | `varchar(64)` | YES | - | - | - |
| `exchange_rate_value` | `decimal(18,6)` | YES | - | - | - |
| `pricing_version` | `int unsigned` | NO | - | - | `1` |
| `approval_status` | `enum('draft','pending_approval','approved','rejected')` | NO | - | - | `approved` |
| `approval_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('active','paused','archived')` | NO | - | - | `active` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_htcp_lookup`(tenant_id,country_code,service_code,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_htcp_code_ver`(pricing_code,pricing_version)


### `hacos_tenant_memberships` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `tenant_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `membership_role` | `enum('tenant_owner','tenant_admin','dept_head','operator','auditor','viewer')` | NO | - | - | `operator` |
| `is_platform_override` | `tinyint(1)` | NO | - | - | `0` |
| `country_code` | `varchar(10)` | NO | - | - | `NG` |
| `department_code` | `varchar(32)` | NO | - | - | `*` |
| `status` | `enum('active','suspended','revoked')` | NO | - | - | `active` |
| `granted_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_htm_tenant_status`(tenant_id,status), `idx_htm_user_status`(user_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_htm_tenant_user`(tenant_id,user_id)


### `hacos_tenants` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `tenant_code` | `varchar(64)` | NO | UNI | - | - |
| `display_name` | `varchar(160)` | NO | - | - | - |
| `legal_entity_name` | `varchar(180)` | NO | - | - | - |
| `primary_country_code` | `varchar(10)` | NO | MUL | - | `NG` |
| `default_currency` | `varchar(8)` | NO | - | - | `NGN` |
| `branding_json` | `json` | NO | - | - | - |
| `feature_overrides_json` | `json` | NO | - | - | - |
| `settings_json` | `json` | NO | - | - | - |
| `usage_limits_json` | `json` | NO | - | - | - |
| `isolation_mode` | `enum('strict_row_scoped','dedicated_schema_ready')` | NO | - | - | `strict_row_scoped` |
| `status` | `enum('onboarding','active','suspended','archived')` | NO | - | - | `onboarding` |
| `created_by_user_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `datetime` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_htnt_country_status`(primary_country_code,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_htnt_code`(tenant_code)


### `hacos_user_department_scopes` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `tenant_id` | `varchar(36)` | NO | - | - | `hambak_ng` |
| `country_code` | `char(2)` | NO | - | - | `NG` |
| `department_code` | `varchar(24)` | NO | MUL | - | - |
| `hacos_role_override` | `varchar(48)` | YES | - | - | - |
| `is_department_head` | `tinyint(1)` | NO | - | - | `0` |
| `assigned_by_user_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('active','revoked')` | NO | - | - | `active` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_huds_dept_status`(department_code,status), `idx_huds_user_status`(user_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uq_huds_user_scope`(user_id,tenant_id,country_code,department_code)


### `hacos_user_permission_overrides` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `permission_key` | `varchar(96)` | NO | MUL | - | - |
| `effect` | `enum('allow','deny')` | NO | - | - | `allow` |
| `tenant_id` | `varchar(36)` | NO | - | - | `hambak_ng` |
| `country_code` | `varchar(4)` | NO | - | - | `*` |
| `department_code` | `varchar(24)` | YES | MUL | - | - |
| `granted_by_user_id` | `varchar(36)` | YES | - | - | - |
| `reason` | `varchar(255)` | YES | - | - | - |
| `status` | `enum('active','revoked')` | NO | - | - | `active` |
| `expires_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hupo_dept`(department_code,status), `idx_hupo_perm_effect`(permission_key,effect,status), `idx_hupo_user_status`(user_id,status), UNIQUE `PRIMARY`(id)


### `hacos_user_role_assignments` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `role_slug` | `varchar(48)` | NO | MUL | - | - |
| `tenant_id` | `varchar(36)` | NO | - | - | `hambak_ng` |
| `country_code` | `varchar(4)` | NO | MUL | - | `NG` |
| `department_code` | `varchar(24)` | YES | - | - | - |
| `assigned_by_user_id` | `varchar(36)` | YES | - | - | - |
| `reason` | `varchar(255)` | YES | - | - | - |
| `status` | `enum('active','suspended','revoked')` | NO | - | - | `active` |
| `expires_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_hura_country_status`(country_code,status), `idx_hura_role_dept`(role_slug,department_code,status), `idx_hura_user_status`(user_id,status), UNIQUE `PRIMARY`(id)



---

## Domain: Identity, NIN/BVN, KYC & Manual Desk (23 objects)


### `NINRequest` (VIEW · ~0 rows · 0 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | - | - | - |
| `requestNumber` | `varchar(191)` | NO | - | - | - |
| `userId` | `varchar(191)` | NO | - | - | - |
| `serviceType` | `varchar(191)` | NO | - | - | - |
| `status` | `enum('DRAFT','SUBMITTED','PROCESSING','READY_FOR_PICKUP','DISPATCHED','COMPLETED','CANCELLED','REJECTED','UNDER_REVIEW','REQUEST_SUBMITTED','AWAITING_RESPONSE','UNVERIFIED')` | NO | - | - | `SUBMITTED` |
| `feeKobo` | `bigint` | NO | - | - | - |
| `applicantFullName` | `varchar(191)` | NO | - | - | - |
| `phoneNumber` | `varchar(191)` | NO | - | - | - |
| `email` | `varchar(191)` | NO | - | - | - |
| `dateOfBirth` | `datetime(3)` | YES | - | - | - |
| `ninNumberEncrypted` | `varchar(191)` | YES | - | - | - |
| `trackingId` | `varchar(191)` | YES | - | - | - |
| `supportingDocsJson` | `json` | NO | - | - | - |
| `deskNotes` | `varchar(191)` | YES | - | - | - |
| `processedBy` | `varchar(191)` | YES | - | - | - |
| `rejectionReason` | `varchar(191)` | YES | - | - | - |
| `cancellationReason` | `varchar(191)` | YES | - | - | - |
| `pickupMethod` | `varchar(191)` | YES | - | - | - |
| `readyAt` | `datetime(3)` | YES | - | - | - |
| `dispatchedAt` | `datetime(3)` | YES | - | - | - |
| `completedAt` | `datetime(3)` | YES | - | - | - |
| `cancelledAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `serviceId` | `varchar(191)` | YES | - | - | - |
| `ninNumber` | `varchar(191)` | YES | - | - | - |
| `formDataJson` | `json` | YES | - | - | - |
| `notes` | `text` | YES | - | - | - |

### `NINRequestStatusHistory` (InnoDB · ~29 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `requestId` | `varchar(191)` | NO | MUL | - | - |
| `fromStatus` | `enum('DRAFT','SUBMITTED','PROCESSING','READY_FOR_PICKUP','DISPATCHED','COMPLETED','CANCELLED','REJECTED','UNDER_REVIEW','REQUEST_SUBMITTED','AWAITING_RESPONSE','UNVERIFIED')` | NO | - | - | - |
| `toStatus` | `enum('DRAFT','SUBMITTED','PROCESSING','READY_FOR_PICKUP','DISPATCHED','COMPLETED','CANCELLED','REJECTED','UNDER_REVIEW','REQUEST_SUBMITTED','AWAITING_RESPONSE','UNVERIFIED')` | NO | - | - | - |
| `changedBy` | `varchar(191)` | YES | - | - | - |
| `comments` | `varchar(191)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `NINRequestStatusHistory_requestId_idx`(requestId), UNIQUE `PRIMARY`(id)


### `NINServiceRequest` (InnoDB · ~23 rows · 16 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `requestNumber` | `varchar(191)` | NO | UNI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `serviceType` | `varchar(191)` | NO | - | - | - |
| `status` | `enum('DRAFT','SUBMITTED','PROCESSING','READY_FOR_PICKUP','DISPATCHED','COMPLETED','CANCELLED','REJECTED','UNDER_REVIEW','REQUEST_SUBMITTED','AWAITING_RESPONSE','UNVERIFIED')` | NO | MUL | - | `SUBMITTED` |
| `feeKobo` | `bigint` | NO | - | - | - |
| `applicantFullName` | `varchar(191)` | NO | - | - | - |
| `phoneNumber` | `varchar(191)` | NO | - | - | - |
| `email` | `varchar(191)` | NO | - | - | - |
| `dateOfBirth` | `datetime(3)` | YES | - | - | - |
| `ninNumberEncrypted` | `varchar(191)` | YES | - | - | - |
| `trackingId` | `varchar(191)` | YES | MUL | - | - |
| `supportingDocsJson` | `json` | NO | - | - | - |
| `deskNotes` | `varchar(191)` | YES | - | - | - |
| `processedBy` | `varchar(191)` | YES | - | - | - |
| `rejectionReason` | `varchar(191)` | YES | - | - | - |
| `cancellationReason` | `varchar(191)` | YES | - | - | - |
| `pickupMethod` | `varchar(191)` | YES | - | - | - |
| `readyAt` | `datetime(3)` | YES | - | - | - |
| `dispatchedAt` | `datetime(3)` | YES | - | - | - |
| `completedAt` | `datetime(3)` | YES | - | - | - |
| `cancelledAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `serviceId` | `varchar(191)` | YES | - | - | - |
| `ninNumber` | `varchar(191)` | YES | - | - | - |
| `formDataJson` | `json` | YES | - | - | - |
| `notes` | `text` | YES | - | - | - |


**Indexes:** `NINServiceRequest_createdAt_idx`(createdAt), UNIQUE `NINServiceRequest_requestNumber_key`(requestNumber), `NINServiceRequest_status_createdAt_idx`(status,createdAt), `NINServiceRequest_status_idx`(status), `NINServiceRequest_trackingId_idx`(trackingId), `NINServiceRequest_userId_idx`(userId), UNIQUE `PRIMARY`(id)


### `NinSlipConfig` (InnoDB · ~7 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `serviceCode` | `varchar(64)` | NO | UNI | - | - |
| `name` | `varchar(100)` | NO | - | - | - |
| `templateType` | `varchar(50)` | NO | - | - | - |
| `category` | `varchar(50)` | YES | - | - | `NIN` |
| `description` | `text` | YES | - | - | - |
| `priceKobo` | `int` | NO | - | - | - |
| `providerCostKobo` | `int` | NO | - | - | `10000` |
| `isAvailable` | `tinyint(1)` | YES | MUL | - | `1` |
| `badge` | `varchar(50)` | YES | - | - | - |
| `previewImageUrl` | `varchar(255)` | YES | - | - | - |
| `displayOrder` | `int` | YES | - | - | `0` |
| `createdAt` | `datetime` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updatedAt` | `datetime` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `NinSlipConfig_avail_cat_idx`(isAvailable,category,displayOrder), UNIQUE `PRIMARY`(id), UNIQUE `serviceCode`(serviceCode)


### `NinSlipOrder` (InnoDB · ~2 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `slipConfigId` | `varchar(64)` | NO | MUL | - | - |
| `slipName` | `varchar(100)` | NO | - | - | - |
| `templateType` | `varchar(50)` | NO | - | - | - |
| `identifierType` | `varchar(20)` | NO | - | - | - |
| `identifierValue` | `varchar(64)` | NO | - | - | - |
| `amountPaidKobo` | `int` | NO | - | - | - |
| `paymentStatus` | `varchar(30)` | YES | - | - | `PAID` |
| `verifiedDataJson` | `longtext` | NO | - | - | - |
| `reference` | `varchar(64)` | NO | UNI | - | - |
| `createdAt` | `datetime` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updatedAt` | `datetime` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `NinSlipOrder_slipConfigId_fkey`(slipConfigId), UNIQUE `PRIMARY`(id), UNIQUE `reference`(reference), `userId`(userId)


### `VerificationRecord` (InnoDB · ~38 rows · 2576 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `requestId` | `varchar(191)` | YES | MUL | - | - |
| `userId` | `varchar(191)` | YES | - | - | - |
| `verificationType` | `varchar(191)` | NO | MUL | - | - |
| `referenceNumber` | `varchar(191)` | NO | UNI | - | - |
| `status` | `varchar(191)` | NO | - | - | `pending` |
| `idNumberEncrypted` | `varchar(191)` | YES | - | - | - |
| `verifiedAt` | `datetime(3)` | YES | - | - | - |
| `metadataJson` | `json` | YES | - | - | - |
| `notes` | `text` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `VerificationRecord_referenceNumber_key`(referenceNumber), `VerificationRecord_requestId_fkey`(requestId), `VerificationRecord_verificationType_idx`(verificationType)


### `bvn_modification_banks` (InnoDB · ~15 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `enrollment_type` | `varchar(120)` | NO | PRI | - | - |
| `bank_name` | `varchar(150)` | NO | - | - | - |
| `provider_cost` | `decimal(15,2)` | NO | - | - | `14000.00` |
| `customer_price` | `decimal(15,2)` | NO | - | - | `18000.00` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `display_order` | `int` | NO | - | - | `0` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(enrollment_type)


### `enrolment_orders` (InnoDB · ~0 rows · 16 KB data / 208 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `order_number` | `varchar(64)` | NO | UNI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `enrolment_type` | `enum('NIN_ADULT','NIN_CHILD','NIN_ARRANGEMENT','BVN_ENROLMENT','BVN_ARRANGEMENT')` | NO | - | - | `NIN_ADULT` |
| `identity_domain` | `enum('NIN','BVN')` | NO | MUL | - | `NIN` |
| `service_key` | `varchar(100)` | NO | MUL | - | - |
| `service_name` | `varchar(191)` | NO | - | - | - |
| `applicant_name` | `varchar(191)` | NO | - | - | - |
| `applicant_phone_masked` | `varchar(40)` | YES | - | - | - |
| `submitted_fields` | `json` | NO | - | - | - |
| `supporting_documents` | `json` | YES | - | - | - |
| `customer_price` | `decimal(15,2)` | NO | - | - | - |
| `provider_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `profit` | `decimal(15,2)` | NO | - | - | `0.00` |
| `provider_id` | `varchar(50)` | NO | - | - | `2sureverify` |
| `endpoint` | `varchar(150)` | NO | - | - | - |
| `payment_reference` | `varchar(120)` | NO | UNI | - | - |
| `refund_reference` | `varchar(120)` | YES | UNI | - | - |
| `idempotency_key` | `varchar(120)` | YES | - | - | - |
| `provider_reference` | `varchar(120)` | YES | MUL | - | - |
| `provider_status` | `varchar(64)` | YES | - | - | - |
| `provider_remarks` | `text` | YES | - | - | - |
| `provider_response` | `json` | YES | - | - | - |
| `admin_notes` | `text` | YES | - | - | - |
| `reviewed_by` | `varchar(100)` | YES | - | - | - |
| `reviewed_at` | `datetime` | YES | - | - | - |
| `estimated_completion_text` | `varchar(150)` | YES | - | - | - |
| `status` | `enum('pending','under_review','assigned','processing','query_required','completed','failed','rejected','refunded','cancelled')` | NO | - | - | `pending` |
| `completed_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `result_document_id` | `varchar(36)` | YES | - | - | - |
| `result_source` | `varchar(32)` | YES | - | - | - |
| `provider_tracking_id` | `varchar(150)` | YES | - | - | - |
| `result_payload` | `json` | YES | - | - | - |
| `result_retrieval_status` | `varchar(32)` | YES | - | - | - |
| `result_retrieval_error` | `text` | YES | - | - | - |
| `result_retrieved_at` | `datetime` | YES | - | - | - |
| `additional_info_history` | `json` | YES | - | - | - |
| `provider_transaction_id` | `varchar(120)` | YES | - | - | - |
| `is_refundable` | `tinyint(1)` | NO | - | - | `1` |
| `provider_refunded` | `tinyint(1)` | YES | - | - | - |
| `provider_refunded_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `assigned_to` | `varchar(36)` | YES | - | - | - |
| `assigned_staff_name` | `varchar(150)` | YES | - | - | - |
| `assigned_at` | `datetime` | YES | - | - | - |
| `document_review_checklist` | `json` | YES | - | - | - |
| `requested_corrections` | `text` | YES | - | - | - |
| `fulfilment_mode` | `varchar(32)` | YES | MUL | - | - |
| `routing_snapshot` | `json` | YES | - | - | - |
| `sla_due_at` | `datetime` | YES | - | - | - |
| `routing_legacy_review` | `tinyint(1)` | NO | - | - | `0` |
| `claimed_by` | `varchar(36)` | YES | MUL | - | - |
| `claimed_at` | `datetime` | YES | - | - | - |
| `awaiting_admin_review` | `tinyint(1)` | NO | - | - | `0` |
| `completion_approved_by` | `varchar(36)` | YES | - | - | - |
| `completion_approved_at` | `datetime` | YES | - | - | - |
| `internal_fulfilment_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `dispatch_locked_at` | `datetime` | YES | - | - | - |
| `dispatch_attempts` | `int` | NO | - | - | `0` |
| `last_dispatch_error` | `text` | YES | - | - | - |
| `refunded_at` | `datetime` | YES | - | - | - |
| `assigned_by` | `varchar(36)` | YES | - | - | - |
| `assignment_accepted_at` | `datetime` | YES | - | - | - |
| `result_verified_by` | `varchar(36)` | YES | - | - | - |
| `result_verified_at` | `datetime` | YES | - | - | - |
| `result_verification_status` | `enum('none','pending_verification','verified','rejected')` | NO | MUL | - | `none` |
| `result_verification_notes` | `text` | YES | - | - | - |
| `clarification_deadline` | `datetime` | YES | - | - | - |
| `cancelled_at` | `datetime` | YES | - | - | - |
| `cancelled_by` | `varchar(36)` | YES | - | - | - |
| `cancellation_reason` | `text` | YES | - | - | - |


**Indexes:** `idx_enr_ord_sk_status_created`(service_key,status,created_at), `idx_eo_claimed`(claimed_by,status), `idx_eo_created`(created_at), `idx_eo_domain_status`(identity_domain,status), `idx_eo_fulfilment`(fulfilment_mode,status), `idx_eo_manual_queue`(fulfilment_mode,awaiting_admin_review,status), `idx_eo_prov_ref`(provider_reference), `idx_eo_result_verif`(result_verification_status,status), `idx_eo_sla_due`(fulfilment_mode,sla_due_at,status), `idx_eo_user`(user_id)


### `enrolment_sample_documents` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `service_key` | `varchar(100)` | NO | MUL | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `original_name` | `varchar(255)` | NO | - | - | - |
| `stored_name` | `varchar(255)` | NO | - | - | - |
| `mime_type` | `varchar(100)` | NO | - | - | - |
| `file_size` | `int` | NO | - | - | `0` |
| `file_path` | `varchar(500)` | NO | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `created_by` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_esd_skey`(service_key), UNIQUE `PRIMARY`(id)


### `enrolment_status_history` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `order_id` | `varchar(36)` | NO | MUL | - | - |
| `previous_status` | `varchar(40)` | YES | - | - | - |
| `new_status` | `varchar(40)` | NO | - | - | - |
| `actor_type` | `enum('customer','provider','admin','system')` | NO | - | - | `system` |
| `actor_id` | `varchar(36)` | YES | - | - | - |
| `remarks` | `text` | YES | - | - | - |
| `is_customer_visible` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_enr_hist_order`(order_id,created_at), UNIQUE `PRIMARY`(id)


### `identity_result_documents` (InnoDB · ~13 rows · 16 KB data / 112 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `domain` | `enum('modification','enrolment','verification','neco_ncee')` | NO | MUL | - | - |
| `record_id` | `varchar(36)` | NO | - | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `document_source` | `enum('provider_base64','provider_url','provider_binary','admin_uploaded')` | NO | - | - | - |
| `is_provider_issued` | `tinyint(1)` | NO | - | - | `1` |
| `original_name` | `varchar(255)` | NO | - | - | - |
| `stored_name` | `varchar(255)` | NO | - | - | - |
| `file_path` | `varchar(500)` | NO | - | - | - |
| `mime_type` | `varchar(100)` | NO | - | - | `application/pdf` |
| `file_size` | `int` | NO | - | - | `0` |
| `sha256_hash` | `varchar(64)` | NO | MUL | - | - |
| `provider_document_ref` | `varchar(150)` | YES | - | - | - |
| `provider_reference` | `varchar(150)` | YES | - | - | - |
| `tracking_id` | `varchar(150)` | YES | MUL | - | - |
| `uploaded_by` | `varchar(36)` | YES | - | - | - |
| `retrieval_status` | `enum('ready','pending','failed','unavailable')` | NO | - | - | `ready` |
| `retrieval_error` | `text` | YES | - | - | - |
| `retrieved_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `version_number` | `int unsigned` | NO | - | - | `1` |
| `is_current` | `tinyint(1)` | NO | - | - | `1` |
| `supersedes_document_id` | `varchar(36)` | YES | MUL | - | - |
| `verification_status` | `enum('pending_verification','verified','rejected','superseded','provider_ready')` | NO | - | - | `provider_ready` |
| `verified_by` | `varchar(36)` | YES | - | - | - |
| `verified_at` | `datetime` | YES | - | - | - |
| `verification_notes` | `text` | YES | - | - | - |
| `release_status` | `enum('locked','released','revoked')` | NO | - | - | `locked` |
| `released_at` | `datetime` | YES | - | - | - |
| `storage_root_key` | `varchar(40)` | NO | - | - | `legacy_abs` |
| `relative_path` | `varchar(500)` | YES | - | - | - |


**Indexes:** `idx_ird_current_release`(domain,record_id,is_current,release_status), `idx_ird_domain_record`(domain,record_id), `idx_ird_domain_record_ver`(domain,record_id,version_number), `idx_ird_sha256`(sha256_hash), `idx_ird_supersedes`(supersedes_document_id), `idx_ird_tracking`(tracking_id), `idx_ird_user`(user_id), UNIQUE `PRIMARY`(id)


### `identity_webhook_deliveries` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `delivery_id` | `varchar(150)` | NO | MUL | - | - |
| `provider_id` | `varchar(50)` | NO | MUL | - | `2sureverify` |
| `reference` | `varchar(120)` | YES | MUL | - | - |
| `transaction_id` | `varchar(120)` | YES | MUL | - | - |
| `event_type` | `varchar(80)` | YES | - | - | - |
| `status_received` | `varchar(64)` | YES | - | - | - |
| `payload_hash` | `varchar(64)` | NO | - | - | - |
| `domain` | `varchar(32)` | YES | - | - | - |
| `record_id` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_iwd_created`(created_at), `idx_iwd_delivery`(delivery_id), `idx_iwd_prov_hash`(provider_id,payload_hash), `idx_iwd_ref`(reference), `idx_iwd_tx`(transaction_id), UNIQUE `PRIMARY`(id), UNIQUE `uniq_iwd_prov_delivery`(provider_id,delivery_id)


### `kyc_submissions` (InnoDB · ~11 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `id_type` | `varchar(50)` | NO | - | - | - |
| `id_number` | `varchar(100)` | NO | - | - | - |
| `doc_url` | `varchar(500)` | YES | - | - | - |
| `status` | `enum('pending','verified','approved','rejected','info_requested')` | NO | MUL | - | `pending` |
| `review_notes` | `text` | YES | - | - | - |
| `reviewed_by` | `varchar(36)` | YES | - | - | - |
| `reviewed_at` | `timestamp` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `target_level` | `int` | NO | - | - | `2` |
| `verification_method` | `varchar(50)` | YES | - | - | `nin` |
| `verification_reference` | `varchar(120)` | YES | - | - | - |
| `full_legal_name` | `varchar(191)` | YES | - | - | - |
| `date_of_birth` | `varchar(32)` | YES | - | - | - |
| `phone_number` | `varchar(32)` | YES | - | - | - |
| `email` | `varchar(191)` | YES | - | - | - |
| `residential_address` | `text` | YES | - | - | - |
| `state` | `varchar(64)` | YES | - | - | - |
| `lga` | `varchar(64)` | YES | - | - | - |
| `nin` | `varchar(20)` | YES | - | - | - |
| `bvn` | `varchar(20)` | YES | - | - | - |
| `id_document_url` | `text` | YES | - | - | - |
| `selfie_url` | `text` | YES | - | - | - |
| `proof_of_address_url` | `text` | YES | - | - | - |
| `consent_obtained` | `tinyint(1)` | YES | - | - | `0` |
| `consent_timestamp` | `datetime` | YES | - | - | - |
| `automated_verification_result` | `json` | YES | - | - | - |
| `rejection_reason` | `text` | YES | - | - | - |
| `additional_info_requested` | `text` | YES | - | - | - |
| `reviewer_name` | `varchar(191)` | YES | - | - | - |
| `review_history` | `json` | YES | - | - | - |
| `submitted_at` | `datetime` | YES | - | - | - |
| `idempotency_key` | `varchar(120)` | YES | - | - | - |
| `payment_reference` | `varchar(120)` | YES | UNI | - | - |


**Indexes:** `fk_kyc_user`(user_id), `idx_kyc_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `uniq_kyc_pay_ref`(payment_reference), UNIQUE `uniq_kyc_user_idemp`(user_id,idempotency_key)


### `manual_cost_audit_logs` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `service_key` | `varchar(100)` | NO | MUL | - | - |
| `tier_key` | `varchar(64)` | YES | - | - | - |
| `tier_label` | `varchar(150)` | YES | - | - | - |
| `action_type` | `varchar(64)` | NO | - | - | `MANUAL_COST_UPDATED` |
| `previous_cost` | `decimal(15,2)` | YES | - | - | - |
| `new_cost` | `decimal(15,2)` | YES | - | - | - |
| `previous_sla_hours` | `int` | YES | - | - | - |
| `new_sla_hours` | `int` | YES | - | - | - |
| `previous_turnaround` | `varchar(150)` | YES | - | - | - |
| `new_turnaround` | `varchar(150)` | YES | - | - | - |
| `previous_turnaround_unit` | `varchar(16)` | YES | - | - | - |
| `new_turnaround_unit` | `varchar(16)` | YES | - | - | - |
| `previous_is_default` | `tinyint(1)` | YES | - | - | - |
| `new_is_default` | `tinyint(1)` | YES | - | - | - |
| `reason` | `text` | NO | - | - | - |
| `actor_user_id` | `varchar(36)` | YES | - | - | - |
| `actor_email` | `varchar(191)` | YES | - | - | - |
| `actor_name` | `varchar(191)` | YES | - | - | - |
| `actor_role` | `varchar(50)` | YES | - | - | - |
| `ip_address` | `varchar(45)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_mcal_created`(created_at), `idx_mcal_service`(service_key,created_at), UNIQUE `PRIMARY`(id)


### `manual_fulfilment_assignment_history` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `domain` | `varchar(40)` | NO | MUL | - | - |
| `record_id` | `varchar(36)` | NO | - | - | - |
| `action` | `enum('claimed','assigned','reassigned','accepted','declined','released')` | NO | - | - | - |
| `previous_assignee_id` | `varchar(36)` | YES | - | - | - |
| `new_assignee_id` | `varchar(36)` | YES | MUL | - | - |
| `new_assignee_name` | `varchar(191)` | YES | - | - | - |
| `actor_id` | `varchar(36)` | NO | - | - | - |
| `actor_name` | `varchar(191)` | NO | - | - | - |
| `reason` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_mfah_assignee`(new_assignee_id,created_at), `idx_mfah_domain_record`(domain,record_id,created_at), UNIQUE `PRIMARY`(id)


### `manual_fulfilment_notes` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `domain` | `varchar(40)` | NO | MUL | - | - |
| `record_id` | `varchar(36)` | NO | - | - | - |
| `reference_number` | `varchar(64)` | YES | - | - | - |
| `author_id` | `varchar(36)` | NO | MUL | - | - |
| `author_name` | `varchar(191)` | NO | - | - | - |
| `category` | `enum('general','document_review','verification','clarification','escalation','supervision')` | NO | - | - | `general` |
| `content` | `text` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_mfn_author`(author_id,created_at), `idx_mfn_domain_record`(domain,record_id,created_at), UNIQUE `PRIMARY`(id)


### `modification_bvn_types` (InnoDB · ~14 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `enrollment_type` | `varchar(150)` | NO | UNI | - | - |
| `label` | `varchar(191)` | NO | - | - | - |
| `wholesale_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `selling_price` | `decimal(15,2)` | NO | - | - | `0.00` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `provider_synced_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `enrollment_type`(enrollment_type), UNIQUE `PRIMARY`(id)


### `modification_requests` (InnoDB · ~65 rows · 1536 KB data / 240 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_number` | `varchar(64)` | NO | UNI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `identity_type` | `enum('NIN','BVN','ADDITIONAL')` | NO | MUL | - | - |
| `service_key` | `varchar(100)` | NO | - | - | - |
| `service_name` | `varchar(191)` | NO | - | - | - |
| `masked_identifier` | `varchar(40)` | NO | - | - | - |
| `submitted_fields` | `json` | NO | - | - | - |
| `supporting_documents` | `json` | YES | - | - | - |
| `enrollment_type` | `varchar(150)` | YES | - | - | - |
| `customer_price` | `decimal(15,2)` | NO | - | - | - |
| `provider_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `profit` | `decimal(15,2)` | NO | - | - | `0.00` |
| `provider_id` | `varchar(50)` | NO | - | - | `2sureverify` |
| `endpoint` | `varchar(150)` | NO | - | - | - |
| `processing_tier_key` | `varchar(64)` | YES | - | - | - |
| `processing_tier_label` | `varchar(150)` | YES | - | - | - |
| `payment_reference` | `varchar(120)` | NO | UNI | - | - |
| `refund_reference` | `varchar(120)` | YES | UNI | - | - |
| `idempotency_key` | `varchar(120)` | YES | - | - | - |
| `provider_reference` | `varchar(120)` | YES | MUL | - | - |
| `provider_status` | `varchar(64)` | YES | - | - | - |
| `provider_remarks` | `text` | YES | - | - | - |
| `provider_response` | `json` | YES | - | - | - |
| `admin_notes` | `text` | YES | - | - | - |
| `reviewed_by` | `varchar(100)` | YES | - | - | - |
| `reviewed_at` | `datetime` | YES | - | - | - |
| `estimated_completion_text` | `varchar(150)` | YES | - | - | - |
| `status` | `enum('pending','under_review','assigned','processing','query_required','completed','failed','rejected','refunded','cancelled')` | NO | - | - | `pending` |
| `completed_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `result_document_id` | `varchar(36)` | YES | - | - | - |
| `result_source` | `varchar(32)` | YES | - | - | - |
| `provider_tracking_id` | `varchar(150)` | YES | - | - | - |
| `result_payload` | `json` | YES | - | - | - |
| `result_retrieval_status` | `varchar(32)` | YES | - | - | - |
| `result_retrieval_error` | `text` | YES | - | - | - |
| `result_retrieved_at` | `datetime` | YES | - | - | - |
| `additional_info_history` | `json` | YES | - | - | - |
| `provider_transaction_id` | `varchar(120)` | YES | - | - | - |
| `is_refundable` | `tinyint(1)` | NO | - | - | `1` |
| `provider_refunded` | `tinyint(1)` | YES | - | - | - |
| `provider_refunded_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `assigned_to` | `varchar(36)` | YES | MUL | - | - |
| `assigned_staff_name` | `varchar(150)` | YES | - | - | - |
| `assigned_at` | `datetime` | YES | - | - | - |
| `document_review_checklist` | `json` | YES | - | - | - |
| `requested_corrections` | `text` | YES | - | - | - |
| `fulfilment_mode` | `varchar(32)` | YES | MUL | - | - |
| `routing_snapshot` | `json` | YES | - | - | - |
| `sla_due_at` | `datetime` | YES | - | - | - |
| `routing_legacy_review` | `tinyint(1)` | NO | - | - | `0` |
| `claimed_by` | `varchar(36)` | YES | MUL | - | - |
| `claimed_at` | `datetime` | YES | - | - | - |
| `awaiting_admin_review` | `tinyint(1)` | NO | - | - | `0` |
| `completion_approved_by` | `varchar(36)` | YES | - | - | - |
| `completion_approved_at` | `datetime` | YES | - | - | - |
| `internal_fulfilment_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `dispatch_locked_at` | `datetime` | YES | - | - | - |
| `dispatch_attempts` | `int` | NO | - | - | `0` |
| `last_dispatch_error` | `text` | YES | - | - | - |
| `refunded_at` | `datetime` | YES | - | - | - |
| `assigned_by` | `varchar(36)` | YES | - | - | - |
| `assignment_accepted_at` | `datetime` | YES | - | - | - |
| `result_verified_by` | `varchar(36)` | YES | - | - | - |
| `result_verified_at` | `datetime` | YES | - | - | - |
| `result_verification_status` | `enum('none','pending_verification','verified','rejected')` | NO | MUL | - | `none` |
| `result_verification_notes` | `text` | YES | - | - | - |
| `clarification_deadline` | `datetime` | YES | - | - | - |
| `cancelled_at` | `datetime` | YES | - | - | - |
| `cancelled_by` | `varchar(36)` | YES | - | - | - |
| `cancellation_reason` | `text` | YES | - | - | - |


**Indexes:** `idx_mod_req_type_status_created`(identity_type,status,created_at), `idx_mr_assigned_status`(assigned_to,status), `idx_mr_claimed`(claimed_by,status), `idx_mr_created`(created_at), `idx_mr_fulfilment`(fulfilment_mode,status), `idx_mr_manual_queue`(fulfilment_mode,awaiting_admin_review,status), `idx_mr_prov_ref`(provider_reference), `idx_mr_result_verif`(result_verification_status,status), `idx_mr_sla_due`(fulfilment_mode,sla_due_at,status), `idx_mr_type_status`(identity_type,status)


### `modification_status_history` (InnoDB · ~156 rows · 48 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_id` | `varchar(36)` | NO | MUL | - | - |
| `previous_status` | `varchar(40)` | YES | - | - | - |
| `new_status` | `varchar(40)` | NO | - | - | - |
| `actor_type` | `enum('customer','provider','admin','system')` | NO | - | - | `system` |
| `actor_id` | `varchar(36)` | YES | - | - | - |
| `remarks` | `text` | YES | - | - | - |
| `is_customer_visible` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_mod_hist_req`(request_id,created_at), UNIQUE `PRIMARY`(id)


### `nin_over_age_tiers` (InnoDB · ~3 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `age_range` | `varchar(32)` | NO | PRI | - | - |
| `label` | `varchar(120)` | NO | - | - | - |
| `provider_cost` | `decimal(15,2)` | NO | - | - | `10000.00` |
| `customer_price` | `decimal(15,2)` | NO | - | - | `15000.00` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `display_order` | `int` | NO | - | - | `0` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(age_range)


### `slip_templates` (InnoDB · ~9 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(50)` | NO | PRI | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `category` | `varchar(50)` | NO | - | - | `NIN` |
| `demo_image_url` | `varchar(500)` | YES | - | - | - |
| `description` | `text` | YES | - | - | - |
| `supported_service` | `varchar(100)` | NO | - | - | `all_nin` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `display_order` | `int` | NO | - | - | `1` |
| `badge` | `varchar(50)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `slip_code` | `varchar(64)` | YES | - | - | - |
| `price` | `decimal(15,2)` | YES | - | - | - |
| `is_recommended` | `tinyint(1)` | NO | - | - | `0` |
| `watermark_text` | `varchar(100)` | YES | - | - | `SAMPLE SPECIMEN` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `verification_records` (InnoDB · ~29 rows · 3088 KB data / 192 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `type` | `varchar(50)` | NO | - | - | - |
| `service_key` | `varchar(100)` | YES | - | - | - |
| `search_value` | `varchar(100)` | NO | MUL | - | - |
| `provider` | `varchar(50)` | NO | - | - | - |
| `cost` | `decimal(15,2)` | NO | - | - | - |
| `provider_cost` | `decimal(15,2)` | YES | - | - | - |
| `status` | `varchar(32)` | NO | - | - | `pending` |
| `reference` | `varchar(100)` | YES | UNI | - | - |
| `slip_type` | `varchar(50)` | YES | - | - | - |
| `has_slip` | `tinyint(1)` | NO | - | - | `0` |
| `result_data` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `idempotency_key` | `varchar(120)` | YES | - | - | - |
| `fulfilment_mode` | `varchar(32)` | YES | MUL | - | - |
| `routing_snapshot` | `json` | YES | - | - | - |
| `sla_due_at` | `datetime` | YES | - | - | - |
| `routing_legacy_review` | `tinyint(1)` | NO | - | - | `0` |
| `claimed_by` | `varchar(36)` | YES | MUL | - | - |
| `claimed_at` | `datetime` | YES | - | - | - |
| `awaiting_admin_review` | `tinyint(1)` | NO | - | - | `0` |
| `completion_approved_by` | `varchar(36)` | YES | - | - | - |
| `completion_approved_at` | `datetime` | YES | - | - | - |
| `internal_fulfilment_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `dispatch_locked_at` | `datetime` | YES | - | - | - |
| `dispatch_attempts` | `int` | NO | - | - | `0` |
| `last_dispatch_error` | `text` | YES | - | - | - |
| `admin_notes` | `text` | YES | - | - | - |
| `requested_corrections` | `text` | YES | - | - | - |
| `additional_info_history` | `json` | YES | - | - | - |
| `document_review_checklist` | `json` | YES | - | - | - |
| `result_document_id` | `varchar(36)` | YES | - | - | - |
| `result_source` | `varchar(32)` | YES | - | - | - |
| `provider_tracking_id` | `varchar(150)` | YES | - | - | - |
| `result_payload` | `json` | YES | - | - | - |
| `result_retrieval_status` | `varchar(32)` | YES | - | - | - |
| `result_retrieval_error` | `text` | YES | - | - | - |
| `result_retrieved_at` | `datetime` | YES | - | - | - |
| `provider_reference` | `varchar(120)` | YES | MUL | - | - |
| `provider_transaction_id` | `varchar(120)` | YES | - | - | - |
| `provider_status` | `varchar(64)` | YES | - | - | - |
| `provider_remarks` | `text` | YES | - | - | - |
| `refund_reference` | `varchar(120)` | YES | - | - | - |
| `completed_at` | `datetime` | YES | - | - | - |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `assigned_by` | `varchar(36)` | YES | - | - | - |
| `assigned_to` | `varchar(36)` | YES | MUL | - | - |
| `assigned_staff_name` | `varchar(150)` | YES | - | - | - |
| `assigned_at` | `datetime` | YES | - | - | - |
| `assignment_accepted_at` | `datetime` | YES | - | - | - |
| `reviewed_by` | `varchar(100)` | YES | - | - | - |
| `reviewed_at` | `datetime` | YES | - | - | - |
| `refunded_at` | `datetime` | YES | - | - | - |
| `supporting_documents` | `json` | YES | - | - | - |
| `result_verified_by` | `varchar(36)` | YES | - | - | - |
| `result_verified_at` | `datetime` | YES | - | - | - |
| `result_verification_status` | `enum('none','pending_verification','verified','rejected')` | NO | MUL | - | `none` |
| `result_verification_notes` | `text` | YES | - | - | - |
| `clarification_deadline` | `datetime` | YES | - | - | - |
| `cancelled_at` | `datetime` | YES | - | - | - |
| `cancelled_by` | `varchar(36)` | YES | - | - | - |
| `cancellation_reason` | `text` | YES | - | - | - |
| `provider_response` | `json` | YES | - | - | - |
| `normalized_status` | `varchar(32)` | YES | MUL | - | - |


**Indexes:** `idx_vr_assigned_status`(assigned_to,status), `idx_vr_claimed`(claimed_by,status), `idx_vr_fulfilment`(fulfilment_mode,status), `idx_vr_manual_queue`(fulfilment_mode,awaiting_admin_review,status), `idx_vr_norm_status`(normalized_status), `idx_vr_provider_ref`(provider_reference,service_key), `idx_vr_result_verif`(result_verification_status,status), `idx_vr_search`(search_value), `idx_vr_sla_due`(fulfilment_mode,sla_due_at,status), `idx_vr_user`(user_id)


### `verification_status_history` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `record_id` | `varchar(36)` | NO | MUL | - | - |
| `previous_status` | `varchar(40)` | YES | - | - | - |
| `new_status` | `varchar(40)` | NO | - | - | - |
| `actor_type` | `enum('customer','provider','admin','system')` | NO | - | - | `system` |
| `actor_id` | `varchar(36)` | YES | - | - | - |
| `remarks` | `text` | YES | - | - | - |
| `is_customer_visible` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_vsh_record`(record_id,created_at), UNIQUE `PRIMARY`(id)



---

## Domain: NECO / NCEE Exam Portal (9 objects)


### `neco_batch_payment_items` (InnoDB · ~3 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `payment_id` | `varchar(36)` | NO | MUL | - | - |
| `batch_id` | `varchar(36)` | YES | MUL | - | - |
| `candidate_id` | `varchar(36)` | NO | MUL | - | - |
| `unit_price` | `decimal(15,2)` | NO | - | - | `0.00` |
| `portal_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `internal_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `refund_status` | `enum('none','refunded')` | NO | - | - | `none` |
| `refund_reference` | `varchar(120)` | YES | UNI | - | - |
| `refunded_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_nbpi_batch_refund`(batch_id,refund_status), `idx_nbpi_payment`(payment_id), UNIQUE `PRIMARY`(id), UNIQUE `refund_reference`(refund_reference), UNIQUE `uniq_nbpi_cand_payment`(candidate_id,payment_id)


### `neco_batch_payments` (InnoDB · ~2 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `batch_id` | `varchar(36)` | YES | MUL | - | - |
| `source_batch_id` | `varchar(36)` | YES | - | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `registration_type` | `enum('individual','school_bulk')` | NO | - | - | `school_bulk` |
| `payment_reference` | `varchar(120)` | NO | UNI | - | - |
| `idempotency_key` | `varchar(120)` | YES | - | - | - |
| `operation_fingerprint` | `varchar(64)` | YES | - | - | - |
| `candidate_count` | `int unsigned` | NO | - | - | `0` |
| `total_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `refunded_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `portal_cost_total` | `decimal(15,2)` | NO | - | - | `0.00` |
| `internal_cost_total` | `decimal(15,2)` | NO | - | - | `0.00` |
| `transaction_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('pending','successful','partially_refunded','refunded','failed')` | NO | - | - | `pending` |
| `metadata` | `json` | YES | - | - | - |
| `paid_at` | `datetime` | YES | - | - | - |
| `refunded_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_nbp_batch`(batch_id,status), `idx_nbp_user_created`(user_id,created_at), UNIQUE `payment_reference`(payment_reference), UNIQUE `PRIMARY`(id), UNIQUE `uniq_nbp_user_idemp`(user_id,idempotency_key)


### `neco_candidates` (InnoDB · ~25 rows · 64 KB data / 208 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `application_reference` | `varchar(64)` | NO | UNI | - | - |
| `idempotency_key` | `varchar(120)` | YES | - | - | - |
| `batch_id` | `varchar(36)` | YES | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `school_profile_id` | `varchar(36)` | YES | MUL | - | - |
| `session_id` | `varchar(36)` | NO | MUL | - | - |
| `service_key` | `varchar(100)` | NO | - | - | `neco_ncee_individual` |
| `registration_type` | `enum('individual','school_bulk')` | NO | - | - | `individual` |
| `row_number` | `int unsigned` | NO | - | - | `1` |
| `serial_no` | `varchar(40)` | YES | - | - | - |
| `surname` | `varchar(100)` | NO | - | - | - |
| `first_name` | `varchar(100)` | NO | - | - | - |
| `middle_name` | `varchar(100)` | YES | - | - | - |
| `gender` | `enum('M','F')` | NO | - | - | - |
| `date_of_birth` | `date` | NO | - | - | - |
| `nin_encrypted` | `text` | YES | - | - | - |
| `nin_last4` | `varchar(4)` | YES | - | - | - |
| `nin_hash` | `varchar(64)` | YES | - | - | - |
| `state_of_origin` | `varchar(100)` | NO | - | - | - |
| `lga_of_origin` | `varchar(100)` | NO | - | - | - |
| `residence_state` | `varchar(100)` | NO | - | - | `` |
| `residence_lga` | `varchar(100)` | NO | - | - | `` |
| `primary_school_name` | `varchar(255)` | NO | - | - | `` |
| `contact_address` | `text` | YES | - | - | - |
| `guardian_name` | `varchar(191)` | YES | - | - | - |
| `guardian_phone` | `varchar(30)` | YES | - | - | - |
| `guardian_email` | `varchar(191)` | YES | - | - | - |
| `disability_status` | `varchar(80)` | NO | - | - | `None` |
| `exam_country` | `varchar(100)` | NO | - | - | `Nigeria` |
| `exam_state` | `varchar(100)` | NO | - | - | `` |
| `exam_lga` | `varchar(100)` | NO | - | - | `` |
| `exam_neighbourhood` | `varchar(150)` | NO | - | - | `` |
| `exam_centre_id` | `varchar(36)` | YES | MUL | - | - |
| `choice_nc_college_id` | `varchar(36)` | YES | - | - | - |
| `choice_ne_college_id` | `varchar(36)` | YES | - | - | - |
| `choice_nw_college_id` | `varchar(36)` | YES | - | - | - |
| `choice_se_college_id` | `varchar(36)` | YES | - | - | - |
| `choice_ss_college_id` | `varchar(36)` | YES | - | - | - |
| `choice_sw_college_id` | `varchar(36)` | YES | - | - | - |
| `passport_document_ref` | `varchar(64)` | YES | - | - | - |
| `passport_filename` | `varchar(255)` | YES | - | - | - |
| `passport_sha256` | `varchar(64)` | YES | - | - | - |
| `declaration_accepted` | `tinyint(1)` | NO | - | - | `0` |
| `declaration_accepted_at` | `datetime` | YES | - | - | - |
| `result_document_ref` | `varchar(64)` | YES | - | - | - |
| `payment_reference` | `varchar(120)` | YES | MUL | - | - |
| `fulfilment_reference` | `varchar(120)` | YES | - | - | - |
| `fulfilment_mode` | `varchar(32)` | NO | - | - | `internal_manual` |
| `provider_id` | `varchar(50)` | NO | - | - | `hambak_manual` |
| `routing_snapshot` | `json` | YES | - | - | - |
| `validation_status` | `enum('pending','valid','invalid','needs_passport')` | NO | - | - | `pending` |
| `validation_errors` | `json` | YES | - | - | - |
| `payment_status` | `enum('unpaid','paid','refunded')` | NO | - | - | `unpaid` |
| `paid_at` | `datetime` | YES | - | - | - |
| `unit_price` | `decimal(15,2)` | NO | - | - | `0.00` |
| `portal_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `internal_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `application_status` | `enum('draft','pending','under_review','assigned','processing','query_required','photocard_uploaded','verified','completed','rejected','cancelled','refunded')` | NO | - | - | `draft` |
| `submitted_at` | `datetime` | YES | - | - | - |
| `neco_exam_number` | `varchar(64)` | YES | MUL | - | - |
| `result_verification_status` | `enum('none','pending_verification','verified','rejected')` | NO | - | - | `none` |
| `result_verified_by` | `varchar(36)` | YES | - | - | - |
| `result_verified_at` | `datetime` | YES | - | - | - |
| `result_verification_notes` | `text` | YES | - | - | - |
| `completion_approved_by` | `varchar(36)` | YES | - | - | - |
| `completion_approved_at` | `datetime` | YES | - | - | - |
| `clarification_note` | `text` | YES | - | - | - |
| `refund_reference` | `varchar(120)` | YES | UNI | - | - |
| `refunded_at` | `datetime` | YES | - | - | - |
| `cancelled_at` | `datetime` | YES | - | - | - |
| `cancelled_by` | `varchar(36)` | YES | - | - | - |
| `cancellation_reason` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `application_reference`(application_reference), `idx_nc_batch_pfile`(batch_id,passport_filename), `idx_nc_batch_psha`(batch_id,passport_sha256), `idx_nc_batch_status`(batch_id,payment_status,application_status), `idx_nc_centre`(exam_centre_id), `idx_nc_exam_num`(neco_exam_number), `idx_nc_pay_ref`(payment_reference), `idx_nc_school`(school_profile_id), `idx_nc_session_nin`(session_id,nin_hash), `idx_nc_user_status`(user_id,application_status)


### `neco_document_downloads` (InnoDB · ~1 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `actor_id` | `varchar(36)` | NO | MUL | - | - |
| `actor_role` | `varchar(32)` | NO | - | - | `customer` |
| `download_type` | `enum('single_photocard','multi_photocard_zip','batch_photocard_zip','batch_report_csv')` | NO | - | - | - |
| `batch_id` | `varchar(36)` | YES | MUL | - | - |
| `candidate_id` | `varchar(36)` | YES | MUL | - | - |
| `document_id` | `varchar(36)` | YES | - | - | - |
| `item_count` | `int unsigned` | NO | - | - | `1` |
| `reference` | `varchar(120)` | YES | - | - | - |
| `sha256_verified` | `tinyint(1)` | NO | - | - | `0` |
| `ip_address` | `varchar(64)` | YES | - | - | - |
| `user_agent` | `varchar(255)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ndd_actor`(actor_id,created_at), `idx_ndd_batch`(batch_id,created_at), `idx_ndd_candidate`(candidate_id,created_at), `idx_ndd_user_created`(user_id,created_at), UNIQUE `PRIMARY`(id)


### `neco_exam_centres` (InnoDB · ~1 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `session_id` | `varchar(36)` | NO | MUL | - | - |
| `centre_code` | `varchar(50)` | NO | - | - | - |
| `centre_name` | `varchar(255)` | NO | - | - | - |
| `country` | `varchar(100)` | NO | - | - | `Nigeria` |
| `state` | `varchar(100)` | NO | - | - | - |
| `lga` | `varchar(100)` | NO | - | - | - |
| `max_capacity` | `int unsigned` | YES | - | - | - |
| `hambak_committed_count` | `int unsigned` | NO | - | - | `0` |
| `portal_status` | `enum('open','nearly_full','full_locked','inactive')` | NO | - | - | `open` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_nec_state_lga`(session_id,state,lga,portal_status), UNIQUE `PRIMARY`(id), UNIQUE `uniq_neco_session_centre`(session_id,centre_code)


### `neco_exam_sessions` (InnoDB · ~1 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `session_code` | `varchar(32)` | NO | UNI | - | - |
| `exam_year` | `smallint unsigned` | NO | MUL | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `age_cutoff_date` | `date` | YES | - | - | - |
| `registration_opens_at` | `datetime` | YES | - | - | - |
| `registration_closes_at` | `datetime` | YES | - | - | - |
| `late_registration_closes_at` | `datetime` | YES | - | - | - |
| `exam_date` | `date` | YES | - | - | - |
| `official_neco_fee` | `decimal(15,2)` | YES | - | - | - |
| `individual_selling_price` | `decimal(15,2)` | YES | - | - | - |
| `bulk_selling_price_per_candidate` | `decimal(15,2)` | YES | - | - | - |
| `internal_fulfilment_cost_per_candidate` | `decimal(15,2)` | NO | - | - | `0.00` |
| `sla_hours` | `int unsigned` | NO | - | - | `48` |
| `status` | `enum('draft','open','late_open','closed','archived')` | NO | - | - | `draft` |
| `metadata` | `json` | YES | - | - | - |
| `created_by` | `varchar(36)` | YES | - | - | - |
| `updated_by` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_nes_year_status`(exam_year,status), UNIQUE `PRIMARY`(id), UNIQUE `session_code`(session_code)


### `neco_registration_batches` (InnoDB · ~4 rows · 16 KB data / 128 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `batch_reference` | `varchar(64)` | NO | UNI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `school_profile_id` | `varchar(36)` | YES | MUL | - | - |
| `session_id` | `varchar(36)` | NO | MUL | - | - |
| `service_key` | `varchar(100)` | NO | - | - | `neco_ncee_bulk` |
| `registration_type` | `enum('individual','school_bulk')` | NO | - | - | `school_bulk` |
| `batch_title` | `varchar(191)` | YES | - | - | - |
| `candidate_count` | `int unsigned` | NO | - | - | `0` |
| `paid_candidate_count` | `int unsigned` | NO | - | - | `0` |
| `completed_candidate_count` | `int unsigned` | NO | - | - | `0` |
| `failed_or_cancelled_count` | `int unsigned` | NO | - | - | `0` |
| `total_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `total_portal_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `total_internal_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `total_refunded` | `decimal(15,2)` | NO | - | - | `0.00` |
| `fulfilment_mode` | `varchar(32)` | NO | MUL | - | `internal_manual` |
| `provider_id` | `varchar(50)` | NO | - | - | `hambak_manual` |
| `routing_snapshot` | `json` | YES | - | - | - |
| `sla_due_at` | `datetime` | YES | - | - | - |
| `payment_reference` | `varchar(120)` | YES | UNI | - | - |
| `fulfilment_reference` | `varchar(120)` | YES | - | - | - |
| `remita_rrr` | `varchar(120)` | YES | MUL | - | - |
| `neco_quota_reference` | `varchar(120)` | YES | - | - | - |
| `quota_slots_purchased` | `int unsigned` | YES | - | - | - |
| `status` | `enum('draft','pending','under_review','assigned','processing','query_required','completed','failed','rejected','refunded','cancelled')` | NO | - | - | `draft` |
| `claimed_by` | `varchar(36)` | YES | - | - | - |
| `claimed_at` | `datetime` | YES | - | - | - |
| `assigned_by` | `varchar(36)` | YES | - | - | - |
| `assigned_to` | `varchar(36)` | YES | MUL | - | - |
| `assigned_staff_name` | `varchar(150)` | YES | - | - | - |
| `assigned_at` | `datetime` | YES | - | - | - |
| `assignment_accepted_at` | `datetime` | YES | - | - | - |
| `awaiting_admin_review` | `tinyint(1)` | NO | - | - | `0` |
| `result_verification_status` | `enum('none','pending_verification','verified','rejected')` | NO | - | - | `none` |
| `result_verified_by` | `varchar(36)` | YES | - | - | - |
| `result_verified_at` | `datetime` | YES | - | - | - |
| `result_verification_notes` | `text` | YES | - | - | - |
| `completion_approved_by` | `varchar(36)` | YES | - | - | - |
| `completion_approved_at` | `datetime` | YES | - | - | - |
| `clarification_deadline` | `datetime` | YES | - | - | - |
| `requested_corrections` | `text` | YES | - | - | - |
| `admin_notes` | `text` | YES | - | - | - |
| `document_review_checklist` | `json` | YES | - | - | - |
| `additional_info_history` | `json` | YES | - | - | - |
| `submitted_at` | `datetime` | YES | - | - | - |
| `completed_at` | `datetime` | YES | - | - | - |
| `cancelled_at` | `datetime` | YES | - | - | - |
| `cancelled_by` | `varchar(36)` | YES | - | - | - |
| `cancellation_reason` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `batch_reference`(batch_reference), `idx_nrb_assigned`(assigned_to,status), `idx_nrb_manual_queue`(fulfilment_mode,awaiting_admin_review,status), `idx_nrb_remita_rrr`(remita_rrr), `idx_nrb_school`(school_profile_id,status), `idx_nrb_session`(session_id,status), `idx_nrb_user_status`(user_id,status), UNIQUE `payment_reference`(payment_reference), UNIQUE `PRIMARY`(id)


### `neco_status_history` (InnoDB · ~23 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `batch_id` | `varchar(36)` | YES | MUL | - | - |
| `candidate_id` | `varchar(36)` | YES | MUL | - | - |
| `application_reference` | `varchar(64)` | YES | MUL | - | - |
| `previous_status` | `varchar(40)` | YES | - | - | - |
| `new_status` | `varchar(40)` | NO | - | - | - |
| `actor_type` | `enum('customer','admin','system')` | NO | - | - | `system` |
| `actor_id` | `varchar(36)` | YES | - | - | - |
| `remarks` | `text` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `is_customer_visible` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_nsh_batch`(batch_id,created_at), `idx_nsh_cand`(candidate_id,created_at), `idx_nsh_ref`(application_reference), UNIQUE `PRIMARY`(id)


### `neco_unity_colleges` (InnoDB · ~6 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `college_code` | `varchar(40)` | YES | UNI | - | - |
| `name` | `varchar(255)` | NO | - | - | - |
| `geopolitical_zone` | `enum('NC','NE','NW','SE','SS','SW')` | NO | MUL | - | - |
| `state` | `varchar(100)` | NO | MUL | - | - |
| `gender_policy` | `enum('coed','boys','girls')` | NO | - | - | `coed` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `college_code`(college_code), `idx_nuc_state`(state), `idx_nuc_zone_active`(geopolitical_zone,is_active), UNIQUE `PRIMARY`(id)



---

## Domain: Notifications, Comms & Support (20 objects)


### `Announcement` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `content` | `text` | NO | - | - | - |
| `targetAudience` | `varchar(191)` | NO | MUL | - | `ALL` |
| `authorId` | `varchar(191)` | YES | - | - | - |
| `isActive` | `tinyint(1)` | NO | MUL | - | `1` |
| `priority` | `int` | NO | - | - | `0` |
| `ctaText` | `varchar(100)` | YES | - | - | - |
| `ctaLink` | `varchar(255)` | YES | - | - | - |
| `expiresAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `Announcement_isActive_idx`(isActive), `Announcement_targetAudience_idx`(targetAudience), UNIQUE `PRIMARY`(id)


### `Notification` (InnoDB · ~251 rows · 96 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `type` | `varchar(191)` | NO | - | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `message` | `varchar(191)` | NO | - | - | - |
| `linkUrl` | `varchar(191)` | YES | - | - | - |
| `actionUrl` | `varchar(191)` | YES | - | - | - |
| `isRead` | `tinyint(1)` | NO | MUL | - | `0` |
| `status` | `varchar(191)` | NO | MUL | - | `UNREAD` |
| `priority` | `varchar(191)` | NO | - | - | `NORMAL` |
| `channel` | `varchar(191)` | NO | - | - | `IN_APP` |
| `relatedEntityType` | `varchar(191)` | YES | - | - | - |
| `relatedEntityId` | `varchar(191)` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `readAt` | `datetime(3)` | YES | - | - | - |
| `archivedAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `Notification_createdAt_idx`(createdAt), `Notification_isRead_idx`(isRead), `Notification_status_idx`(status), `Notification_userId_idx`(userId), UNIQUE `PRIMARY`(id)


### `NotificationPreference` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | UNI | - | - |
| `orders` | `tinyint(1)` | NO | - | - | `1` |
| `payments` | `tinyint(1)` | NO | - | - | `1` |
| `wallet` | `tinyint(1)` | NO | - | - | `1` |
| `academy` | `tinyint(1)` | NO | - | - | `1` |
| `nin` | `tinyint(1)` | NO | - | - | `1` |
| `support` | `tinyint(1)` | NO | - | - | `1` |
| `security` | `tinyint(1)` | NO | - | - | `1` |
| `announcements` | `tinyint(1)` | NO | - | - | `1` |
| `inApp` | `tinyint(1)` | NO | - | - | `1` |
| `email` | `tinyint(1)` | NO | - | - | `1` |
| `sms` | `tinyint(1)` | NO | - | - | `0` |
| `whatsapp` | `tinyint(1)` | NO | - | - | `0` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `marketing` | `tinyint(1)` | NO | - | - | `1` |
| `channelInApp` | `tinyint(1)` | NO | - | - | `1` |
| `channelEmail` | `tinyint(1)` | NO | - | - | `1` |
| `channelSms` | `tinyint(1)` | NO | - | - | `0` |
| `channelWhatsapp` | `tinyint(1)` | NO | - | - | `0` |


**Indexes:** UNIQUE `NotificationPreference_userId_key`(userId), UNIQUE `PRIMARY`(id)


### `SmtpConfig` (InnoDB · ~0 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `host` | `varchar(191)` | NO | - | - | `mail.hambaktech.com.ng` |
| `port` | `int` | NO | - | - | `465` |
| `encryption` | `varchar(32)` | NO | - | - | `ssl` |
| `username` | `varchar(191)` | NO | - | - | `` |
| `passwordEncrypted` | `text` | YES | - | - | - |
| `fromEmail` | `varchar(191)` | NO | - | - | `no-reply@hambaktech.com.ng` |
| `fromName` | `varchar(191)` | NO | - | - | `HambakTech` |
| `replyToEmail` | `varchar(191)` | YES | - | - | - |
| `isActive` | `tinyint(1)` | NO | - | - | `1` |
| `isVerified` | `tinyint(1)` | NO | - | - | `0` |
| `lastTestedAt` | `datetime(3)` | YES | - | - | - |
| `lastTestStatus` | `varchar(64)` | YES | - | - | - |
| `lastTestError` | `text` | YES | - | - | - |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `SupportMessage` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `ticketId` | `varchar(191)` | NO | MUL | - | - |
| `senderId` | `varchar(191)` | NO | MUL | - | - |
| `message` | `text` | NO | - | - | - |
| `attachments` | `json` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `senderRole` | `varchar(191)` | YES | - | - | - |
| `isInternalNote` | `tinyint(1)` | NO | - | - | `0` |


**Indexes:** UNIQUE `PRIMARY`(id), `SupportMessage_senderId_fkey`(senderId), `SupportMessage_ticketId_idx`(ticketId)


### `SupportTicket` (InnoDB · ~1 rows · 16 KB data / 112 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `ticketNumber` | `varchar(191)` | NO | UNI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `assignedToUserId` | `varchar(191)` | YES | MUL | - | - |
| `subject` | `varchar(191)` | NO | - | - | - |
| `category` | `varchar(191)` | NO | - | - | - |
| `priority` | `varchar(191)` | NO | - | - | `medium` |
| `status` | `varchar(191)` | NO | MUL | - | `REQUEST_RECEIVED` |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `customerId` | `varchar(191)` | YES | - | - | - |
| `orderId` | `varchar(191)` | YES | - | - | - |
| `description` | `text` | YES | - | - | - |


**Indexes:** UNIQUE `PRIMARY`(id), `SupportTicket_assignedToUserId_idx`(assignedToUserId), `SupportTicket_createdAt_idx`(createdAt), `SupportTicket_status_createdAt_idx`(status,createdAt), `SupportTicket_status_idx`(status), UNIQUE `SupportTicket_ticketNumber_key`(ticketNumber), `SupportTicket_userId_idx`(userId)


### `announcement_email_deliveries` (InnoDB · ~62 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `announcement_id` | `varchar(64)` | NO | MUL | - | - |
| `announcement_source` | `varchar(32)` | NO | - | - | `announcement` |
| `user_id` | `varchar(36)` | YES | - | - | - |
| `recipient_email` | `varchar(191)` | NO | - | - | - |
| `recipient_name` | `varchar(191)` | YES | - | - | - |
| `status` | `enum('pending','sent','failed','skipped')` | NO | - | - | `pending` |
| `message_id` | `varchar(255)` | YES | - | - | - |
| `error_message` | `text` | YES | - | - | - |
| `attempts` | `int` | NO | - | - | `1` |
| `sent_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_aed_ann_status`(announcement_id,status), `idx_aed_created`(created_at), UNIQUE `PRIMARY`(id), UNIQUE `uniq_ann_email`(announcement_id,recipient_email)


### `announcements` (InnoDB · ~2 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `title` | `varchar(255)` | NO | - | - | - |
| `content` | `text` | NO | - | - | - |
| `category` | `varchar(40)` | NO | - | - | `general` |
| `is_pinned` | `tinyint(1)` | NO | - | - | `0` |
| `status` | `varchar(24)` | NO | MUL | - | `published` |
| `scheduled_at` | `datetime` | YES | - | - | - |
| `expires_at` | `datetime` | YES | - | - | - |
| `cancelled_at` | `datetime` | YES | - | - | - |
| `author` | `varchar(100)` | NO | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `target_audience` | `varchar(64)` | NO | - | - | `all_customers` |
| `target_user_id` | `varchar(36)` | YES | - | - | - |
| `service_category` | `varchar(40)` | YES | - | - | - |


**Indexes:** `idx_anc_status_pinned`(status,is_pinned), UNIQUE `PRIMARY`(id)


### `email_logs` (InnoDB · ~286 rows · 80 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `recipient` | `varchar(191)` | NO | - | - | - |
| `subject` | `varchar(255)` | NO | - | - | - |
| `status` | `varchar(32)` | NO | - | - | `sent` |
| `error` | `text` | YES | - | - | - |
| `host` | `varchar(191)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_el_created`(created_at), UNIQUE `PRIMARY`(id)


### `email_templates` (InnoDB · ~12 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `template_key` | `varchar(100)` | NO | UNI | - | - |
| `name` | `varchar(100)` | NO | - | - | - |
| `category` | `enum('Auth','Wallet','Transactions','Services','Security','Admin')` | NO | - | - | `Auth` |
| `subject` | `varchar(255)` | NO | - | - | - |
| `html_body` | `longtext` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `variables` | `json` | NO | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `template_key`(template_key)


### `email_verifications` (InnoDB · ~17 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `email` | `varchar(191)` | NO | MUL | - | - |
| `token_hash` | `varchar(128)` | NO | MUL | - | - |
| `code_hash` | `varchar(128)` | NO | - | - | - |
| `attempts` | `int` | NO | - | - | `0` |
| `max_attempts` | `int` | NO | - | - | `5` |
| `is_used` | `tinyint(1)` | NO | - | - | `0` |
| `used_at` | `datetime` | YES | - | - | - |
| `expires_at` | `datetime` | NO | MUL | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ev_email`(email,is_used), `idx_ev_exp`(expires_at), `idx_ev_token`(token_hash), `idx_ev_user`(user_id,is_used), UNIQUE `PRIMARY`(id)


### `notifications` (InnoDB · ~240 rows · 176 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `message` | `text` | NO | - | - | - |
| `type` | `enum('info','success','warning','alert','security')` | NO | - | - | `info` |
| `category` | `varchar(40)` | NO | - | - | `general` |
| `is_read` | `tinyint(1)` | NO | - | - | `0` |
| `action_link` | `varchar(255)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `event_key` | `varchar(160)` | YES | - | - | - |


**Indexes:** `idx_notif_user_read`(user_id,is_read), UNIQUE `PRIMARY`(id), UNIQUE `uniq_notif_user_event`(user_id,event_key)


### `push_delivery_logs` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `subscription_id` | `varchar(64)` | YES | - | - | - |
| `user_id` | `varchar(64)` | NO | MUL | - | - |
| `event_key` | `varchar(180)` | YES | MUL | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `body` | `text` | YES | - | - | - |
| `category` | `varchar(40)` | NO | - | - | `general` |
| `action_link` | `varchar(255)` | YES | - | - | - |
| `http_status` | `int` | YES | - | - | - |
| `status` | `enum('sent','failed','expired','pending','skipped')` | NO | MUL | - | `pending` |
| `attempts` | `int` | NO | - | - | `1` |
| `error_message` | `varchar(400)` | YES | - | - | - |
| `sent_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_pdl_event_key`(event_key), `idx_pdl_status`(status,created_at), `idx_pdl_user_time`(user_id,created_at), UNIQUE `PRIMARY`(id)


### `push_subscriptions` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `user_id` | `varchar(64)` | NO | MUL | - | - |
| `endpoint_hash` | `char(64)` | NO | UNI | - | - |
| `endpoint` | `text` | NO | - | - | - |
| `p256dh` | `varchar(255)` | NO | - | - | - |
| `auth_token` | `varchar(255)` | NO | - | - | - |
| `content_encoding` | `varchar(32)` | NO | - | - | `aes128gcm` |
| `platform` | `varchar(40)` | NO | - | - | `web` |
| `device_label` | `varchar(160)` | YES | - | - | - |
| `user_agent` | `varchar(300)` | YES | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `failure_count` | `int` | NO | - | - | `0` |
| `last_error` | `varchar(400)` | YES | - | - | - |
| `last_success_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ps_user_active`(user_id,is_active), UNIQUE `PRIMARY`(id), UNIQUE `uq_ps_endpoint_hash`(endpoint_hash)


### `sms_configs` (InnoDB · ~0 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider` | `enum('termii','bulksms_nigeria','twilio','custom_webhook')` | NO | - | - | - |
| `api_key` | `varchar(255)` | NO | - | - | - |
| `sender_id` | `varchar(20)` | NO | - | - | - |
| `route` | `enum('generic','dnd','whatsapp')` | NO | - | - | `generic` |
| `webhook_url` | `varchar(255)` | YES | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `balance_units` | `int` | NO | - | - | `0` |
| `logs` | `json` | YES | - | - | - |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `sms_logs` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `recipient` | `varchar(64)` | NO | - | - | - |
| `message` | `text` | NO | - | - | - |
| `units` | `int` | NO | - | - | `1` |
| `status` | `varchar(32)` | NO | - | - | `pending` |
| `provider` | `varchar(50)` | NO | - | - | `termii` |
| `provider_reference` | `varchar(120)` | YES | - | - | - |
| `error` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_sl_created`(created_at), UNIQUE `PRIMARY`(id)


### `sms_templates` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `template_key` | `varchar(100)` | NO | UNI | - | - |
| `title` | `varchar(100)` | NO | - | - | - |
| `content` | `text` | NO | - | - | - |
| `variables` | `json` | NO | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `template_key`(template_key)


### `smtp_configs` (InnoDB · ~0 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `host` | `varchar(191)` | NO | - | - | - |
| `port` | `int` | NO | - | - | `587` |
| `username` | `varchar(191)` | NO | - | - | - |
| `password` | `varchar(255)` | YES | - | - | - |
| `encryption` | `enum('tls','ssl','none')` | NO | - | - | `tls` |
| `sender_email` | `varchar(191)` | NO | - | - | - |
| `sender_name` | `varchar(100)` | NO | - | - | - |
| `reply_to` | `varchar(191)` | NO | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `last_tested_at` | `timestamp` | YES | - | - | - |
| `last_test_status` | `enum('operational','error','untested')` | NO | - | - | `untested` |
| `logs` | `json` | YES | - | - | - |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `support_replies` (InnoDB · ~4 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `ticket_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | - | - | - |
| `is_staff` | `tinyint(1)` | NO | - | - | `0` |
| `message` | `text` | NO | - | - | - |
| `attachment_url` | `varchar(500)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `is_internal_note` | `tinyint(1)` | NO | - | - | `0` |


**Indexes:** `fk_sr_ticket`(ticket_id), UNIQUE `PRIMARY`(id)


### `support_tickets` (InnoDB · ~3 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `subject` | `varchar(255)` | NO | - | - | - |
| `priority` | `enum('low','medium','high','urgent')` | NO | - | - | `medium` |
| `status` | `enum('open','pending','in_progress','waiting_customer','resolved','closed')` | NO | - | - | `open` |
| `department` | `varchar(50)` | NO | - | - | `General` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `ticket_number` | `varchar(64)` | YES | - | - | - |
| `category` | `varchar(64)` | YES | - | - | - |
| `assigned_to` | `varchar(100)` | YES | - | - | - |
| `order_id` | `varchar(64)` | YES | - | - | - |
| `description` | `text` | YES | - | - | - |


**Indexes:** `fk_st_user`(user_id), UNIQUE `PRIMARY`(id)



---

## Domain: Other / Shared (47 objects)


### `AcademyAdmissionApplication` (InnoDB · ~4 rows · 16 KB data / 80 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `applicationNumber` | `varchar(191)` | NO | UNI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `courseId` | `varchar(191)` | NO | MUL | - | - |
| `fullName` | `varchar(191)` | NO | - | - | - |
| `email` | `varchar(191)` | NO | - | - | - |
| `phoneNumber` | `varchar(191)` | NO | - | - | - |
| `gender` | `varchar(191)` | NO | - | - | - |
| `dateOfBirth` | `datetime(3)` | NO | - | - | - |
| `residentialAddress` | `varchar(191)` | NO | - | - | - |
| `stateOfOrigin` | `varchar(191)` | NO | - | - | - |
| `lgaOfOrigin` | `varchar(191)` | NO | - | - | - |
| `highestQualification` | `varchar(191)` | NO | - | - | - |
| `institutionName` | `varchar(191)` | NO | - | - | - |
| `graduationYear` | `int` | YES | - | - | - |
| `studyMode` | `varchar(191)` | NO | - | - | - |
| `preferredSchedule` | `varchar(191)` | NO | - | - | - |
| `guardianName` | `varchar(191)` | YES | - | - | - |
| `guardianPhone` | `varchar(191)` | YES | - | - | - |
| `emergencyContactName` | `varchar(191)` | NO | - | - | - |
| `emergencyPhone` | `varchar(191)` | NO | - | - | - |
| `hasHealthCondition` | `tinyint(1)` | NO | - | - | `0` |
| `healthDetailsEncrypted` | `varchar(191)` | YES | - | - | - |
| `bloodGroup` | `varchar(191)` | YES | - | - | - |
| `referralSource` | `varchar(191)` | NO | - | - | - |
| `agreedToDeclaration` | `tinyint(1)` | NO | - | - | `1` |
| `applicantSignature` | `varchar(191)` | NO | - | - | - |
| `status` | `varchar(191)` | NO | MUL | - | `submitted` |
| `officeNotes` | `varchar(191)` | YES | - | - | - |
| `reviewedBy` | `varchar(191)` | YES | - | - | - |
| `reviewedAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** UNIQUE `AcademyAdmissionApplication_applicationNumber_key`(applicationNumber), `AcademyAdmissionApplication_courseId_idx`(courseId), `AcademyAdmissionApplication_createdAt_idx`(createdAt), `AcademyAdmissionApplication_status_idx`(status), `AcademyAdmissionApplication_userId_idx`(userId), UNIQUE `PRIMARY`(id)


### `AdmissionApplication` (VIEW · ~0 rows · 0 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | - | - | - |
| `applicationNumber` | `varchar(191)` | NO | - | - | - |
| `userId` | `varchar(191)` | NO | - | - | - |
| `courseId` | `varchar(191)` | NO | - | - | - |
| `fullName` | `varchar(191)` | NO | - | - | - |
| `email` | `varchar(191)` | NO | - | - | - |
| `phoneNumber` | `varchar(191)` | NO | - | - | - |
| `gender` | `varchar(191)` | NO | - | - | - |
| `dateOfBirth` | `datetime(3)` | NO | - | - | - |
| `residentialAddress` | `varchar(191)` | NO | - | - | - |
| `stateOfOrigin` | `varchar(191)` | NO | - | - | - |
| `lgaOfOrigin` | `varchar(191)` | NO | - | - | - |
| `highestQualification` | `varchar(191)` | NO | - | - | - |
| `institutionName` | `varchar(191)` | NO | - | - | - |
| `graduationYear` | `int` | YES | - | - | - |
| `studyMode` | `varchar(191)` | NO | - | - | - |
| `preferredSchedule` | `varchar(191)` | NO | - | - | - |
| `guardianName` | `varchar(191)` | YES | - | - | - |
| `guardianPhone` | `varchar(191)` | YES | - | - | - |
| `emergencyContactName` | `varchar(191)` | NO | - | - | - |
| `emergencyPhone` | `varchar(191)` | NO | - | - | - |
| `hasHealthCondition` | `tinyint(1)` | NO | - | - | `0` |
| `healthDetailsEncrypted` | `varchar(191)` | YES | - | - | - |
| `bloodGroup` | `varchar(191)` | YES | - | - | - |
| `referralSource` | `varchar(191)` | NO | - | - | - |
| `agreedToDeclaration` | `tinyint(1)` | NO | - | - | `1` |
| `applicantSignature` | `varchar(191)` | NO | - | - | - |
| `status` | `varchar(191)` | NO | - | - | `submitted` |
| `officeNotes` | `varchar(191)` | YES | - | - | - |
| `reviewedBy` | `varchar(191)` | YES | - | - | - |
| `reviewedAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |

### `Attachment` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `orderId` | `varchar(191)` | NO | MUL | - | - |
| `fileName` | `varchar(191)` | NO | - | - | - |
| `documentType` | `varchar(191)` | YES | - | - | - |
| `storageKey` | `varchar(191)` | NO | - | - | - |
| `fileSizeBytes` | `int` | NO | - | - | - |
| `mimeType` | `varchar(191)` | NO | - | - | - |
| `uploadedBy` | `varchar(191)` | NO | - | - | - |
| `isDeliverable` | `tinyint(1)` | NO | - | - | `0` |
| `verificationStatus` | `varchar(191)` | NO | MUL | - | `PENDING` |
| `rejectionReason` | `varchar(191)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `Attachment_orderId_idx`(orderId), `Attachment_verificationStatus_idx`(verificationStatus), UNIQUE `PRIMARY`(id)


### `CMSPage` (InnoDB · ~3 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `slug` | `varchar(191)` | NO | UNI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `excerpt` | `varchar(191)` | YES | - | - | - |
| `content` | `mediumtext` | NO | - | - | - |
| `status` | `enum('DRAFT','PUBLISHED','ARCHIVED')` | NO | MUL | - | `DRAFT` |
| `published` | `tinyint(1)` | NO | MUL | - | `0` |
| `publishedAt` | `datetime(3)` | YES | - | - | - |
| `authorId` | `varchar(191)` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `CMSPage_published_idx`(published), UNIQUE `CMSPage_slug_key`(slug), `CMSPage_status_idx`(status), UNIQUE `PRIMARY`(id)


### `Cohort` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `courseId` | `varchar(191)` | NO | MUL | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `startDate` | `datetime(3)` | NO | - | - | - |
| `endDate` | `datetime(3)` | NO | - | - | - |
| `capacity` | `int` | NO | - | - | `30` |
| `status` | `varchar(191)` | NO | - | - | `upcoming` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** `Cohort_courseId_idx`(courseId), UNIQUE `PRIMARY`(id)


### `CommunicationDelivery` (InnoDB · ~272 rows · 96 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `notificationId` | `varchar(191)` | YES | MUL | - | - |
| `channel` | `varchar(191)` | NO | MUL | - | - |
| `provider` | `varchar(191)` | NO | - | - | - |
| `status` | `varchar(191)` | NO | MUL | - | `PENDING` |
| `recipientAddress` | `varchar(191)` | NO | - | - | - |
| `providerMessageId` | `varchar(191)` | YES | - | - | - |
| `failureReason` | `varchar(191)` | YES | - | - | - |
| `attemptedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `deliveredAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `CommunicationDelivery_channel_idx`(channel), `CommunicationDelivery_createdAt_idx`(createdAt), `CommunicationDelivery_notificationId_idx`(notificationId), `CommunicationDelivery_status_idx`(status), UNIQUE `PRIMARY`(id)


### `CompanySettings` (InnoDB · ~1 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | `singleton` |
| `companyName` | `varchar(191)` | NO | - | - | `Hambak Tech & Services` |
| `brandName` | `varchar(191)` | NO | - | - | `Hambaktech` |
| `logoUrl` | `varchar(500)` | YES | - | - | - |
| `rectangleLogoUrl` | `varchar(500)` | YES | - | - | - |
| `faviconUrl` | `varchar(500)` | YES | - | - | - |
| `primaryColor` | `varchar(50)` | NO | - | - | `#2563eb` |
| `secondaryColor` | `varchar(50)` | NO | - | - | `#1e293b` |
| `accentColor` | `varchar(50)` | NO | - | - | `#f59e0b` |
| `slogan` | `varchar(191)` | NO | - | - | `Where Technology Meets Services` |
| `registrationNumber` | `varchar(191)` | NO | - | - | `BN 9284726` |
| `foundedYear` | `int` | NO | - | - | `2024` |
| `streetAddress` | `varchar(191)` | NO | - | - | `Origanrigan Cele Area` |
| `areaAddress` | `varchar(191)` | NO | - | - | `Lekki LCDA` |
| `stateAddress` | `varchar(191)` | NO | - | - | `Lagos State` |
| `countryAddress` | `varchar(191)` | NO | - | - | `Nigeria` |
| `businessHours` | `varchar(255)` | NO | - | - | `Mon - Sat: 8:00 AM - 6:00 PM` |
| `customerPhone` | `varchar(191)` | NO | - | - | `09127469686` |
| `uplinePhone` | `varchar(191)` | NO | - | - | `08147837664` |
| `whatsappPhone` | `varchar(191)` | NO | - | - | `09155104724` |
| `facebookUrl` | `varchar(500)` | YES | - | - | - |
| `instagramUrl` | `varchar(500)` | YES | - | - | - |
| `twitterUrl` | `varchar(500)` | YES | - | - | - |
| `tiktokUrl` | `varchar(500)` | YES | - | - | - |
| `youtubeUrl` | `varchar(500)` | YES | - | - | - |
| `linkedinUrl` | `varchar(500)` | YES | - | - | - |
| `primaryEmail` | `varchar(191)` | NO | - | - | `hambak901@gmail.com` |
| `secondaryEmail` | `varchar(191)` | NO | - | - | `oyemi19@gmail.com` |
| `supportEmail` | `varchar(255)` | YES | - | - | - |
| `bankName` | `varchar(191)` | NO | - | - | `Moniepoint MFB` |
| `bankAccountNumber` | `varchar(191)` | NO | - | - | `5210471634` |
| `bankAccountName` | `varchar(191)` | NO | - | - | `HAMBAKTECH_SERVICES` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** UNIQUE `PRIMARY`(id)


### `ContentBlock` (InnoDB · ~7 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `sectionKey` | `varchar(191)` | NO | UNI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `subtitle` | `varchar(191)` | YES | - | - | - |
| `content` | `mediumtext` | YES | - | - | - |
| `ctaText` | `varchar(191)` | YES | - | - | - |
| `ctaLink` | `varchar(191)` | YES | - | - | - |
| `secondaryCtaText` | `varchar(191)` | YES | - | - | - |
| `secondaryCtaLink` | `varchar(191)` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `status` | `enum('DRAFT','PUBLISHED','ARCHIVED')` | NO | MUL | - | `DRAFT` |
| `publishedAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** UNIQUE `ContentBlock_sectionKey_key`(sectionKey), `ContentBlock_status_idx`(status), UNIQUE `PRIMARY`(id)


### `Course` (InnoDB · ~12 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `code` | `varchar(191)` | NO | UNI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `slug` | `varchar(191)` | NO | UNI | - | - |
| `category` | `varchar(191)` | NO | - | - | - |
| `durationMonths` | `int` | NO | - | - | `1` |
| `tuitionFeeKobo` | `bigint` | NO | - | - | - |
| `difficultyLevel` | `varchar(191)` | NO | - | - | - |
| `description` | `varchar(191)` | NO | - | - | - |
| `modulesJson` | `json` | NO | - | - | - |
| `learningOutcomes` | `json` | YES | - | - | - |
| `requirements` | `json` | YES | - | - | - |
| `status` | `varchar(191)` | NO | - | - | `published` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** UNIQUE `Course_code_key`(code), UNIQUE `Course_slug_key`(slug), UNIQUE `PRIMARY`(id)


### `DashboardConfig` (InnoDB · ~3 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `dashboardType` | `enum('CUSTOMER','STUDENT','ADMIN')` | NO | UNI | - | - |
| `welcomeHeading` | `varchar(255)` | NO | - | - | - |
| `welcomeSubheading` | `text` | YES | - | - | - |
| `isBannerEnabled` | `tinyint(1)` | NO | - | - | `0` |
| `bannerText` | `text` | YES | - | - | - |
| `bannerType` | `enum('INFO','WARNING','SUCCESS','CRITICAL')` | NO | - | - | `INFO` |
| `supportHeadline` | `varchar(255)` | NO | - | - | `Dedicated Customer Help Desk` |
| `supportText` | `text` | YES | - | - | - |
| `supportPhone` | `varchar(64)` | YES | - | - | - |
| `supportEmail` | `varchar(128)` | YES | - | - | - |
| `supportWhatsapp` | `varchar(64)` | YES | - | - | - |
| `emptyOrdersMessage` | `text` | YES | - | - | - |
| `emptyTransactionsMessage` | `text` | YES | - | - | - |
| `emptyCoursesMessage` | `text` | YES | - | - | - |
| `emptyTicketsMessage` | `text` | YES | - | - | - |
| `rawConfig` | `json` | YES | - | - | - |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `uniq_dashboard_type`(dashboardType)


### `DashboardQuickAction` (InnoDB · ~15 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `dashboardType` | `enum('CUSTOMER','STUDENT','ADMIN')` | NO | MUL | - | - |
| `label` | `varchar(128)` | NO | - | - | - |
| `destination` | `varchar(255)` | NO | - | - | - |
| `icon` | `varchar(64)` | YES | - | - | `ArrowRight` |
| `badgeText` | `varchar(64)` | YES | - | - | - |
| `displayOrder` | `int` | NO | - | - | `0` |
| `isEnabled` | `tinyint(1)` | NO | MUL | - | `1` |
| `targetRole` | `enum('ALL','CUSTOMER','STUDENT','ADMIN','SUPER_ADMIN')` | NO | - | - | `ALL` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_dqa_enabled`(isEnabled), `idx_dqa_order`(dashboardType,displayOrder), UNIQUE `PRIMARY`(id)


### `DashboardWidget` (InnoDB · ~17 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `dashboardType` | `enum('CUSTOMER','STUDENT','ADMIN')` | NO | MUL | - | - |
| `widgetKey` | `varchar(64)` | NO | - | - | - |
| `title` | `varchar(255)` | NO | - | - | - |
| `description` | `varchar(255)` | YES | - | - | - |
| `icon` | `varchar(64)` | YES | - | - | `LayoutDashboard` |
| `displayOrder` | `int` | NO | - | - | `0` |
| `isEnabled` | `tinyint(1)` | NO | MUL | - | `1` |
| `targetRole` | `enum('ALL','CUSTOMER','STUDENT','ADMIN','SUPER_ADMIN')` | NO | - | - | `ALL` |
| `configJson` | `json` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_dw_enabled`(isEnabled), `idx_dw_order`(dashboardType,displayOrder), UNIQUE `PRIMARY`(id), UNIQUE `uniq_type_widget_key`(dashboardType,widgetKey)


### `EmailTemplate` (InnoDB · ~12 rows · 416 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `code` | `varchar(64)` | NO | UNI | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `subject` | `varchar(255)` | NO | - | - | - |
| `bodyHtml` | `mediumtext` | NO | - | - | - |
| `bodyText` | `text` | YES | - | - | - |
| `availableVariables` | `json` | YES | - | - | - |
| `isActive` | `tinyint(1)` | NO | - | - | `1` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `code`(code), UNIQUE `PRIMARY`(id)


### `EmailVerification` (InnoDB · ~100 rows · 48 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `tokenHash` | `varchar(191)` | NO | UNI | - | - |
| `expiresAt` | `datetime(3)` | NO | - | - | - |
| `verifiedAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `EmailVerification_tokenHash_key`(tokenHash), `EmailVerification_userId_idx`(userId), UNIQUE `PRIMARY`(id)


### `Enrollment` (InnoDB · ~0 rows · 16 KB data / 112 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `courseId` | `varchar(191)` | NO | MUL | - | - |
| `cohortId` | `varchar(191)` | YES | MUL | - | - |
| `studentId` | `varchar(191)` | YES | MUL | - | - |
| `enrolledAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `progressPercent` | `int` | NO | - | - | `0` |
| `isCompleted` | `tinyint(1)` | NO | - | - | `0` |
| `completedAt` | `datetime(3)` | YES | - | - | - |
| `studentIdNumber` | `varchar(191)` | NO | UNI | - | - |
| `internalQrCode` | `varchar(191)` | NO | - | - | - |


**Indexes:** `Enrollment_cohortId_fkey`(cohortId), `Enrollment_courseId_idx`(courseId), `Enrollment_enrolledAt_idx`(enrolledAt), `Enrollment_studentId_fkey`(studentId), UNIQUE `Enrollment_studentIdNumber_key`(studentIdNumber), `Enrollment_userId_idx`(userId), UNIQUE `PRIMARY`(id)


### `FAQ` (InnoDB · ~6 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `category` | `varchar(191)` | NO | MUL | - | - |
| `question` | `varchar(191)` | NO | - | - | - |
| `answer` | `text` | NO | - | - | - |
| `order` | `int` | NO | MUL | - | `0` |
| `status` | `enum('DRAFT','PUBLISHED','ARCHIVED')` | NO | MUL | - | `DRAFT` |
| `publishedAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `isPublished` | `tinyint(1)` | NO | - | - | `1` |
| `displayOrder` | `int` | NO | - | - | `0` |


**Indexes:** `FAQ_category_idx`(category), `FAQ_order_idx`(order), `FAQ_status_idx`(status), UNIQUE `PRIMARY`(id)


### `FailedLoginAttempt` (InnoDB · ~6 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `identifier` | `varchar(191)` | NO | MUL | - | - |
| `ipAddress` | `varchar(45)` | NO | MUL | - | - |
| `attemptedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_failed_login_ident`(identifier,attemptedAt), `idx_failed_login_ip`(ipAddress,attemptedAt), UNIQUE `PRIMARY`(id)


### `HomepageFeature` (InnoDB · ~4 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `title` | `varchar(150)` | NO | - | - | - |
| `description` | `text` | NO | - | - | - |
| `icon` | `varchar(50)` | NO | - | - | `ShieldCheck` |
| `displayOrder` | `int` | NO | MUL | - | `0` |
| `isActive` | `tinyint(1)` | NO | MUL | - | `1` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_feat_active`(isActive), `idx_feat_order`(displayOrder), UNIQUE `PRIMARY`(id)


### `HomepageTestimonial` (InnoDB · ~3 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `clientName` | `varchar(100)` | NO | - | - | - |
| `clientRole` | `varchar(100)` | NO | - | - | `Verified Customer` |
| `content` | `text` | NO | - | - | - |
| `rating` | `int` | NO | - | - | `5` |
| `avatarUrl` | `varchar(500)` | YES | - | - | - |
| `displayOrder` | `int` | NO | MUL | - | `0` |
| `isActive` | `tinyint(1)` | NO | MUL | - | `1` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_test_active`(isActive), `idx_test_order`(displayOrder), UNIQUE `PRIMARY`(id)


### `IntegrationProvider` (InnoDB · ~8 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `code` | `varchar(64)` | NO | UNI | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `category` | `varchar(64)` | NO | MUL | - | `TELECOM_VTU` |
| `baseUrl` | `varchar(255)` | NO | - | - | - |
| `status` | `varchar(32)` | NO | MUL | - | `SANDBOX` |
| `isPrimary` | `tinyint(1)` | NO | - | - | `0` |
| `priority` | `int` | NO | - | - | `10` |
| `balanceKobo` | `bigint` | NO | - | - | `0` |
| `currency` | `varchar(16)` | NO | - | - | `NGN` |
| `publicKey` | `varchar(255)` | YES | - | - | - |
| `apiKeyEncrypted` | `text` | YES | - | - | - |
| `apiSecretEncrypted` | `text` | YES | - | - | - |
| `webhookSecretEncrypted` | `text` | YES | - | - | - |
| `settingsJson` | `json` | YES | - | - | - |
| `lastHealthCheckAt` | `datetime(3)` | YES | - | - | - |
| `lastHealthStatus` | `varchar(64)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |
| `lastHealthResponse` | `text` | YES | - | - | - |


**Indexes:** `IntegrationProvider_category_idx`(category), UNIQUE `IntegrationProvider_code_key`(code), `IntegrationProvider_status_idx`(status), UNIQUE `PRIMARY`(id)


### `LedgerEntry` (InnoDB · ~96 rows · 48 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `walletId` | `varchar(191)` | NO | MUL | - | - |
| `amountKobo` | `bigint` | NO | - | - | - |
| `balanceBeforeKobo` | `bigint` | NO | - | - | - |
| `balanceAfterKobo` | `bigint` | NO | - | - | - |
| `entryType` | `enum('CREDIT','DEBIT')` | NO | - | - | - |
| `category` | `enum('FUNDING','DEBIT','CREDIT','TRANSFER','PAYMENT','REFUND','ADJUSTMENT')` | NO | - | - | - |
| `reference` | `varchar(191)` | NO | UNI | - | - |
| `idempotencyKey` | `varchar(191)` | YES | UNI | - | - |
| `narration` | `varchar(191)` | NO | - | - | - |
| `authorizedBy` | `varchar(191)` | YES | - | - | - |
| `status` | `varchar(191)` | NO | - | - | `posted` |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `LedgerEntry_createdAt_idx`(createdAt), UNIQUE `LedgerEntry_idempotencyKey_key`(idempotencyKey), UNIQUE `LedgerEntry_reference_key`(reference), `LedgerEntry_walletId_idx`(walletId), UNIQUE `PRIMARY`(id)


### `LegalDocument` (InnoDB · ~4 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `slug` | `varchar(191)` | NO | UNI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `content` | `mediumtext` | NO | - | - | - |
| `version` | `varchar(191)` | NO | - | - | `1.0` |
| `status` | `enum('DRAFT','PUBLISHED','ARCHIVED')` | NO | MUL | - | `DRAFT` |
| `effectiveDate` | `datetime(3)` | YES | - | - | - |
| `publishedAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** UNIQUE `LegalDocument_slug_key`(slug), `LegalDocument_status_idx`(status), UNIQUE `PRIMARY`(id)


### `LegalDocumentHistory` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `documentId` | `varchar(191)` | NO | MUL | - | - |
| `version` | `varchar(191)` | NO | MUL | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `content` | `mediumtext` | NO | - | - | - |
| `changeSummary` | `text` | YES | - | - | - |
| `authorId` | `varchar(191)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `LegalDocumentHistory_documentId_idx`(documentId), `LegalDocumentHistory_version_idx`(version), UNIQUE `PRIMARY`(id)


### `MediaAsset` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `fileName` | `varchar(255)` | NO | - | - | - |
| `originalName` | `varchar(255)` | NO | - | - | - |
| `fileType` | `varchar(50)` | NO | - | - | - |
| `mimeType` | `varchar(100)` | NO | - | - | - |
| `fileSizeBytes` | `bigint` | NO | - | - | - |
| `url` | `varchar(500)` | NO | - | - | - |
| `category` | `varchar(50)` | NO | MUL | - | `GENERAL` |
| `uploadedBy` | `varchar(64)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_media_category`(category), `idx_media_created`(createdAt), UNIQUE `PRIMARY`(id)


### `PlatformSettings` (InnoDB · ~1 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | `singleton` |
| `defaultCurrency` | `varchar(191)` | NO | - | - | `NGN` |
| `allowedCurrencies` | `json` | YES | - | - | - |
| `maintenanceMode` | `tinyint(1)` | NO | - | - | `0` |
| `enableCustomerRegistration` | `tinyint(1)` | NO | - | - | `1` |
| `enableWalletTransactions` | `tinyint(1)` | NO | - | - | `1` |
| `enableAcademyAdmissions` | `tinyint(1)` | NO | - | - | `1` |
| `enableNINRequests` | `tinyint(1)` | NO | - | - | `1` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `activityRetentionDays` | `int` | NO | - | - | `90` |
| `sessionRetentionDays` | `int` | NO | - | - | `30` |
| `autoPurgeEnabled` | `tinyint(1)` | NO | - | - | `1` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `PromotionalBanner` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `title` | `varchar(150)` | NO | - | - | - |
| `subtitle` | `varchar(255)` | YES | - | - | - |
| `imageUrl` | `varchar(500)` | YES | - | - | - |
| `ctaText` | `varchar(100)` | YES | - | - | - |
| `ctaLink` | `varchar(255)` | YES | - | - | - |
| `displayOrder` | `int` | NO | MUL | - | `0` |
| `isActive` | `tinyint(1)` | NO | MUL | - | `1` |
| `startDate` | `datetime` | YES | - | - | - |
| `endDate` | `datetime` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_banner_active`(isActive), `idx_banner_order`(displayOrder), UNIQUE `PRIMARY`(id)


### `Refund` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `orderId` | `varchar(191)` | NO | MUL | - | - |
| `amountKobo` | `bigint` | NO | - | - | - |
| `reason` | `varchar(191)` | NO | - | - | - |
| `status` | `varchar(191)` | NO | - | - | - |
| `authorizedBy` | `varchar(191)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `processedAt` | `datetime(3)` | YES | - | - | - |


**Indexes:** UNIQUE `PRIMARY`(id), `Refund_orderId_idx`(orderId)


### `SeoMetadata` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `path` | `varchar(191)` | NO | UNI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `description` | `varchar(191)` | NO | - | - | - |
| `keywords` | `varchar(191)` | YES | - | - | - |
| `ogTitle` | `varchar(191)` | YES | - | - | - |
| `ogDescription` | `varchar(191)` | YES | - | - | - |
| `ogImage` | `varchar(191)` | YES | - | - | - |
| `canonicalUrl` | `varchar(191)` | YES | - | - | - |
| `robots` | `varchar(191)` | NO | - | - | `index, follow` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `SeoMetadata_path_key`(path)


### `Service` (InnoDB · ~61 rows · 48 KB data / 112 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `code` | `varchar(191)` | NO | UNI | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `slug` | `varchar(191)` | NO | UNI | - | - |
| `categoryId` | `varchar(191)` | NO | MUL | - | - |
| `shortDescription` | `varchar(500)` | NO | - | - | - |
| `fullDescription` | `text` | NO | - | - | - |
| `icon` | `varchar(191)` | NO | - | - | - |
| `basePriceKobo` | `bigint` | NO | - | - | - |
| `bulkPriceKobo` | `bigint` | YES | - | - | - |
| `buyingPriceKobo` | `bigint` | YES | - | - | - |
| `pricingType` | `enum('FIXED','VARIABLE','BULK','UNIT_RATE','TIERED')` | NO | - | - | `FIXED` |
| `unit` | `varchar(191)` | YES | - | - | - |
| `currency` | `varchar(191)` | NO | - | - | `NGN` |
| `status` | `enum('ACTIVE','COMING_SOON','MAINTENANCE','INACTIVE','DISABLED')` | NO | MUL | - | `ACTIVE` |
| `isFeatured` | `tinyint(1)` | NO | - | - | `0` |
| `deliveryTimeEstimate` | `varchar(191)` | NO | - | - | - |
| `features` | `json` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `fulfillmentMode` | `enum('AUTOMATED','ASSISTED','MANUAL','DISABLED')` | NO | MUL | - | `MANUAL` |
| `isAvailable` | `tinyint(1)` | NO | MUL | - | `1` |
| `providerId` | `varchar(191)` | YES | MUL | - | - |
| `providerProductCode` | `varchar(191)` | YES | - | - | - |
| `providerProductId` | `varchar(191)` | YES | - | - | - |
| `customerInstructions` | `text` | YES | - | - | - |
| `adminInstructions` | `text` | YES | - | - | - |
| `imageUrl` | `varchar(500)` | YES | - | - | - |


**Indexes:** `idx_service_availability`(isAvailable), `idx_service_fulfillment`(fulfillmentMode), `idx_service_provider_id`(providerId), UNIQUE `PRIMARY`(id), `Service_categoryId_idx`(categoryId), UNIQUE `Service_code_key`(code), UNIQUE `Service_slug_key`(slug), `Service_status_idx`(status)


### `ServiceAssignment` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `orderId` | `varchar(191)` | NO | MUL | - | - |
| `staffUserId` | `varchar(191)` | NO | MUL | - | - |
| `assignedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `completedAt` | `datetime(3)` | YES | - | - | - |


**Indexes:** UNIQUE `PRIMARY`(id), `ServiceAssignment_orderId_idx`(orderId), `ServiceAssignment_staffUserId_idx`(staffUserId)


### `ServiceCategory` (InnoDB · ~5 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `code` | `varchar(191)` | NO | UNI | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `slug` | `varchar(191)` | NO | UNI | - | - |
| `description` | `text` | NO | - | - | - |
| `icon` | `varchar(191)` | NO | - | - | - |
| `displayOrder` | `int` | NO | - | - | `0` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `ServiceCategory_code_key`(code), UNIQUE `ServiceCategory_slug_key`(slug)


### `ServicePricingTier` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `serviceId` | `varchar(191)` | NO | MUL | - | - |
| `minQuantity` | `int` | NO | - | - | - |
| `maxQuantity` | `int` | YES | - | - | - |
| `unitPriceKobo` | `bigint` | NO | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id), `ServicePricingTier_serviceId_idx`(serviceId)


### `ServiceRequirement` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `serviceId` | `varchar(191)` | NO | MUL | - | - |
| `label` | `varchar(191)` | NO | - | - | - |
| `fieldType` | `varchar(191)` | NO | - | - | - |
| `placeholder` | `varchar(191)` | YES | - | - | - |
| `required` | `tinyint(1)` | NO | - | - | `1` |
| `optionsJson` | `json` | YES | - | - | - |
| `helpText` | `varchar(191)` | YES | - | - | - |
| `displayOrder` | `int` | NO | - | - | `0` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id), `ServiceRequirement_serviceId_idx`(serviceId)


### `ServiceTariff` (InnoDB · ~61 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `serviceId` | `varchar(191)` | NO | UNI | - | - |
| `providerProductId` | `varchar(191)` | YES | MUL | - | - |
| `fulfillmentMode` | `varchar(32)` | NO | MUL | - | `MANUAL` |
| `priority` | `int` | NO | - | - | `1` |
| `customerPriceKobo` | `bigint` | NO | - | - | - |
| `agentPriceKobo` | `bigint` | YES | - | - | - |
| `corporatePriceKobo` | `bigint` | YES | - | - | - |
| `minimumPriceKobo` | `bigint` | YES | - | - | - |
| `providerCostKobo` | `bigint` | NO | - | - | `0` |
| `profitMarginKobo` | `bigint` | NO | - | - | `0` |
| `isActive` | `tinyint(1)` | NO | - | - | `1` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id), `ServiceTariff_fulfillmentMode_idx`(fulfillmentMode), `ServiceTariff_providerProductId_idx`(providerProductId), UNIQUE `ServiceTariff_serviceId_key`(serviceId), `ServiceTariff_serviceId_priority_idx`(serviceId,priority,isActive)


### `Student` (InnoDB · ~0 rows · 16 KB data / 80 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | UNI | - | - |
| `studentIdNumber` | `varchar(191)` | NO | UNI | - | - |
| `registrationNumber` | `varchar(191)` | YES | UNI | - | - |
| `status` | `varchar(191)` | NO | - | - | `active` |
| `registeredAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `Student_registrationNumber_key`(registrationNumber), UNIQUE `Student_studentIdNumber_key`(studentIdNumber), UNIQUE `Student_userId_key`(userId)


### `StudentCard` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `studentId` | `varchar(191)` | NO | MUL | - | - |
| `cardNumber` | `varchar(191)` | NO | - | - | - |
| `status` | `varchar(191)` | NO | - | - | `ACTIVE` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** UNIQUE `PRIMARY`(id), `StudentCard_studentId_fkey`(studentId)


### `WebsiteNavigation` (InnoDB · ~22 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `menuType` | `enum('HEADER','FOOTER_SERVICES','FOOTER_COMPANY','FOOTER_LEGAL')` | NO | MUL | - | `HEADER` |
| `label` | `varchar(100)` | NO | - | - | - |
| `href` | `varchar(255)` | NO | - | - | - |
| `icon` | `varchar(50)` | YES | - | - | - |
| `badge` | `varchar(50)` | YES | - | - | - |
| `displayOrder` | `int` | NO | - | - | `0` |
| `isVisible` | `tinyint(1)` | NO | MUL | - | `1` |
| `isExternal` | `tinyint(1)` | NO | - | - | `0` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_nav_type_order`(menuType,displayOrder), `idx_nav_visible`(isVisible), UNIQUE `PRIMARY`(id)


### `activity_footprints` (InnoDB · ~362 rows · 176 KB data / 240 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(50)` | NO | PRI | - | - |
| `user_id` | `varchar(50)` | YES | MUL | - | - |
| `user_email` | `varchar(191)` | YES | - | - | - |
| `user_name` | `varchar(191)` | YES | - | - | - |
| `category` | `enum('auth','wallet','service','admin','security','visitor')` | NO | MUL | - | - |
| `action` | `varchar(100)` | NO | - | - | - |
| `service_type` | `varchar(100)` | YES | - | - | - |
| `reference` | `varchar(100)` | YES | MUL | - | - |
| `provider` | `varchar(100)` | YES | - | - | - |
| `status` | `enum('pending','processing','successful','failed')` | NO | MUL | - | `successful` |
| `amount` | `decimal(16,2)` | YES | - | - | - |
| `error_message` | `text` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `ip_address` | `varchar(50)` | YES | - | - | - |
| `user_agent` | `varchar(500)` | YES | - | - | - |
| `device_info` | `varchar(100)` | YES | - | - | - |
| `browser_info` | `varchar(100)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_fp_category`(category), `idx_fp_created`(created_at), `idx_fp_ref`(reference), `idx_fp_status`(status), `idx_fp_user`(user_id), UNIQUE `PRIMARY`(id)


### `broadcasts` (InnoDB · ~0 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `message` | `text` | NO | - | - | - |
| `channel` | `varchar(32)` | NO | - | - | `in_app` |
| `type` | `varchar(32)` | NO | - | - | `info` |
| `target_role` | `varchar(32)` | NO | - | - | `all` |
| `user_id` | `varchar(36)` | YES | - | - | - |
| `recipient_count` | `int` | NO | - | - | `0` |
| `sent_by` | `varchar(36)` | YES | - | - | - |
| `sent_by_name` | `varchar(191)` | YES | - | - | - |
| `status` | `varchar(32)` | NO | - | - | `sent` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `bulk_sms_records` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `sender_id` | `varchar(20)` | NO | - | - | - |
| `recipients_count` | `int` | NO | - | - | - |
| `recipients_sample` | `text` | NO | - | - | - |
| `message` | `text` | NO | - | - | - |
| `pages` | `int` | NO | - | - | `1` |
| `units_charged` | `decimal(10,2)` | NO | - | - | - |
| `amount` | `decimal(15,2)` | NO | - | - | - |
| `status` | `enum('DELIVERED','PENDING','FAILED')` | NO | - | - | `DELIVERED` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `fk_bsms_user`(user_id), UNIQUE `PRIMARY`(id)


### `dashboard_modules` (InnoDB · ~10 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `module_key` | `varchar(50)` | NO | UNI | - | - |
| `name` | `varchar(100)` | NO | - | - | - |
| `description` | `text` | NO | - | - | - |
| `icon` | `varchar(50)` | NO | - | - | - |
| `status` | `enum('active','coming_soon','disabled')` | NO | - | - | `active` |
| `is_visible` | `tinyint(1)` | NO | - | - | `1` |
| `coming_soon_message` | `varchar(255)` | YES | - | - | - |
| `display_order` | `int` | NO | - | - | `1` |


**Indexes:** UNIQUE `module_key`(module_key), UNIQUE `PRIMARY`(id)


### `faqs` (InnoDB · ~0 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `category` | `varchar(50)` | NO | - | - | `general` |
| `question` | `text` | NO | - | - | - |
| `answer` | `text` | NO | - | - | - |
| `display_order` | `int` | NO | - | - | `1` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `financial_alerts` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `dedupe_key` | `varchar(160)` | NO | MUL | - | - |
| `alert_type` | `varchar(64)` | NO | MUL | - | - |
| `severity` | `enum('critical','high','medium','info')` | NO | MUL | - | `medium` |
| `title` | `varchar(200)` | NO | - | - | - |
| `explanation` | `text` | NO | - | - | - |
| `transaction_reference` | `varchar(140)` | YES | MUL | - | - |
| `service_domain` | `varchar(64)` | YES | - | - | - |
| `provider_id` | `varchar(64)` | YES | - | - | - |
| `expected_amount` | `decimal(15,2)` | YES | - | - | - |
| `recorded_amount` | `decimal(15,2)` | YES | - | - | - |
| `difference_amount` | `decimal(15,2)` | YES | - | - | - |
| `status` | `enum('open','acknowledged','investigating','resolved','dismissed')` | NO | - | - | `open` |
| `assigned_to` | `varchar(64)` | YES | - | - | - |
| `assigned_to_name` | `varchar(160)` | YES | - | - | - |
| `acknowledged_by` | `varchar(64)` | YES | - | - | - |
| `acknowledged_at` | `datetime` | YES | - | - | - |
| `investigation_notes` | `text` | YES | - | - | - |
| `resolved_by` | `varchar(64)` | YES | - | - | - |
| `resolved_at` | `datetime` | YES | - | - | - |
| `resolution_note` | `varchar(500)` | YES | - | - | - |
| `first_detected_at` | `datetime` | NO | - | - | - |
| `last_detected_at` | `datetime` | NO | - | - | - |
| `detection_count` | `int unsigned` | NO | - | - | `1` |
| `email_notified_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_fa_dedupe_status`(dedupe_key,status), `idx_fa_ref`(transaction_reference), `idx_fa_severity_status`(severity,status,last_detected_at), `idx_fa_type`(alert_type), UNIQUE `PRIMARY`(id)


### `navigation_menus` (InnoDB · ~7 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `menu_key` | `varchar(50)` | NO | UNI | - | - |
| `label` | `varchar(100)` | NO | - | - | - |
| `page_key` | `varchar(50)` | NO | - | - | - |
| `display_order` | `int` | NO | - | - | `1` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |


**Indexes:** UNIQUE `menu_key`(menu_key), UNIQUE `PRIMARY`(id)


### `school_profiles` (InnoDB · ~1 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | UNI | - | - |
| `school_name` | `varchar(255)` | NO | - | - | - |
| `school_type` | `enum('public_primary','private_primary','tutorial_centre','agent_partner')` | NO | - | - | `private_primary` |
| `registration_number` | `varchar(100)` | YES | - | - | - |
| `principal_name` | `varchar(191)` | YES | - | - | - |
| `contact_person` | `varchar(191)` | NO | - | - | - |
| `phone_number` | `varchar(30)` | NO | - | - | - |
| `email` | `varchar(191)` | NO | - | - | - |
| `country` | `varchar(100)` | NO | - | - | `Nigeria` |
| `state` | `varchar(100)` | NO | MUL | - | - |
| `lga` | `varchar(100)` | NO | - | - | - |
| `address` | `text` | NO | - | - | - |
| `verification_status` | `enum('unverified','verified','suspended')` | NO | MUL | - | `unverified` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_sp_state_lga`(state,lga), `idx_sp_verif`(verification_status), UNIQUE `PRIMARY`(id), UNIQUE `user_id`(user_id)


### `uploaded_documents` (InnoDB · ~83 rows · 64 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `document_type` | `varchar(64)` | NO | - | - | `kyc_document` |
| `original_name` | `varchar(255)` | NO | - | - | - |
| `stored_name` | `varchar(255)` | NO | - | - | - |
| `mime_type` | `varchar(100)` | NO | - | - | - |
| `file_size` | `int` | NO | - | - | `0` |
| `file_path` | `varchar(500)` | NO | - | - | - |
| `file_url` | `varchar(500)` | NO | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `application_domain` | `varchar(40)` | YES | MUL | - | - |
| `application_id` | `varchar(36)` | YES | - | - | - |
| `sha256_hash` | `varchar(64)` | YES | MUL | - | - |
| `storage_root_key` | `varchar(40)` | NO | - | - | `legacy_abs` |
| `relative_path` | `varchar(500)` | YES | - | - | - |
| `linked_at` | `datetime` | YES | - | - | - |


**Indexes:** `idx_ud_app`(application_domain,application_id), `idx_ud_sha256`(sha256_hash), `idx_ud_user`(user_id), UNIQUE `PRIMARY`(id)


### `webhook_deliveries` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_id` | `varchar(64)` | NO | MUL | - | - |
| `delivery_key` | `varchar(160)` | NO | - | - | - |
| `reference` | `varchar(120)` | YES | MUL | - | - |
| `order_id` | `varchar(64)` | YES | - | - | - |
| `event_type` | `varchar(80)` | YES | - | - | - |
| `status_received` | `varchar(64)` | YES | - | - | - |
| `payload_hash` | `char(64)` | NO | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_wd_created`(created_at), `idx_wd_hash`(provider_id,payload_hash), `idx_wd_ref`(reference), UNIQUE `PRIMARY`(id), UNIQUE `uniq_wd_prov_key`(provider_id,delivery_key)



---

## Domain: Printing & Orders (12 objects)


### `Order` (InnoDB · ~80 rows · 16 KB data / 80 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `orderNumber` | `varchar(191)` | NO | UNI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `totalAmountKobo` | `bigint` | NO | - | - | - |
| `currency` | `varchar(191)` | NO | - | - | `NGN` |
| `status` | `enum('DRAFT','PENDING_PAYMENT','PAID','UNDER_REVIEW','ACCEPTED','IN_PROGRESS','AWAITING_CUSTOMER','COMPLETED','CANCELLED','REFUNDED','REJECTED')` | NO | MUL | - | `PENDING_PAYMENT` |
| `paymentStatus` | `enum('UNPAID','PAID','REFUNDED','PARTIALLY_REFUNDED')` | NO | - | - | `UNPAID` |
| `paymentMethod` | `varchar(191)` | YES | - | - | - |
| `customerNotes` | `varchar(191)` | YES | - | - | - |
| `adminNotes` | `varchar(191)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `completedAt` | `datetime(3)` | YES | - | - | - |
| `customerId` | `varchar(191)` | YES | - | - | - |
| `deliveryNotes` | `varchar(500)` | YES | - | - | - |


**Indexes:** `Order_createdAt_idx`(createdAt), UNIQUE `Order_orderNumber_key`(orderNumber), `Order_status_createdAt_idx`(status,createdAt), `Order_status_idx`(status), `Order_userId_idx`(userId), UNIQUE `PRIMARY`(id)


### `OrderItem` (InnoDB · ~58 rows · 48 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `orderId` | `varchar(191)` | NO | MUL | - | - |
| `serviceId` | `varchar(191)` | NO | MUL | - | - |
| `quantity` | `int` | NO | - | - | `1` |
| `unitPriceKobo` | `bigint` | NO | - | - | - |
| `totalAmountKobo` | `bigint` | NO | - | - | - |
| `submittedDataJson` | `json` | NO | - | - | - |
| `fulfillmentDataJson` | `json` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `submittedRequirements` | `json` | YES | - | - | - |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `OrderItem_createdAt_idx`(createdAt), `OrderItem_orderId_idx`(orderId), `OrderItem_serviceId_idx`(serviceId), UNIQUE `PRIMARY`(id)


### `OrderStatusHistory` (InnoDB · ~12 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `orderId` | `varchar(191)` | NO | MUL | - | - |
| `fromStatus` | `enum('DRAFT','PENDING_PAYMENT','PAID','UNDER_REVIEW','ACCEPTED','IN_PROGRESS','AWAITING_CUSTOMER','COMPLETED','CANCELLED','REFUNDED','REJECTED')` | NO | - | - | - |
| `toStatus` | `enum('DRAFT','PENDING_PAYMENT','PAID','UNDER_REVIEW','ACCEPTED','IN_PROGRESS','AWAITING_CUSTOMER','COMPLETED','CANCELLED','REFUNDED','REJECTED')` | NO | - | - | - |
| `changedBy` | `varchar(191)` | YES | - | - | - |
| `notes` | `varchar(191)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `OrderStatusHistory_orderId_idx`(orderId), UNIQUE `PRIMARY`(id)


### `Product` (InnoDB · ~8 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `name` | `varchar(255)` | NO | - | - | - |
| `slug` | `varchar(255)` | NO | UNI | - | - |
| `description` | `text` | YES | - | - | - |
| `priceKobo` | `int` | NO | - | - | - |
| `compareAtPriceKobo` | `int` | YES | - | - | - |
| `imageUrl` | `text` | YES | - | - | - |
| `category` | `varchar(100)` | YES | - | - | `Accessories` |
| `stock` | `int` | YES | - | - | `10` |
| `status` | `varchar(30)` | NO | - | - | `ACTIVE` |
| `createdAt` | `datetime` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updatedAt` | `datetime` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `slug`(slug)


### `ProductOrder` (InnoDB · ~1 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `orderNumber` | `varchar(64)` | NO | UNI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `totalAmountKobo` | `int` | NO | - | - | - |
| `paymentMethod` | `varchar(50)` | NO | - | - | - |
| `paymentStatus` | `varchar(50)` | YES | - | - | `PAID` |
| `fulfillmentStatus` | `varchar(50)` | YES | - | - | `PENDING` |
| `shippingAddress` | `text` | YES | - | - | - |
| `customerPhone` | `varchar(50)` | YES | - | - | - |
| `customerEmail` | `varchar(255)` | YES | - | - | - |
| `customerName` | `varchar(255)` | YES | - | - | - |
| `itemsJson` | `longtext` | NO | - | - | - |
| `createdAt` | `datetime` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updatedAt` | `datetime` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `orderNumber`(orderNumber), UNIQUE `PRIMARY`(id), `userId`(userId)


### `printing_delivery_zones` (InnoDB · ~6 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `zone_key` | `varchar(64)` | NO | UNI | - | - |
| `destination_group` | `varchar(120)` | NO | - | - | - |
| `lga_lcda` | `varchar(150)` | NO | - | - | - |
| `towns_covered` | `text` | YES | - | - | - |
| `pricing_mode` | `enum('fixed','manual_quote','free')` | NO | - | - | `fixed` |
| `fixed_fee` | `decimal(15,2)` | NO | - | - | `0.00` |
| `free_delivery_enabled` | `tinyint(1)` | NO | - | - | `0` |
| `free_delivery_min_order` | `decimal(15,2)` | NO | - | - | `0.00` |
| `estimated_eta` | `varchar(100)` | YES | - | - | `Same Day / Next Business Day` |
| `is_active` | `tinyint(1)` | NO | MUL | - | `1` |
| `display_order` | `int` | NO | - | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_pdz_active`(is_active,display_order), UNIQUE `PRIMARY`(id), UNIQUE `zone_key`(zone_key)


### `printing_order_messages` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `order_id` | `varchar(36)` | NO | MUL | - | - |
| `sender_id` | `varchar(36)` | NO | - | - | - |
| `sender_name` | `varchar(191)` | NO | - | - | - |
| `sender_role` | `varchar(50)` | NO | - | - | `customer` |
| `message` | `text` | NO | - | - | - |
| `attachment_url` | `varchar(500)` | YES | - | - | - |
| `is_internal` | `tinyint(1)` | NO | - | - | `0` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_pom_order`(order_id,created_at), UNIQUE `PRIMARY`(id)


### `printing_order_status_history` (InnoDB · ~3 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `order_id` | `varchar(36)` | NO | MUL | - | - |
| `from_status` | `varchar(64)` | YES | - | - | - |
| `to_status` | `varchar(64)` | NO | - | - | - |
| `actor_id` | `varchar(36)` | YES | - | - | - |
| `actor_name` | `varchar(191)` | NO | - | - | - |
| `actor_role` | `varchar(50)` | NO | - | - | `system` |
| `note` | `text` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_posh_order`(order_id,created_at), UNIQUE `PRIMARY`(id)


### `printing_orders` (InnoDB · ~1 rows · 16 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `order_reference` | `varchar(64)` | NO | UNI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `customer_name` | `varchar(191)` | NO | - | - | - |
| `customer_email` | `varchar(191)` | NO | - | - | - |
| `customer_phone` | `varchar(40)` | NO | - | - | - |
| `category_key` | `varchar(64)` | NO | MUL | - | - |
| `category_name` | `varchar(150)` | NO | - | - | - |
| `service_title` | `varchar(191)` | NO | - | - | - |
| `status` | `enum('Pending Review','Under Review','Awaiting Quotation','Quotation Sent','Awaiting Payment','Payment Confirmed','Processing','On Hold','Ready for Collection','Ready for Dispatch','Out for Delivery','Completed','Rejected','Cancelled','Refunded')` | NO | MUL | - | `Pending Review` |
| `specs` | `json` | YES | - | - | - |
| `uploaded_files` | `json` | YES | - | - | - |
| `quantity` | `int` | NO | - | - | `1` |
| `color_mode` | `enum('bw','color','mixed','full_color')` | NO | - | - | `bw` |
| `paper_size` | `varchar(80)` | YES | - | - | - |
| `width_ft` | `decimal(10,2)` | YES | - | - | - |
| `height_ft` | `decimal(10,2)` | YES | - | - | - |
| `sq_ft` | `decimal(12,2)` | YES | - | - | - |
| `finishing_requirements` | `json` | YES | - | - | - |
| `is_urgent` | `tinyint(1)` | NO | - | - | `0` |
| `special_instructions` | `text` | YES | - | - | - |
| `estimated_printing_charge` | `decimal(15,2)` | NO | - | - | `0.00` |
| `printing_charge` | `decimal(15,2)` | NO | - | - | `0.00` |
| `finishing_charge` | `decimal(15,2)` | NO | - | - | `0.00` |
| `urgent_charge` | `decimal(15,2)` | NO | - | - | `0.00` |
| `discount_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `delivery_charge` | `decimal(15,2)` | NO | - | - | `0.00` |
| `total_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `deposit_enabled` | `tinyint(1)` | NO | - | - | `0` |
| `deposit_percent` | `decimal(6,2)` | NO | - | - | `50.00` |
| `deposit_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `required_initial_payment` | `decimal(15,2)` | NO | - | - | `0.00` |
| `amount_paid` | `decimal(15,2)` | NO | - | - | `0.00` |
| `balance_due` | `decimal(15,2)` | NO | - | - | `0.00` |
| `payment_status` | `enum('unpaid','deposit_paid','partially_paid','paid','refunded')` | NO | MUL | - | `unpaid` |
| `delivery_payment_status` | `enum('not_applicable','pending','paid','free_authorized')` | NO | - | - | `not_applicable` |
| `quote_notes` | `text` | YES | - | - | - |
| `quote_sent_at` | `datetime` | YES | - | - | - |
| `quote_responded_at` | `datetime` | YES | - | - | - |
| `quote_decision` | `enum('pending','approved','declined')` | NO | - | - | `pending` |
| `quote_decline_reason` | `text` | YES | - | - | - |
| `collection_method` | `enum('office_collection','paid_delivery')` | NO | - | - | `office_collection` |
| `delivery_zone_id` | `varchar(36)` | YES | - | - | - |
| `delivery_recipient_name` | `varchar(191)` | YES | - | - | - |
| `delivery_recipient_phone` | `varchar(40)` | YES | - | - | - |
| `delivery_destination` | `varchar(120)` | YES | - | - | - |
| `delivery_lga_lcda` | `varchar(150)` | YES | - | - | - |
| `delivery_town` | `varchar(150)` | YES | - | - | - |
| `delivery_address` | `text` | YES | - | - | - |
| `delivery_landmark` | `varchar(255)` | YES | - | - | - |
| `free_delivery_authorized` | `tinyint(1)` | NO | - | - | `0` |
| `dispatch_confirmed` | `tinyint(1)` | NO | - | - | `0` |
| `dispatch_confirmed_by` | `varchar(36)` | YES | - | - | - |
| `dispatch_confirmed_by_name` | `varchar(191)` | YES | - | - | - |
| `dispatch_confirmed_at` | `datetime` | YES | - | - | - |
| `tracking_note` | `text` | YES | - | - | - |
| `assigned_staff_id` | `varchar(36)` | YES | MUL | - | - |
| `assigned_staff_name` | `varchar(191)` | YES | - | - | - |
| `internal_production_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `internal_notes` | `text` | YES | - | - | - |
| `due_date` | `date` | YES | - | - | - |
| `completed_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `idempotency_key` | `varchar(120)` | YES | - | - | - |
| `refund_reference` | `varchar(120)` | YES | UNI | - | - |


**Indexes:** `idx_po_cat`(category_key), `idx_po_pay`(payment_status), `idx_po_staff`(assigned_staff_id), `idx_po_status`(status,created_at), `idx_po_user`(user_id,created_at), UNIQUE `order_reference`(order_reference), UNIQUE `PRIMARY`(id), UNIQUE `uniq_po_refund_ref`(refund_reference), UNIQUE `uniq_po_user_idemp`(user_id,idempotency_key)


### `printing_payments` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `order_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `reference` | `varchar(100)` | NO | UNI | - | - |
| `payment_scope` | `enum('full','deposit','balance','delivery')` | NO | - | - | `full` |
| `gateway` | `enum('wallet','paystack','flutterwave','manual_transfer','cash','pos')` | NO | - | - | `wallet` |
| `amount` | `decimal(15,2)` | NO | - | - | - |
| `status` | `enum('pending','confirmed','rejected','refunded')` | NO | - | - | `pending` |
| `proof_url` | `varchar(500)` | YES | - | - | - |
| `payer_name` | `varchar(191)` | YES | - | - | - |
| `bank_reference` | `varchar(120)` | YES | - | - | - |
| `remarks` | `text` | YES | - | - | - |
| `confirmed_by` | `varchar(36)` | YES | - | - | - |
| `confirmed_by_name` | `varchar(191)` | YES | - | - | - |
| `confirmed_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_pp_order`(order_id,status), `idx_pp_user`(user_id,created_at), UNIQUE `PRIMARY`(id), UNIQUE `reference`(reference)


### `printing_service_categories` (InnoDB · ~6 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `category_key` | `varchar(64)` | NO | UNI | - | - |
| `name` | `varchar(150)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `icon` | `varchar(50)` | NO | - | - | `Printer` |
| `pricing_mode` | `enum('per_page','photocopy','banner_area','per_card','photo_unit','custom_quote')` | NO | - | - | `per_page` |
| `measurement_method` | `enum('per_page','per_copy','per_sq_ft','per_linear_ft','per_card','per_photo','manual')` | NO | - | - | `per_page` |
| `unit_label` | `varchar(50)` | NO | - | - | `page` |
| `base_rate` | `decimal(15,2)` | NO | - | - | `0.00` |
| `bw_rate` | `decimal(15,2)` | NO | - | - | `0.00` |
| `color_rate` | `decimal(15,2)` | NO | - | - | `0.00` |
| `min_quantity` | `int` | NO | - | - | `1` |
| `urgent_fee_type` | `enum('flat','percent')` | NO | - | - | `percent` |
| `urgent_fee_value` | `decimal(15,2)` | NO | - | - | `25.00` |
| `paper_sizes` | `json` | YES | - | - | - |
| `size_rates` | `json` | YES | - | - | - |
| `finishing_options` | `json` | YES | - | - | - |
| `bulk_discounts` | `json` | YES | - | - | - |
| `field_schema` | `json` | YES | - | - | - |
| `requires_manual_quote` | `tinyint(1)` | NO | - | - | `1` |
| `internal_cost_estimate` | `decimal(15,2)` | NO | - | - | `0.00` |
| `is_active` | `tinyint(1)` | NO | MUL | - | `1` |
| `display_order` | `int` | NO | - | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `category_key`(category_key), `idx_psc_active`(is_active,display_order), UNIQUE `PRIMARY`(id)


### `store_items` (InnoDB · ~4 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `category` | `varchar(100)` | NO | - | - | - |
| `price` | `decimal(15,2)` | NO | - | - | - |
| `stock` | `int` | NO | - | - | `0` |
| `description` | `text` | YES | - | - | - |
| `image_url` | `varchar(500)` | YES | - | - | - |
| `status` | `enum('active','draft','out_of_stock')` | NO | - | - | `active` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)



---

## Domain: Providers, Catalogue & Routing (21 objects)


### `ProviderPriceHistory` (InnoDB · ~0 rows · 16 KB data / 80 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `providerId` | `varchar(36)` | NO | MUL | - | - |
| `providerProductId` | `varchar(36)` | NO | MUL | - | - |
| `serviceCode` | `varchar(64)` | NO | MUL | - | - |
| `network` | `varchar(32)` | YES | - | - | - |
| `oldProviderCostKobo` | `bigint` | NO | - | - | - |
| `newProviderCostKobo` | `bigint` | NO | - | - | - |
| `oldCustomerPriceKobo` | `bigint` | YES | - | - | - |
| `newCustomerPriceKobo` | `bigint` | YES | - | - | - |
| `changeType` | `varchar(32)` | NO | - | - | `PROVIDER_COST_CHANGED` |
| `changedBy` | `varchar(64)` | YES | - | - | `PROVIDER_SYNC` |
| `status` | `varchar(32)` | NO | MUL | - | `REVIEW_REQUIRED` |
| `notes` | `varchar(255)` | YES | - | - | - |
| `createdAt` | `datetime` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_pph_createdAt`(createdAt), `idx_pph_providerId`(providerId), `idx_pph_providerProductId`(providerProductId), `idx_pph_serviceCode`(serviceCode), `idx_pph_status`(status), UNIQUE `PRIMARY`(id)


### `ProviderProduct` (InnoDB · ~198 rows · 80 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `providerId` | `varchar(191)` | NO | MUL | - | - |
| `serviceCode` | `varchar(64)` | NO | MUL | - | - |
| `providerProductCode` | `varchar(64)` | NO | - | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `category` | `varchar(64)` | NO | - | - | - |
| `network` | `varchar(32)` | YES | - | - | - |
| `dataSizeMb` | `int` | YES | - | - | - |
| `validityDays` | `int` | YES | - | - | - |
| `fulfillmentMode` | `varchar(32)` | NO | MUL | - | `AUTOMATED` |
| `providerCostKobo` | `bigint` | NO | - | - | `0` |
| `previousProviderCostKobo` | `bigint` | NO | - | - | `0` |
| `priceChangedAt` | `datetime` | YES | - | - | - |
| `priceChangeStatus` | `varchar(32)` | NO | MUL | - | `NORMAL` |
| `lastSyncAt` | `datetime` | YES | - | - | - |
| `isAvailable` | `tinyint(1)` | NO | - | - | `1` |
| `metadataJson` | `json` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_prod_price_change_status`(priceChangeStatus), UNIQUE `PRIMARY`(id), `ProviderProduct_fulfillmentMode_idx`(fulfillmentMode), `ProviderProduct_providerId_idx`(providerId), `ProviderProduct_serviceCode_idx`(serviceCode)


### `ProviderTransaction` (InnoDB · ~82 rows · 12816 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `providerId` | `varchar(191)` | NO | MUL | - | - |
| `orderItemId` | `varchar(191)` | YES | - | - | - |
| `serviceCode` | `varchar(64)` | NO | - | - | - |
| `clientReference` | `varchar(128)` | NO | UNI | - | - |
| `providerReference` | `varchar(128)` | YES | MUL | - | - |
| `status` | `varchar(32)` | NO | MUL | - | `PENDING` |
| `costKobo` | `bigint` | NO | - | - | `0` |
| `amountKobo` | `bigint` | NO | - | - | `0` |
| `rawStatus` | `varchar(128)` | YES | - | - | - |
| `requestPayload` | `json` | YES | - | - | - |
| `responsePayload` | `json` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |
| `userId` | `varchar(191)` | YES | MUL | - | - |
| `orderId` | `varchar(191)` | YES | - | - | - |
| `serviceId` | `varchar(191)` | YES | - | - | - |
| `profitKobo` | `bigint` | NO | - | - | `0` |
| `errorMessage` | `text` | YES | - | - | - |
| `resultData` | `json` | YES | - | - | - |


**Indexes:** `idx_pt_userid`(userId), UNIQUE `PRIMARY`(id), UNIQUE `ProviderTransaction_clientReference_key`(clientReference), `ProviderTransaction_createdAt_idx`(createdAt), `ProviderTransaction_providerId_idx`(providerId), `ProviderTransaction_providerReference_idx`(providerReference), `ProviderTransaction_status_idx`(status)


### `ProviderWebhookConfig` (InnoDB · ~5 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `providerId` | `varchar(191)` | NO | MUL | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `endpointPath` | `varchar(128)` | NO | - | - | - |
| `httpMethod` | `varchar(16)` | NO | - | - | `POST` |
| `isActive` | `tinyint(1)` | NO | MUL | - | `1` |
| `authType` | `enum('NONE','API_KEY','BEARER','BASIC_AUTH','HMAC','CUSTOM_HEADER')` | NO | - | - | `HMAC` |
| `secretEncrypted` | `text` | YES | - | - | - |
| `headerName` | `varchar(128)` | YES | - | - | - |
| `signatureHeader` | `varchar(128)` | YES | - | - | - |
| `signatureAlgorithm` | `varchar(32)` | NO | - | - | `SHA-256` |
| `signatureFormat` | `varchar(16)` | NO | - | - | `hex` |
| `timestampHeader` | `varchar(128)` | YES | - | - | - |
| `timestampToleranceSec` | `int` | NO | - | - | `300` |
| `ipAllowlist` | `text` | YES | - | - | - |
| `eventTypesJson` | `json` | YES | - | - | - |
| `retryPolicyJson` | `json` | YES | - | - | - |
| `description` | `text` | YES | - | - | - |
| `lastTriggeredAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_pwc_isActive`(isActive), `idx_pwc_providerId`(providerId), UNIQUE `PRIMARY`(id), UNIQUE `uniq_pwc_provider_endpoint`(providerId,endpointPath)


### `ProviderWebhookLog` (InnoDB · ~20 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `providerCode` | `varchar(191)` | YES | MUL | - | - |
| `eventType` | `varchar(64)` | YES | - | - | - |
| `payloadHash` | `varchar(128)` | YES | UNI | - | - |
| `payloadJson` | `json` | YES | - | - | - |
| `isProcessed` | `tinyint(1)` | NO | - | - | `0` |
| `processedAt` | `datetime(3)` | YES | - | - | - |
| `errorDetails` | `text` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `providerId` | `varchar(191)` | NO | - | - | `` |
| `webhookConfigId` | `varchar(191)` | YES | - | - | - |
| `event` | `varchar(128)` | NO | - | - | `generic.event` |
| `signature` | `varchar(255)` | YES | - | - | - |
| `rawBodyHash` | `varchar(128)` | NO | - | - | `` |
| `headersJson` | `json` | YES | - | - | - |
| `isVerified` | `tinyint(1)` | NO | - | - | `0` |
| `status` | `enum('RECEIVED','VERIFIED','PROCESSED','REJECTED','DUPLICATE','FAILED')` | NO | - | - | `RECEIVED` |
| `httpStatus` | `int` | NO | - | - | `200` |
| `processingDurationMs` | `int` | NO | - | - | `0` |
| `errorCategory` | `varchar(64)` | YES | - | - | - |
| `providerEventId` | `varchar(128)` | YES | - | - | - |
| `idempotencyKey` | `varchar(191)` | YES | - | - | - |
| `processingNotes` | `text` | YES | - | - | - |
| `ipAddress` | `varchar(64)` | YES | - | - | - |
| `receivedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id), `ProviderWebhookLog_createdAt_idx`(createdAt), UNIQUE `ProviderWebhookLog_payloadHash_key`(payloadHash), `ProviderWebhookLog_providerCode_idx`(providerCode)


### `pricing_cost_verifications` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `service_domain` | `varchar(40)` | NO | MUL | - | - |
| `service_key` | `varchar(120)` | NO | - | - | - |
| `provider_id` | `varchar(64)` | YES | - | - | - |
| `verified_provider_cost` | `decimal(15,2)` | YES | - | - | - |
| `verified_internal_cost` | `decimal(15,2)` | YES | - | - | - |
| `verified_selling_price` | `decimal(15,2)` | YES | - | - | - |
| `evidence_note` | `varchar(500)` | YES | - | - | - |
| `verified_by` | `varchar(64)` | NO | - | - | - |
| `verified_by_name` | `varchar(160)` | YES | - | - | - |
| `verified_at` | `timestamp` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_pcv_verified_at`(verified_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_pcv_domain_key`(service_domain,service_key)


### `pricing_exception_usage_logs` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `exception_id` | `varchar(36)` | NO | MUL | - | - |
| `admin_id` | `varchar(64)` | NO | MUL | - | - |
| `service_domain` | `varchar(40)` | NO | MUL | - | - |
| `service_key` | `varchar(120)` | NO | - | - | - |
| `service_name` | `varchar(180)` | YES | - | - | - |
| `transaction_reference` | `varchar(120)` | NO | MUL | - | - |
| `user_id` | `varchar(64)` | NO | - | - | - |
| `approved_selling_price` | `decimal(15,2)` | NO | - | - | - |
| `expected_cost` | `decimal(15,2)` | NO | - | - | - |
| `fees_and_commission` | `decimal(15,2)` | NO | - | - | `0.00` |
| `expected_loss` | `decimal(15,2)` | NO | - | - | - |
| `reason` | `text` | NO | - | - | - |
| `approved_at` | `datetime` | NO | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_peul_admin`(admin_id,created_at), `idx_peul_exception`(exception_id,created_at), `idx_peul_service`(service_domain,service_key,created_at), `idx_peul_txn_ref`(transaction_reference), UNIQUE `PRIMARY`(id)


### `pricing_subsidy_exceptions` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `service_domain` | `varchar(40)` | NO | MUL | - | - |
| `service_key` | `varchar(120)` | NO | - | - | - |
| `service_name` | `varchar(180)` | YES | - | - | - |
| `approved_selling_price` | `decimal(15,2)` | YES | - | - | - |
| `approved_discount_percent` | `decimal(6,2)` | YES | - | - | - |
| `max_expected_loss_per_txn` | `decimal(15,2)` | NO | - | - | `0.00` |
| `reason` | `text` | NO | - | - | - |
| `status` | `enum('active','revoked','expired')` | NO | MUL | - | `active` |
| `approved_by` | `varchar(64)` | NO | MUL | - | - |
| `approved_by_name` | `varchar(160)` | YES | - | - | - |
| `approved_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `expires_at` | `datetime` | YES | - | - | - |
| `revoked_by` | `varchar(64)` | YES | - | - | - |
| `revoked_at` | `datetime` | YES | - | - | - |
| `revoke_reason` | `varchar(500)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_pse_approved_by`(approved_by,approved_at), `idx_pse_domain_key_status`(service_domain,service_key,status), `idx_pse_status_expires`(status,expires_at), UNIQUE `PRIMARY`(id)


### `provider_logs` (InnoDB · ~633 rows · 1280 KB data / 208 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_id` | `varchar(50)` | NO | MUL | - | - |
| `endpoint` | `varchar(255)` | NO | - | - | - |
| `method` | `varchar(10)` | NO | - | - | `POST` |
| `status_code` | `int` | NO | - | - | - |
| `request_body` | `longtext` | YES | - | - | - |
| `response_body` | `longtext` | YES | - | - | - |
| `latency_ms` | `int` | NO | - | - | `0` |
| `reference` | `varchar(100)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_pl_created`(created_at), `idx_pl_provider`(provider_id), `idx_prov_logs_prov_created`(provider_id,status_code,created_at), UNIQUE `PRIMARY`(id)


### `provider_price_audit_snapshots` (InnoDB · ~68 rows · 48 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `provider_id` | `varchar(64)` | NO | MUL | - | - |
| `provider_name` | `varchar(150)` | NO | - | - | - |
| `service_key` | `varchar(120)` | NO | - | - | - |
| `service_name` | `varchar(191)` | NO | - | - | - |
| `provider_endpoint` | `varchar(191)` | YES | - | - | - |
| `provider_cost` | `decimal(15,2)` | YES | - | - | - |
| `currency` | `varchar(12)` | NO | - | - | `NGN` |
| `availability_status` | `enum('AVAILABLE','NOT AVAILABLE','ERROR')` | NO | - | - | `NOT AVAILABLE` |
| `last_successful_check_at` | `datetime` | YES | - | - | - |
| `last_checked_at` | `datetime` | NO | - | - | - |
| `retrieval_error` | `text` | YES | - | - | - |
| `raw_summary_json` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ppas_status`(provider_id,availability_status), UNIQUE `PRIMARY`(id), UNIQUE `uniq_ppas_prov_svc`(provider_id,service_key)


### `provider_service_mappings` (InnoDB · ~51 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_id` | `varchar(50)` | NO | MUL | - | - |
| `service_key` | `varchar(100)` | NO | MUL | - | - |
| `provider_endpoint` | `varchar(255)` | NO | - | - | - |
| `provider_plan_code` | `varchar(100)` | YES | - | - | - |
| `wholesale_cost` | `decimal(15,2)` | NO | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `schema_verified` | `tinyint(1)` | NO | - | - | `0` |
| `schema_verified_at` | `datetime` | YES | - | - | - |
| `schema_verified_by` | `varchar(36)` | YES | - | - | - |
| `schema_verification_notes` | `text` | YES | - | - | - |
| `schema_initialized_at` | `datetime` | YES | - | - | - |


**Indexes:** `fk_psm_provider`(provider_id), `idx_psm_lookup`(service_key,is_active), `idx_psm_verified`(provider_id,service_key,schema_verified), UNIQUE `PRIMARY`(id), UNIQUE `uniq_psm_provider_service`(provider_id,service_key)


### `providers` (InnoDB · ~6 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(50)` | NO | PRI | - | - |
| `name` | `varchar(100)` | NO | - | - | - |
| `provider_type` | `enum('identity','telecom','payment','internal')` | NO | - | - | - |
| `base_url` | `varchar(255)` | NO | - | - | - |
| `api_key` | `varchar(255)` | YES | - | - | - |
| `secret_key` | `varchar(255)` | YES | - | - | - |
| `public_key` | `varchar(255)` | YES | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `is_default` | `tinyint(1)` | NO | - | - | `0` |
| `timeout_seconds` | `int` | NO | - | - | `30` |
| `balance` | `decimal(15,2)` | NO | - | - | `0.00` |
| `last_ping_status` | `enum('operational','error','untested','unconfigured')` | NO | - | - | `untested` |
| `last_ping_latency` | `int` | YES | - | - | - |
| `last_ping_at` | `timestamp` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `service_availability_events` (InnoDB · ~2 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `service_domain` | `varchar(40)` | NO | MUL | - | - |
| `service_key` | `varchar(120)` | NO | - | - | - |
| `event_type` | `varchar(40)` | NO | MUL | - | - |
| `previous_status` | `varchar(32)` | YES | - | - | - |
| `new_status` | `varchar(32)` | YES | - | - | - |
| `provider_id` | `varchar(64)` | YES | - | - | - |
| `error_code` | `varchar(64)` | YES | - | - | - |
| `reason` | `varchar(500)` | YES | - | - | - |
| `actor_id` | `varchar(64)` | YES | - | - | - |
| `actor_name` | `varchar(150)` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_sae_domain_key_time`(service_domain,service_key,created_at), `idx_sae_type_time`(event_type,created_at), UNIQUE `PRIMARY`(id)


### `service_availability_incidents` (InnoDB · ~1 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `incident_code` | `varchar(40)` | NO | UNI | - | - |
| `service_domain` | `varchar(40)` | NO | MUL | - | - |
| `service_key` | `varchar(120)` | NO | - | - | - |
| `service_name` | `varchar(191)` | NO | - | - | - |
| `network_or_category` | `varchar(80)` | YES | - | - | - |
| `provider_id` | `varchar(64)` | YES | - | - | - |
| `event_type` | `varchar(48)` | NO | - | - | - |
| `severity` | `enum('info','warning','critical')` | NO | - | - | `warning` |
| `incident_status` | `enum('OPEN','PENDING_ACTIVATION','RESOLVED')` | NO | MUL | - | `OPEN` |
| `current_availability_status` | `varchar(32)` | NO | - | - | `UNAVAILABLE` |
| `affected_attempts` | `int` | NO | - | - | `1` |
| `failure_code` | `varchar(64)` | YES | - | - | - |
| `failure_summary` | `varchar(500)` | YES | - | - | - |
| `recommended_action` | `varchar(500)` | YES | - | - | - |
| `admin_dashboard_link` | `varchar(255)` | NO | - | - | `/admin?tab=services&subtab=avail` |
| `is_read` | `tinyint(1)` | NO | MUL | - | `0` |
| `read_at` | `datetime` | YES | - | - | - |
| `read_by` | `varchar(64)` | YES | - | - | - |
| `reminder_count` | `int` | NO | - | - | `0` |
| `last_notified_at` | `datetime` | YES | - | - | - |
| `last_reminder_at` | `datetime` | YES | - | - | - |
| `opened_at` | `datetime` | NO | - | - | - |
| `last_event_at` | `datetime` | NO | - | - | - |
| `recovered_at` | `datetime` | YES | - | - | - |
| `resolved_at` | `datetime` | YES | - | - | - |
| `resolved_by` | `varchar(64)` | YES | - | - | - |
| `resolved_by_name` | `varchar(150)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_sai_domain_key_status`(service_domain,service_key,incident_status), `idx_sai_status_time`(incident_status,last_event_at), `idx_sai_unread`(is_read,incident_status), UNIQUE `PRIMARY`(id), UNIQUE `uq_sai_code`(incident_code)


### `service_availability_states` (InnoDB · ~14 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `service_domain` | `varchar(40)` | NO | MUL | - | - |
| `service_key` | `varchar(120)` | NO | - | - | - |
| `service_name` | `varchar(191)` | NO | - | - | - |
| `provider_id` | `varchar(64)` | YES | MUL | - | - |
| `admin_status` | `enum('ACTIVE','UNAVAILABLE','SUSPENDED','MAINTENANCE','DISCONTINUED','PENDING_ACTIVATION')` | NO | - | - | `ACTIVE` |
| `provider_status` | `enum('AVAILABLE','DEGRADED','PROVIDER_ERROR','UNSUPPORTED','INSUFFICIENT_BALANCE','DISCONTINUED','MAINTENANCE','UNKNOWN')` | NO | - | - | `AVAILABLE` |
| `effective_status` | `varchar(32)` | NO | MUL | - | `ACTIVE` |
| `consecutive_failures` | `int` | NO | - | - | `0` |
| `failure_threshold` | `int` | NO | - | - | `3` |
| `total_failures` | `int` | NO | - | - | `0` |
| `total_successes` | `int` | NO | - | - | `0` |
| `last_failure_at` | `datetime` | YES | - | - | - |
| `last_failure_code` | `varchar(64)` | YES | - | - | - |
| `last_failure_reason` | `varchar(500)` | YES | - | - | - |
| `last_success_at` | `datetime` | YES | - | - | - |
| `last_health_check_at` | `datetime` | YES | - | - | - |
| `recovery_detected_at` | `datetime` | YES | - | - | - |
| `admin_reason` | `varchar(500)` | YES | - | - | - |
| `updated_by` | `varchar(64)` | YES | - | - | - |
| `updated_by_name` | `varchar(150)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_sas_domain`(service_domain), `idx_sas_effective`(effective_status), `idx_sas_provider`(provider_id), UNIQUE `PRIMARY`(id), UNIQUE `uq_sas_domain_key`(service_domain,service_key)


### `service_catalogue` (InnoDB · ~42 rows · 144 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `category_id` | `varchar(36)` | NO | MUL | - | - |
| `service_key` | `varchar(100)` | NO | UNI | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `provider_id` | `varchar(50)` | NO | MUL | - | - |
| `endpoint` | `varchar(255)` | NO | - | - | - |
| `wholesale_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `selling_price` | `decimal(15,2)` | NO | - | - | `0.00` |
| `required_fields` | `json` | NO | - | - | - |
| `slip_type_supported` | `tinyint(1)` | NO | - | - | `0` |
| `is_active` | `tinyint(1)` | NO | MUL | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `processing_type` | `enum('instant','manual')` | NO | - | - | `instant` |
| `manual_label` | `varchar(80)` | YES | - | - | `Manual Processing` |
| `estimated_turnaround` | `varchar(150)` | YES | - | - | - |
| `required_documents` | `json` | YES | - | - | - |
| `field_schema` | `longtext` | YES | - | - | - |
| `display_order` | `int` | NO | - | - | `0` |
| `form_schema` | `json` | YES | - | - | - |
| `supported_notes` | `text` | YES | - | - | - |
| `is_refundable` | `tinyint(1)` | NO | - | - | `1` |
| `fulfilment_mode` | `enum('provider_instant','provider_async','internal_manual')` | NO | MUL | - | `provider_instant` |
| `internal_fulfilment_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `manual_cost_updated_at` | `datetime` | YES | - | - | - |
| `manual_cost_updated_by` | `varchar(36)` | YES | - | - | - |
| `sla_hours` | `int` | YES | - | - | - |
| `turnaround_unit` | `enum('hours','days')` | NO | - | - | `hours` |
| `internal_manual_eligible` | `tinyint(1)` | NO | MUL | - | `0` |
| `provider_schema_verified` | `tinyint(1)` | NO | - | - | `0` |
| `eligibility_notes` | `text` | YES | - | - | - |
| `routing_initialized_at` | `datetime` | YES | - | - | - |
| `phase7g_routing_initialized_at` | `datetime` | YES | - | - | - |
| `routing_updated_at` | `datetime` | YES | - | - | - |
| `routing_updated_by` | `varchar(36)` | YES | - | - | - |


**Indexes:** `fk_cat_category`(category_id), `fk_cat_provider`(provider_id), `idx_sc_fulfilment`(fulfilment_mode,is_active), `idx_sc_routing_eligible`(internal_manual_eligible,provider_schema_verified,is_active), `idx_service_active`(is_active), UNIQUE `PRIMARY`(id), UNIQUE `service_key`(service_key)


### `service_categories` (InnoDB · ~6 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `code` | `varchar(50)` | NO | UNI | - | - |
| `name` | `varchar(100)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `icon` | `varchar(50)` | NO | - | - | `Cpu` |
| `display_order` | `int` | NO | - | - | `1` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `code`(code), UNIQUE `PRIMARY`(id)


### `service_manual_cost_tiers` (InnoDB · ~9 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `service_key` | `varchar(100)` | NO | MUL | - | - |
| `tier_key` | `varchar(64)` | NO | - | - | - |
| `tier_label` | `varchar(150)` | NO | - | - | - |
| `internal_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `selling_price` | `decimal(15,2)` | YES | - | - | - |
| `turnaround_min_value` | `int` | NO | - | - | `24` |
| `turnaround_max_value` | `int` | YES | - | - | - |
| `turnaround_unit` | `enum('hours','days')` | NO | - | - | `hours` |
| `sla_hours` | `int` | NO | - | - | `24` |
| `is_default` | `tinyint(1)` | NO | - | - | `0` |
| `is_customer_selectable` | `tinyint(1)` | NO | - | - | `1` |
| `display_order` | `int` | NO | - | - | `1` |
| `updated_by` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_smct_service_default`(service_key,is_default), UNIQUE `PRIMARY`(id), UNIQUE `uniq_smct_service_tier`(service_key,tier_key)


### `service_notification_deliveries` (InnoDB · ~49 rows · 64 KB data / 80 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `incident_id` | `varchar(64)` | YES | MUL | - | - |
| `dedup_key` | `varchar(180)` | NO | UNI | - | - |
| `audience` | `enum('admin','customer')` | NO | MUL | - | - |
| `user_id` | `varchar(64)` | YES | - | - | - |
| `recipient_name` | `varchar(150)` | YES | - | - | - |
| `recipient_contact` | `varchar(191)` | YES | - | - | - |
| `channel` | `enum('in_app','email','whatsapp','sms')` | NO | - | - | - |
| `event_type` | `varchar(48)` | NO | - | - | - |
| `service_domain` | `varchar(40)` | NO | - | - | - |
| `service_key` | `varchar(120)` | NO | - | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `message` | `text` | NO | - | - | - |
| `status` | `enum('sent','failed','skipped','retrying')` | NO | MUL | - | `sent` |
| `attempts` | `int` | NO | - | - | `1` |
| `max_attempts` | `int` | NO | - | - | `3` |
| `error_message` | `varchar(500)` | YES | - | - | - |
| `next_retry_at` | `datetime` | YES | - | - | - |
| `sent_at` | `datetime` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_snd_audience_channel`(audience,channel,status), `idx_snd_created`(created_at), `idx_snd_incident`(incident_id), `idx_snd_status_retry`(status,next_retry_at), UNIQUE `PRIMARY`(id), UNIQUE `uq_snd_dedup`(dedup_key)


### `service_routing_audit_logs` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `service_id` | `varchar(36)` | YES | - | - | - |
| `service_key` | `varchar(80)` | NO | MUL | - | - |
| `previous_mode` | `varchar(32)` | YES | - | - | - |
| `new_mode` | `varchar(32)` | NO | - | - | - |
| `previous_provider_id` | `varchar(50)` | YES | - | - | - |
| `new_provider_id` | `varchar(50)` | YES | - | - | - |
| `previous_internal_eligible` | `tinyint(1)` | NO | - | - | `0` |
| `new_internal_eligible` | `tinyint(1)` | NO | - | - | `0` |
| `previous_schema_verified` | `tinyint(1)` | NO | - | - | `0` |
| `new_schema_verified` | `tinyint(1)` | NO | - | - | `0` |
| `previous_wholesale_cost` | `decimal(15,2)` | YES | - | - | - |
| `new_wholesale_cost` | `decimal(15,2)` | YES | - | - | - |
| `previous_internal_cost` | `decimal(15,2)` | YES | - | - | - |
| `new_internal_cost` | `decimal(15,2)` | YES | - | - | - |
| `previous_sla_hours` | `int` | YES | - | - | - |
| `new_sla_hours` | `int` | YES | - | - | - |
| `reason` | `text` | NO | - | - | - |
| `actor_user_id` | `varchar(36)` | YES | MUL | - | - |
| `actor_email` | `varchar(191)` | YES | - | - | - |
| `actor_name` | `varchar(191)` | YES | - | - | - |
| `actor_role` | `varchar(40)` | YES | - | - | - |
| `ip_address` | `varchar(45)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_sral_actor`(actor_user_id,created_at), `idx_sral_service`(service_key,created_at), UNIQUE `PRIMARY`(id)


### `service_security_rules` (InnoDB · ~13 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(50)` | NO | PRI | - | - |
| `service_key` | `varchar(100)` | NO | UNI | - | - |
| `name` | `varchar(191)` | NO | - | - | - |
| `category` | `varchar(50)` | NO | - | - | `general` |
| `require_pin` | `tinyint(1)` | NO | - | - | `0` |
| `min_tier` | `int` | NO | - | - | `1` |
| `max_daily_limit` | `decimal(16,2)` | NO | - | - | `100000.00` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `service_name` | `varchar(191)` | YES | - | - | - |
| `requires_pin` | `tinyint(1)` | YES | - | - | - |
| `min_kyc_level` | `int` | YES | - | - | - |
| `daily_limit` | `decimal(16,2)` | YES | - | - | - |
| `description` | `text` | YES | - | - | - |
| `updated_by` | `varchar(191)` | YES | - | - | - |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `service_key`(service_key)



---

## Domain: Referrals & Rewards (8 objects)


### `referral_audit_logs` (InnoDB · ~95 rows · 48 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `actor_user_id` | `varchar(36)` | YES | - | - | - |
| `actor_email` | `varchar(191)` | YES | - | - | - |
| `target_user_id` | `varchar(36)` | YES | MUL | - | - |
| `action` | `varchar(100)` | NO | MUL | - | - |
| `entity_type` | `varchar(64)` | NO | - | - | - |
| `entity_id` | `varchar(64)` | YES | - | - | - |
| `details` | `json` | YES | - | - | - |
| `ip_address` | `varchar(45)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ral_action`(action,created_at), `idx_ral_target`(target_user_id), UNIQUE `PRIMARY`(id)


### `referral_balances` (InnoDB · ~20 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `user_id` | `varchar(36)` | NO | PRI | - | - |
| `pending_balance` | `decimal(15,2)` | NO | - | - | `0.00` |
| `available_balance` | `decimal(15,2)` | NO | - | - | `0.00` |
| `reserved_for_withdrawal` | `decimal(15,2)` | NO | - | - | `0.00` |
| `transferred_to_wallet_total` | `decimal(15,2)` | NO | - | - | `0.00` |
| `total_withdrawn` | `decimal(15,2)` | NO | - | - | `0.00` |
| `reversed_total` | `decimal(15,2)` | NO | - | - | `0.00` |
| `points_balance` | `int` | NO | - | - | `0` |
| `points_redeemed_total` | `int` | NO | - | - | `0` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(user_id)


### `referral_campaigns` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `campaign_code` | `varchar(64)` | NO | UNI | - | - |
| `name` | `varchar(150)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `reward_mode` | `varchar(32)` | NO | - | - | `fixed` |
| `reward_value` | `decimal(15,2)` | NO | - | - | `0.00` |
| `points_bonus` | `int` | NO | - | - | `0` |
| `min_spend` | `decimal(15,2)` | NO | - | - | `0.00` |
| `budget_cap` | `decimal(15,2)` | NO | - | - | `0.00` |
| `spent_budget` | `decimal(15,2)` | NO | - | - | `0.00` |
| `starts_at` | `datetime` | YES | - | - | - |
| `ends_at` | `datetime` | YES | - | - | - |
| `is_active` | `tinyint(1)` | NO | MUL | - | `1` |
| `created_by` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `campaign_code`(campaign_code), `idx_rc_active`(is_active,starts_at,ends_at), UNIQUE `PRIMARY`(id)


### `referral_points_ledger` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `entry_type` | `enum('CREDIT','DEBIT','REVERSAL')` | NO | - | - | - |
| `points` | `int` | NO | - | - | - |
| `balance_before` | `int` | NO | - | - | `0` |
| `balance_after` | `int` | NO | - | - | `0` |
| `reference` | `varchar(120)` | NO | UNI | - | - |
| `naira_value` | `decimal(15,2)` | NO | - | - | `0.00` |
| `conversion_rate` | `decimal(15,4)` | NO | - | - | `1.0000` |
| `description` | `varchar(255)` | NO | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_rpl_user`(user_id,created_at), UNIQUE `PRIMARY`(id), UNIQUE `reference`(reference)


### `referral_rewards` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `referrer_user_id` | `varchar(36)` | NO | MUL | - | - |
| `referred_user_id` | `varchar(36)` | NO | MUL | - | - |
| `referral_id` | `varchar(36)` | YES | - | - | - |
| `campaign_code` | `varchar(64)` | YES | - | - | - |
| `service_category` | `varchar(64)` | NO | - | - | - |
| `service_key` | `varchar(100)` | YES | - | - | - |
| `source_reference` | `varchar(120)` | NO | UNI | - | - |
| `gross_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `wholesale_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `gateway_fee` | `decimal(15,2)` | NO | - | - | `0.00` |
| `net_margin` | `decimal(15,2)` | NO | - | - | `0.00` |
| `reward_mode` | `varchar(32)` | NO | - | - | `fixed` |
| `reward_cash` | `decimal(15,2)` | NO | - | - | `0.00` |
| `reward_points` | `int` | NO | - | - | `0` |
| `status` | `enum('pending','available','reversed','rejected','paid_out','skipped')` | NO | MUL | - | `pending` |
| `status_reason` | `text` | YES | - | - | - |
| `settles_at` | `datetime` | YES | - | - | - |
| `settled_at` | `datetime` | YES | - | - | - |
| `reversed_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_rr_referred`(referred_user_id), `idx_rr_referrer`(referrer_user_id,status), `idx_rr_settle`(status,settles_at), UNIQUE `PRIMARY`(id), UNIQUE `source_reference`(source_reference)


### `referral_tiers` (InnoDB · ~4 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `tier_key` | `varchar(50)` | NO | UNI | - | - |
| `name` | `varchar(100)` | NO | - | - | - |
| `min_qualified_referrals` | `int` | NO | - | - | `0` |
| `min_referred_volume` | `decimal(15,2)` | NO | - | - | `0.00` |
| `reward_multiplier` | `decimal(8,4)` | NO | - | - | `1.0000` |
| `bonus_cash` | `decimal(15,2)` | NO | - | - | `0.00` |
| `bonus_points` | `int` | NO | - | - | `0` |
| `reseller_only` | `tinyint(1)` | NO | - | - | `0` |
| `display_order` | `int` | NO | - | - | `1` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `tier_key`(tier_key)


### `referral_withdrawals` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `withdrawal_number` | `varchar(64)` | NO | UNI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `bank_name` | `varchar(120)` | NO | - | - | - |
| `account_number` | `varchar(30)` | NO | - | - | - |
| `account_name` | `varchar(191)` | NO | - | - | - |
| `gross_amount` | `decimal(15,2)` | NO | - | - | - |
| `fee_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `net_amount` | `decimal(15,2)` | NO | - | - | - |
| `status` | `enum('pending','approved','processing','paid','rejected','failed','cancelled')` | NO | MUL | - | `pending` |
| `idempotency_key` | `varchar(120)` | YES | - | - | - |
| `payment_reference` | `varchar(120)` | YES | - | - | - |
| `receipt_url` | `varchar(500)` | YES | - | - | - |
| `admin_note` | `text` | YES | - | - | - |
| `rejection_reason` | `text` | YES | - | - | - |
| `reviewed_by` | `varchar(100)` | YES | - | - | - |
| `reviewed_at` | `datetime` | YES | - | - | - |
| `paid_by` | `varchar(100)` | YES | - | - | - |
| `paid_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_rw_status`(status,created_at), `idx_rw_user`(user_id,status), UNIQUE `PRIMARY`(id), UNIQUE `uniq_rw_user_idemp`(user_id,idempotency_key), UNIQUE `withdrawal_number`(withdrawal_number)


### `referrals` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `referrer_user_id` | `varchar(36)` | NO | MUL | - | - |
| `referred_user_id` | `varchar(36)` | NO | UNI | - | - |
| `referral_code_used` | `varchar(64)` | NO | - | - | - |
| `attribution_channel` | `varchar(32)` | NO | - | - | `referral_link` |
| `campaign_code` | `varchar(64)` | YES | MUL | - | - |
| `risk_fingerprint` | `varchar(128)` | YES | - | - | - |
| `signup_ip` | `varchar(45)` | YES | - | - | - |
| `status` | `enum('registered','qualified','flagged','blocked')` | NO | - | - | `registered` |
| `flag_reason` | `text` | YES | - | - | - |
| `qualifying_tx_count` | `int` | NO | - | - | `0` |
| `qualifying_spend_total` | `decimal(15,2)` | NO | - | - | `0.00` |
| `reward_earned_total` | `decimal(15,2)` | NO | - | - | `0.00` |
| `qualified_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ref_campaign`(campaign_code), `idx_ref_created`(created_at), `idx_ref_referrer`(referrer_user_id,status), UNIQUE `PRIMARY`(id), UNIQUE `referred_user_id`(referred_user_id)



---

## Domain: Telecom & VTU (9 objects)


### `airtime_pin_denominations` (InnoDB · ~16 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_plan_id` | `int` | YES | - | - | - |
| `network` | `enum('MTN','AIRTEL','GLO','9MOBILE')` | NO | - | - | - |
| `network_id` | `int` | YES | - | - | - |
| `value` | `decimal(10,2)` | NO | - | - | - |
| `wholesale_cost` | `decimal(10,2)` | NO | - | - | - |
| `api_discount` | `decimal(8,2)` | NO | - | - | `0.00` |
| `available_stock` | `int` | NO | - | - | `0` |
| `max_quantity` | `int` | NO | - | - | `50` |
| `price` | `decimal(10,2)` | NO | - | - | - |
| `pricing_mode` | `varchar(30)` | NO | - | - | `default_markup` |
| `fixed_price` | `decimal(15,2)` | YES | - | - | - |
| `markup_percent` | `decimal(8,2)` | YES | - | - | - |
| `discount_percent` | `decimal(8,2)` | YES | - | - | - |
| `admin_price_locked` | `tinyint(1)` | NO | - | - | `0` |
| `provider_id` | `varchar(50)` | NO | - | - | `ulamadata` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `sync_disabled` | `tinyint(1)` | NO | - | - | `0` |
| `disabled_reason` | `varchar(64)` | YES | - | - | - |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `airtime_swap_configs` (InnoDB · ~4 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `network` | `enum('MTN','AIRTEL','GLO','9MOBILE')` | NO | UNI | - | - |
| `conversion_rate_percent` | `decimal(5,2)` | NO | - | - | `80.00` |
| `merchant_phone` | `varchar(30)` | NO | - | - | - |
| `ussd_code` | `varchar(100)` | NO | - | - | - |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |


**Indexes:** UNIQUE `network`(network), UNIQUE `PRIMARY`(id)


### `cable_packages` (InnoDB · ~106 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_plan_id` | `int` | YES | - | - | - |
| `cable_id` | `int` | YES | - | - | - |
| `provider` | `enum('dstv','gotv','startimes','showmax')` | NO | - | - | - |
| `name` | `varchar(150)` | NO | - | - | - |
| `code` | `varchar(100)` | NO | - | - | - |
| `channels` | `int` | NO | - | - | `0` |
| `wholesale_cost` | `decimal(15,2)` | NO | - | - | - |
| `price` | `decimal(15,2)` | NO | - | - | - |
| `pricing_mode` | `varchar(30)` | NO | - | - | `default_markup` |
| `fixed_price` | `decimal(15,2)` | YES | - | - | - |
| `markup_percent` | `decimal(8,2)` | YES | - | - | - |
| `discount_percent` | `decimal(8,2)` | YES | - | - | - |
| `admin_price_locked` | `tinyint(1)` | NO | - | - | `0` |
| `provider_id` | `varchar(50)` | NO | - | - | `ulamadata` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `data_pin_denominations` (InnoDB · ~0 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_plan_id` | `int` | YES | - | - | - |
| `network` | `enum('MTN','AIRTEL','GLO','9MOBILE')` | NO | - | - | - |
| `network_id` | `int` | YES | - | - | - |
| `name` | `varchar(150)` | NO | - | - | - |
| `size` | `varchar(50)` | NO | - | - | - |
| `validity` | `varchar(50)` | NO | - | - | `30 Days` |
| `plan_type` | `varchar(100)` | YES | - | - | - |
| `wholesale_cost` | `decimal(10,2)` | NO | - | - | - |
| `available_stock` | `int` | NO | - | - | `0` |
| `max_quantity` | `int` | NO | - | - | `50` |
| `price` | `decimal(10,2)` | NO | - | - | - |
| `pricing_mode` | `varchar(30)` | NO | - | - | `default_markup` |
| `fixed_price` | `decimal(15,2)` | YES | - | - | - |
| `markup_percent` | `decimal(8,2)` | YES | - | - | - |
| `discount_percent` | `decimal(8,2)` | YES | - | - | - |
| `admin_price_locked` | `tinyint(1)` | NO | - | - | `0` |
| `provider_id` | `varchar(50)` | NO | - | - | `ulamadata` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `sync_disabled` | `tinyint(1)` | NO | - | - | `0` |
| `disabled_reason` | `varchar(64)` | YES | - | - | - |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `electricity_discos` (InnoDB · ~12 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_disco_id` | `int` | YES | - | - | - |
| `abbreviation` | `varchar(30)` | YES | - | - | - |
| `name` | `varchar(100)` | NO | - | - | - |
| `code` | `varchar(50)` | NO | UNI | - | - |
| `api_discount` | `decimal(8,2)` | NO | - | - | `0.00` |
| `minimum_amount` | `decimal(15,2)` | NO | - | - | `500.00` |
| `max_amount` | `decimal(15,2)` | NO | - | - | `500000.00` |
| `fee_type` | `varchar(30)` | NO | - | - | `fixed_fee` |
| `convenience_fee` | `decimal(15,2)` | NO | - | - | `100.00` |
| `discount_percent` | `decimal(8,2)` | NO | - | - | `0.00` |
| `admin_price_locked` | `tinyint(1)` | NO | - | - | `0` |
| `provider_id` | `varchar(50)` | NO | - | - | `ulamadata` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `code`(code), UNIQUE `PRIMARY`(id)


### `exam_packages` (InnoDB · ~6 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_plan_id` | `int` | YES | - | - | - |
| `exam_name` | `varchar(50)` | NO | - | - | - |
| `name` | `varchar(100)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `wholesale_cost` | `decimal(15,2)` | NO | - | - | - |
| `price` | `decimal(15,2)` | NO | - | - | - |
| `pricing_mode` | `varchar(30)` | NO | - | - | `default_markup` |
| `fixed_price` | `decimal(15,2)` | YES | - | - | - |
| `markup_percent` | `decimal(8,2)` | YES | - | - | - |
| `discount_percent` | `decimal(8,2)` | YES | - | - | - |
| `admin_price_locked` | `tinyint(1)` | NO | - | - | `0` |
| `max_quantity` | `int` | NO | - | - | `10` |
| `provider_id` | `varchar(50)` | NO | - | - | `ulamadata` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `telecom_orders` (InnoDB · ~42 rows · 64 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `service_type` | `enum('data','airtime','airtime_pin','airtime_swap','cable','data_pin','bulksms','electricity','exam')` | NO | - | - | - |
| `network` | `varchar(50)` | YES | - | - | - |
| `phone` | `varchar(30)` | YES | - | - | - |
| `plan` | `varchar(100)` | NO | - | - | - |
| `amount` | `decimal(15,2)` | NO | - | - | - |
| `cost_price` | `decimal(15,2)` | NO | - | - | - |
| `profit` | `decimal(15,2)` | NO | - | - | `0.00` |
| `provider_id` | `varchar(50)` | NO | - | - | - |
| `provider_ref` | `varchar(100)` | NO | - | - | - |
| `idempotency_key` | `varchar(100)` | YES | - | - | - |
| `status` | `enum('successful','pending','failed','refunded')` | NO | MUL | - | `pending` |
| `normalized_status` | `varchar(32)` | YES | MUL | - | - |
| `provider_status` | `varchar(64)` | YES | - | - | - |
| `provider_response` | `json` | YES | - | - | - |
| `cost_breakdown` | `json` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_to_norm_status`(normalized_status), `idx_to_status`(status), `idx_to_user`(user_id), UNIQUE `PRIMARY`(id), UNIQUE `uniq_to_user_idemp`(user_id,idempotency_key)


### `telecom_plans` (InnoDB · ~179 rows · 48 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `provider_plan_id` | `varchar(50)` | NO | - | - | - |
| `network` | `enum('MTN','AIRTEL','GLO','9MOBILE')` | NO | MUL | - | - |
| `network_id` | `int` | YES | - | - | - |
| `name` | `varchar(150)` | NO | - | - | - |
| `size` | `varchar(50)` | NO | - | - | - |
| `plan_type` | `varchar(100)` | NO | - | - | `SME` |
| `validity` | `varchar(50)` | NO | - | - | `30 Days` |
| `wholesale_cost` | `decimal(15,2)` | NO | - | - | - |
| `price` | `decimal(15,2)` | NO | - | - | - |
| `pricing_mode` | `varchar(30)` | NO | - | - | `default_markup` |
| `fixed_price` | `decimal(15,2)` | YES | - | - | - |
| `markup_percent` | `decimal(8,2)` | YES | - | - | - |
| `discount_percent` | `decimal(8,2)` | YES | - | - | - |
| `admin_price_locked` | `tinyint(1)` | NO | - | - | `0` |
| `is_active` | `tinyint(1)` | NO | - | - | `1` |
| `sync_disabled` | `tinyint(1)` | NO | - | - | `0` |
| `disabled_reason` | `varchar(64)` | YES | - | - | - |
| `provider_id` | `varchar(50)` | NO | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `datetime` | YES | - | - | - |


**Indexes:** `idx_telecom_network`(network,is_active), UNIQUE `PRIMARY`(id)


### `telecom_vouchers` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `order_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `service_type` | `enum('airtime_pin','data_pin')` | NO | MUL | - | - |
| `network` | `varchar(30)` | NO | - | - | - |
| `denomination_label` | `varchar(80)` | NO | - | - | - |
| `face_value` | `decimal(15,2)` | YES | - | - | - |
| `pin_code` | `varchar(120)` | NO | - | - | - |
| `serial_number` | `varchar(120)` | NO | - | - | - |
| `load_code` | `varchar(100)` | YES | - | - | - |
| `check_balance_code` | `varchar(100)` | YES | - | - | - |
| `card_name` | `varchar(120)` | YES | - | - | - |
| `voucher_index` | `int` | NO | - | - | `1` |
| `provider_ref` | `varchar(100)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_tv_order`(order_id), `idx_tv_user`(user_id), UNIQUE `PRIMARY`(id), UNIQUE `uniq_order_voucher_idx`(order_id,voucher_index), UNIQUE `uniq_pin_serial_pair`(service_type,network,pin_code,serial_number)



---

## Domain: Users, Auth, Security & Audit (37 objects)


### `AuditLog` (InnoDB · ~106 rows · 48 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | YES | MUL | - | - |
| `action` | `varchar(191)` | NO | MUL | - | - |
| `entity` | `varchar(191)` | YES | MUL | - | - |
| `entityId` | `varchar(191)` | YES | - | - | - |
| `module` | `varchar(191)` | NO | - | - | - |
| `ipAddress` | `varchar(191)` | NO | - | - | - |
| `details` | `text` | NO | - | - | - |
| `status` | `varchar(191)` | NO | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `AuditLog_action_idx`(action), `AuditLog_createdAt_idx`(createdAt), `AuditLog_entity_entityId_idx`(entity,entityId), `AuditLog_userId_idx`(userId), UNIQUE `PRIMARY`(id)


### `CustomerProfile` (InnoDB · ~116 rows · 48 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | UNI | - | - |
| `state` | `varchar(191)` | YES | - | - | - |
| `lga` | `varchar(191)` | YES | - | - | - |
| `address` | `varchar(191)` | YES | - | - | - |
| `ninNumberEncrypted` | `varchar(191)` | YES | - | - | - |
| `bvnNumberEncrypted` | `varchar(191)` | YES | - | - | - |
| `idType` | `varchar(32)` | YES | - | - | - |
| `dateOfBirth` | `varchar(20)` | YES | - | - | - |
| `isIdentityVerified` | `tinyint(1)` | NO | - | - | `0` |
| `kycStatus` | `enum('NOT_SUBMITTED','PENDING','IN_REVIEW','VERIFIED','REJECTED')` | NO | MUL | - | `NOT_SUBMITTED` |
| `kycSubmittedAt` | `datetime(3)` | YES | - | - | - |
| `kycVerifiedAt` | `datetime(3)` | YES | - | - | - |
| `kycRejectionReason` | `text` | YES | - | - | - |
| `tier` | `varchar(191)` | NO | - | - | `tier_1` |
| `dailyTransactionLimitKobo` | `bigint` | NO | - | - | `5000000` |
| `transactionPinHash` | `varchar(255)` | YES | - | - | - |
| `pinFailedAttempts` | `int` | NO | - | - | `0` |
| `pinLockedUntil` | `datetime(3)` | YES | - | - | - |
| `pinSetAt` | `datetime(3)` | YES | - | - | - |
| `pinResetTokenHash` | `varchar(191)` | YES | - | - | - |
| `pinResetExpiresAt` | `datetime(3)` | YES | - | - | - |
| `termsAcceptedVersion` | `varchar(50)` | YES | - | - | - |
| `termsAcceptedAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** UNIQUE `CustomerProfile_userId_key`(userId), `idx_cp_kyc_status`(kycStatus), UNIQUE `PRIMARY`(id)


### `MFAFactor` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `factorType` | `varchar(191)` | NO | - | - | - |
| `secretKey` | `varchar(191)` | NO | - | - | - |
| `isVerified` | `tinyint(1)` | NO | - | - | `0` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `MFAFactor_userId_idx`(userId), UNIQUE `PRIMARY`(id)


### `PasswordReset` (InnoDB · ~16 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `tokenHash` | `varchar(191)` | NO | UNI | - | - |
| `expiresAt` | `datetime(3)` | NO | - | - | - |
| `usedAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PasswordReset_tokenHash_key`(tokenHash), `PasswordReset_userId_idx`(userId), UNIQUE `PRIMARY`(id)


### `Permission` (InnoDB · ~41 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `action` | `varchar(191)` | NO | UNI | - | - |
| `description` | `varchar(191)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `Permission_action_key`(action), UNIQUE `PRIMARY`(id)


### `Role` (InnoDB · ~6 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `name` | `enum('CUSTOMER','STUDENT','STAFF','CUSTOMER_SERVICE','ADMIN','SUPER_ADMIN')` | NO | UNI | - | - |
| `description` | `varchar(191)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `Role_name_key`(name)


### `RolePermission` (InnoDB · ~94 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `roleId` | `varchar(191)` | NO | MUL | - | - |
| `permissionId` | `varchar(191)` | NO | MUL | - | - |


**Indexes:** UNIQUE `PRIMARY`(id), `RolePermission_permissionId_fkey`(permissionId), `RolePermission_roleId_idx`(roleId), UNIQUE `RolePermission_roleId_permissionId_key`(roleId,permissionId)


### `SecurityEvent` (InnoDB · ~306 rows · 144 KB data / 112 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | YES | MUL | - | - |
| `eventType` | `varchar(191)` | NO | MUL | - | - |
| `ipAddress` | `varchar(191)` | NO | - | - | - |
| `userAgent` | `varchar(191)` | NO | - | - | - |
| `severity` | `varchar(191)` | NO | MUL | - | - |
| `detailsJson` | `json` | NO | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id), `SecurityEvent_eventType_idx`(eventType), `SecurityEvent_severity_idx`(severity), `SecurityEvent_userId_idx`(userId)


### `Session` (InnoDB · ~266 rows · 112 KB data / 144 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `sessionToken` | `varchar(191)` | NO | UNI | - | - |
| `ipAddress` | `varchar(191)` | YES | - | - | - |
| `userAgent` | `varchar(191)` | YES | - | - | - |
| `expiresAt` | `datetime(3)` | NO | MUL | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `lastActiveAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3) | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id), `Session_expiresAt_idx`(expiresAt), UNIQUE `Session_sessionToken_key`(sessionToken), `Session_userId_idx`(userId)


### `User` (InnoDB · ~87 rows · 48 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `email` | `varchar(191)` | NO | UNI | - | - |
| `passwordHash` | `varchar(255)` | NO | - | - | - |
| `firstName` | `varchar(191)` | NO | - | - | - |
| `lastName` | `varchar(191)` | NO | - | - | - |
| `phoneNumber` | `varchar(191)` | YES | - | - | - |
| `status` | `enum('ACTIVE','INACTIVE','SUSPENDED','PENDING_VERIFICATION','LOCKED')` | NO | MUL | - | `PENDING_VERIFICATION` |
| `avatarUrl` | `varchar(191)` | YES | - | - | - |
| `twoFactorEnabled` | `tinyint(1)` | NO | - | - | `0` |
| `emailVerified` | `tinyint(1)` | NO | - | - | `0` |
| `phoneVerified` | `tinyint(1)` | NO | - | - | `0` |
| `lastLoginAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `isActive` | `tinyint(1)` | NO | - | - | `1` |
| `mustChangePassword` | `tinyint(1)` | NO | - | - | `0` |


**Indexes:** UNIQUE `PRIMARY`(id), `User_createdAt_idx`(createdAt), UNIQUE `User_email_key`(email), `User_status_idx`(status)


### `UserActivity` (InnoDB · ~18 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `userId` | `varchar(64)` | YES | MUL | - | - |
| `sessionId` | `varchar(128)` | YES | - | - | - |
| `activityType` | `varchar(64)` | NO | MUL | - | - |
| `category` | `varchar(64)` | NO | MUL | - | - |
| `action` | `varchar(128)` | NO | - | - | - |
| `route` | `varchar(255)` | YES | - | - | - |
| `method` | `varchar(16)` | YES | - | - | - |
| `resourceType` | `varchar(64)` | YES | - | - | - |
| `resourceId` | `varchar(128)` | YES | - | - | - |
| `ipAddress` | `varchar(64)` | YES | - | - | - |
| `country` | `varchar(64)` | YES | - | - | - |
| `region` | `varchar(64)` | YES | - | - | - |
| `timezone` | `varchar(64)` | YES | - | - | - |
| `deviceType` | `varchar(32)` | YES | - | - | - |
| `os` | `varchar(32)` | YES | - | - | - |
| `browser` | `varchar(64)` | YES | - | - | - |
| `browserVersion` | `varchar(32)` | YES | - | - | - |
| `userAgent` | `varchar(512)` | YES | - | - | - |
| `status` | `varchar(32)` | NO | - | - | `SUCCESS` |
| `responseStatus` | `int` | NO | - | - | `200` |
| `severity` | `varchar(32)` | NO | - | - | `INFO` |
| `correlationId` | `varchar(64)` | YES | - | - | - |
| `detailsJson` | `longtext` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `idx_useractivity_category`(category), `idx_useractivity_created`(createdAt), `idx_useractivity_type`(activityType), `idx_useractivity_user`(userId), UNIQUE `PRIMARY`(id)


### `UserRole` (InnoDB · ~85 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `roleId` | `varchar(191)` | NO | MUL | - | - |
| `assignedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** UNIQUE `PRIMARY`(id), `UserRole_roleId_idx`(roleId), `UserRole_userId_idx`(userId), UNIQUE `UserRole_userId_roleId_key`(userId,roleId)


### `admin_ops_daily_report_logs` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `report_date` | `date` | NO | MUL | - | - |
| `report_key` | `varchar(64)` | NO | UNI | - | - |
| `trigger_source` | `enum('cron','manual','test')` | NO | - | - | `cron` |
| `recipient_email` | `varchar(255)` | NO | - | - | - |
| `status` | `enum('sent','skipped','failed')` | NO | MUL | - | `sent` |
| `subject` | `varchar(255)` | NO | - | - | - |
| `snapshot_json` | `json` | YES | - | - | - |
| `error_message` | `text` | YES | - | - | - |
| `sent_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ops_daily_report_date`(report_date), `idx_ops_daily_report_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `uk_ops_daily_report_key`(report_key)


### `admin_ops_funding_requests` (InnoDB · ~10 rows · 16 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `request_reference` | `varchar(64)` | NO | UNI | - | - |
| `wallet_id` | `varchar(36)` | NO | MUL | - | - |
| `requested_by` | `varchar(36)` | NO | MUL | - | - |
| `amount` | `decimal(15,2)` | NO | - | - | - |
| `currency` | `varchar(10)` | NO | - | - | `NGN` |
| `reason` | `varchar(1000)` | NO | - | - | - |
| `status` | `enum('PENDING','APPROVED','REJECTED')` | NO | MUL | - | `PENDING` |
| `approved_by` | `varchar(36)` | YES | - | - | - |
| `rejected_by` | `varchar(36)` | YES | - | - | - |
| `funding_source` | `varchar(120)` | YES | - | - | - |
| `funding_reference` | `varchar(120)` | YES | - | - | - |
| `rejection_reason` | `varchar(1000)` | YES | - | - | - |
| `credited_ledger_id` | `varchar(36)` | YES | - | - | - |
| `idempotency_key` | `varchar(100)` | YES | UNI | - | - |
| `reviewed_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_admin_ops_fund_created`(created_at), `idx_admin_ops_fund_requester`(requested_by), `idx_admin_ops_fund_status`(status), `idx_admin_ops_fund_wallet`(wallet_id), UNIQUE `PRIMARY`(id), UNIQUE `uk_admin_ops_fund_idemp`(idempotency_key), UNIQUE `uk_admin_ops_fund_ref`(request_reference)


### `admin_ops_markup_settings` (InnoDB · ~0 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(24)` | NO | PRI | - | - |
| `enabled` | `tinyint(1)` | NO | - | - | `0` |
| `markup_type` | `enum('none','fixed','percentage')` | NO | - | - | `none` |
| `fixed_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `percentage_rate` | `decimal(8,4)` | NO | - | - | `0.0000` |
| `daily_report_enabled` | `tinyint(1)` | NO | - | - | `0` |
| `daily_report_email` | `varchar(255)` | NO | - | - | `admin@hambaktech.com.ng` |
| `daily_report_timezone` | `varchar(64)` | NO | - | - | `Africa/Lagos` |
| `daily_report_time` | `varchar(5)` | NO | - | - | `22:00` |
| `cron_secret_token` | `varchar(64)` | YES | - | - | - |
| `updated_by` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id)


### `admin_ops_service_markups` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `service_key` | `varchar(80)` | NO | PRI | - | - |
| `markup_type` | `enum('inherit','none','fixed','percentage')` | NO | - | - | `inherit` |
| `fixed_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `percentage_rate` | `decimal(8,4)` | NO | - | - | `0.0000` |
| `is_active` | `tinyint(1)` | NO | MUL | - | `1` |
| `updated_by` | `varchar(36)` | YES | - | - | - |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_ops_svc_markup_active`(is_active), UNIQUE `PRIMARY`(service_key)


### `admin_ops_transactions` (InnoDB · ~28 rows · 48 KB data / 144 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `reference` | `varchar(80)` | NO | UNI | - | - |
| `idempotency_key` | `varchar(120)` | YES | UNI | - | - |
| `wallet_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `execution_context` | `varchar(24)` | NO | - | - | `ADMIN_INTERNAL` |
| `domain` | `varchar(32)` | NO | - | - | `verification` |
| `service_key` | `varchar(80)` | NO | MUL | - | - |
| `service_name` | `varchar(160)` | YES | - | - | - |
| `provider_id` | `varchar(60)` | NO | MUL | - | - |
| `provider_service_id` | `varchar(120)` | YES | - | - | - |
| `provider_cost` | `decimal(15,2)` | NO | - | - | `0.00` |
| `markup_type` | `varchar(24)` | NO | - | - | `none` |
| `markup_rate` | `decimal(10,4)` | NO | - | - | `0.0000` |
| `markup_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `total_charged` | `decimal(15,2)` | NO | - | - | `0.00` |
| `actual_provider_cost` | `decimal(15,2)` | YES | - | - | - |
| `currency` | `varchar(10)` | NO | - | - | `NGN` |
| `wallet_debited` | `decimal(15,2)` | NO | - | - | `0.00` |
| `refund_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `provider_cost_refunded` | `decimal(15,2)` | NO | - | - | `0.00` |
| `markup_refunded` | `decimal(15,2)` | NO | - | - | `0.00` |
| `company_profit_realized` | `decimal(15,2)` | NO | - | - | `0.00` |
| `cost_source` | `varchar(64)` | NO | - | - | `provider_service_mapping` |
| `customer_order_table` | `varchar(64)` | YES | MUL | - | - |
| `customer_order_id` | `varchar(64)` | YES | - | - | - |
| `debit_ledger_id` | `varchar(36)` | YES | - | - | - |
| `refund_ledger_id` | `varchar(36)` | YES | - | - | - |
| `status` | `enum('pending','processing','completed','failed','refunded')` | NO | MUL | - | `pending` |
| `masked_identifier` | `varchar(64)` | YES | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_admin_ops_tx_created`(created_at), `idx_admin_ops_tx_order`(customer_order_table,customer_order_id), `idx_admin_ops_tx_provider`(provider_id), `idx_admin_ops_tx_service`(service_key), `idx_admin_ops_tx_status`(status), `idx_admin_ops_tx_user`(user_id), `idx_admin_ops_tx_wallet`(wallet_id), UNIQUE `PRIMARY`(id), UNIQUE `uk_admin_ops_tx_idemp`(idempotency_key), UNIQUE `uk_admin_ops_tx_ref`(reference)


### `admin_ops_wallet_ledger` (InnoDB · ~37 rows · 48 KB data / 128 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `wallet_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `entry_type` | `enum('CREDIT','DEBIT','REFUND','ADJUSTMENT')` | NO | MUL | - | - |
| `amount` | `decimal(15,2)` | NO | - | - | - |
| `balance_before` | `decimal(15,2)` | NO | - | - | - |
| `balance_after` | `decimal(15,2)` | NO | - | - | - |
| `reference` | `varchar(80)` | NO | UNI | - | - |
| `idempotency_key` | `varchar(120)` | YES | UNI | - | - |
| `category` | `varchar(64)` | NO | - | - | - |
| `execution_context` | `varchar(24)` | NO | - | - | `ADMIN_INTERNAL` |
| `provider_id` | `varchar(60)` | YES | - | - | - |
| `service_key` | `varchar(80)` | YES | - | - | - |
| `actor_user_id` | `varchar(36)` | YES | - | - | - |
| `funding_request_id` | `varchar(36)` | YES | MUL | - | - |
| `ops_tx_id` | `varchar(36)` | YES | MUL | - | - |
| `description` | `varchar(500)` | NO | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_admin_ops_ledger_created`(created_at), `idx_admin_ops_ledger_fund`(funding_request_id), `idx_admin_ops_ledger_tx`(ops_tx_id), `idx_admin_ops_ledger_type`(entry_type), `idx_admin_ops_ledger_user`(user_id), `idx_admin_ops_ledger_wallet`(wallet_id), UNIQUE `PRIMARY`(id), UNIQUE `uk_admin_ops_ledger_idemp`(idempotency_key), UNIQUE `uk_admin_ops_ledger_ref`(reference)


### `admin_ops_wallets` (InnoDB · ~0 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | UNI | - | - |
| `wallet_code` | `varchar(40)` | NO | UNI | - | - |
| `balance` | `decimal(15,2)` | NO | - | - | `0.00` |
| `total_approved_funding` | `decimal(15,2)` | NO | - | - | `0.00` |
| `total_expenditure` | `decimal(15,2)` | NO | - | - | `0.00` |
| `total_refunded` | `decimal(15,2)` | NO | - | - | `0.00` |
| `currency` | `varchar(10)` | NO | - | - | `NGN` |
| `status` | `enum('active','frozen','closed')` | NO | MUL | - | `active` |
| `ledger_version` | `int` | NO | - | - | `0` |
| `created_at` | `timestamp` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | NO | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_admin_ops_wallets_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `uk_admin_ops_wallets_code`(wallet_code), UNIQUE `uk_admin_ops_wallets_user`(user_id)


### `audit_logs` (InnoDB · ~746 rows · 320 KB data / 192 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | YES | MUL | - | - |
| `user_email` | `varchar(191)` | YES | - | - | - |
| `actor_role` | `varchar(32)` | YES | - | - | - |
| `action` | `varchar(100)` | NO | MUL | - | - |
| `entity_type` | `varchar(64)` | YES | MUL | - | - |
| `entity_id` | `varchar(128)` | YES | - | - | - |
| `outcome` | `varchar(32)` | YES | MUL | - | - |
| `request_reference` | `varchar(100)` | YES | - | - | - |
| `details` | `json` | YES | - | - | - |
| `ip_address` | `varchar(50)` | YES | - | - | - |
| `user_agent` | `varchar(255)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_audit_action`(action), `idx_audit_created`(created_at), `idx_audit_entity`(entity_type,entity_id), `idx_audit_outcome`(outcome,created_at), `idx_audit_user`(user_id,created_at), UNIQUE `PRIMARY`(id)


### `customer_feature_subscriptions` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(64)` | NO | PRI | - | - |
| `user_id` | `varchar(64)` | NO | MUL | - | - |
| `feature_key` | `varchar(64)` | NO | - | - | - |
| `email` | `varchar(191)` | NO | - | - | - |
| `status` | `varchar(32)` | NO | - | - | `subscribed` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `uniq_user_feature`(user_id,feature_key)


### `customer_messages` (InnoDB · ~19 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `title` | `varchar(191)` | NO | - | - | - |
| `category` | `enum('service','system','security','billing')` | NO | - | - | `system` |
| `body` | `text` | NO | - | - | - |
| `is_read` | `tinyint(1)` | NO | - | - | `0` |
| `reference` | `varchar(100)` | YES | - | - | - |
| `action_label` | `varchar(50)` | YES | - | - | - |
| `action_link` | `varchar(255)` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `event_key` | `varchar(160)` | YES | - | - | - |


**Indexes:** `idx_cm_user`(user_id), UNIQUE `PRIMARY`(id), UNIQUE `uniq_cm_user_event`(user_id,event_key)


### `customer_virtual_accounts` (InnoDB · ~15 rows · 16 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | UNI | - | - |
| `provider` | `varchar(50)` | NO | - | - | `flutterwave` |
| `paystack_customer_code` | `varchar(100)` | YES | MUL | - | - |
| `dedicated_account_id` | `bigint` | YES | MUL | - | - |
| `order_ref` | `varchar(100)` | NO | UNI | - | - |
| `flw_ref` | `varchar(100)` | YES | - | - | - |
| `account_number` | `varchar(30)` | NO | MUL | - | - |
| `account_name` | `varchar(191)` | YES | - | - | - |
| `bank_name` | `varchar(100)` | NO | - | - | - |
| `bank_id` | `int` | YES | - | - | - |
| `bank_slug` | `varchar(80)` | YES | - | - | - |
| `bank_code` | `varchar(50)` | YES | - | - | - |
| `currency` | `varchar(10)` | NO | - | - | `NGN` |
| `account_status` | `enum('active','inactive','pending_approval')` | NO | - | - | `pending_approval` |
| `kyc_validation_status` | `enum('unverified','pending','verified','failed')` | NO | - | - | `unverified` |
| `dva_consent` | `tinyint(1)` | NO | - | - | `0` |
| `dva_consent_at` | `datetime` | YES | - | - | - |
| `assignment_status` | `enum('not_requested','pending','assigned','failed','deactivated')` | NO | - | - | `not_requested` |
| `provisioning_status` | `enum('not_requested','awaiting_customer_info','pending_identification','processing','active','failed','suspended','deactivated','under_review')` | NO | MUL | - | `not_requested` |
| `failure_reason` | `text` | YES | - | - | - |
| `error_code` | `varchar(80)` | YES | - | - | - |
| `total_inflow` | `decimal(15,2)` | NO | - | - | `0.00` |
| `assigned_at` | `datetime` | YES | - | - | - |
| `last_synced_at` | `datetime` | YES | - | - | - |
| `last_funding_at` | `datetime` | YES | - | - | - |
| `raw_assignment_payload` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_va_account`(account_number), `idx_va_dedicated_id`(dedicated_account_id), `idx_va_paystack_customer`(paystack_customer_code), `idx_va_prov_status`(provisioning_status), UNIQUE `order_ref`(order_ref), UNIQUE `PRIMARY`(id), UNIQUE `user_id`(user_id)


### `login_attempts` (InnoDB · ~36 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `identifier` | `varchar(191)` | NO | MUL | - | - |
| `ip_address` | `varchar(45)` | NO | - | - | - |
| `attempt_count` | `int` | NO | - | - | `0` |
| `locked_until` | `datetime` | YES | MUL | - | - |
| `last_attempt_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_la_locked`(locked_until), UNIQUE `PRIMARY`(id), UNIQUE `uq_la_ident_ip`(identifier,ip_address)


### `mfa_challenges` (InnoDB · ~9 rows · 16 KB data / 48 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `challenge_token` | `varchar(128)` | NO | UNI | - | - |
| `method` | `enum('email_otp','totp')` | NO | - | - | `email_otp` |
| `otp_hash` | `varchar(255)` | YES | - | - | - |
| `attempts` | `int` | NO | - | - | `0` |
| `max_attempts` | `int` | NO | - | - | `5` |
| `ip_address` | `varchar(45)` | YES | - | - | - |
| `user_agent` | `varchar(255)` | YES | - | - | - |
| `is_verified` | `tinyint(1)` | NO | - | - | `0` |
| `expires_at` | `datetime` | NO | MUL | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `challenge_token`(challenge_token), `idx_mfa_exp`(expires_at), `idx_mfa_user`(user_id,is_verified), UNIQUE `PRIMARY`(id)


### `password_reset_cooldowns` (InnoDB · ~1 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `identifier_hash` | `char(64)` | NO | PRI | - | - |
| `last_requested_at` | `datetime` | NO | - | - | - |
| `request_count` | `int` | NO | - | - | `1` |
| `expires_at` | `datetime` | NO | MUL | - | - |


**Indexes:** `idx_prc_exp`(expires_at), UNIQUE `PRIMARY`(identifier_hash)


### `password_resets` (InnoDB · ~5 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `email` | `varchar(191)` | NO | MUL | - | - |
| `otp_code` | `varchar(64)` | NO | - | - | `******` |
| `otp_hash` | `varchar(255)` | YES | - | - | - |
| `token` | `varchar(128)` | NO | MUL | - | `` |
| `token_hash` | `varchar(128)` | YES | MUL | - | - |
| `otp_verified` | `tinyint(1)` | NO | - | - | `0` |
| `otp_verified_at` | `datetime` | YES | - | - | - |
| `attempts` | `int` | YES | - | - | `0` |
| `max_attempts` | `int` | NO | - | - | `5` |
| `delivery_channel` | `varchar(32)` | YES | - | - | - |
| `initiated_by_user_id` | `varchar(36)` | YES | - | - | - |
| `reset_mode` | `varchar(32)` | YES | - | - | - |
| `delivered_at` | `datetime` | YES | - | - | - |
| `resent_count` | `int` | NO | - | - | `0` |
| `last_sent_at` | `datetime` | YES | - | - | - |
| `is_used` | `tinyint(1)` | YES | - | - | `0` |
| `expires_at` | `datetime` | NO | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_pr_email`(email), `idx_pr_otp`(email,otp_code), `idx_pr_token`(token), `idx_pr_token_hash`(token_hash), UNIQUE `PRIMARY`(id)


### `permissions` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `name` | `varchar(100)` | NO | UNI | - | - |
| `slug` | `varchar(100)` | NO | UNI | - | - |
| `module` | `varchar(50)` | NO | - | - | - |
| `description` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `name`(name), UNIQUE `PRIMARY`(id), UNIQUE `slug`(slug)


### `pin_reset_requests` (InnoDB · ~1 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `email` | `varchar(191)` | NO | - | - | - |
| `otp_hash` | `varchar(255)` | NO | - | - | - |
| `attempts` | `int` | NO | - | - | `0` |
| `max_attempts` | `int` | NO | - | - | `5` |
| `is_used` | `tinyint(1)` | NO | - | - | `0` |
| `expires_at` | `datetime` | NO | MUL | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_prr_exp`(expires_at), `idx_prr_user`(user_id,is_used), UNIQUE `PRIMARY`(id)


### `role_dashboard_configs` (InnoDB · ~7 rows · 128 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `dashboard_key` | `varchar(64)` | NO | PRI | - | - |
| `category` | `enum('portal','console')` | NO | - | - | `portal` |
| `draft_config` | `json` | NO | - | - | - |
| `published_config` | `json` | NO | - | - | - |
| `has_unpublished_changes` | `tinyint(1)` | NO | - | - | `0` |
| `updated_by` | `varchar(191)` | YES | - | - | - |
| `published_by` | `varchar(191)` | YES | - | - | - |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `published_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(dashboard_key)


### `role_permissions` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `role_id` | `varchar(36)` | NO | PRI | - | - |
| `permission_id` | `varchar(36)` | NO | PRI | - | - |


**Indexes:** `fk_rp_perm`(permission_id), UNIQUE `PRIMARY`(role_id,permission_id)


### `roles` (InnoDB · ~8 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `name` | `varchar(50)` | NO | UNI | - | - |
| `slug` | `varchar(50)` | NO | UNI | - | - |
| `description` | `text` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `name`(name), UNIQUE `PRIMARY`(id), UNIQUE `slug`(slug)


### `staff_accounts` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | UNI | - | - |
| `department` | `varchar(100)` | NO | - | - | - |
| `access_level` | `enum('analyst','manager','executive','superadmin')` | NO | - | - | `analyst` |
| `can_fund_wallets` | `tinyint(1)` | NO | - | - | `0` |
| `can_modify_rates` | `tinyint(1)` | NO | - | - | `0` |
| `can_suspend_users` | `tinyint(1)` | NO | - | - | `0` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `user_id`(user_id)


### `user_mfa_configs` (InnoDB · ~1 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `user_id` | `varchar(36)` | NO | PRI | - | - |
| `totp_secret_encrypted` | `text` | YES | - | - | - |
| `totp_enabled` | `tinyint(1)` | NO | - | - | `0` |
| `email_otp_enabled` | `tinyint(1)` | NO | - | - | `0` |
| `recovery_codes_hash` | `json` | YES | - | - | - |
| `enabled_at` | `datetime` | YES | - | - | - |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `PRIMARY`(user_id)


### `user_profiles` (InnoDB · ~40 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `user_id` | `varchar(36)` | NO | PRI | - | - |
| `nin` | `varchar(20)` | YES | MUL | - | - |
| `bvn` | `varchar(20)` | YES | MUL | - | - |
| `address` | `text` | YES | - | - | - |
| `state` | `varchar(100)` | YES | - | - | - |
| `lga` | `varchar(100)` | YES | - | - | - |
| `bio` | `text` | YES | - | - | - |
| `notification_preferences` | `json` | YES | - | - | - |
| `security_settings` | `json` | YES | - | - | - |
| `assigned_permissions` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `date_of_birth` | `varchar(32)` | YES | - | - | - |
| `dva_consent` | `tinyint(1)` | NO | - | - | `0` |
| `dva_consent_at` | `datetime` | YES | - | - | - |
| `dva_bank_code` | `varchar(30)` | YES | - | - | - |
| `dva_bank_account_last4` | `varchar(10)` | YES | - | - | - |


**Indexes:** `idx_user_bvn`(bvn), `idx_user_nin`(nin), UNIQUE `PRIMARY`(user_id)


### `user_sessions` (InnoDB · ~413 rows · 208 KB data / 144 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `jti` | `varchar(64)` | NO | UNI | - | - |
| `token_version` | `int` | NO | - | - | `1` |
| `ip_address` | `varchar(45)` | YES | - | - | - |
| `user_agent` | `varchar(255)` | YES | - | - | - |
| `device_label` | `varchar(120)` | YES | - | - | - |
| `is_revoked` | `tinyint(1)` | NO | - | - | `0` |
| `revoked_reason` | `varchar(120)` | YES | - | - | - |
| `revoked_at` | `datetime` | YES | - | - | - |
| `last_seen_at` | `datetime` | YES | - | - | - |
| `expires_at` | `datetime` | NO | MUL | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_us_exp`(expires_at), `idx_us_user`(user_id,is_revoked), UNIQUE `jti`(jti), UNIQUE `PRIMARY`(id)


### `users` (InnoDB · ~56 rows · 48 KB data / 80 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `email` | `varchar(191)` | NO | UNI | - | - |
| `password_hash` | `varchar(255)` | NO | - | - | - |
| `full_name` | `varchar(191)` | NO | - | - | - |
| `phone_number` | `varchar(30)` | NO | MUL | - | - |
| `role` | `varchar(32)` | NO | MUL | - | `customer` |
| `assigned_dashboard` | `varchar(32)` | YES | - | - | - |
| `wallet_balance` | `decimal(15,2)` | NO | - | - | `0.00` |
| `kyc_status` | `enum('unverified','pending','verified','rejected')` | NO | - | - | `unverified` |
| `tier` | `int` | NO | - | - | `1` |
| `referral_code` | `varchar(50)` | NO | UNI | - | - |
| `status` | `enum('active','suspended')` | NO | MUL | - | `active` |
| `avatar_url` | `varchar(500)` | YES | - | - | - |
| `transaction_pin_hash` | `varchar(255)` | YES | - | - | - |
| `email_verified` | `tinyint(1)` | NO | - | - | `0` |
| `email_verification_required` | `tinyint(1)` | NO | - | - | `0` |
| `email_verified_at` | `datetime` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |
| `kyc_level` | `int` | NO | - | - | `1` |
| `phone_normalized` | `varchar(32)` | YES | - | - | - |
| `token_version` | `int` | NO | - | - | `1` |
| `assigned_permissions` | `text` | YES | - | - | - |
| `referred_by_user_id` | `varchar(36)` | YES | - | - | - |
| `referral_source` | `varchar(64)` | YES | - | - | - |
| `referral_campaign_code` | `varchar(64)` | YES | - | - | - |
| `referral_bound_at` | `datetime` | YES | - | - | - |
| `pin_failed_attempts` | `int` | NO | - | - | `0` |
| `pin_locked_until` | `datetime` | YES | - | - | - |
| `pin_set_at` | `datetime` | YES | - | - | - |
| `pin_updated_by_admin_at` | `datetime` | YES | - | - | - |
| `mfa_enabled` | `tinyint(1)` | NO | - | - | `0` |
| `mfa_method` | `varchar(24)` | NO | - | - | `email_otp` |
| `last_login_at` | `datetime` | YES | - | - | - |
| `last_login_ip` | `varchar(45)` | YES | - | - | - |
| `must_change_password` | `tinyint(1)` | NO | - | - | `0` |
| `password_reset_required_at` | `datetime` | YES | - | - | - |
| `password_reset_by` | `varchar(36)` | YES | - | - | - |
| `password_last_changed_at` | `datetime` | YES | - | - | - |


**Indexes:** UNIQUE `email`(email), `idx_user_phone`(phone_number), `idx_user_role`(role), `idx_user_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `referral_code`(referral_code)



---

## Domain: Wallets, Payments & Ledger (11 objects)


### `Payment` (InnoDB · ~0 rows · 16 KB data / 160 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `paymentNumber` | `varchar(191)` | NO | UNI | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `orderId` | `varchar(191)` | YES | MUL | - | - |
| `walletId` | `varchar(191)` | YES | MUL | - | - |
| `amountKobo` | `bigint` | NO | - | - | - |
| `currency` | `varchar(191)` | NO | - | - | `NGN` |
| `status` | `varchar(191)` | NO | MUL | - | `pending` |
| `provider` | `varchar(191)` | NO | - | - | - |
| `reference` | `varchar(191)` | NO | UNI | - | - |
| `providerReference` | `varchar(191)` | YES | - | - | - |
| `paymentMethod` | `varchar(191)` | YES | - | - | - |
| `idempotencyKey` | `varchar(191)` | YES | UNI | - | - |
| `metadataJson` | `json` | YES | - | - | - |
| `paidAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** `Payment_createdAt_idx`(createdAt), UNIQUE `Payment_idempotencyKey_key`(idempotencyKey), `Payment_orderId_idx`(orderId), UNIQUE `Payment_paymentNumber_key`(paymentNumber), UNIQUE `Payment_reference_key`(reference), `Payment_status_createdAt_idx`(status,createdAt), `Payment_status_idx`(status), `Payment_userId_idx`(userId), `Payment_walletId_idx`(walletId), UNIQUE `PRIMARY`(id)


### `PaymentAttempt` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `walletId` | `varchar(191)` | YES | MUL | - | - |
| `userId` | `varchar(191)` | NO | MUL | - | - |
| `reference` | `varchar(191)` | NO | UNI | - | - |
| `amountKobo` | `bigint` | NO | - | - | - |
| `provider` | `varchar(191)` | NO | - | - | - |
| `status` | `varchar(191)` | NO | - | - | - |
| `providerReference` | `varchar(191)` | YES | - | - | - |
| `metadataJson` | `json` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `verifiedAt` | `datetime(3)` | YES | - | - | - |


**Indexes:** UNIQUE `PaymentAttempt_reference_key`(reference), `PaymentAttempt_userId_idx`(userId), `PaymentAttempt_walletId_fkey`(walletId), UNIQUE `PRIMARY`(id)


### `PaymentTransaction` (InnoDB · ~0 rows · 16 KB data / 0 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `orderId` | `varchar(191)` | YES | - | - | - |
| `gateway` | `varchar(191)` | NO | - | - | - |
| `gatewayReference` | `varchar(191)` | NO | MUL | - | - |
| `amountKobo` | `bigint` | NO | - | - | - |
| `currency` | `varchar(191)` | NO | - | - | `NGN` |
| `status` | `varchar(191)` | NO | - | - | - |
| `paymentMethod` | `varchar(191)` | YES | - | - | - |
| `paidAt` | `datetime(3)` | YES | - | - | - |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |


**Indexes:** `PaymentTransaction_gatewayReference_idx`(gatewayReference,status), UNIQUE `PRIMARY`(id)


### `PaymentWebhook` (InnoDB · ~0 rows · 16 KB data / 16 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `provider` | `varchar(191)` | NO | MUL | - | - |
| `event` | `varchar(191)` | NO | - | - | - |
| `payloadJson` | `json` | NO | - | - | - |
| `signature` | `varchar(191)` | NO | - | - | - |
| `isProcessed` | `tinyint(1)` | NO | - | - | `0` |
| `receivedAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |


**Indexes:** `PaymentWebhook_provider_event_idx`(provider,event), UNIQUE `PRIMARY`(id)


### `Wallet` (InnoDB · ~85 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(191)` | NO | PRI | - | - |
| `userId` | `varchar(191)` | NO | UNI | - | - |
| `currency` | `varchar(191)` | NO | - | - | `NGN` |
| `availableBalanceKobo` | `bigint` | NO | - | - | `0` |
| `ledgerBalanceKobo` | `bigint` | NO | - | - | `0` |
| `isSuspended` | `tinyint(1)` | NO | - | - | `0` |
| `dailySpendLimitKobo` | `bigint` | NO | - | - | `10000000` |
| `createdAt` | `datetime(3)` | NO | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP(3)` |
| `updatedAt` | `datetime(3)` | NO | - | - | - |
| `balanceKobo` | `bigint` | NO | - | - | `0` |
| `isLocked` | `tinyint(1)` | NO | - | - | `0` |


**Indexes:** UNIQUE `PRIMARY`(id), UNIQUE `Wallet_userId_key`(userId)


### `manual_funding_requests` (InnoDB · ~0 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `amount` | `decimal(15,2)` | NO | - | - | - |
| `bank_name` | `varchar(100)` | NO | - | - | - |
| `account_number` | `varchar(50)` | NO | - | - | - |
| `payment_reference` | `varchar(100)` | YES | - | - | - |
| `payment_date` | `date` | YES | - | - | - |
| `payment_method` | `varchar(50)` | NO | - | - | `Bank Transfer` |
| `depositor_name` | `varchar(191)` | NO | - | - | - |
| `remarks` | `text` | YES | - | - | - |
| `teller_proof_url` | `varchar(500)` | YES | - | - | - |
| `proof_filename` | `varchar(255)` | YES | - | - | - |
| `status` | `enum('pending','approved','rejected')` | NO | MUL | - | `pending` |
| `admin_notes` | `text` | YES | - | - | - |
| `reviewed_by` | `varchar(36)` | YES | - | - | - |
| `reviewed_at` | `timestamp` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_manual_status`(status), `idx_manual_user`(user_id), UNIQUE `PRIMARY`(id)


### `payment_records` (InnoDB · ~70 rows · 144 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `gateway` | `varchar(50)` | NO | - | - | - |
| `reference` | `varchar(100)` | NO | UNI | - | - |
| `amount` | `decimal(15,2)` | NO | - | - | - |
| `fee` | `decimal(15,2)` | NO | - | - | `0.00` |
| `status` | `enum('pending','successful','failed','abandoned')` | NO | MUL | - | `pending` |
| `paid_at` | `timestamp` | YES | - | - | - |
| `raw_response` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `fk_payment_user`(user_id), `idx_payment_ref`(reference), `idx_payment_status`(status), UNIQUE `PRIMARY`(id), UNIQUE `reference`(reference)


### `paystack_dva_settlements` (InnoDB · ~0 rows · 16 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | YES | MUL | - | - |
| `virtual_account_id` | `varchar(36)` | YES | - | - | - |
| `paystack_reference` | `varchar(120)` | NO | UNI | - | - |
| `paystack_transaction_id` | `bigint` | YES | - | - | - |
| `dedicated_account_id` | `bigint` | YES | - | - | - |
| `account_number` | `varchar(30)` | NO | MUL | - | - |
| `paystack_customer_code` | `varchar(100)` | YES | - | - | - |
| `gross_amount` | `decimal(15,2)` | NO | - | - | - |
| `paystack_fee` | `decimal(15,2)` | NO | - | - | `0.00` |
| `customer_borne_fee` | `decimal(15,2)` | NO | - | - | `0.00` |
| `merchant_borne_fee` | `decimal(15,2)` | NO | - | - | `0.00` |
| `net_credit_amount` | `decimal(15,2)` | NO | - | - | - |
| `net_settlement_amount` | `decimal(15,2)` | NO | - | - | `0.00` |
| `fee_bearer` | `enum('customer','merchant')` | NO | - | - | `customer` |
| `fee_confirmed` | `tinyint(1)` | NO | - | - | `0` |
| `currency` | `varchar(10)` | NO | - | - | `NGN` |
| `sender_bank` | `varchar(120)` | YES | - | - | - |
| `sender_account_name` | `varchar(191)` | YES | - | - | - |
| `sender_account_number_masked` | `varchar(40)` | YES | - | - | - |
| `session_id` | `varchar(120)` | YES | - | - | - |
| `settlement_status` | `enum('settled','under_review','failed','disputed','reversed')` | NO | MUL | - | `settled` |
| `quarantine_reason` | `varchar(120)` | YES | - | - | - |
| `wallet_transaction_id` | `varchar(36)` | YES | - | - | - |
| `reversal_transaction_id` | `varchar(36)` | YES | - | - | - |
| `reversal_reference` | `varchar(120)` | YES | - | - | - |
| `reversal_reason` | `varchar(255)` | YES | - | - | - |
| `dispute_status` | `varchar(60)` | YES | - | - | - |
| `dispute_reference` | `varchar(120)` | YES | - | - | - |
| `settled_at` | `datetime` | YES | - | - | - |
| `reversed_at` | `datetime` | YES | - | - | - |
| `resolved_by` | `varchar(36)` | YES | - | - | - |
| `resolved_at` | `datetime` | YES | - | - | - |
| `raw_payload` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_dva_settle_acc`(account_number), `idx_dva_settle_status`(settlement_status), `idx_dva_settle_user`(user_id,created_at), UNIQUE `paystack_reference`(paystack_reference), UNIQUE `PRIMARY`(id)


### `transactions` (InnoDB · ~130 rows · 160 KB data / 96 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `type` | `enum('credit','debit')` | NO | - | - | - |
| `amount` | `decimal(15,2)` | NO | - | - | - |
| `balance_before` | `decimal(15,2)` | NO | - | - | - |
| `balance_after` | `decimal(15,2)` | NO | - | - | - |
| `category` | `varchar(50)` | NO | MUL | - | - |
| `reference` | `varchar(100)` | NO | UNI | - | - |
| `idempotency_key` | `varchar(100)` | YES | UNI | - | - |
| `gateway` | `enum('flutterwave','paystack','manual_transfer','internal')` | NO | - | - | `internal` |
| `status` | `enum('successful','pending','failed')` | NO | - | - | `pending` |
| `description` | `text` | NO | - | - | - |
| `metadata` | `json` | YES | - | - | - |
| `created_at` | `timestamp` | YES | MUL | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** UNIQUE `idempotency_key`(idempotency_key), `idx_tx_cat_status_created`(category,status,created_at), `idx_tx_category`(category), `idx_tx_created`(created_at), `idx_tx_user_status`(user_id,status), UNIQUE `PRIMARY`(id), UNIQUE `reference`(reference)


### `wallet_ledger` (InnoDB · ~114 rows · 48 KB data / 64 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `wallet_id` | `varchar(36)` | NO | MUL | - | - |
| `user_id` | `varchar(36)` | NO | MUL | - | - |
| `entry_type` | `enum('CREDIT','DEBIT')` | NO | - | - | - |
| `amount` | `decimal(15,2)` | NO | - | - | - |
| `balance_before` | `decimal(15,2)` | NO | - | - | - |
| `balance_after` | `decimal(15,2)` | NO | - | - | - |
| `reference` | `varchar(100)` | NO | UNI | - | - |
| `category` | `varchar(50)` | NO | - | - | - |
| `description` | `text` | NO | - | - | - |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |


**Indexes:** `fk_ledger_wallet`(wallet_id), `idx_ledger_ref`(reference), `idx_ledger_user_created`(user_id,created_at), UNIQUE `PRIMARY`(id), UNIQUE `reference`(reference)


### `wallets` (InnoDB · ~56 rows · 16 KB data / 32 KB idx)

| Column | Type | Null | Key | Extra | Default |
|---|---|---|---|---|---|
| `id` | `varchar(36)` | NO | PRI | - | - |
| `user_id` | `varchar(36)` | NO | UNI | - | - |
| `balance` | `decimal(15,2)` | NO | MUL | - | `0.00` |
| `currency` | `varchar(10)` | NO | - | - | `NGN` |
| `ledger_version` | `bigint` | NO | - | - | `0` |
| `status` | `enum('active','frozen','closed')` | NO | - | - | `active` |
| `created_at` | `timestamp` | YES | - | DEFAULT_GENERATED | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamp` | YES | - | DEFAULT_GENERATED on update CURRENT_TIMESTAMP | `CURRENT_TIMESTAMP` |


**Indexes:** `idx_wallet_balance`(balance), UNIQUE `PRIMARY`(id), UNIQUE `user_id`(user_id)

