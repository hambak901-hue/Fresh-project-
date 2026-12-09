-- ==============================================================================
-- HAMBAK TECH ACADEMY (HTDA) — COMPLETE LMS UPGRADE MIGRATION (PHASE 2)
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+ (InnoDB, utf8mb4_unicode_ci)
--
-- NON-NEGOTIABLE GUARANTEES:
--   1. 100% Procedure-Free SQL (zero CREATE PROCEDURE / FUNCTION / TRIGGER).
--   2. Zero destructive DROP, TRUNCATE, DELETE, or overwrite on existing data.
--   3. Preserves all 12 courses (htda_01..htda_12), applications, users, wallets,
--      and legacy Student IDs (HTDA/2026/0001, HTDA/2026/0002).
--   4. Fully idempotent and safe to re-run.
-- ==============================================================================

-- 1. Safely extend academy_courses with LMS delivery, grading & installment rules
SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_courses' AND COLUMN_NAME = 'delivery_modes');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_courses ADD COLUMN delivery_modes VARCHAR(120) NOT NULL DEFAULT ''physical,online,hybrid'' AFTER curriculum_outline', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_courses' AND COLUMN_NAME = 'prerequisites');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_courses ADD COLUMN prerequisites TEXT NULL AFTER delivery_modes', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_courses' AND COLUMN_NAME = 'requirements_text');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_courses ADD COLUMN requirements_text TEXT NULL AFTER prerequisites', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_courses' AND COLUMN_NAME = 'passing_score_percent');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_courses ADD COLUMN passing_score_percent DECIMAL(5,2) NOT NULL DEFAULT 60.00 AFTER requirements_text', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_courses' AND COLUMN_NAME = 'min_attendance_percent');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_courses ADD COLUMN min_attendance_percent DECIMAL(5,2) NOT NULL DEFAULT 75.00 AFTER passing_score_percent', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_courses' AND COLUMN_NAME = 'min_lesson_completion_percent');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_courses ADD COLUMN min_lesson_completion_percent DECIMAL(5,2) NOT NULL DEFAULT 80.00 AFTER min_attendance_percent', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_courses' AND COLUMN_NAME = 'installment_allowed');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_courses ADD COLUMN installment_allowed TINYINT(1) NOT NULL DEFAULT 1 AFTER min_lesson_completion_percent', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_courses' AND COLUMN_NAME = 'installment_min_percent');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_courses ADD COLUMN installment_min_percent DECIMAL(5,2) NOT NULL DEFAULT 50.00 AFTER installment_allowed', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Safely extend academy_students with cohort, instructor, tuition & progress snapshots
SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_students' AND COLUMN_NAME = 'cohort_id');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_students ADD COLUMN cohort_id VARCHAR(36) NULL AFTER course_id', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_students' AND COLUMN_NAME = 'instructor_id');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_students ADD COLUMN instructor_id VARCHAR(36) NULL AFTER cohort_id', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_students' AND COLUMN_NAME = 'delivery_mode');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_students ADD COLUMN delivery_mode VARCHAR(32) NOT NULL DEFAULT ''physical'' AFTER instructor_id', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_students' AND COLUMN_NAME = 'tuition_total');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_students ADD COLUMN tuition_total DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER delivery_mode', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_students' AND COLUMN_NAME = 'tuition_paid');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_students ADD COLUMN tuition_paid DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER tuition_total', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_students' AND COLUMN_NAME = 'overall_progress_percent');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_students ADD COLUMN overall_progress_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER tuition_paid', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_students' AND COLUMN_NAME = 'attendance_percent');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_students ADD COLUMN attendance_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER overall_progress_percent', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_students' AND COLUMN_NAME = 'assessment_average_percent');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_students ADD COLUMN assessment_average_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER attendance_percent', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

SET @col_exists := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academy_students' AND COLUMN_NAME = 'certificate_eligible');
SET @sql_stmt := IF(@col_exists = 0, 'ALTER TABLE academy_students ADD COLUMN certificate_eligible TINYINT(1) NOT NULL DEFAULT 0 AFTER assessment_average_percent', 'SELECT 1');
PREPARE s FROM @sql_stmt; EXECUTE s; DEALLOCATE PREPARE s;

-- 3. Instructors Registry
CREATE TABLE IF NOT EXISTS academy_instructors (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NULL,
    instructor_code VARCHAR(40) NOT NULL UNIQUE,
    full_name VARCHAR(191) NOT NULL,
    email VARCHAR(191) NOT NULL,
    phone VARCHAR(32) NULL,
    whatsapp_number VARCHAR(32) NULL,
    specialization VARCHAR(191) NULL,
    qualifications TEXT NULL,
    bio TEXT NULL,
    avatar_url VARCHAR(500) NULL,
    status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_ai_user (user_id),
    INDEX idx_ai_email (email),
    INDEX idx_ai_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Cohorts & Class Management
CREATE TABLE IF NOT EXISTS academy_cohorts (
    id VARCHAR(36) PRIMARY KEY,
    course_id VARCHAR(36) NOT NULL,
    instructor_id VARCHAR(36) NULL,
    cohort_code VARCHAR(64) NOT NULL UNIQUE,
    title VARCHAR(191) NOT NULL,
    delivery_mode ENUM('physical', 'online', 'hybrid') NOT NULL DEFAULT 'physical',
    campus_venue VARCHAR(255) NULL,
    online_meeting_link VARCHAR(500) NULL,
    schedule_summary VARCHAR(255) NULL,
    timetable_json JSON NULL,
    start_date DATE NULL,
    end_date DATE NULL,
    capacity INT NOT NULL DEFAULT 30,
    status ENUM('upcoming', 'active', 'completed', 'archived') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_acoh_course (course_id, status),
    INDEX idx_acoh_instr (instructor_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Timetable Sessions
CREATE TABLE IF NOT EXISTS academy_timetable_sessions (
    id VARCHAR(36) PRIMARY KEY,
    cohort_id VARCHAR(36) NOT NULL,
    course_id VARCHAR(36) NOT NULL,
    instructor_id VARCHAR(36) NULL,
    day_of_week ENUM('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday') NOT NULL DEFAULT 'Monday',
    session_date DATE NULL,
    start_time VARCHAR(16) NOT NULL DEFAULT '09:00',
    end_time VARCHAR(16) NOT NULL DEFAULT '12:00',
    topic VARCHAR(255) NOT NULL,
    delivery_mode ENUM('physical', 'online', 'hybrid') NOT NULL DEFAULT 'physical',
    venue_or_link VARCHAR(500) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_ats_cohort (cohort_id, day_of_week),
    INDEX idx_ats_instr (instructor_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Curriculum Modules & Topics/Lessons
CREATE TABLE IF NOT EXISTS academy_modules (
    id VARCHAR(36) PRIMARY KEY,
    course_id VARCHAR(36) NOT NULL,
    title VARCHAR(191) NOT NULL,
    subject_area VARCHAR(120) NULL,
    description TEXT NULL,
    sort_order INT NOT NULL DEFAULT 1,
    is_published TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_am_course (course_id, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academy_lessons (
    id VARCHAR(36) PRIMARY KEY,
    module_id VARCHAR(36) NOT NULL,
    course_id VARCHAR(36) NOT NULL,
    title VARCHAR(191) NOT NULL,
    topic_name VARCHAR(191) NULL,
    content_type ENUM('text', 'video', 'pdf', 'practical', 'mixed') NOT NULL DEFAULT 'text',
    body_content MEDIUMTEXT NULL,
    video_url VARCHAR(500) NULL,
    resource_file_path VARCHAR(500) NULL,
    resource_file_name VARCHAR(255) NULL,
    duration_mins INT NOT NULL DEFAULT 45,
    sort_order INT NOT NULL DEFAULT 1,
    is_published TINYINT(1) NOT NULL DEFAULT 1,
    created_by VARCHAR(36) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_al_module (module_id, sort_order),
    INDEX idx_al_course (course_id, is_published)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academy_lesson_progress (
    id VARCHAR(36) PRIMARY KEY,
    student_id VARCHAR(36) NOT NULL,
    lesson_id VARCHAR(36) NOT NULL,
    course_id VARCHAR(36) NOT NULL,
    status ENUM('not_started', 'in_progress', 'completed') NOT NULL DEFAULT 'not_started',
    progress_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    time_spent_mins INT NOT NULL DEFAULT 0,
    completed_at DATETIME NULL,
    last_accessed_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_alp_student_lesson (student_id, lesson_id),
    INDEX idx_alp_student_course (student_id, course_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Practical Learning: Computer Labs, Workstations & Bookings
CREATE TABLE IF NOT EXISTS academy_labs (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    room_code VARCHAR(40) NOT NULL UNIQUE,
    location VARCHAR(191) NULL,
    capacity INT NOT NULL DEFAULT 20,
    equipment_summary TEXT NULL,
    status ENUM('active', 'maintenance', 'inactive') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academy_workstations (
    id VARCHAR(36) PRIMARY KEY,
    lab_id VARCHAR(36) NOT NULL,
    asset_tag VARCHAR(64) NOT NULL UNIQUE,
    label VARCHAR(120) NOT NULL,
    specs VARCHAR(255) NULL,
    status ENUM('available', 'maintenance', 'retired') NOT NULL DEFAULT 'available',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_aw_lab (lab_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academy_practical_bookings (
    id VARCHAR(36) PRIMARY KEY,
    workstation_id VARCHAR(36) NOT NULL,
    lab_id VARCHAR(36) NOT NULL,
    student_id VARCHAR(36) NOT NULL,
    cohort_id VARCHAR(36) NULL,
    lesson_id VARCHAR(36) NULL,
    booking_date DATE NOT NULL,
    slot_label VARCHAR(64) NOT NULL,
    purpose VARCHAR(255) NULL,
    status ENUM('booked', 'checked_in', 'completed', 'cancelled', 'no_show') NOT NULL DEFAULT 'booked',
    completion_notes TEXT NULL,
    verified_by VARCHAR(36) NULL,
    verified_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_apb_student (student_id, booking_date),
    INDEX idx_apb_slot (workstation_id, booking_date, slot_label, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Assessments (Assignments, Quizzes, Exams) & Student Submissions
CREATE TABLE IF NOT EXISTS academy_assessments (
    id VARCHAR(36) PRIMARY KEY,
    course_id VARCHAR(36) NOT NULL,
    cohort_id VARCHAR(36) NULL,
    module_id VARCHAR(36) NULL,
    instructor_id VARCHAR(36) NULL,
    assessment_type ENUM('assignment', 'quiz', 'exam') NOT NULL DEFAULT 'assignment',
    title VARCHAR(191) NOT NULL,
    instructions TEXT NULL,
    questions_json JSON NULL,
    max_score DECIMAL(8,2) NOT NULL DEFAULT 100.00,
    passing_score DECIMAL(8,2) NOT NULL DEFAULT 60.00,
    weight_percent DECIMAL(5,2) NOT NULL DEFAULT 100.00,
    duration_mins INT NULL,
    due_at DATETIME NULL,
    is_published TINYINT(1) NOT NULL DEFAULT 1,
    allow_resubmit TINYINT(1) NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_aa_course (course_id, cohort_id, is_published)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academy_submissions (
    id VARCHAR(36) PRIMARY KEY,
    assessment_id VARCHAR(36) NOT NULL,
    student_id VARCHAR(36) NOT NULL,
    answers_json JSON NULL,
    text_response MEDIUMTEXT NULL,
    attachment_path VARCHAR(500) NULL,
    attachment_name VARCHAR(255) NULL,
    auto_score DECIMAL(8,2) NULL,
    manual_score DECIMAL(8,2) NULL,
    final_score DECIMAL(8,2) NULL,
    max_score DECIMAL(8,2) NOT NULL DEFAULT 100.00,
    feedback TEXT NULL,
    status ENUM('draft', 'submitted', 'graded', 'returned') NOT NULL DEFAULT 'submitted',
    started_at DATETIME NULL,
    submitted_at DATETIME NULL,
    graded_by VARCHAR(36) NULL,
    graded_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_as_assess_student (assessment_id, student_id),
    INDEX idx_as_student (student_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Attendance Register
CREATE TABLE IF NOT EXISTS academy_attendance (
    id VARCHAR(36) PRIMARY KEY,
    cohort_id VARCHAR(36) NOT NULL,
    class_date DATE NOT NULL,
    session_topic VARCHAR(255) NULL,
    student_id VARCHAR(36) NOT NULL,
    status ENUM('present', 'absent', 'late', 'excused') NOT NULL DEFAULT 'present',
    notes VARCHAR(255) NULL,
    marked_by VARCHAR(36) NULL,
    marked_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_aatt_session_student (cohort_id, class_date, student_id),
    INDEX idx_aatt_student (student_id, class_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Tuition Invoices & Payment Ledger
CREATE TABLE IF NOT EXISTS academy_tuition_invoices (
    id VARCHAR(36) PRIMARY KEY,
    invoice_no VARCHAR(64) NOT NULL UNIQUE,
    student_id VARCHAR(36) NOT NULL,
    application_id VARCHAR(36) NULL,
    course_id VARCHAR(36) NOT NULL,
    cohort_id VARCHAR(36) NULL,
    total_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    paid_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    balance_due DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    installment_allowed TINYINT(1) NOT NULL DEFAULT 1,
    min_initial_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
    due_date DATE NULL,
    status ENUM('unpaid', 'partially_paid', 'paid', 'waived') NOT NULL DEFAULT 'unpaid',
    notes TEXT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_ati_student_course (student_id, course_id),
    INDEX idx_ati_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS academy_payments (
    id VARCHAR(36) PRIMARY KEY,
    invoice_id VARCHAR(36) NOT NULL,
    student_id VARCHAR(36) NOT NULL,
    user_id VARCHAR(36) NULL,
    course_id VARCHAR(36) NOT NULL,
    payment_ref VARCHAR(100) NOT NULL UNIQUE,
    receipt_no VARCHAR(64) NOT NULL UNIQUE,
    idempotency_key VARCHAR(120) NULL,
    amount DECIMAL(15,2) NOT NULL,
    channel ENUM('wallet', 'paystack', 'bank_transfer', 'manual') NOT NULL DEFAULT 'wallet',
    wallet_transaction_id VARCHAR(64) NULL,
    gateway_reference VARCHAR(120) NULL,
    proof_file_path VARCHAR(500) NULL,
    payer_name VARCHAR(191) NULL,
    notes TEXT NULL,
    status ENUM('pending', 'confirmed', 'rejected', 'refunded') NOT NULL DEFAULT 'pending',
    verified_by VARCHAR(36) NULL,
    verified_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_apay_idem (idempotency_key),
    INDEX idx_apay_student (student_id, created_at),
    INDEX idx_apay_invoice (invoice_id, status),
    INDEX idx_apay_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. Formal Certificates & Public QR Verification
CREATE TABLE IF NOT EXISTS academy_certificates (
    id VARCHAR(36) PRIMARY KEY,
    certificate_no VARCHAR(64) NOT NULL UNIQUE,
    student_id VARCHAR(36) NOT NULL,
    course_id VARCHAR(36) NOT NULL,
    cohort_id VARCHAR(36) NULL,
    qr_token VARCHAR(128) NOT NULL UNIQUE,
    student_name_snapshot VARCHAR(191) NOT NULL,
    course_title_snapshot VARCHAR(191) NOT NULL,
    grade_label VARCHAR(40) NOT NULL DEFAULT 'Pass',
    final_score DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    attendance_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    completion_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    issued_by VARCHAR(36) NULL,
    issued_at DATETIME NOT NULL,
    status ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
    revoked_by VARCHAR(36) NULL,
    revoked_at DATETIME NULL,
    revoke_reason TEXT NULL,
    override_eligibility TINYINT(1) NOT NULL DEFAULT 0,
    override_reason TEXT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_acert_student (student_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. Academy Announcements & Communication Log
CREATE TABLE IF NOT EXISTS academy_announcements (
    id VARCHAR(36) PRIMARY KEY,
    course_id VARCHAR(36) NULL,
    cohort_id VARCHAR(36) NULL,
    target_role ENUM('all', 'student', 'instructor') NOT NULL DEFAULT 'all',
    title VARCHAR(191) NOT NULL,
    message TEXT NOT NULL,
    priority ENUM('normal', 'important', 'urgent') NOT NULL DEFAULT 'normal',
    send_in_app TINYINT(1) NOT NULL DEFAULT 1,
    send_email TINYINT(1) NOT NULL DEFAULT 0,
    whatsapp_broadcast_text TEXT NULL,
    created_by VARCHAR(36) NULL,
    created_by_name VARCHAR(191) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_aann_scope (course_id, cohort_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
