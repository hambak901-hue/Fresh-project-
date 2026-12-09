-- ==============================================================================
-- HAMBAK TECH ACADEMY (HTDA) — COMPLETE LMS PHASE 2 SAFE ROLLBACK MIGRATION
-- Target Engine: MySQL 8.0+ / MariaDB 10.11+
--
-- Procedure-free rollback of newly introduced Phase 2 LMS tables ONLY.
-- Preserves all Phase 1 tables, courses (htda_01..htda_12), applications,
-- students (HTDA/2026/0001, HTDA/2026/0002), users, wallets, and ledger rows.
-- ==============================================================================

DROP TABLE IF EXISTS academy_announcements;
DROP TABLE IF EXISTS academy_certificates;
DROP TABLE IF EXISTS academy_payments;
DROP TABLE IF EXISTS academy_tuition_invoices;
DROP TABLE IF EXISTS academy_attendance;
DROP TABLE IF EXISTS academy_submissions;
DROP TABLE IF EXISTS academy_assessments;
DROP TABLE IF EXISTS academy_practical_bookings;
DROP TABLE IF EXISTS academy_workstations;
DROP TABLE IF EXISTS academy_labs;
DROP TABLE IF EXISTS academy_lesson_progress;
DROP TABLE IF EXISTS academy_lessons;
DROP TABLE IF EXISTS academy_modules;
DROP TABLE IF EXISTS academy_timetable_sessions;
DROP TABLE IF EXISTS academy_cohorts;
DROP TABLE IF EXISTS academy_instructors;
