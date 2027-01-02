<?php
/**
 * @file AcademyLmsController.php
 * HAMBAK TECH ACADEMY (HTDA) — Complete Learning Management System Controller
 * Covers:
 *  - Student LMS Portal (Curriculum/Lessons, Progress, Timetable, Attendance, Practical Labs, Assessments, Tuition/Receipts, Certificates)
 *  - Instructor Portal (Profile, Cohorts, Modules/Lessons/Files, Timetable, Attendance Marking, Practical Verification, Assessments & Grading, Announcements)
 *  - Admin LMS Management (Instructors, Cohorts, Labs/Workstations, Tuition Payments, Certificate Issuance/Revocation, Announcements, Reports)
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use HambakTech\Adapters\Payment\PaystackAdapter;
use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\SchemaSync;
use HambakTech\Core\Security;
use HambakTech\Services\AcademyLmsService;
use HambakTech\Services\AcademyPdfService;
use HambakTech\Services\AcademyService;
use HambakTech\Services\FootprintService;
use HambakTech\Services\PinSecurityService;
use HambakTech\Services\WalletService;
use Throwable;

class AcademyLmsController
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
        SchemaSync::syncAcademyLmsSchema($this->db);
    }

    // -------------------------------------------------------------------------
    // SHARED AUTH, OWNERSHIP & DOMAIN HELPERS
    // -------------------------------------------------------------------------

    private function resolveOwnedStudents(array $user): array
    {
        if (!empty($user['email_verified'])) {
            AcademyService::reconcileUserAcademyLinks($this->db, (string)$user['id'], (string)$user['email'], true);
        }

        return $this->db->fetchAll(
            'SELECT s.*,
                    c.title AS course_title, c.duration AS course_duration, c.category AS course_category,
                    c.delivery_modes AS course_delivery_modes, c.prerequisites AS course_prerequisites,
                    c.passing_score_percent, c.min_attendance_percent, c.min_lesson_completion_percent,
                    c.installment_allowed, c.installment_min_percent, c.price AS course_price,
                    coh.title AS cohort_title, coh.cohort_code, coh.delivery_mode AS cohort_delivery_mode,
                    coh.campus_venue AS cohort_campus_venue, coh.online_meeting_link AS cohort_online_meeting_link,
                    coh.schedule_summary AS cohort_schedule_summary, coh.start_date AS cohort_start_date, coh.end_date AS cohort_end_date,
                    ins.id AS resolved_instructor_id, ins.full_name AS instructor_name, ins.email AS instructor_email,
                    ins.phone AS instructor_phone, ins.whatsapp_number AS instructor_whatsapp,
                    ins.specialization AS instructor_specialization, ins.avatar_url AS instructor_avatar_url
             FROM academy_students s
             LEFT JOIN academy_courses c ON c.id = s.course_id
             LEFT JOIN academy_cohorts coh ON coh.id = s.cohort_id
             LEFT JOIN academy_instructors ins ON ins.id = COALESCE(s.instructor_id, coh.instructor_id)
             WHERE (s.user_id = :uid OR (:ev = 1 AND LOWER(s.email) = :email))
               AND s.deleted_at IS NULL
             ORDER BY CASE WHEN s.academic_status = "active" THEN 0 WHEN s.academic_status = "graduated" THEN 1 ELSE 2 END, s.created_at DESC',
            [
                'uid' => $user['id'],
                'ev' => !empty($user['email_verified']) ? 1 : 0,
                'email' => strtolower((string)$user['email']),
            ]
        );
    }

    private function requireOwnedStudent(array $user, ?string $studentRowId = null): array
    {
        $rows = $this->resolveOwnedStudents($user);
        if (empty($rows)) {
            Response::forbidden('Active enrolled Academy student profile not found for this account.');
        }

        if ($studentRowId !== null && trim($studentRowId) !== '') {
            foreach ($rows as $r) {
                if ((string)$r['id'] === trim($studentRowId) || strcasecmp((string)$r['student_id'], trim($studentRowId)) === 0) {
                    return $r;
                }
            }
            Response::forbidden('You do not have permission to access this student record.');
        }

        return $rows[0];
    }

    /**
     * @return array{user:array,instructor:?array,is_admin:bool}
     */
    private function requireInstructorOrAdmin(Request $request): array
    {
        $user = Auth::requireAuth($request);
        $isAdmin = Auth::isAdmin($user) && Auth::hasAnyPermission($user, ['services', 'academy']);

        $inst = $this->db->fetchOne(
            'SELECT * FROM academy_instructors WHERE (user_id = :uid OR (:ev = 1 AND LOWER(email) = :email)) AND status = "active" LIMIT 1',
            [
                'uid' => $user['id'],
                'ev' => !empty($user['email_verified']) ? 1 : 0,
                'email' => strtolower((string)$user['email']),
            ]
        ) ?: null;

        // Auto-link instructor user_id when email matches verified account
        if ($inst && empty($inst['user_id']) && !empty($user['email_verified'])) {
            $this->db->execute('UPDATE academy_instructors SET user_id = :uid WHERE id = :id AND user_id IS NULL', ['uid' => $user['id'], 'id' => $inst['id']]);
            $inst['user_id'] = $user['id'];
        }

        $roleLower = strtolower((string)($user['role'] ?? ''));
        $dashLower = strtolower((string)($user['assigned_dashboard'] ?? ''));
        $isInstructorRole = $roleLower === 'instructor' || $dashLower === 'instructor' || $inst !== null;

        if (!$isAdmin && !$isInstructorRole) {
            Response::forbidden('Access denied. Academy Instructor or Administrator privileges required.');
        }

        return [
            'user' => $user,
            'instructor' => $inst,
            'is_admin' => $isAdmin,
        ];
    }

    private function getInstructorAssignedCohortIds(array $ctx): array
    {
        if ($ctx['is_admin'] || empty($ctx['instructor']['id'])) {
            return [];
        }
        $rows = $this->db->fetchAll(
            'SELECT id FROM academy_cohorts WHERE instructor_id = :iid',
            ['iid' => $ctx['instructor']['id']]
        );
        return array_map(fn($r) => (string)$r['id'], $rows);
    }

    private function getInstructorAssignedCourseIds(array $ctx): array
    {
        if ($ctx['is_admin'] || empty($ctx['instructor']['id'])) {
            return [];
        }
        $iid = (string)$ctx['instructor']['id'];
        $rows = $this->db->fetchAll(
            'SELECT DISTINCT course_id FROM academy_cohorts WHERE instructor_id = :iid
             UNION
             SELECT DISTINCT course_id FROM academy_students WHERE instructor_id = :iid2 AND deleted_at IS NULL',
            ['iid' => $iid, 'iid2' => $iid]
        );
        return array_map(fn($r) => (string)$r['course_id'], $rows);
    }

    private function assertInstructorCourseAccess(array $ctx, string $courseId, ?string $cohortId = null): void
    {
        if ($ctx['is_admin']) {
            return;
        }
        if (empty($ctx['instructor']['id'])) {
            Response::forbidden('No active faculty instructor profile is linked to your account yet.');
        }
        if ($cohortId !== null && $cohortId !== '') {
            $cohortIds = $this->getInstructorAssignedCohortIds($ctx);
            if (!in_array($cohortId, $cohortIds, true)) {
                Response::forbidden('You are only permitted to manage cohorts assigned to you.');
            }
            return;
        }
        $courseIds = $this->getInstructorAssignedCourseIds($ctx);
        if (!in_array($courseId, $courseIds, true)) {
            Response::forbidden('You are only permitted to manage curriculum and assessments for your assigned courses.');
        }
    }

    private function sanitizeQuestionsForStudent(?string $questionsJson, bool $revealAnswers): array
    {
        if (!$questionsJson) {
            return [];
        }
        $decoded = json_decode($questionsJson, true);
        if (!is_array($decoded)) {
            return [];
        }
        if ($revealAnswers) {
            return $decoded;
        }
        return array_map(function ($q) {
            if (!is_array($q)) {
                return $q;
            }
            unset($q['correct_index'], $q['correct_answer'], $q['explanation']);
            return $q;
        }, $decoded);
    }

    // -------------------------------------------------------------------------
    // 1. STUDENT LMS PORTAL ENDPOINTS (/api/student/academy/*)
    // -------------------------------------------------------------------------

    /**
     * GET /api/student/academy/workspace
     */
    public function studentWorkspace(Request $request): void
    {
        $user = Auth::requireAuth($request);
        AcademyService::ensureSeeded($this->db);

        $requestedId = trim((string)$request->query('student_id', ''));
        $students = $this->resolveOwnedStudents($user);
        if (empty($students)) {
            Response::success([
                'enrolled' => false,
                'students' => [],
                'active_student' => null,
            ], 'No enrolled student profile found.');
        }

        $active = $students[0];
        if ($requestedId !== '') {
            foreach ($students as $s) {
                if ((string)$s['id'] === $requestedId || strcasecmp((string)$s['student_id'], $requestedId) === 0) {
                    $active = $s;
                    break;
                }
            }
        }

        $studentRowId = (string)$active['id'];
        $courseId = (string)$active['course_id'];
        $cohortId = !empty($active['cohort_id']) ? (string)$active['cohort_id'] : null;

        // Recompute & refresh metrics + tuition invoice
        $eligibility = AcademyLmsService::recomputeStudentMetrics($this->db, $studentRowId);
        $active = $this->requireOwnedStudent($user, $studentRowId);
        $active['instructor_whatsapp_url'] = AcademyLmsService::buildWhatsappUrl(
            $active['instructor_whatsapp'] ?? $active['instructor_phone'] ?? null,
            "Hello {$active['instructor_name']}, I am {$active['full_name']} ({$active['student_id']}) in {$active['course_title']}."
        );

        // Modules & Lessons with progress
        $modules = $this->db->fetchAll(
            'SELECT * FROM academy_modules WHERE course_id = :cid AND is_published = 1 ORDER BY sort_order ASC, created_at ASC',
            ['cid' => $courseId]
        );
        $lessons = $this->db->fetchAll(
            'SELECT l.*, p.status AS progress_status, p.progress_percent, p.time_spent_mins, p.completed_at
             FROM academy_lessons l
             LEFT JOIN academy_lesson_progress p ON p.lesson_id = l.id AND p.student_id = :sid
             WHERE l.course_id = :cid AND l.is_published = 1
             ORDER BY l.sort_order ASC, l.created_at ASC',
            ['sid' => $studentRowId, 'cid' => $courseId]
        );
        foreach ($lessons as &$les) {
            $les['has_resource'] = !empty($les['resource_file_path']);
            $les['resource_download_url'] = !empty($les['resource_file_path']) ? "/api/student/academy/lessons/{$les['id']}/resource?student_id={$studentRowId}" : null;
            $les['progress_status'] = $les['progress_status'] ?: 'not_started';
            unset($les['resource_file_path']);
        }
        unset($les);

        // Timetable
        $timetable = [];
        if ($cohortId !== null) {
            $timetable = $this->db->fetchAll(
                'SELECT ts.*, ins.full_name AS instructor_name
                 FROM academy_timetable_sessions ts
                 LEFT JOIN academy_instructors ins ON ins.id = ts.instructor_id
                 WHERE ts.cohort_id = :coh
                 ORDER BY FIELD(ts.day_of_week,"Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"), ts.start_time ASC',
                ['coh' => $cohortId]
            );
        }

        // Attendance history
        $attendance = $this->db->fetchAll(
            'SELECT id, cohort_id, class_date, session_topic, status, notes, marked_at
             FROM academy_attendance
             WHERE student_id = :sid
             ORDER BY class_date DESC, created_at DESC',
            ['sid' => $studentRowId]
        );

        // Labs & Workstations + Student's Practical Bookings
        $labs = $this->db->fetchAll('SELECT * FROM academy_labs WHERE status = "active" ORDER BY name ASC');
        $workstations = $this->db->fetchAll('SELECT * FROM academy_workstations WHERE status = "available" ORDER BY asset_tag ASC');
        $bookings = $this->db->fetchAll(
            'SELECT pb.*, lb.name AS lab_name, lb.room_code, lb.location AS lab_location,
                    ws.asset_tag, ws.label AS workstation_label
             FROM academy_practical_bookings pb
             JOIN academy_labs lb ON lb.id = pb.lab_id
             JOIN academy_workstations ws ON ws.id = pb.workstation_id
             WHERE pb.student_id = :sid
             ORDER BY pb.booking_date DESC, pb.created_at DESC',
            ['sid' => $studentRowId]
        );

        // Assessments + Student Submissions
        $assessSql = 'SELECT * FROM academy_assessments WHERE course_id = :cid AND is_published = 1';
        $assessParams = ['cid' => $courseId];
        if ($cohortId !== null) {
            $assessSql .= ' AND (cohort_id IS NULL OR cohort_id = "" OR cohort_id = :coh)';
            $assessParams['coh'] = $cohortId;
        }
        $assessSql .= ' ORDER BY COALESCE(due_at, created_at) ASC';
        $assessments = $this->db->fetchAll($assessSql, $assessParams);
        $subsRows = $this->db->fetchAll(
            'SELECT * FROM academy_submissions WHERE student_id = :sid',
            ['sid' => $studentRowId]
        );
        $subsByAssess = [];
        foreach ($subsRows as $sr) {
            $subsByAssess[(string)$sr['assessment_id']] = $sr;
        }
        foreach ($assessments as &$as) {
            $sub = $subsByAssess[(string)$as['id']] ?? null;
            $reveal = $sub && (string)$sub['status'] === 'graded';
            $as['questions'] = $this->sanitizeQuestionsForStudent($as['questions_json'] ?? null, $reveal);
            unset($as['questions_json']);
            if ($sub) {
                $sub['has_attachment'] = !empty($sub['attachment_path']);
                $sub['attachment_download_url'] = !empty($sub['attachment_path']) ? "/api/student/academy/submissions/{$sub['id']}/attachment" : null;
                $sub['answers'] = !empty($sub['answers_json']) ? json_decode((string)$sub['answers_json'], true) : [];
                unset($sub['attachment_path'], $sub['answers_json']);
            }
            $as['submission'] = $sub;
        }
        unset($as);

        // Tuition Invoice & Payments
        $invoice = AcademyLmsService::ensureStudentInvoice($this->db, $active);
        $payments = $this->db->fetchAll(
            'SELECT id, invoice_id, student_id, course_id, payment_ref, receipt_no, amount, channel,
                    gateway_reference, payer_name, notes, status, verified_at, created_at,
                    (proof_file_path IS NOT NULL AND proof_file_path != "") AS has_proof
             FROM academy_payments
             WHERE student_id = :sid
             ORDER BY created_at DESC',
            ['sid' => $studentRowId]
        );
        foreach ($payments as &$pm) {
            $pm['receipt_download_url'] = $pm['status'] === 'confirmed' ? "/api/student/academy/payments/{$pm['id']}/receipt" : null;
            $pm['proof_download_url'] = !empty($pm['has_proof']) ? "/api/student/academy/payments/{$pm['id']}/proof" : null;
        }
        unset($pm);

        // Certificates
        $certificates = $this->db->fetchAll(
            'SELECT * FROM academy_certificates WHERE student_id = :sid ORDER BY issued_at DESC',
            ['sid' => $studentRowId]
        );
        foreach ($certificates as &$ct) {
            $ct['pdf_download_url'] = "/api/student/academy/certificates/{$ct['id']}/pdf";
        }
        unset($ct);

        // Announcements (global or course/cohort targeted)
        $announcements = $this->db->fetchAll(
            'SELECT * FROM academy_announcements
             WHERE target_role IN ("all", "student")
               AND (course_id IS NULL OR course_id = "" OR course_id = :cid)
               AND (cohort_id IS NULL OR cohort_id = "" OR cohort_id = :coh)
             ORDER BY created_at DESC
             LIMIT 30',
            ['cid' => $courseId, 'coh' => $cohortId ?? '__none__']
        );

        $settings = AcademyService::getSettings($this->db);
        $settings['whatsapp_url'] = AcademyLmsService::buildWhatsappUrl(
            $settings['whatsapp_number'] ?? $settings['business_phone'] ?? null,
            "Hello HAMBAK TECH Academy Support, I am {$active['full_name']} ({$active['student_id']})."
        );

        // Bank transfer instructions from system_settings for manual tuition
        $bankInfo = [];
        try {
            $row = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "payment_settings" LIMIT 1');
            if ($row && !empty($row['setting_value'])) {
                $dec = json_decode((string)$row['setting_value'], true);
                if (is_array($dec)) {
                    $bankInfo = [
                        'bank_name' => $dec['bank_name'] ?? ($dec['manual_bank_name'] ?? ''),
                        'account_name' => $dec['account_name'] ?? ($dec['manual_account_name'] ?? ''),
                        'account_number' => $dec['account_number'] ?? ($dec['manual_account_number'] ?? ''),
                    ];
                }
            }
        } catch (Throwable) {
        }

        Response::success([
            'enrolled' => true,
            'students' => $students,
            'active_student' => $active,
            'eligibility' => $eligibility,
            'modules' => $modules,
            'lessons' => $lessons,
            'timetable' => $timetable,
            'attendance' => $attendance,
            'labs' => $labs,
            'workstations' => $workstations,
            'practical_bookings' => $bookings,
            'assessments' => $assessments,
            'invoice' => $invoice,
            'payments' => $payments,
            'certificates' => $certificates,
            'announcements' => $announcements,
            'academy_settings' => $settings,
            'bank_transfer_details' => $bankInfo,
        ]);
    }

    /**
     * POST /api/student/academy/lessons/:id/progress
     */
    public function toggleLessonProgress(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $lessonId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();
        $student = $this->requireOwnedStudent($user, $body['student_id'] ?? null);

        $lesson = $this->db->fetchOne(
            'SELECT * FROM academy_lessons WHERE id = :lid AND course_id = :cid AND is_published = 1 LIMIT 1',
            ['lid' => $lessonId, 'cid' => $student['course_id']]
        );
        if (!$lesson) {
            Response::notFound('Lesson not found in your enrolled programme.');
        }

        $status = (string)($body['status'] ?? 'completed');
        if (!in_array($status, ['not_started', 'in_progress', 'completed'], true)) {
            Response::error('Invalid lesson progress status.', 422);
        }
        $pct = $status === 'completed' ? 100.0 : ($status === 'in_progress' ? max(10.0, min(99.0, (float)($body['progress_percent'] ?? 50.0))) : 0.0);
        $mins = max(0, (int)($body['time_spent_mins'] ?? 0));

        $existing = $this->db->fetchOne(
            'SELECT id, time_spent_mins FROM academy_lesson_progress WHERE student_id = :sid AND lesson_id = :lid LIMIT 1',
            ['sid' => $student['id'], 'lid' => $lessonId]
        );
        if ($existing) {
            $this->db->execute(
                'UPDATE academy_lesson_progress
                 SET status = :st, progress_percent = :pct, time_spent_mins = time_spent_mins + :mins,
                     completed_at = CASE WHEN :st2 = "completed" THEN COALESCE(completed_at, NOW()) ELSE NULL END,
                     last_accessed_at = NOW()
                 WHERE id = :id',
                ['st' => $status, 'st2' => $status, 'pct' => $pct, 'mins' => $mins, 'id' => $existing['id']]
            );
        } else {
            $this->db->execute(
                'INSERT INTO academy_lesson_progress
                 (id, student_id, lesson_id, course_id, status, progress_percent, time_spent_mins, completed_at, last_accessed_at)
                 VALUES (:id, :sid, :lid, :cid, :st, :pct, :mins, :cat, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'sid' => $student['id'],
                    'lid' => $lessonId,
                    'cid' => $student['course_id'],
                    'st' => $status,
                    'pct' => $pct,
                    'mins' => $mins,
                    'cat' => $status === 'completed' ? date('Y-m-d H:i:s') : null,
                ]
            );
        }

        $eligibility = AcademyLmsService::recomputeStudentMetrics($this->db, (string)$student['id']);
        Response::success(['eligibility' => $eligibility, 'lesson_id' => $lessonId, 'status' => $status], 'Learning progress updated.');
    }

    /**
     * GET /api/student/academy/lessons/:id/resource
     */
    public function downloadLessonResource(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $lessonId = trim((string)($params['id'] ?? ''));
        $lesson = $this->db->fetchOne('SELECT * FROM academy_lessons WHERE id = :lid LIMIT 1', ['lid' => $lessonId]);
        if (!$lesson || empty($lesson['resource_file_path'])) {
            Response::notFound('Lesson resource file not found.');
        }

        $isAdmin = Auth::isAdmin($user) && Auth::hasAnyPermission($user, ['services', 'academy']);
        $inst = $this->db->fetchOne('SELECT id FROM academy_instructors WHERE user_id = :uid AND status = "active" LIMIT 1', ['uid' => $user['id']]);
        if (!$isAdmin && !$inst) {
            $student = $this->requireOwnedStudent($user, $request->query('student_id'));
            if ((string)$student['course_id'] !== (string)$lesson['course_id'] || empty($lesson['is_published'])) {
                Response::forbidden('You do not have access to this course material.');
            }
        }

        AcademyLmsService::streamStoredFile('lessons', (string)$lesson['resource_file_path'], (string)($lesson['resource_file_name'] ?: 'lesson_material.pdf'));
    }

    /**
     * POST /api/student/academy/practicals/book
     */
    public function bookPracticalSlot(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $body = $request->getBody();
        $student = $this->requireOwnedStudent($user, $body['student_id'] ?? null);

        $labId = trim((string)($body['lab_id'] ?? ''));
        $wsId = trim((string)($body['workstation_id'] ?? ''));
        $date = trim((string)($body['booking_date'] ?? ''));
        $slot = trim((string)($body['slot_label'] ?? ''));
        $purpose = trim((string)($body['purpose'] ?? 'Hands-on Practical Session'));
        $lessonId = trim((string)($body['lesson_id'] ?? ''));

        if ($labId === '' || $wsId === '' || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || $slot === '') {
            Response::error('Lab, workstation, valid date (YYYY-MM-DD), and time slot are required.', 422);
        }
        if ($date < date('Y-m-d')) {
            Response::error('Cannot book a practical lab slot for a past date.', 422);
        }

        $ws = $this->db->fetchOne(
            'SELECT w.*, l.status AS lab_status
             FROM academy_workstations w
             JOIN academy_labs l ON l.id = w.lab_id
             WHERE w.id = :wid AND w.lab_id = :lid AND w.status = "available" AND l.status = "active" LIMIT 1',
            ['wid' => $wsId, 'lid' => $labId]
        );
        if (!$ws) {
            Response::error('Selected computer workstation is unavailable or under maintenance.', 409);
        }

        $bookingId = $this->db->withTransaction(function (Database $db) use ($wsId, $labId, $student, $lessonId, $date, $slot, $purpose) {
            $conflict = $db->fetchOne(
                'SELECT id FROM academy_practical_bookings
                 WHERE workstation_id = :wid AND booking_date = :bdate AND slot_label = :slot AND status IN ("booked","checked_in")
                 LIMIT 1 FOR UPDATE',
                ['wid' => $wsId, 'bdate' => $date, 'slot' => $slot]
            );
            if ($conflict) {
                Response::error('That workstation and time slot has already been reserved by another student.', 409);
            }

            $stuConflict = $db->fetchOne(
                'SELECT id FROM academy_practical_bookings
                 WHERE student_id = :sid AND booking_date = :bdate AND slot_label = :slot AND status IN ("booked","checked_in")
                 LIMIT 1',
                ['sid' => $student['id'], 'bdate' => $date, 'slot' => $slot]
            );
            if ($stuConflict) {
                Response::error('You already have a workstation booked for this date and time slot.', 409);
            }

            $bid = Security::generateUuid();
            $db->execute(
                'INSERT INTO academy_practical_bookings
                 (id, workstation_id, lab_id, student_id, cohort_id, lesson_id, booking_date, slot_label, purpose, status)
                 VALUES (:id, :wid, :lid, :sid, :coh, :les, :bdate, :slot, :purp, "booked")',
                [
                    'id' => $bid,
                    'wid' => $wsId,
                    'lid' => $labId,
                    'sid' => $student['id'],
                    'coh' => $student['cohort_id'] ?? null,
                    'les' => $lessonId ?: null,
                    'bdate' => $date,
                    'slot' => $slot,
                    'purp' => substr($purpose, 0, 250),
                ]
            );
            return $bid;
        });

        $row = $this->db->fetchOne(
            'SELECT pb.*, lb.name AS lab_name, lb.room_code, ws.asset_tag, ws.label AS workstation_label
             FROM academy_practical_bookings pb
             JOIN academy_labs lb ON lb.id = pb.lab_id
             JOIN academy_workstations ws ON ws.id = pb.workstation_id
             WHERE pb.id = :id',
            ['id' => $bookingId]
        );
        Response::success(['booking' => $row], 'Practical workstation slot reserved successfully.', 201);
    }

    /**
     * POST /api/student/academy/practicals/:id/cancel
     */
    public function cancelPracticalBooking(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $bookingId = trim((string)($params['id'] ?? ''));
        $student = $this->requireOwnedStudent($user, $request->input('student_id'));

        $row = $this->db->fetchOne(
            'SELECT * FROM academy_practical_bookings WHERE id = :id AND student_id = :sid LIMIT 1',
            ['id' => $bookingId, 'sid' => $student['id']]
        );
        if (!$row) {
            Response::notFound('Practical booking not found.');
        }
        if ((string)$row['status'] !== 'booked') {
            Response::error('Only booked slots that have not been checked in or completed can be cancelled.', 409);
        }

        $this->db->execute('UPDATE academy_practical_bookings SET status = "cancelled", updated_at = NOW() WHERE id = :id', ['id' => $bookingId]);
        Response::success(['status' => 'cancelled'], 'Practical booking cancelled.');
    }

    /**
     * POST /api/student/academy/assessments/upload
     */
    public function uploadSubmissionFile(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $this->requireOwnedStudent($user, $request->input('student_id'));

        if (empty($_FILES['file'])) {
            Response::error('Please attach a valid file.', 422);
        }

        try {
            $stored = AcademyLmsService::storeUploadedFile($_FILES['file'], 'submissions');
            Response::success($stored, 'Assignment file uploaded securely.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    /**
     * POST /api/student/academy/assessments/:id/submit
     */
    public function submitAssessment(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $assessId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();
        $student = $this->requireOwnedStudent($user, $body['student_id'] ?? null);

        $assess = $this->db->fetchOne(
            'SELECT * FROM academy_assessments WHERE id = :id AND course_id = :cid AND is_published = 1 LIMIT 1',
            ['id' => $assessId, 'cid' => $student['course_id']]
        );
        if (!$assess) {
            Response::notFound('Assessment not found for your enrolled course.');
        }
        if (!empty($assess['cohort_id']) && !empty($student['cohort_id']) && (string)$assess['cohort_id'] !== (string)$student['cohort_id']) {
            Response::forbidden('This assessment belongs to a different cohort.');
        }

        $existingSub = $this->db->fetchOne(
            'SELECT * FROM academy_submissions WHERE assessment_id = :aid AND student_id = :sid LIMIT 1',
            ['aid' => $assessId, 'sid' => $student['id']]
        );
        if ($existingSub && (string)$existingSub['status'] === 'graded' && empty($assess['allow_resubmit'])) {
            Response::error('This assessment has already been graded and resubmission is closed.', 409);
        }

        $answers = is_array($body['answers'] ?? null) ? $body['answers'] : [];
        $textResponse = trim((string)($body['text_response'] ?? ''));
        $attachPath = trim((string)($body['attachment_path'] ?? ''));
        $attachName = trim((string)($body['attachment_name'] ?? ''));

        $questions = !empty($assess['questions_json']) ? json_decode((string)$assess['questions_json'], true) : [];
        if (!is_array($questions)) {
            $questions = [];
        }

        // Auto-grade MCQ questions when present
        $maxScore = max(1.0, (float)($assess['max_score'] ?? 100.0));
        $autoScore = null;
        $finalScore = null;
        $subStatus = 'submitted';
        $gradedAt = null;

        if (!empty($questions)) {
            $totalPts = 0.0;
            $earnedPts = 0.0;
            $hasOpenEnded = false;
            foreach ($questions as $idx => $q) {
                if (!is_array($q)) {
                    continue;
                }
                $pts = max(1.0, (float)($q['points'] ?? 1.0));
                $qType = strtolower((string)($q['type'] ?? 'mcq'));
                if ($qType === 'essay' || $qType === 'short_answer' || !isset($q['correct_index'])) {
                    $hasOpenEnded = true;
                    continue;
                }
                $totalPts += $pts;
                $qid = (string)($q['id'] ?? $idx);
                $given = $answers[$qid] ?? ($answers[$idx] ?? null);
                if ($given !== null && (string)$given !== '' && (int)$given === (int)$q['correct_index']) {
                    $earnedPts += $pts;
                }
            }
            if ($totalPts > 0) {
                $autoScore = round(($earnedPts / $totalPts) * $maxScore, 2);
                if (!$hasOpenEnded && in_array((string)$assess['assessment_type'], ['quiz', 'exam'], true)) {
                    $finalScore = $autoScore;
                    $subStatus = 'graded';
                    $gradedAt = date('Y-m-d H:i:s');
                }
            }
        } elseif ($textResponse === '' && $attachPath === '') {
            Response::error('Please enter your response or upload an assignment file before submitting.', 422);
        }

        $subId = $existingSub ? (string)$existingSub['id'] : Security::generateUuid();
        if ($existingSub) {
            $this->db->execute(
                'UPDATE academy_submissions
                 SET answers_json = :ans, text_response = :txt,
                     attachment_path = COALESCE(NULLIF(:ap, ""), attachment_path),
                     attachment_name = COALESCE(NULLIF(:an, ""), attachment_name),
                     auto_score = :asc, final_score = :fsc, max_score = :msc,
                     status = :st, submitted_at = NOW(), graded_at = :gat, updated_at = NOW()
                 WHERE id = :id',
                [
                    'ans' => !empty($answers) ? json_encode($answers) : null,
                    'txt' => $textResponse ?: null,
                    'ap' => $attachPath,
                    'an' => $attachName,
                    'asc' => $autoScore,
                    'fsc' => $finalScore,
                    'msc' => $maxScore,
                    'st' => $subStatus,
                    'gat' => $gradedAt,
                    'id' => $subId,
                ]
            );
        } else {
            $this->db->execute(
                'INSERT INTO academy_submissions
                 (id, assessment_id, student_id, answers_json, text_response, attachment_path, attachment_name,
                  auto_score, final_score, max_score, status, started_at, submitted_at, graded_at)
                 VALUES
                 (:id, :aid, :sid, :ans, :txt, :ap, :an, :asc, :fsc, :msc, :st, NOW(), NOW(), :gat)',
                [
                    'id' => $subId,
                    'aid' => $assessId,
                    'sid' => $student['id'],
                    'ans' => !empty($answers) ? json_encode($answers) : null,
                    'txt' => $textResponse ?: null,
                    'ap' => $attachPath ?: null,
                    'an' => $attachName ?: null,
                    'asc' => $autoScore,
                    'fsc' => $finalScore,
                    'msc' => $maxScore,
                    'st' => $subStatus,
                    'gat' => $gradedAt,
                ]
            );
        }

        $eligibility = AcademyLmsService::recomputeStudentMetrics($this->db, (string)$student['id']);

        // Notify assigned instructor if linked to a user account
        if (!empty($student['resolved_instructor_id'])) {
            $ins = $this->db->fetchOne('SELECT user_id, email, full_name FROM academy_instructors WHERE id = :id LIMIT 1', ['id' => $student['resolved_instructor_id']]);
            if ($ins && !empty($ins['user_id'])) {
                AcademyLmsService::notifyUser(
                    $this->db,
                    (string)$ins['user_id'],
                    'New Assessment Submission',
                    "{$student['full_name']} ({$student['student_id']}) submitted '{$assess['title']}'.",
                    'info',
                    '#portal',
                    false
                );
            }
        }

        $saved = $this->db->fetchOne('SELECT * FROM academy_submissions WHERE id = :id', ['id' => $subId]);
        Response::success([
            'submission' => $saved,
            'eligibility' => $eligibility,
        ], $subStatus === 'graded'
            ? "Assessment submitted and auto-graded ({$finalScore}/{$maxScore})."
            : 'Assessment submitted successfully for instructor grading.');
    }

    /**
     * GET /api/student/academy/submissions/:id/attachment
     */
    public function downloadSubmissionAttachment(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $subId = trim((string)($params['id'] ?? ''));

        $sub = $this->db->fetchOne(
            'SELECT s.*, st.user_id AS student_user_id, st.email AS student_email, a.course_id
             FROM academy_submissions s
             JOIN academy_students st ON st.id = s.student_id
             JOIN academy_assessments a ON a.id = s.assessment_id
             WHERE s.id = :id LIMIT 1',
            ['id' => $subId]
        );
        if (!$sub || empty($sub['attachment_path'])) {
            Response::notFound('Submission attachment not found.');
        }

        $isAdmin = Auth::isAdmin($user) && Auth::hasAnyPermission($user, ['services', 'academy']);
        $isOwner = (string)$sub['student_user_id'] === (string)$user['id']
            || (!empty($user['email_verified']) && strtolower((string)$user['email']) === strtolower((string)$sub['student_email']));
        $isInstructor = false;
        if (!$isAdmin && !$isOwner) {
            $inst = $this->db->fetchOne('SELECT id FROM academy_instructors WHERE user_id = :uid AND status = "active" LIMIT 1', ['uid' => $user['id']]);
            if ($inst) {
                $match = $this->db->fetchOne(
                    'SELECT id FROM academy_cohorts WHERE course_id = :cid AND instructor_id = :iid LIMIT 1',
                    ['cid' => $sub['course_id'], 'iid' => $inst['id']]
                );
                $isInstructor = (bool)$match;
            }
        }

        if (!$isAdmin && !$isOwner && !$isInstructor) {
            Response::forbidden('Access denied to this submission file.');
        }

        AcademyLmsService::streamStoredFile('submissions', (string)$sub['attachment_path'], (string)($sub['attachment_name'] ?: 'submission.pdf'));
    }

    /**
     * POST /api/student/academy/tuition/pay-wallet
     * Atomic wallet payment with strict Transaction PIN verification & idempotency.
     */
    public function payTuitionWithWallet(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $body = $request->getBody();
        $student = $this->requireOwnedStudent($user, $body['student_id'] ?? null);
        $amount = round((float)($body['amount'] ?? 0), 2);
        $pin = trim((string)($body['pin'] ?? ''));
        $idemKey = trim((string)($request->getHeader('X-Idempotency-Key') ?: ($body['idempotency_key'] ?? '')));

        $courseRow = $this->db->fetchOne('SELECT price FROM academy_courses WHERE id = :cid LIMIT 1', ['cid' => $student['course_id']]);
        if (!$courseRow || $courseRow['price'] === null) {
            Response::error('Tuition pricing for this course has not been configured yet. Please contact the Academy team.', 422);
        }

        $invoice = AcademyLmsService::ensureStudentInvoice($this->db, $student);

        if ($idemKey !== '') {
            $dup = $this->db->fetchOne(
                'SELECT * FROM academy_payments WHERE idempotency_key = :ik AND student_id = :sid LIMIT 1',
                ['ik' => $idemKey, 'sid' => $student['id']]
            );
            if ($dup) {
                $invAfter = AcademyLmsService::ensureStudentInvoice($this->db, $student);
                Response::success(['payment' => $dup, 'invoice' => $invAfter, 'duplicate' => true], 'Tuition payment already recorded.');
            }
        }

        $balanceDue = round((float)$invoice['balance_due'], 2);
        if ($balanceDue <= 0) {
            Response::error('Tuition for this programme has already been settled in full.', 409);
        }
        if ($amount <= 0 || $amount > $balanceDue + 0.01) {
            Response::error(sprintf('Enter a valid amount between NGN 1.00 and NGN %s.', number_format($balanceDue, 2)), 422);
        }
        if ((float)$invoice['paid_amount'] <= 0.0 && $amount + 0.01 < (float)$invoice['min_initial_amount']) {
            if (empty($invoice['installment_allowed'])) {
                Response::error(sprintf('Full tuition payment of NGN %s is required for this course.', number_format($balanceDue, 2)), 422);
            }
            Response::error(sprintf('Minimum initial installment is NGN %s.', number_format((float)$invoice['min_initial_amount'], 2)), 422);
        }

        (new PinSecurityService($this->db))->requireValidPin($user, ['transaction_pin' => $pin], 'academy_tuition');

        $payRef = 'HTDA-PAY-' . date('YmdHis') . '-' . strtoupper(bin2hex(random_bytes(3)));
        $receiptNo = AcademyLmsService::nextReceiptNo($this->db);
        $walletService = new WalletService();

        try {
            $debit = $walletService->debit(
                (string)$user['id'],
                $amount,
                'academy_tuition',
                $payRef,
                "Academy Tuition Payment ({$student['student_id']} - {$student['course_title']})",
                'internal',
                [
                    'student_id' => $student['id'],
                    'student_code' => $student['student_id'],
                    'invoice_id' => $invoice['id'],
                    'invoice_no' => $invoice['invoice_no'],
                ],
                $idemKey ?: $payRef
            );
        } catch (Throwable $e) {
            $msg = str_contains($e->getMessage(), 'SQLSTATE')
                ? 'Unable to complete wallet tuition payment right now. Please try again.'
                : $e->getMessage();
            Response::error($msg, 400);
        }

        $payId = Security::generateUuid();
        $this->db->execute(
            'INSERT INTO academy_payments
             (id, invoice_id, student_id, user_id, course_id, payment_ref, receipt_no, idempotency_key,
              amount, channel, wallet_transaction_id, payer_name, notes, status, verified_by, verified_at)
             VALUES
             (:id, :iid, :sid, :uid, :cid, :pref, :rno, :ikey, :amt, "wallet", :wtx, :pname, :notes, "confirmed", :vby, NOW())',
            [
                'id' => $payId,
                'iid' => $invoice['id'],
                'sid' => $student['id'],
                'uid' => $user['id'],
                'cid' => $student['course_id'],
                'pref' => $payRef,
                'rno' => $receiptNo,
                'ikey' => $idemKey ?: $payRef,
                'amt' => $amount,
                'wtx' => $debit['transaction_id'] ?? $payRef,
                'pname' => $user['full_name'] ?? $student['full_name'],
                'notes' => 'Instant wallet tuition settlement',
                'vby' => $user['id'],
            ]
        );

        $eligibility = AcademyLmsService::recomputeStudentMetrics($this->db, (string)$student['id']);
        $updatedInvoice = AcademyLmsService::ensureStudentInvoice($this->db, $student);
        $paymentRow = $this->db->fetchOne('SELECT * FROM academy_payments WHERE id = :id', ['id' => $payId]);

        AcademyLmsService::notifyUser(
            $this->db,
            (string)$user['id'],
            'Tuition Payment Confirmed',
            sprintf('Your wallet tuition payment of NGN %s (%s) for %s has been confirmed. Remaining balance: NGN %s.', number_format($amount, 2), $receiptNo, $student['course_title'], number_format((float)$updatedInvoice['balance_due'], 2)),
            'success',
            '#portal',
            true,
            (string)$user['email'],
            (string)$user['full_name']
        );

        FootprintService::record('academy', 'ACADEMY_TUITION_WALLET_PAID', $user, 'academy_payment', $payId, $payRef, 'confirmed', $amount, null, ['student_id' => $student['student_id']], $request->getIp());

        Response::success([
            'payment' => $paymentRow,
            'invoice' => $updatedInvoice,
            'eligibility' => $eligibility,
            'wallet_balance_after' => $debit['balance_after'] ?? null,
        ], "Tuition payment of NGN " . number_format($amount, 2) . " confirmed. Receipt: {$receiptNo}");
    }

    /**
     * POST /api/student/academy/tuition/pay-paystack/init
     */
    public function initiateTuitionPaystack(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $body = $request->getBody();
        $student = $this->requireOwnedStudent($user, $body['student_id'] ?? null);
        $amount = round((float)($body['amount'] ?? 0), 2);
        $callbackUrl = trim((string)($body['callback_url'] ?? ''));

        $courseRow = $this->db->fetchOne('SELECT price FROM academy_courses WHERE id = :cid LIMIT 1', ['cid' => $student['course_id']]);
        if (!$courseRow || $courseRow['price'] === null) {
            Response::error('Tuition pricing for this course has not been configured yet. Please contact the Academy team.', 422);
        }

        $invoice = AcademyLmsService::ensureStudentInvoice($this->db, $student);
        $balanceDue = round((float)$invoice['balance_due'], 2);
        if ($balanceDue <= 0) {
            Response::error('Tuition is already paid in full.', 409);
        }
        if ($amount <= 0 || $amount > $balanceDue + 0.01) {
            Response::error(sprintf('Amount must be between NGN 1.00 and NGN %s.', number_format($balanceDue, 2)), 422);
        }
        if ((float)$invoice['paid_amount'] <= 0.0 && $amount + 0.01 < (float)$invoice['min_initial_amount']) {
            Response::error(sprintf('Minimum initial installment is NGN %s.', number_format((float)$invoice['min_initial_amount'], 2)), 422);
        }

        if ($callbackUrl === '') {
            $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
            $host = $_SERVER['HTTP_HOST'] ?? 'hambaktech.com.ng';
            $callbackUrl = "{$scheme}://{$host}/#portal";
        }

        $payRef = 'HTDA-PSK-' . date('YmdHis') . '-' . strtoupper(bin2hex(random_bytes(3)));
        $receiptNo = AcademyLmsService::nextReceiptNo($this->db);

        try {
            $paystack = new PaystackAdapter();
            $init = $paystack->initializePayment(
                (string)($user['email'] ?: $student['email']),
                $amount,
                $payRef,
                $callbackUrl,
                [
                    'academy_tuition' => true,
                    'student_id' => $student['id'],
                    'student_code' => $student['student_id'],
                    'invoice_id' => $invoice['id'],
                ]
            );
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 502);
        }

        $payId = Security::generateUuid();
        $this->db->execute(
            'INSERT INTO academy_payments
             (id, invoice_id, student_id, user_id, course_id, payment_ref, receipt_no, amount, channel,
              gateway_reference, payer_name, notes, status)
             VALUES (:id, :iid, :sid, :uid, :cid, :pref, :rno, :amt, "paystack", :gref, :pname, :notes, "pending")',
            [
                'id' => $payId,
                'iid' => $invoice['id'],
                'sid' => $student['id'],
                'uid' => $user['id'],
                'cid' => $student['course_id'],
                'pref' => $payRef,
                'rno' => $receiptNo,
                'amt' => $amount,
                'gref' => $payRef,
                'pname' => $user['full_name'] ?? $student['full_name'],
                'notes' => 'Paystack online tuition checkout initialized',
            ]
        );

        Response::success([
            'payment_id' => $payId,
            'reference' => $payRef,
            'authorization_url' => $init['authorization_url'],
            'access_code' => $init['access_code'] ?? null,
            'amount' => $amount,
        ], 'Paystack tuition checkout initialized.');
    }

    /**
     * POST /api/student/academy/tuition/pay-paystack/verify
     */
    public function verifyTuitionPaystack(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $ref = trim((string)($request->input('reference') ?? ''));
        if ($ref === '') {
            Response::error('Payment reference is required.', 422);
        }

        $payment = $this->db->fetchOne('SELECT * FROM academy_payments WHERE payment_ref = :ref LIMIT 1', ['ref' => $ref]);
        if (!$payment) {
            Response::notFound('Tuition payment record not found for that reference.');
        }

        $student = $this->requireOwnedStudent($user, (string)$payment['student_id']);
        if ((string)$payment['status'] === 'confirmed') {
            $inv = AcademyLmsService::ensureStudentInvoice($this->db, $student);
            Response::success(['payment' => $payment, 'invoice' => $inv], 'Tuition payment already verified.');
        }

        try {
            $paystack = new PaystackAdapter();
            $verified = $paystack->verifyPayment($ref);
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 502);
        }

        if (($verified['status'] ?? '') !== 'successful') {
            Response::error('Paystack has not confirmed this payment yet: ' . ($verified['gateway_response'] ?? $verified['status']), 402);
        }

        $paidNaira = (float)($verified['amount'] ?? 0);
        if ($paidNaira + 0.01 < (float)$payment['amount']) {
            Response::error('Verified payment amount is less than the expected tuition invoice amount.', 400);
        }

        $this->db->withTransaction(function (Database $db) use ($payment, $user, $verified) {
            $locked = $db->fetchOne('SELECT * FROM academy_payments WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $payment['id']]);
            if ($locked && $locked['status'] === 'confirmed') {
                return;
            }
            $db->execute(
                'UPDATE academy_payments
                 SET status = "confirmed", gateway_reference = :gref, verified_by = :vby, verified_at = NOW(),
                     notes = :notes, updated_at = NOW()
                 WHERE id = :id',
                [
                    'gref' => (string)($verified['reference'] ?? $payment['payment_ref']),
                    'vby' => $user['id'],
                    'notes' => 'Verified via Paystack (' . ($verified['channel'] ?? 'card') . ')',
                    'id' => $payment['id'],
                ]
            );
        });

        $eligibility = AcademyLmsService::recomputeStudentMetrics($this->db, (string)$student['id']);
        $updatedInvoice = AcademyLmsService::ensureStudentInvoice($this->db, $student);
        $updatedPayment = $this->db->fetchOne('SELECT * FROM academy_payments WHERE id = :id', ['id' => $payment['id']]);

        AcademyLmsService::notifyUser(
            $this->db,
            (string)$user['id'],
            'Paystack Tuition Payment Verified',
            sprintf('Your tuition payment of NGN %s (%s) is confirmed.', number_format((float)$updatedPayment['amount'], 2), $updatedPayment['receipt_no']),
            'success',
            '#portal',
            true,
            (string)$user['email'],
            (string)$user['full_name']
        );

        Response::success([
            'payment' => $updatedPayment,
            'invoice' => $updatedInvoice,
            'eligibility' => $eligibility,
        ], 'Paystack tuition payment verified and applied to your invoice.');
    }

    /**
     * POST /api/student/academy/tuition/upload-proof
     */
    public function uploadTuitionProof(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->requireOwnedStudent($user, $request->input('student_id'));

        if (empty($_FILES['file'])) {
            Response::error('Please upload a payment receipt image or PDF.', 422);
        }

        try {
            $stored = AcademyLmsService::storeUploadedFile($_FILES['file'], 'proofs', ['pdf', 'png', 'jpg', 'jpeg', 'webp']);
            Response::success($stored, 'Transfer proof uploaded securely.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    /**
     * POST /api/student/academy/tuition/submit-transfer
     */
    public function submitBankTransferTuition(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $body = $request->getBody();
        $student = $this->requireOwnedStudent($user, $body['student_id'] ?? null);

        $amount = round((float)($body['amount'] ?? 0), 2);
        $payerName = trim((string)($body['payer_name'] ?? ''));
        $bankRef = trim((string)($body['gateway_reference'] ?? ($body['bank_reference'] ?? '')));
        $proofPath = trim((string)($body['proof_file_path'] ?? ''));
        $notes = trim((string)($body['notes'] ?? ''));

        $invoice = AcademyLmsService::ensureStudentInvoice($this->db, $student);
        $balanceDue = round((float)$invoice['balance_due'], 2);
        if ($balanceDue <= 0) {
            Response::error('Tuition for this course is already paid in full.', 409);
        }
        if ($amount <= 0 || $amount > $balanceDue + 0.01) {
            Response::error(sprintf('Enter a valid amount between NGN 1.00 and NGN %s.', number_format($balanceDue, 2)), 422);
        }
        if ($payerName === '' || $proofPath === '') {
            Response::error('Sender account name and uploaded payment proof are required.', 422);
        }

        $payId = Security::generateUuid();
        $payRef = 'HTDA-BT-' . date('YmdHis') . '-' . strtoupper(bin2hex(random_bytes(3)));
        $receiptNo = AcademyLmsService::nextReceiptNo($this->db);

        $this->db->execute(
            'INSERT INTO academy_payments
             (id, invoice_id, student_id, user_id, course_id, payment_ref, receipt_no, amount, channel,
              gateway_reference, proof_file_path, payer_name, notes, status)
             VALUES (:id, :iid, :sid, :uid, :cid, :pref, :rno, :amt, "bank_transfer", :gref, :pp, :pname, :notes, "pending")',
            [
                'id' => $payId,
                'iid' => $invoice['id'],
                'sid' => $student['id'],
                'uid' => $user['id'],
                'cid' => $student['course_id'],
                'pref' => $payRef,
                'rno' => $receiptNo,
                'amt' => $amount,
                'gref' => $bankRef ?: null,
                'pp' => $proofPath,
                'pname' => $payerName,
                'notes' => $notes ?: 'Bank transfer submitted for admin verification',
            ]
        );

        FootprintService::record('academy', 'ACADEMY_TUITION_TRANSFER_SUBMITTED', $user, 'academy_payment', $payId, $payRef, 'pending', $amount, null, ['student_id' => $student['student_id']], $request->getIp());

        $row = $this->db->fetchOne('SELECT * FROM academy_payments WHERE id = :id', ['id' => $payId]);
        Response::success(['payment' => $row], 'Bank transfer proof submitted! Finance/Admin verification is underway.', 201);
    }

    /**
     * GET /api/student/academy/payments/:id/receipt (and admin alias)
     */
    public function downloadTuitionReceipt(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $payId = trim((string)($params['id'] ?? ''));

        $payment = $this->db->fetchOne('SELECT * FROM academy_payments WHERE id = :id LIMIT 1', ['id' => $payId]);
        if (!$payment) {
            Response::notFound('Payment record not found.');
        }

        $isAdmin = Auth::isAdmin($user) && Auth::hasAnyPermission($user, ['services', 'academy']);
        if (!$isAdmin) {
            $this->requireOwnedStudent($user, (string)$payment['student_id']);
        }
        if ((string)$payment['status'] !== 'confirmed') {
            Response::error('Official receipt PDF is issued once the payment is confirmed.', 409);
        }

        $student = $this->db->fetchOne(
            'SELECT s.*, c.title AS course_title
             FROM academy_students s
             LEFT JOIN academy_courses c ON c.id = s.course_id
             WHERE s.id = :sid LIMIT 1',
            ['sid' => $payment['student_id']]
        );
        $invoice = $this->db->fetchOne('SELECT * FROM academy_tuition_invoices WHERE id = :iid LIMIT 1', ['iid' => $payment['invoice_id']]);
        if (!$student || !$invoice) {
            Response::notFound('Linked student or tuition invoice not found.');
        }

        $settings = AcademyService::getSettings($this->db);
        $pdf = AcademyPdfService::generateTuitionReceiptPdf($payment, $invoice, $student, $settings);
        $filename = preg_replace('/[^a-zA-Z0-9_-]/', '_', (string)$payment['receipt_no']) . '.pdf';

        header('Content-Type: application/pdf');
        header('Content-Disposition: inline; filename="' . $filename . '"');
        header('Content-Length: ' . (string)strlen($pdf));
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: private, max-age=300');
        echo $pdf;
        exit;
    }

    /**
     * GET /api/student/academy/payments/:id/proof (and admin alias)
     */
    public function downloadPaymentProof(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $payId = trim((string)($params['id'] ?? ''));
        $payment = $this->db->fetchOne('SELECT * FROM academy_payments WHERE id = :id LIMIT 1', ['id' => $payId]);
        if (!$payment || empty($payment['proof_file_path'])) {
            Response::notFound('Payment proof file not found.');
        }

        $isAdmin = Auth::isAdmin($user) && Auth::hasAnyPermission($user, ['services', 'academy']);
        if (!$isAdmin) {
            $this->requireOwnedStudent($user, (string)$payment['student_id']);
        }

        AcademyLmsService::streamStoredFile('proofs', (string)$payment['proof_file_path'], 'tuition_proof_' . $payment['payment_ref'] . '.' . pathinfo((string)$payment['proof_file_path'], PATHINFO_EXTENSION));
    }

    /**
     * GET /api/student/academy/certificates/:id/pdf (and admin alias)
     */
    public function downloadCertificatePdf(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $certId = trim((string)($params['id'] ?? ''));
        $cert = $this->db->fetchOne(
            'SELECT ac.*, s.student_id AS student_code
             FROM academy_certificates ac
             JOIN academy_students s ON s.id = ac.student_id
             WHERE ac.id = :id LIMIT 1',
            ['id' => $certId]
        );
        if (!$cert) {
            Response::notFound('Certificate not found.');
        }

        $isAdmin = Auth::isAdmin($user) && Auth::hasAnyPermission($user, ['services', 'academy']);
        if (!$isAdmin) {
            $this->requireOwnedStudent($user, (string)$cert['student_id']);
        }

        $settings = AcademyService::getSettings($this->db);
        $pdf = AcademyPdfService::generateCertificatePdf($cert, $settings);
        $filename = preg_replace('/[^a-zA-Z0-9_-]/', '_', (string)$cert['certificate_no']) . '.pdf';

        header('Content-Type: application/pdf');
        header('Content-Disposition: inline; filename="' . $filename . '"');
        header('Content-Length: ' . (string)strlen($pdf));
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: private, max-age=300');
        echo $pdf;
        exit;
    }

    // -------------------------------------------------------------------------
    // 2. INSTRUCTOR PORTAL ENDPOINTS (/api/instructor/academy/*)
    // -------------------------------------------------------------------------

    /**
     * GET /api/instructor/academy/overview
     */
    public function instructorOverview(Request $request): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $inst = $ctx['instructor'];

        if ($ctx['is_admin'] && !$inst) {
            $cohorts = $this->db->fetchAll(
                'SELECT coh.*, c.title AS course_title, ins.full_name AS instructor_name
                 FROM academy_cohorts coh
                 LEFT JOIN academy_courses c ON c.id = coh.course_id
                 LEFT JOIN academy_instructors ins ON ins.id = coh.instructor_id
                 ORDER BY coh.created_at DESC'
            );
            $courseIds = array_values(array_unique(array_map(fn($c) => (string)$c['course_id'], $cohorts)));
            $cohortIds = array_map(fn($c) => (string)$c['id'], $cohorts);
        } else {
            $iid = (string)($inst['id'] ?? '__none__');
            $cohorts = $this->db->fetchAll(
                'SELECT coh.*, c.title AS course_title, ins.full_name AS instructor_name
                 FROM academy_cohorts coh
                 LEFT JOIN academy_courses c ON c.id = coh.course_id
                 LEFT JOIN academy_instructors ins ON ins.id = coh.instructor_id
                 WHERE coh.instructor_id = :iid
                 ORDER BY coh.created_at DESC',
                ['iid' => $iid]
            );
            $courseIds = $this->getInstructorAssignedCourseIds($ctx);
            $cohortIds = array_map(fn($c) => (string)$c['id'], $cohorts);
        }

        $courses = [];
        $modules = [];
        $lessons = [];
        $assessments = [];
        $submissions = [];
        $students = [];
        $timetable = [];
        $attendance = [];
        $bookings = [];
        $announcements = [];

        if (!empty($courseIds)) {
            $phC = implode(',', array_fill(0, count($courseIds), '?'));
            $courses = $this->db->fetchAll("SELECT * FROM academy_courses WHERE id IN ({$phC}) ORDER BY display_order ASC", $courseIds);
            $modules = $this->db->fetchAll("SELECT * FROM academy_modules WHERE course_id IN ({$phC}) ORDER BY sort_order ASC, created_at ASC", $courseIds);
            $lessons = $this->db->fetchAll("SELECT * FROM academy_lessons WHERE course_id IN ({$phC}) ORDER BY sort_order ASC, created_at ASC", $courseIds);
            foreach ($lessons as &$les) {
                $les['has_resource'] = !empty($les['resource_file_path']);
                $les['resource_download_url'] = !empty($les['resource_file_path']) ? "/api/student/academy/lessons/{$les['id']}/resource" : null;
                unset($les['resource_file_path']);
            }
            unset($les);

            $assessments = $this->db->fetchAll("SELECT * FROM academy_assessments WHERE course_id IN ({$phC}) ORDER BY created_at DESC", $courseIds);
            foreach ($assessments as &$a) {
                $a['questions'] = !empty($a['questions_json']) ? json_decode((string)$a['questions_json'], true) : [];
                unset($a['questions_json']);
            }
            unset($a);
        } elseif ($ctx['is_admin']) {
            $courses = $this->db->fetchAll('SELECT * FROM academy_courses ORDER BY display_order ASC');
        }

        if (!empty($cohortIds)) {
            $phCoh = implode(',', array_fill(0, count($cohortIds), '?'));
            $timetable = $this->db->fetchAll(
                "SELECT ts.*, coh.title AS cohort_title
                 FROM academy_timetable_sessions ts
                 JOIN academy_cohorts coh ON coh.id = ts.cohort_id
                 WHERE ts.cohort_id IN ({$phCoh})
                 ORDER BY FIELD(ts.day_of_week,\"Monday\",\"Tuesday\",\"Wednesday\",\"Thursday\",\"Friday\",\"Saturday\",\"Sunday\"), ts.start_time ASC",
                $cohortIds
            );
            $attendance = $this->db->fetchAll(
                "SELECT att.*, st.student_id AS student_code, st.full_name AS student_name
                 FROM academy_attendance att
                 JOIN academy_students st ON st.id = att.student_id
                 WHERE att.cohort_id IN ({$phCoh})
                 ORDER BY att.class_date DESC, att.marked_at DESC
                 LIMIT 250",
                $cohortIds
            );
            $students = $this->db->fetchAll(
                "SELECT s.*, c.title AS course_title, coh.title AS cohort_title
                 FROM academy_students s
                 LEFT JOIN academy_courses c ON c.id = s.course_id
                 LEFT JOIN academy_cohorts coh ON coh.id = s.cohort_id
                 WHERE s.cohort_id IN ({$phCoh}) AND s.deleted_at IS NULL
                 ORDER BY s.full_name ASC",
                $cohortIds
            );
            $bookings = $this->db->fetchAll(
                "SELECT pb.*, st.student_id AS student_code, st.full_name AS student_name,
                        lb.name AS lab_name, ws.asset_tag, ws.label AS workstation_label
                 FROM academy_practical_bookings pb
                 JOIN academy_students st ON st.id = pb.student_id
                 JOIN academy_labs lb ON lb.id = pb.lab_id
                 JOIN academy_workstations ws ON ws.id = pb.workstation_id
                 WHERE pb.cohort_id IN ({$phCoh}) OR st.cohort_id IN ({$phCoh})
                 ORDER BY pb.booking_date DESC, pb.created_at DESC
                 LIMIT 120",
                array_merge($cohortIds, $cohortIds)
            );
        } elseif ($ctx['is_admin']) {
            $students = $this->db->fetchAll(
                'SELECT s.*, c.title AS course_title, coh.title AS cohort_title
                 FROM academy_students s
                 LEFT JOIN academy_courses c ON c.id = s.course_id
                 LEFT JOIN academy_cohorts coh ON coh.id = s.cohort_id
                 WHERE s.deleted_at IS NULL ORDER BY s.created_at DESC LIMIT 200'
            );
        }

        if (!empty($students)) {
            $stuIds = array_map(fn($s) => (string)$s['id'], $students);
            $phS = implode(',', array_fill(0, count($stuIds), '?'));
            $submissions = $this->db->fetchAll(
                "SELECT sub.*, st.student_id AS student_code, st.full_name AS student_name, a.title AS assessment_title, a.assessment_type
                 FROM academy_submissions sub
                 JOIN academy_students st ON st.id = sub.student_id
                 JOIN academy_assessments a ON a.id = sub.assessment_id
                 WHERE sub.student_id IN ({$phS})
                 ORDER BY CASE WHEN sub.status = \"submitted\" THEN 0 ELSE 1 END, sub.submitted_at DESC",
                $stuIds
            );
            foreach ($submissions as &$sr) {
                $sr['has_attachment'] = !empty($sr['attachment_path']);
                $sr['attachment_download_url'] = !empty($sr['attachment_path']) ? "/api/student/academy/submissions/{$sr['id']}/attachment" : null;
                $sr['answers'] = !empty($sr['answers_json']) ? json_decode((string)$sr['answers_json'], true) : [];
                unset($sr['attachment_path'], $sr['answers_json']);
            }
            unset($sr);
        }

        $announcements = $this->db->fetchAll(
            'SELECT * FROM academy_announcements ORDER BY created_at DESC LIMIT 30'
        );

        Response::success([
            'instructor' => $inst,
            'is_admin' => $ctx['is_admin'],
            'courses' => $courses,
            'cohorts' => $cohorts,
            'students' => $students,
            'modules' => $modules,
            'lessons' => $lessons,
            'timetable' => $timetable,
            'attendance' => $attendance,
            'assessments' => $assessments,
            'submissions' => $submissions,
            'practical_bookings' => $bookings,
            'announcements' => $announcements,
        ]);
    }

    /**
     * PUT /api/instructor/academy/profile
     */
    public function updateInstructorProfile(Request $request): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        if (!$ctx['instructor']) {
            Response::error('No faculty instructor profile exists for this account.', 404);
        }
        $body = $request->getBody();
        $id = (string)$ctx['instructor']['id'];

        $this->db->execute(
            'UPDATE academy_instructors
             SET phone = :phone, whatsapp_number = :wa, specialization = :spec,
                 qualifications = :qual, bio = :bio, updated_at = NOW()
             WHERE id = :id',
            [
                'phone' => trim((string)($body['phone'] ?? ($ctx['instructor']['phone'] ?? ''))),
                'wa' => trim((string)($body['whatsapp_number'] ?? ($ctx['instructor']['whatsapp_number'] ?? ''))),
                'spec' => trim((string)($body['specialization'] ?? ($ctx['instructor']['specialization'] ?? ''))),
                'qual' => trim((string)($body['qualifications'] ?? ($ctx['instructor']['qualifications'] ?? ''))),
                'bio' => trim((string)($body['bio'] ?? ($ctx['instructor']['bio'] ?? ''))),
                'id' => $id,
            ]
        );
        $updated = $this->db->fetchOne('SELECT * FROM academy_instructors WHERE id = :id', ['id' => $id]);
        Response::success(['instructor' => $updated], 'Instructor profile updated.');
    }

    /**
     * PUT /api/instructor/academy/cohorts/:id
     */
    public function updateCohortLink(Request $request, array $params): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $cohortId = trim((string)($params['id'] ?? ''));
        $coh = $this->db->fetchOne('SELECT * FROM academy_cohorts WHERE id = :id LIMIT 1', ['id' => $cohortId]);
        if (!$coh) {
            Response::notFound('Cohort not found.');
        }
        $this->assertInstructorCourseAccess($ctx, (string)$coh['course_id'], $cohortId);

        $body = $request->getBody();
        $this->db->execute(
            'UPDATE academy_cohorts
             SET campus_venue = COALESCE(:cv, campus_venue),
                 online_meeting_link = :oml,
                 schedule_summary = COALESCE(:ss, schedule_summary),
                 updated_at = NOW()
             WHERE id = :id',
            [
                'cv' => array_key_exists('campus_venue', $body) ? trim((string)$body['campus_venue']) : null,
                'oml' => trim((string)($body['online_meeting_link'] ?? ($coh['online_meeting_link'] ?? ''))) ?: null,
                'ss' => array_key_exists('schedule_summary', $body) ? trim((string)$body['schedule_summary']) : null,
                'id' => $cohortId,
            ]
        );
        Response::success(['cohort' => $this->db->fetchOne('SELECT * FROM academy_cohorts WHERE id = :id', ['id' => $cohortId])], 'Cohort classroom details updated.');
    }

    /**
     * POST|PUT /api/instructor/academy/modules(/:id)
     */
    public function saveModule(Request $request, array $params = []): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $body = $request->getBody();
        $id = trim((string)($params['id'] ?? ($body['id'] ?? '')));
        $courseId = trim((string)($body['course_id'] ?? ''));
        if ($courseId === '' && $id !== '') {
            $ex = $this->db->fetchOne('SELECT * FROM academy_modules WHERE id = :id', ['id' => $id]);
            if ($ex) {
                $courseId = (string)$ex['course_id'];
            }
        }
        if ($courseId === '') {
            Response::error('Course ID is required.', 422);
        }
        $this->assertInstructorCourseAccess($ctx, $courseId);

        if ($id !== '') {
            $this->db->execute(
                'UPDATE academy_modules
                 SET title = :t, subject_area = :sa, description = :d, sort_order = :so, is_published = :pub, updated_at = NOW()
                 WHERE id = :id AND course_id = :cid',
                [
                    't' => trim((string)($body['title'] ?? 'Module')),
                    'sa' => trim((string)($body['subject_area'] ?? '')) ?: null,
                    'd' => trim((string)($body['description'] ?? '')) ?: null,
                    'so' => max(1, (int)($body['sort_order'] ?? 1)),
                    'pub' => isset($body['is_published']) ? ((bool)$body['is_published'] ? 1 : 0) : 1,
                    'id' => $id,
                    'cid' => $courseId,
                ]
            );
        } else {
            $id = Security::generateUuid();
            $this->db->execute(
                'INSERT INTO academy_modules (id, course_id, title, subject_area, description, sort_order, is_published)
                 VALUES (:id, :cid, :t, :sa, :d, :so, :pub)',
                [
                    'id' => $id,
                    'cid' => $courseId,
                    't' => trim((string)($body['title'] ?? 'New Module')),
                    'sa' => trim((string)($body['subject_area'] ?? '')) ?: null,
                    'd' => trim((string)($body['description'] ?? '')) ?: null,
                    'so' => max(1, (int)($body['sort_order'] ?? 1)),
                    'pub' => isset($body['is_published']) ? ((bool)$body['is_published'] ? 1 : 0) : 1,
                ]
            );
        }
        $row = $this->db->fetchOne('SELECT * FROM academy_modules WHERE id = :id', ['id' => $id]);
        Response::success(['module' => $row], 'Course module saved.');
    }

    /**
     * DELETE /api/instructor/academy/modules/:id
     */
    public function deleteModule(Request $request, array $params): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        $mod = $this->db->fetchOne('SELECT * FROM academy_modules WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$mod) {
            Response::notFound('Module not found.');
        }
        $this->assertInstructorCourseAccess($ctx, (string)$mod['course_id']);
        $this->db->execute('DELETE FROM academy_lessons WHERE module_id = :mid', ['mid' => $id]);
        $this->db->execute('DELETE FROM academy_modules WHERE id = :id', ['id' => $id]);
        Response::success(null, 'Module and its lessons removed.');
    }

    /**
     * POST /api/instructor/academy/lessons/upload
     */
    public function uploadLessonMaterial(Request $request): void
    {
        $this->requireInstructorOrAdmin($request);
        if (empty($_FILES['file'])) {
            Response::error('Please choose a PDF, image, or document file.', 422);
        }
        try {
            $stored = AcademyLmsService::storeUploadedFile($_FILES['file'], 'lessons');
            Response::success($stored, 'Learning resource uploaded securely.');
        } catch (Throwable $e) {
            Response::error($e->getMessage(), 422);
        }
    }

    /**
     * POST|PUT /api/instructor/academy/lessons(/:id)
     */
    public function saveLesson(Request $request, array $params = []): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $body = $request->getBody();
        $id = trim((string)($params['id'] ?? ($body['id'] ?? '')));
        $moduleId = trim((string)($body['module_id'] ?? ''));
        $existing = $id !== '' ? $this->db->fetchOne('SELECT * FROM academy_lessons WHERE id = :id LIMIT 1', ['id' => $id]) : null;
        if ($moduleId === '' && $existing) {
            $moduleId = (string)$existing['module_id'];
        }
        $mod = $this->db->fetchOne('SELECT * FROM academy_modules WHERE id = :mid LIMIT 1', ['mid' => $moduleId]);
        if (!$mod) {
            Response::error('Valid module_id is required for a lesson.', 422);
        }

        $courseId = (string)$mod['course_id'];
        $this->assertInstructorCourseAccess($ctx, $courseId);

        $contentType = (string)($body['content_type'] ?? ($existing['content_type'] ?? 'text'));
        if (!in_array($contentType, ['text', 'video', 'pdf', 'practical', 'mixed'], true)) {
            $contentType = 'text';
        }

        if ($existing) {
            $this->db->execute(
                'UPDATE academy_lessons
                 SET module_id = :mid, title = :t, topic_name = :tn, content_type = :ct,
                     body_content = :bc, video_url = :vu,
                     resource_file_path = COALESCE(NULLIF(:rfp, ""), resource_file_path),
                     resource_file_name = COALESCE(NULLIF(:rfn, ""), resource_file_name),
                     duration_mins = :dm, sort_order = :so, is_published = :pub, updated_at = NOW()
                 WHERE id = :id',
                [
                    'mid' => $moduleId,
                    't' => trim((string)($body['title'] ?? $existing['title'])),
                    'tn' => trim((string)($body['topic_name'] ?? ($existing['topic_name'] ?? ''))) ?: null,
                    'ct' => $contentType,
                    'bc' => $body['body_content'] ?? $existing['body_content'],
                    'vu' => trim((string)($body['video_url'] ?? ($existing['video_url'] ?? ''))) ?: null,
                    'rfp' => trim((string)($body['resource_file_path'] ?? '')),
                    'rfn' => trim((string)($body['resource_file_name'] ?? '')),
                    'dm' => max(5, (int)($body['duration_mins'] ?? $existing['duration_mins'])),
                    'so' => max(1, (int)($body['sort_order'] ?? $existing['sort_order'])),
                    'pub' => isset($body['is_published']) ? ((bool)$body['is_published'] ? 1 : 0) : (int)$existing['is_published'],
                    'id' => $id,
                ]
            );
        } else {
            $id = Security::generateUuid();
            $this->db->execute(
                'INSERT INTO academy_lessons
                 (id, module_id, course_id, title, topic_name, content_type, body_content, video_url,
                  resource_file_path, resource_file_name, duration_mins, sort_order, is_published, created_by)
                 VALUES (:id, :mid, :cid, :t, :tn, :ct, :bc, :vu, :rfp, :rfn, :dm, :so, :pub, :cby)',
                [
                    'id' => $id,
                    'mid' => $moduleId,
                    'cid' => $courseId,
                    't' => trim((string)($body['title'] ?? 'New Lesson')),
                    'tn' => trim((string)($body['topic_name'] ?? '')) ?: null,
                    'ct' => $contentType,
                    'bc' => $body['body_content'] ?? null,
                    'vu' => trim((string)($body['video_url'] ?? '')) ?: null,
                    'rfp' => trim((string)($body['resource_file_path'] ?? '')) ?: null,
                    'rfn' => trim((string)($body['resource_file_name'] ?? '')) ?: null,
                    'dm' => max(5, (int)($body['duration_mins'] ?? 45)),
                    'so' => max(1, (int)($body['sort_order'] ?? 1)),
                    'pub' => isset($body['is_published']) ? ((bool)$body['is_published'] ? 1 : 0) : 1,
                    'cby' => $ctx['user']['id'],
                ]
            );
        }

        $saved = $this->db->fetchOne('SELECT * FROM academy_lessons WHERE id = :id', ['id' => $id]);
        $saved['has_resource'] = !empty($saved['resource_file_path']);
        $saved['resource_download_url'] = !empty($saved['resource_file_path']) ? "/api/student/academy/lessons/{$saved['id']}/resource" : null;
        unset($saved['resource_file_path']);

        Response::success(['lesson' => $saved], 'Lesson saved successfully.');
    }

    /**
     * DELETE /api/instructor/academy/lessons/:id
     */
    public function deleteLesson(Request $request, array $params): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        $les = $this->db->fetchOne('SELECT * FROM academy_lessons WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$les) {
            Response::notFound('Lesson not found.');
        }
        $this->assertInstructorCourseAccess($ctx, (string)$les['course_id']);
        $this->db->execute('DELETE FROM academy_lesson_progress WHERE lesson_id = :lid', ['lid' => $id]);
        $this->db->execute('DELETE FROM academy_lessons WHERE id = :id', ['id' => $id]);
        Response::success(null, 'Lesson deleted.');
    }

    /**
     * POST|PUT /api/instructor/academy/timetable(/:id)
     */
    public function saveTimetableSession(Request $request, array $params = []): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $body = $request->getBody();
        $id = trim((string)($params['id'] ?? ($body['id'] ?? '')));
        $cohortId = trim((string)($body['cohort_id'] ?? ''));
        if ($cohortId === '' && $id !== '') {
            $ex = $this->db->fetchOne('SELECT cohort_id FROM academy_timetable_sessions WHERE id = :id', ['id' => $id]);
            $cohortId = (string)($ex['cohort_id'] ?? '');
        }
        $coh = $this->db->fetchOne('SELECT * FROM academy_cohorts WHERE id = :id LIMIT 1', ['id' => $cohortId]);
        if (!$coh) {
            Response::error('Valid cohort_id is required.', 422);
        }
        $this->assertInstructorCourseAccess($ctx, (string)$coh['course_id'], $cohortId);

        $day = (string)($body['day_of_week'] ?? 'Monday');
        if (!in_array($day, ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], true)) {
            $day = 'Monday';
        }
        $mode = (string)($body['delivery_mode'] ?? ($coh['delivery_mode'] ?? 'physical'));
        if (!in_array($mode, ['physical', 'online', 'hybrid'], true)) {
            $mode = 'physical';
        }

        if ($id !== '') {
            $this->db->execute(
                'UPDATE academy_timetable_sessions
                 SET day_of_week = :dow, session_date = :sd, start_time = :st, end_time = :et,
                     topic = :tp, delivery_mode = :dm, venue_or_link = :vol, updated_at = NOW()
                 WHERE id = :id',
                [
                    'dow' => $day,
                    'sd' => !empty($body['session_date']) ? (string)$body['session_date'] : null,
                    'st' => trim((string)($body['start_time'] ?? '09:00')),
                    'et' => trim((string)($body['end_time'] ?? '12:00')),
                    'tp' => trim((string)($body['topic'] ?? 'Training Session')),
                    'dm' => $mode,
                    'vol' => trim((string)($body['venue_or_link'] ?? '')) ?: null,
                    'id' => $id,
                ]
            );
        } else {
            $id = Security::generateUuid();
            $this->db->execute(
                'INSERT INTO academy_timetable_sessions
                 (id, cohort_id, course_id, instructor_id, day_of_week, session_date, start_time, end_time, topic, delivery_mode, venue_or_link)
                 VALUES (:id, :coh, :cid, :iid, :dow, :sd, :st, :et, :tp, :dm, :vol)',
                [
                    'id' => $id,
                    'coh' => $cohortId,
                    'cid' => $coh['course_id'],
                    'iid' => $coh['instructor_id'] ?? ($ctx['instructor']['id'] ?? null),
                    'dow' => $day,
                    'sd' => !empty($body['session_date']) ? (string)$body['session_date'] : null,
                    'st' => trim((string)($body['start_time'] ?? '09:00')),
                    'et' => trim((string)($body['end_time'] ?? '12:00')),
                    'tp' => trim((string)($body['topic'] ?? 'Training Session')),
                    'dm' => $mode,
                    'vol' => trim((string)($body['venue_or_link'] ?? ($coh['online_meeting_link'] ?: $coh['campus_venue'] ?: ''))) ?: null,
                ]
            );
        }

        Response::success(['session' => $this->db->fetchOne('SELECT * FROM academy_timetable_sessions WHERE id = :id', ['id' => $id])], 'Timetable session saved.');
    }

    /**
     * DELETE /api/instructor/academy/timetable/:id
     */
    public function deleteTimetableSession(Request $request, array $params): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        $sess = $this->db->fetchOne('SELECT * FROM academy_timetable_sessions WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$sess) {
            Response::notFound('Timetable session not found.');
        }
        $this->assertInstructorCourseAccess($ctx, (string)$sess['course_id'], (string)$sess['cohort_id']);
        $this->db->execute('DELETE FROM academy_timetable_sessions WHERE id = :id', ['id' => $id]);
        Response::success(null, 'Timetable session deleted.');
    }

    /**
     * POST /api/instructor/academy/attendance/mark
     */
    public function markAttendanceBatch(Request $request): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $body = $request->getBody();
        $cohortId = trim((string)($body['cohort_id'] ?? ''));
        $classDate = trim((string)($body['class_date'] ?? date('Y-m-d')));
        $topic = trim((string)($body['session_topic'] ?? 'Scheduled Class Session'));
        $records = is_array($body['records'] ?? null) ? $body['records'] : [];

        if ($cohortId === '' || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $classDate) || empty($records)) {
            Response::error('Cohort, valid class_date, and at least one student attendance entry are required.', 422);
        }
        $coh = $this->db->fetchOne('SELECT * FROM academy_cohorts WHERE id = :id LIMIT 1', ['id' => $cohortId]);
        if (!$coh) {
            Response::notFound('Cohort not found.');
        }
        $this->assertInstructorCourseAccess($ctx, (string)$coh['course_id'], $cohortId);

        $count = 0;
        foreach ($records as $rec) {
            $sid = trim((string)($rec['student_id'] ?? ''));
            $st = strtolower(trim((string)($rec['status'] ?? 'present')));
            if ($sid === '' || !in_array($st, ['present', 'absent', 'late', 'excused'], true)) {
                continue;
            }
            $stu = $this->db->fetchOne('SELECT id FROM academy_students WHERE id = :sid AND deleted_at IS NULL LIMIT 1', ['sid' => $sid]);
            if (!$stu) {
                continue;
            }

            $existing = $this->db->fetchOne(
                'SELECT id FROM academy_attendance WHERE cohort_id = :coh AND class_date = :cd AND student_id = :sid LIMIT 1',
                ['coh' => $cohortId, 'cd' => $classDate, 'sid' => $sid]
            );
            if ($existing) {
                $this->db->execute(
                    'UPDATE academy_attendance SET status = :st, session_topic = :tp, notes = :notes, marked_by = :mby, marked_at = NOW() WHERE id = :id',
                    ['st' => $st, 'tp' => $topic, 'notes' => trim((string)($rec['notes'] ?? '')) ?: null, 'mby' => $ctx['user']['id'], 'id' => $existing['id']]
                );
            } else {
                $this->db->execute(
                    'INSERT INTO academy_attendance (id, cohort_id, class_date, session_topic, student_id, status, notes, marked_by, marked_at)
                     VALUES (:id, :coh, :cd, :tp, :sid, :st, :notes, :mby, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'coh' => $cohortId,
                        'cd' => $classDate,
                        'tp' => $topic,
                        'sid' => $sid,
                        'st' => $st,
                        'notes' => trim((string)($rec['notes'] ?? '')) ?: null,
                        'mby' => $ctx['user']['id'],
                    ]
                );
            }
            AcademyLmsService::recomputeStudentMetrics($this->db, $sid);
            $count++;
        }

        Response::success(['marked_count' => $count], "Attendance recorded for {$count} student(s).");
    }

    /**
     * POST /api/instructor/academy/practicals/:id/verify
     */
    public function verifyPracticalBooking(Request $request, array $params): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $bookingId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();
        $status = strtolower(trim((string)($body['status'] ?? 'completed')));
        if (!in_array($status, ['checked_in', 'completed', 'no_show', 'cancelled'], true)) {
            Response::error('Invalid practical booking status.', 422);
        }

        $bk = $this->db->fetchOne(
            'SELECT pb.*, st.course_id, st.user_id, st.email, st.full_name
             FROM academy_practical_bookings pb
             JOIN academy_students st ON st.id = pb.student_id
             WHERE pb.id = :id LIMIT 1',
            ['id' => $bookingId]
        );
        if (!$bk) {
            Response::notFound('Practical booking not found.');
        }
        $this->assertInstructorCourseAccess($ctx, (string)$bk['course_id']);

        $this->db->execute(
            'UPDATE academy_practical_bookings
             SET status = :st, completion_notes = :notes, verified_by = :vby, verified_at = NOW(), updated_at = NOW()
             WHERE id = :id',
            [
                'st' => $status,
                'notes' => trim((string)($body['completion_notes'] ?? '')) ?: null,
                'vby' => $ctx['user']['id'],
                'id' => $bookingId,
            ]
        );

        if (!empty($bk['user_id'])) {
            AcademyLmsService::notifyUser(
                $this->db,
                (string)$bk['user_id'],
                'Practical Lab Booking ' . ucwords(str_replace('_', ' ', $status)),
                "Your lab booking on {$bk['booking_date']} ({$bk['slot_label']}) has been marked as {$status}.",
                $status === 'completed' ? 'success' : 'info'
            );
        }

        Response::success(['status' => $status], 'Practical lab booking updated.');
    }

    /**
     * POST|PUT /api/instructor/academy/assessments(/:id)
     */
    public function saveAssessment(Request $request, array $params = []): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $body = $request->getBody();
        $id = trim((string)($params['id'] ?? ($body['id'] ?? '')));
        $existing = $id !== '' ? $this->db->fetchOne('SELECT * FROM academy_assessments WHERE id = :id LIMIT 1', ['id' => $id]) : null;
        $courseId = trim((string)($body['course_id'] ?? ($existing['course_id'] ?? '')));
        if ($courseId === '') {
            Response::error('course_id is required.', 422);
        }
        $cohortId = trim((string)($body['cohort_id'] ?? ($existing['cohort_id'] ?? ''))) ?: null;
        $this->assertInstructorCourseAccess($ctx, $courseId, $cohortId);

        $type = (string)($body['assessment_type'] ?? ($existing['assessment_type'] ?? 'assignment'));
        if (!in_array($type, ['assignment', 'quiz', 'exam'], true)) {
            $type = 'assignment';
        }
        $questionsJson = array_key_exists('questions', $body)
            ? json_encode(is_array($body['questions']) ? $body['questions'] : [])
            : ($existing['questions_json'] ?? null);

        if ($existing) {
            $this->db->execute(
                'UPDATE academy_assessments
                 SET cohort_id = :coh, module_id = :mid, assessment_type = :tp, title = :t, instructions = :ins,
                     questions_json = :qj, max_score = :ms, passing_score = :ps, weight_percent = :wp,
                     duration_mins = :dm, due_at = :da, is_published = :pub, allow_resubmit = :ar, updated_at = NOW()
                 WHERE id = :id',
                [
                    'coh' => $cohortId,
                    'mid' => trim((string)($body['module_id'] ?? ($existing['module_id'] ?? ''))) ?: null,
                    'tp' => $type,
                    't' => trim((string)($body['title'] ?? $existing['title'])),
                    'ins' => trim((string)($body['instructions'] ?? ($existing['instructions'] ?? ''))) ?: null,
                    'qj' => $questionsJson,
                    'ms' => max(1.0, (float)($body['max_score'] ?? $existing['max_score'])),
                    'ps' => max(0.0, (float)($body['passing_score'] ?? $existing['passing_score'])),
                    'wp' => max(1.0, min(100.0, (float)($body['weight_percent'] ?? $existing['weight_percent']))),
                    'dm' => !empty($body['duration_mins']) ? (int)$body['duration_mins'] : null,
                    'da' => !empty($body['due_at']) ? (string)$body['due_at'] : null,
                    'pub' => isset($body['is_published']) ? ((bool)$body['is_published'] ? 1 : 0) : (int)$existing['is_published'],
                    'ar' => isset($body['allow_resubmit']) ? ((bool)$body['allow_resubmit'] ? 1 : 0) : (int)$existing['allow_resubmit'],
                    'id' => $id,
                ]
            );
        } else {
            $id = Security::generateUuid();
            $this->db->execute(
                'INSERT INTO academy_assessments
                 (id, course_id, cohort_id, module_id, instructor_id, assessment_type, title, instructions,
                  questions_json, max_score, passing_score, weight_percent, duration_mins, due_at, is_published, allow_resubmit)
                 VALUES
                 (:id, :cid, :coh, :mid, :iid, :tp, :t, :ins, :qj, :ms, :ps, :wp, :dm, :da, :pub, :ar)',
                [
                    'id' => $id,
                    'cid' => $courseId,
                    'coh' => $cohortId,
                    'mid' => trim((string)($body['module_id'] ?? '')) ?: null,
                    'iid' => $ctx['instructor']['id'] ?? null,
                    'tp' => $type,
                    't' => trim((string)($body['title'] ?? 'Course Assessment')),
                    'ins' => trim((string)($body['instructions'] ?? '')) ?: null,
                    'qj' => $questionsJson,
                    'ms' => max(1.0, (float)($body['max_score'] ?? 100.0)),
                    'ps' => max(0.0, (float)($body['passing_score'] ?? 60.0)),
                    'wp' => max(1.0, min(100.0, (float)($body['weight_percent'] ?? 25.0))),
                    'dm' => !empty($body['duration_mins']) ? (int)$body['duration_mins'] : null,
                    'da' => !empty($body['due_at']) ? (string)$body['due_at'] : null,
                    'pub' => isset($body['is_published']) ? ((bool)$body['is_published'] ? 1 : 0) : 1,
                    'ar' => isset($body['allow_resubmit']) ? ((bool)$body['allow_resubmit'] ? 1 : 0) : 0,
                ]
            );
        }

        $row = $this->db->fetchOne('SELECT * FROM academy_assessments WHERE id = :id', ['id' => $id]);
        $row['questions'] = !empty($row['questions_json']) ? json_decode((string)$row['questions_json'], true) : [];
        unset($row['questions_json']);
        Response::success(['assessment' => $row], 'Assessment saved successfully.');
    }

    /**
     * DELETE /api/instructor/academy/assessments/:id
     */
    public function deleteAssessment(Request $request, array $params): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $id = trim((string)($params['id'] ?? ''));
        $as = $this->db->fetchOne('SELECT * FROM academy_assessments WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$as) {
            Response::notFound('Assessment not found.');
        }
        $this->assertInstructorCourseAccess($ctx, (string)$as['course_id'], $as['cohort_id'] ?: null);
        $this->db->execute('DELETE FROM academy_submissions WHERE assessment_id = :aid', ['aid' => $id]);
        $this->db->execute('DELETE FROM academy_assessments WHERE id = :id', ['id' => $id]);
        Response::success(null, 'Assessment deleted.');
    }

    /**
     * POST /api/instructor/academy/submissions/:id/grade
     */
    public function gradeSubmission(Request $request, array $params): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $subId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();

        $sub = $this->db->fetchOne(
            'SELECT s.*, a.course_id, a.cohort_id, a.title AS assessment_title, a.max_score,
                    st.user_id AS student_user_id, st.email AS student_email, st.full_name AS student_name
             FROM academy_submissions s
             JOIN academy_assessments a ON a.id = s.assessment_id
             JOIN academy_students st ON st.id = s.student_id
             WHERE s.id = :id LIMIT 1',
            ['id' => $subId]
        );
        if (!$sub) {
            Response::notFound('Submission not found.');
        }
        $this->assertInstructorCourseAccess($ctx, (string)$sub['course_id'], $sub['cohort_id'] ?: null);

        $maxScore = (float)$sub['max_score'];
        $manualScore = max(0.0, min($maxScore, (float)($body['score'] ?? $body['manual_score'] ?? 0)));
        $status = (string)($body['status'] ?? 'graded');
        if (!in_array($status, ['graded', 'returned'], true)) {
            $status = 'graded';
        }
        $feedback = trim((string)($body['feedback'] ?? ''));

        $this->db->execute(
            'UPDATE academy_submissions
             SET manual_score = :ms, final_score = :fs, feedback = :fb, status = :st,
                 graded_by = :gby, graded_at = NOW(), updated_at = NOW()
             WHERE id = :id',
            [
                'ms' => $manualScore,
                'fs' => $manualScore,
                'fb' => $feedback ?: null,
                'st' => $status,
                'gby' => $ctx['user']['id'],
                'id' => $subId,
            ]
        );

        $eligibility = AcademyLmsService::recomputeStudentMetrics($this->db, (string)$sub['student_id']);
        if (!empty($sub['student_user_id'])) {
            AcademyLmsService::notifyUser(
                $this->db,
                (string)$sub['student_user_id'],
                $status === 'returned' ? 'Assessment Returned for Revision' : 'Assessment Graded',
                "Your submission for '{$sub['assessment_title']}' received {$manualScore}/{$maxScore}." . ($feedback !== '' ? " Feedback: {$feedback}" : ''),
                $status === 'returned' ? 'warning' : 'success',
                '#portal',
                true,
                (string)$sub['student_email'],
                (string)$sub['student_name']
            );
        }

        Response::success([
            'submission' => $this->db->fetchOne('SELECT * FROM academy_submissions WHERE id = :id', ['id' => $subId]),
            'eligibility' => $eligibility,
        ], 'Submission graded successfully.');
    }

    /**
     * POST /api/instructor/academy/announcements
     */
    public function postInstructorAnnouncement(Request $request): void
    {
        $ctx = $this->requireInstructorOrAdmin($request);
        $body = $request->getBody();
        $courseId = trim((string)($body['course_id'] ?? '')) ?: null;
        $cohortId = trim((string)($body['cohort_id'] ?? '')) ?: null;

        if ($courseId !== null) {
            $this->assertInstructorCourseAccess($ctx, $courseId, $cohortId);
        } elseif (!$ctx['is_admin']) {
            $courseIds = $this->getInstructorAssignedCourseIds($ctx);
            if (empty($courseIds)) {
                Response::forbidden('You do not have assigned courses to announce to.');
            }
            $courseId = $courseIds[0];
        }

        $ann = $this->createAndDispatchAnnouncement($ctx['user'], $body + [
            'course_id' => $courseId,
            'cohort_id' => $cohortId,
            'target_role' => 'student',
        ]);
        Response::success(['announcement' => $ann], 'Announcement posted to students.', 201);
    }

    // -------------------------------------------------------------------------
    // 3. ADMIN LMS MANAGEMENT ENDPOINTS (/api/admin/academy/lms/*)
    // -------------------------------------------------------------------------

    /**
     * GET /api/admin/academy/lms/overview
     */
    public function adminLmsOverview(Request $request): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);

        $instructors = $this->db->fetchAll(
            'SELECT ins.*,
                    (SELECT COUNT(*) FROM academy_cohorts ch WHERE ch.instructor_id = ins.id) AS cohorts_count
             FROM academy_instructors ins
             ORDER BY ins.created_at DESC'
        );
        $cohorts = $this->db->fetchAll(
            'SELECT coh.*, c.title AS course_title, ins.full_name AS instructor_name,
                    (SELECT COUNT(*) FROM academy_students st WHERE st.cohort_id = coh.id AND st.deleted_at IS NULL) AS enrolled_count
             FROM academy_cohorts coh
             LEFT JOIN academy_courses c ON c.id = coh.course_id
             LEFT JOIN academy_instructors ins ON ins.id = coh.instructor_id
             ORDER BY coh.created_at DESC'
        );
        $timetable = $this->db->fetchAll(
            'SELECT ts.*, coh.title AS cohort_title, c.title AS course_title, ins.full_name AS instructor_name
             FROM academy_timetable_sessions ts
             LEFT JOIN academy_cohorts coh ON coh.id = ts.cohort_id
             LEFT JOIN academy_courses c ON c.id = ts.course_id
             LEFT JOIN academy_instructors ins ON ins.id = ts.instructor_id
             ORDER BY FIELD(ts.day_of_week,"Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"), ts.start_time ASC'
        );
        $modules = $this->db->fetchAll(
            'SELECT m.*, c.title AS course_title FROM academy_modules m LEFT JOIN academy_courses c ON c.id = m.course_id ORDER BY m.course_id ASC, m.sort_order ASC'
        );
        $lessons = $this->db->fetchAll(
            'SELECT l.*, m.title AS module_title, c.title AS course_title
             FROM academy_lessons l
             LEFT JOIN academy_modules m ON m.id = l.module_id
             LEFT JOIN academy_courses c ON c.id = l.course_id
             ORDER BY l.course_id ASC, l.sort_order ASC'
        );
        foreach ($lessons as &$les) {
            $les['has_resource'] = !empty($les['resource_file_path']);
            $les['resource_download_url'] = !empty($les['resource_file_path']) ? "/api/student/academy/lessons/{$les['id']}/resource" : null;
            unset($les['resource_file_path']);
        }
        unset($les);

        $labs = $this->db->fetchAll(
            'SELECT l.*, (SELECT COUNT(*) FROM academy_workstations w WHERE w.lab_id = l.id) AS workstations_count
             FROM academy_labs l ORDER BY l.name ASC'
        );
        $workstations = $this->db->fetchAll(
            'SELECT w.*, l.name AS lab_name, l.room_code FROM academy_workstations w JOIN academy_labs l ON l.id = w.lab_id ORDER BY l.name ASC, w.asset_tag ASC'
        );
        $bookings = $this->db->fetchAll(
            'SELECT pb.*, st.student_id AS student_code, st.full_name AS student_name,
                    lb.name AS lab_name, ws.asset_tag, ws.label AS workstation_label
             FROM academy_practical_bookings pb
             JOIN academy_students st ON st.id = pb.student_id
             JOIN academy_labs lb ON lb.id = pb.lab_id
             JOIN academy_workstations ws ON ws.id = pb.workstation_id
             ORDER BY pb.booking_date DESC, pb.created_at DESC
             LIMIT 200'
        );
        $assessments = $this->db->fetchAll(
            'SELECT a.*, c.title AS course_title, coh.title AS cohort_title
             FROM academy_assessments a
             LEFT JOIN academy_courses c ON c.id = a.course_id
             LEFT JOIN academy_cohorts coh ON coh.id = a.cohort_id
             ORDER BY a.created_at DESC'
        );
        foreach ($assessments as &$a) {
            $a['questions'] = !empty($a['questions_json']) ? json_decode((string)$a['questions_json'], true) : [];
            unset($a['questions_json']);
        }
        unset($a);

        $submissions = $this->db->fetchAll(
            'SELECT sub.*, st.student_id AS student_code, st.full_name AS student_name, a.title AS assessment_title, a.assessment_type, c.title AS course_title
             FROM academy_submissions sub
             JOIN academy_students st ON st.id = sub.student_id
             JOIN academy_assessments a ON a.id = sub.assessment_id
             LEFT JOIN academy_courses c ON c.id = a.course_id
             ORDER BY CASE WHEN sub.status = "submitted" THEN 0 ELSE 1 END, sub.submitted_at DESC
             LIMIT 250'
        );
        foreach ($submissions as &$sr) {
            $sr['has_attachment'] = !empty($sr['attachment_path']);
            $sr['attachment_download_url'] = !empty($sr['attachment_path']) ? "/api/student/academy/submissions/{$sr['id']}/attachment" : null;
            $sr['answers'] = !empty($sr['answers_json']) ? json_decode((string)$sr['answers_json'], true) : [];
            unset($sr['attachment_path'], $sr['answers_json']);
        }
        unset($sr);

        $invoices = $this->db->fetchAll(
            'SELECT inv.*, st.student_id AS student_code, st.full_name AS student_name, c.title AS course_title
             FROM academy_tuition_invoices inv
             JOIN academy_students st ON st.id = inv.student_id
             LEFT JOIN academy_courses c ON c.id = inv.course_id
             WHERE st.deleted_at IS NULL
             ORDER BY inv.updated_at DESC'
        );
        $payments = $this->db->fetchAll(
            'SELECT p.id, p.invoice_id, p.student_id, p.course_id, p.payment_ref, p.receipt_no,
                    p.amount, p.channel, p.gateway_reference, p.payer_name, p.notes, p.status,
                    p.verified_at, p.created_at,
                    (p.proof_file_path IS NOT NULL AND p.proof_file_path != "") AS has_proof,
                    st.student_id AS student_code, st.full_name AS student_name, c.title AS course_title
             FROM academy_payments p
             JOIN academy_students st ON st.id = p.student_id
             LEFT JOIN academy_courses c ON c.id = p.course_id
             ORDER BY CASE WHEN p.status = "pending" THEN 0 ELSE 1 END, p.created_at DESC
             LIMIT 250'
        );
        foreach ($payments as &$pm) {
            $pm['receipt_download_url'] = $pm['status'] === 'confirmed' ? "/api/student/academy/payments/{$pm['id']}/receipt" : null;
            $pm['proof_download_url'] = !empty($pm['has_proof']) ? "/api/student/academy/payments/{$pm['id']}/proof" : null;
        }
        unset($pm);

        $certificates = $this->db->fetchAll(
            'SELECT ac.*, s.student_id AS student_code
             FROM academy_certificates ac
             JOIN academy_students s ON s.id = ac.student_id
             ORDER BY ac.issued_at DESC'
        );
        foreach ($certificates as &$ct) {
            $ct['pdf_download_url'] = "/api/student/academy/certificates/{$ct['id']}/pdf";
        }
        unset($ct);

        $announcements = $this->db->fetchAll(
            'SELECT * FROM academy_announcements ORDER BY created_at DESC LIMIT 60'
        );
        $portalUsers = $this->db->fetchAll(
            'SELECT id, full_name, email, phone_number, role, assigned_dashboard, status
             FROM users WHERE status = "active" ORDER BY full_name ASC LIMIT 300'
        );

        Response::success([
            'instructors' => $instructors,
            'cohorts' => $cohorts,
            'timetable' => $timetable,
            'modules' => $modules,
            'lessons' => $lessons,
            'labs' => $labs,
            'workstations' => $workstations,
            'practical_bookings' => $bookings,
            'assessments' => $assessments,
            'submissions' => $submissions,
            'invoices' => $invoices,
            'payments' => $payments,
            'certificates' => $certificates,
            'announcements' => $announcements,
            'portal_users' => $portalUsers,
            'reports' => AcademyLmsService::buildAdminReports($this->db),
        ]);
    }

    /**
     * POST|PUT /api/admin/academy/lms/instructors(/:id)
     */
    public function adminSaveInstructor(Request $request, array $params = []): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $body = $request->getBody();
        $id = trim((string)($params['id'] ?? ($body['id'] ?? '')));
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $fullName = trim((string)($body['full_name'] ?? ''));

        if ($id === '' && ($fullName === '' || $email === '')) {
            Response::error('Full name and email are required for an instructor.', 422);
        }

        $linkedUserId = trim((string)($body['user_id'] ?? ''));
        if ($linkedUserId === '' && $email !== '') {
            $u = $this->db->fetchOne('SELECT id FROM users WHERE LOWER(email) = :e LIMIT 1', ['e' => $email]);
            if ($u) {
                $linkedUserId = (string)$u['id'];
            }
        }

        if ($id !== '') {
            $ex = $this->db->fetchOne('SELECT * FROM academy_instructors WHERE id = :id LIMIT 1', ['id' => $id]);
            if (!$ex) {
                Response::notFound('Instructor record not found.');
            }
            $this->db->execute(
                'UPDATE academy_instructors
                 SET user_id = :uid, full_name = :fn, email = :em, phone = :ph, whatsapp_number = :wa,
                     specialization = :sp, qualifications = :qu, bio = :bio, status = :st, updated_at = NOW()
                 WHERE id = :id',
                [
                    'uid' => $linkedUserId ?: ($ex['user_id'] ?: null),
                    'fn' => $fullName !== '' ? $fullName : $ex['full_name'],
                    'em' => $email !== '' ? $email : $ex['email'],
                    'ph' => trim((string)($body['phone'] ?? ($ex['phone'] ?? ''))) ?: null,
                    'wa' => trim((string)($body['whatsapp_number'] ?? ($ex['whatsapp_number'] ?? ''))) ?: null,
                    'sp' => trim((string)($body['specialization'] ?? ($ex['specialization'] ?? ''))) ?: null,
                    'qu' => trim((string)($body['qualifications'] ?? ($ex['qualifications'] ?? ''))) ?: null,
                    'bio' => trim((string)($body['bio'] ?? ($ex['bio'] ?? ''))) ?: null,
                    'st' => in_array((string)($body['status'] ?? $ex['status']), ['active', 'inactive'], true) ? (string)$body['status'] : 'active',
                    'id' => $id,
                ]
            );
        } else {
            if ($linkedUserId !== '') {
                $dupUser = $this->db->fetchOne('SELECT id FROM academy_instructors WHERE user_id = :uid LIMIT 1', ['uid' => $linkedUserId]);
                if ($dupUser) {
                    Response::error('This portal user is already linked to an active instructor profile.', 422);
                }
            }
            if ($email !== '') {
                $dupEmail = $this->db->fetchOne('SELECT id FROM academy_instructors WHERE LOWER(email) = :em LIMIT 1', ['em' => $email]);
                if ($dupEmail) {
                    Response::error('An instructor profile with this email already exists.', 422);
                }
            }
            $id = Security::generateUuid();
            $code = AcademyLmsService::nextInstructorCode($this->db);
            $this->db->execute(
                'INSERT INTO academy_instructors
                 (id, user_id, instructor_code, full_name, email, phone, whatsapp_number, specialization, qualifications, bio, status)
                 VALUES (:id, :uid, :code, :fn, :em, :ph, :wa, :sp, :qu, :bio, :st)',
                [
                    'id' => $id,
                    'uid' => $linkedUserId ?: null,
                    'code' => $code,
                    'fn' => $fullName,
                    'em' => $email,
                    'ph' => trim((string)($body['phone'] ?? '')) ?: null,
                    'wa' => trim((string)($body['whatsapp_number'] ?? ($body['phone'] ?? ''))) ?: null,
                    'sp' => trim((string)($body['specialization'] ?? '')) ?: null,
                    'qu' => trim((string)($body['qualifications'] ?? '')) ?: null,
                    'bio' => trim((string)($body['bio'] ?? '')) ?: null,
                    'st' => 'active',
                ]
            );
        }

        // Safely assign instructor portal role ONLY to non-privileged users when requested
        if ($linkedUserId !== '' && !empty($body['grant_portal_role'])) {
            $u = $this->db->fetchOne('SELECT role FROM users WHERE id = :id LIMIT 1', ['id' => $linkedUserId]);
            if ($u && in_array(strtolower((string)$u['role']), ['customer', 'student'], true)) {
                $this->db->execute(
                    'UPDATE users SET role = "instructor", assigned_dashboard = "instructor", updated_at = NOW() WHERE id = :id',
                    ['id' => $linkedUserId]
                );
            }
        }

        Response::success(['instructor' => $this->db->fetchOne('SELECT * FROM academy_instructors WHERE id = :id', ['id' => $id])], 'Instructor profile saved.');
    }

    /**
     * DELETE /api/admin/academy/lms/instructors/:id
     */
    public function adminDeleteInstructor(Request $request, array $params): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $id = trim((string)($params['id'] ?? ''));
        $this->db->execute('UPDATE academy_cohorts SET instructor_id = NULL WHERE instructor_id = :id', ['id' => $id]);
        $this->db->execute('UPDATE academy_students SET instructor_id = NULL WHERE instructor_id = :id', ['id' => $id]);
        $this->db->execute('DELETE FROM academy_instructors WHERE id = :id', ['id' => $id]);
        Response::success(null, 'Instructor removed.');
    }

    /**
     * POST|PUT /api/admin/academy/lms/cohorts(/:id)
     */
    public function adminSaveCohort(Request $request, array $params = []): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $body = $request->getBody();
        $id = trim((string)($params['id'] ?? ($body['id'] ?? '')));
        $existing = $id !== '' ? $this->db->fetchOne('SELECT * FROM academy_cohorts WHERE id = :id LIMIT 1', ['id' => $id]) : null;
        $courseId = trim((string)($body['course_id'] ?? ($existing['course_id'] ?? '')));
        if ($courseId === '') {
            Response::error('course_id is required.', 422);
        }

        $mode = (string)($body['delivery_mode'] ?? ($existing['delivery_mode'] ?? 'physical'));
        if (!in_array($mode, ['physical', 'online', 'hybrid'], true)) {
            $mode = 'physical';
        }
        $status = (string)($body['status'] ?? ($existing['status'] ?? 'active'));
        if (!in_array($status, ['upcoming', 'active', 'completed', 'archived'], true)) {
            $status = 'active';
        }
        $instructorId = array_key_exists('instructor_id', $body)
            ? (trim((string)$body['instructor_id']) ?: null)
            : ($existing['instructor_id'] ?? null);

        if ($existing) {
            $this->db->execute(
                'UPDATE academy_cohorts
                 SET course_id = :cid, instructor_id = :iid, cohort_code = :cc, title = :t, delivery_mode = :dm,
                     campus_venue = :cv, online_meeting_link = :oml, schedule_summary = :ss,
                     start_date = :sd, end_date = :ed, capacity = :cap, status = :st, updated_at = NOW()
                 WHERE id = :id',
                [
                    'cid' => $courseId,
                    'iid' => $instructorId,
                    'cc' => strtoupper(trim((string)($body['cohort_code'] ?? $existing['cohort_code']))),
                    't' => trim((string)($body['title'] ?? $existing['title'])),
                    'dm' => $mode,
                    'cv' => trim((string)($body['campus_venue'] ?? ($existing['campus_venue'] ?? ''))) ?: null,
                    'oml' => trim((string)($body['online_meeting_link'] ?? ($existing['online_meeting_link'] ?? ''))) ?: null,
                    'ss' => trim((string)($body['schedule_summary'] ?? ($existing['schedule_summary'] ?? ''))) ?: null,
                    'sd' => !empty($body['start_date']) ? (string)$body['start_date'] : ($existing['start_date'] ?? null),
                    'ed' => !empty($body['end_date']) ? (string)$body['end_date'] : ($existing['end_date'] ?? null),
                    'cap' => max(1, (int)($body['capacity'] ?? $existing['capacity'])),
                    'st' => $status,
                    'id' => $id,
                ]
            );
        } else {
            $id = Security::generateUuid();
            $code = strtoupper(trim((string)($body['cohort_code'] ?? ('HTDA-COH-' . date('Y') . '-' . strtoupper(bin2hex(random_bytes(2)))))));
            $this->db->execute(
                'INSERT INTO academy_cohorts
                 (id, course_id, instructor_id, cohort_code, title, delivery_mode, campus_venue,
                  online_meeting_link, schedule_summary, start_date, end_date, capacity, status)
                 VALUES (:id, :cid, :iid, :cc, :t, :dm, :cv, :oml, :ss, :sd, :ed, :cap, :st)',
                [
                    'id' => $id,
                    'cid' => $courseId,
                    'iid' => $instructorId,
                    'cc' => $code,
                    't' => trim((string)($body['title'] ?? 'New Training Cohort')),
                    'dm' => $mode,
                    'cv' => trim((string)($body['campus_venue'] ?? 'HAMBAK Tech Hub, Lekki')) ?: null,
                    'oml' => trim((string)($body['online_meeting_link'] ?? '')) ?: null,
                    'ss' => trim((string)($body['schedule_summary'] ?? 'Mon/Wed/Fri 09:00 - 12:00')) ?: null,
                    'sd' => !empty($body['start_date']) ? (string)$body['start_date'] : null,
                    'ed' => !empty($body['end_date']) ? (string)$body['end_date'] : null,
                    'cap' => max(1, (int)($body['capacity'] ?? 30)),
                    'st' => $status,
                ]
            );
        }

        Response::success(['cohort' => $this->db->fetchOne('SELECT * FROM academy_cohorts WHERE id = :id', ['id' => $id])], 'Cohort saved successfully.');
    }

    /**
     * DELETE /api/admin/academy/lms/cohorts/:id
     */
    public function adminDeleteCohort(Request $request, array $params): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $id = trim((string)($params['id'] ?? ''));
        $this->db->execute('UPDATE academy_students SET cohort_id = NULL WHERE cohort_id = :id', ['id' => $id]);
        $this->db->execute('DELETE FROM academy_timetable_sessions WHERE cohort_id = :id', ['id' => $id]);
        $this->db->execute('DELETE FROM academy_cohorts WHERE id = :id', ['id' => $id]);
        Response::success(null, 'Cohort deleted.');
    }

    /**
     * POST /api/admin/academy/lms/students/:id/assign-cohort
     */
    public function adminAssignStudentCohort(Request $request, array $params): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $studentRowId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();
        $cohortId = trim((string)($body['cohort_id'] ?? '')) ?: null;

        $student = $this->db->fetchOne('SELECT * FROM academy_students WHERE id = :id AND deleted_at IS NULL LIMIT 1', ['id' => $studentRowId]);
        if (!$student) {
            Response::notFound('Student not found.');
        }

        $instructorId = trim((string)($body['instructor_id'] ?? '')) ?: null;
        $deliveryMode = trim((string)($body['delivery_mode'] ?? ($student['delivery_mode'] ?? 'physical')));

        if ($cohortId !== null) {
            $coh = $this->db->fetchOne('SELECT * FROM academy_cohorts WHERE id = :id LIMIT 1', ['id' => $cohortId]);
            if (!$coh) {
                Response::notFound('Target cohort not found.');
            }
            if ($instructorId === null && !empty($coh['instructor_id'])) {
                $instructorId = (string)$coh['instructor_id'];
            }
            if (!empty($coh['delivery_mode']) && empty($body['delivery_mode'])) {
                $deliveryMode = (string)$coh['delivery_mode'];
            }
        }

        $this->db->execute(
            'UPDATE academy_students
             SET cohort_id = :coh, instructor_id = :iid, delivery_mode = :dm, updated_at = NOW()
             WHERE id = :id',
            ['coh' => $cohortId, 'iid' => $instructorId, 'dm' => $deliveryMode, 'id' => $studentRowId]
        );
        AcademyLmsService::recomputeStudentMetrics($this->db, $studentRowId);

        if (!empty($student['user_id']) && $cohortId !== null) {
            AcademyLmsService::notifyUser($this->db, (string)$student['user_id'], 'Cohort & Class Schedule Assigned', 'You have been assigned to a training cohort. View your timetable and classroom links in the Student Portal.', 'info');
        }

        Response::success(['student' => $this->db->fetchOne('SELECT * FROM academy_students WHERE id = :id', ['id' => $studentRowId])], 'Student cohort assignment saved.');
    }

    /**
     * POST|PUT /api/admin/academy/lms/labs(/:id)
     */
    public function adminSaveLab(Request $request, array $params = []): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $body = $request->getBody();
        $id = trim((string)($params['id'] ?? ($body['id'] ?? '')));
        $existing = $id !== '' ? $this->db->fetchOne('SELECT * FROM academy_labs WHERE id = :id', ['id' => $id]) : null;
        $status = (string)($body['status'] ?? ($existing['status'] ?? 'active'));
        if (!in_array($status, ['active', 'maintenance', 'inactive'], true)) {
            $status = 'active';
        }

        if ($existing) {
            $this->db->execute(
                'UPDATE academy_labs SET name = :n, room_code = :rc, location = :loc, capacity = :cap, equipment_summary = :eq, status = :st, updated_at = NOW() WHERE id = :id',
                [
                    'n' => trim((string)($body['name'] ?? $existing['name'])),
                    'rc' => strtoupper(trim((string)($body['room_code'] ?? $existing['room_code']))),
                    'loc' => trim((string)($body['location'] ?? ($existing['location'] ?? ''))) ?: null,
                    'cap' => max(1, (int)($body['capacity'] ?? $existing['capacity'])),
                    'eq' => trim((string)($body['equipment_summary'] ?? ($existing['equipment_summary'] ?? ''))) ?: null,
                    'st' => $status,
                    'id' => $id,
                ]
            );
        } else {
            $id = Security::generateUuid();
            $this->db->execute(
                'INSERT INTO academy_labs (id, name, room_code, location, capacity, equipment_summary, status)
                 VALUES (:id, :n, :rc, :loc, :cap, :eq, :st)',
                [
                    'id' => $id,
                    'n' => trim((string)($body['name'] ?? 'Practical Computer Lab')),
                    'rc' => strtoupper(trim((string)($body['room_code'] ?? ('LAB-' . strtoupper(bin2hex(random_bytes(2))))))),
                    'loc' => trim((string)($body['location'] ?? 'Main Training Centre')) ?: null,
                    'cap' => max(1, (int)($body['capacity'] ?? 20)),
                    'eq' => trim((string)($body['equipment_summary'] ?? '')) ?: null,
                    'st' => $status,
                ]
            );
        }
        Response::success(['lab' => $this->db->fetchOne('SELECT * FROM academy_labs WHERE id = :id', ['id' => $id])], 'Lab saved.');
    }

    /**
     * DELETE /api/admin/academy/lms/labs/:id
     */
    public function adminDeleteLab(Request $request, array $params): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $id = trim((string)($params['id'] ?? ''));
        $this->db->execute('DELETE FROM academy_workstations WHERE lab_id = :id', ['id' => $id]);
        $this->db->execute('DELETE FROM academy_labs WHERE id = :id', ['id' => $id]);
        Response::success(null, 'Lab deleted.');
    }

    /**
     * POST|PUT /api/admin/academy/lms/workstations(/:id)
     */
    public function adminSaveWorkstation(Request $request, array $params = []): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $body = $request->getBody();
        $id = trim((string)($params['id'] ?? ($body['id'] ?? '')));
        $existing = $id !== '' ? $this->db->fetchOne('SELECT * FROM academy_workstations WHERE id = :id', ['id' => $id]) : null;
        $labId = trim((string)($body['lab_id'] ?? ($existing['lab_id'] ?? '')));
        if ($labId === '') {
            Response::error('lab_id is required.', 422);
        }
        $status = (string)($body['status'] ?? ($existing['status'] ?? 'available'));
        if (!in_array($status, ['available', 'maintenance', 'retired'], true)) {
            $status = 'available';
        }

        if ($existing) {
            $this->db->execute(
                'UPDATE academy_workstations SET lab_id = :lid, asset_tag = :at, label = :lb, specs = :sp, status = :st, updated_at = NOW() WHERE id = :id',
                [
                    'lid' => $labId,
                    'at' => strtoupper(trim((string)($body['asset_tag'] ?? $existing['asset_tag']))),
                    'lb' => trim((string)($body['label'] ?? $existing['label'])),
                    'sp' => trim((string)($body['specs'] ?? ($existing['specs'] ?? ''))) ?: null,
                    'st' => $status,
                    'id' => $id,
                ]
            );
        } else {
            $id = Security::generateUuid();
            $this->db->execute(
                'INSERT INTO academy_workstations (id, lab_id, asset_tag, label, specs, status)
                 VALUES (:id, :lid, :at, :lb, :sp, :st)',
                [
                    'id' => $id,
                    'lid' => $labId,
                    'at' => strtoupper(trim((string)($body['asset_tag'] ?? ('PC-' . strtoupper(bin2hex(random_bytes(2))))))),
                    'lb' => trim((string)($body['label'] ?? 'Workstation')),
                    'sp' => trim((string)($body['specs'] ?? '')) ?: null,
                    'st' => $status,
                ]
            );
        }
        Response::success(['workstation' => $this->db->fetchOne('SELECT * FROM academy_workstations WHERE id = :id', ['id' => $id])], 'Workstation saved.');
    }

    /**
     * DELETE /api/admin/academy/lms/workstations/:id
     */
    public function adminDeleteWorkstation(Request $request, array $params): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $id = trim((string)($params['id'] ?? ''));
        $this->db->execute('DELETE FROM academy_workstations WHERE id = :id', ['id' => $id]);
        Response::success(null, 'Workstation deleted.');
    }

    /**
     * PUT /api/admin/academy/lms/invoices/:id
     */
    public function adminAdjustInvoice(Request $request, array $params): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $id = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();
        $inv = $this->db->fetchOne('SELECT * FROM academy_tuition_invoices WHERE id = :id LIMIT 1', ['id' => $id]);
        if (!$inv) {
            Response::notFound('Tuition invoice not found.');
        }

        $total = max(0.0, (float)($body['total_amount'] ?? $inv['total_amount']));
        $waived = !empty($body['waived']);
        $instAllowed = isset($body['installment_allowed']) ? ((bool)$body['installment_allowed'] ? 1 : 0) : (int)$inv['installment_allowed'];
        $minInit = max(0.0, min($total, (float)($body['min_initial_amount'] ?? $inv['min_initial_amount'])));

        $this->db->execute(
            'UPDATE academy_tuition_invoices
             SET total_amount = :tot, installment_allowed = :ia, min_initial_amount = :min,
                 due_date = :dd, notes = :notes, status = :st, updated_at = NOW()
             WHERE id = :id',
            [
                'tot' => $total,
                'ia' => $instAllowed,
                'min' => $minInit,
                'dd' => !empty($body['due_date']) ? (string)$body['due_date'] : ($inv['due_date'] ?? null),
                'notes' => trim((string)($body['notes'] ?? ($inv['notes'] ?? ''))) ?: null,
                'st' => $waived ? 'waived' : (string)$inv['status'],
                'id' => $id,
            ]
        );

        $stu = $this->db->fetchOne('SELECT * FROM academy_students WHERE id = :sid', ['sid' => $inv['student_id']]);
        if ($stu) {
            AcademyLmsService::recomputeStudentMetrics($this->db, (string)$stu['id']);
        }
        Response::success(['invoice' => $this->db->fetchOne('SELECT * FROM academy_tuition_invoices WHERE id = :id', ['id' => $id])], 'Tuition invoice updated.');
    }

    /**
     * POST /api/admin/academy/lms/payments/:id/verify
     */
    public function adminVerifyPayment(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'academy']);
        $payId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();
        $action = strtolower(trim((string)($body['action'] ?? 'confirm')));
        $notes = trim((string)($body['notes'] ?? ''));

        $payment = $this->db->fetchOne('SELECT * FROM academy_payments WHERE id = :id LIMIT 1', ['id' => $payId]);
        if (!$payment) {
            Response::notFound('Payment record not found.');
        }
        if ((string)$payment['status'] !== 'pending') {
            Response::error('Only pending payments can be verified or rejected.', 409);
        }

        $newStatus = $action === 'reject' ? 'rejected' : 'confirmed';
        $this->db->execute(
            'UPDATE academy_payments
             SET status = :st, verified_by = :vby, verified_at = NOW(),
                 notes = COALESCE(NULLIF(:notes, ""), notes), updated_at = NOW()
             WHERE id = :id',
            ['st' => $newStatus, 'vby' => $admin['id'], 'notes' => $notes, 'id' => $payId]
        );

        AcademyLmsService::recomputeStudentMetrics($this->db, (string)$payment['student_id']);
        $student = $this->db->fetchOne('SELECT * FROM academy_students WHERE id = :sid', ['sid' => $payment['student_id']]);
        if ($student && !empty($student['user_id'])) {
            AcademyLmsService::notifyUser(
                $this->db,
                (string)$student['user_id'],
                $newStatus === 'confirmed' ? 'Tuition Transfer Confirmed' : 'Tuition Transfer Rejected',
                $newStatus === 'confirmed'
                    ? sprintf('Your bank transfer of NGN %s (%s) has been confirmed. Receipt PDF is now available.', number_format((float)$payment['amount'], 2), $payment['receipt_no'])
                    : sprintf('Your tuition transfer proof of NGN %s was rejected. %s', number_format((float)$payment['amount'], 2), $notes),
                $newStatus === 'confirmed' ? 'success' : 'warning',
                '#portal',
                true,
                (string)$student['email'],
                (string)$student['full_name']
            );
        }

        FootprintService::record('academy', 'ACADEMY_TUITION_PAYMENT_' . strtoupper($newStatus), $admin, 'academy_payment', $payId, (string)$payment['payment_ref'], $newStatus, (float)$payment['amount'], null, [], $request->getIp());
        Response::success(['payment' => $this->db->fetchOne('SELECT * FROM academy_payments WHERE id = :id', ['id' => $payId])], "Payment marked as {$newStatus}.");
    }

    /**
     * POST /api/admin/academy/lms/payments/manual
     */
    public function adminRecordManualPayment(Request $request): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'academy']);
        $body = $request->getBody();
        $studentRowId = trim((string)($body['student_id'] ?? ''));
        $amount = round((float)($body['amount'] ?? 0), 2);
        $channel = in_array((string)($body['channel'] ?? 'manual'), ['manual', 'bank_transfer'], true) ? (string)$body['channel'] : 'manual';
        $payerName = trim((string)($body['payer_name'] ?? ''));
        $notes = trim((string)($body['notes'] ?? 'Recorded manually at Academy Finance Desk'));

        $student = $this->db->fetchOne('SELECT * FROM academy_students WHERE id = :sid AND deleted_at IS NULL LIMIT 1', ['sid' => $studentRowId]);
        if (!$student) {
            Response::notFound('Student not found.');
        }
        if ($amount <= 0) {
            Response::error('Valid payment amount is required.', 422);
        }

        $inv = AcademyLmsService::ensureStudentInvoice($this->db, $student);
        $payId = Security::generateUuid();
        $payRef = 'HTDA-MAN-' . date('YmdHis') . '-' . strtoupper(bin2hex(random_bytes(3)));
        $receiptNo = AcademyLmsService::nextReceiptNo($this->db);

        $this->db->execute(
            'INSERT INTO academy_payments
             (id, invoice_id, student_id, user_id, course_id, payment_ref, receipt_no, amount, channel, payer_name, notes, status, verified_by, verified_at)
             VALUES (:id, :iid, :sid, :uid, :cid, :pref, :rno, :amt, :ch, :pn, :notes, "confirmed", :vby, NOW())',
            [
                'id' => $payId,
                'iid' => $inv['id'],
                'sid' => $student['id'],
                'uid' => $student['user_id'] ?: null,
                'cid' => $student['course_id'],
                'pref' => $payRef,
                'rno' => $receiptNo,
                'amt' => $amount,
                'ch' => $channel,
                'pn' => $payerName ?: $student['full_name'],
                'notes' => $notes,
                'vby' => $admin['id'],
            ]
        );

        AcademyLmsService::recomputeStudentMetrics($this->db, (string)$student['id']);
        if (!empty($student['user_id'])) {
            AcademyLmsService::notifyUser(
                $this->db,
                (string)$student['user_id'],
                'Academy Tuition Receipt Issued',
                sprintf('A tuition payment of NGN %s (%s) has been recorded on your Academy account.', number_format($amount, 2), $receiptNo),
                'success',
                '#portal',
                true,
                (string)$student['email'],
                (string)$student['full_name']
            );
        }

        Response::success(['payment' => $this->db->fetchOne('SELECT * FROM academy_payments WHERE id = :id', ['id' => $payId])], 'Manual tuition payment recorded.', 201);
    }

    /**
     * GET /api/admin/academy/lms/students/:id/eligibility
     */
    public function adminCheckStudentEligibility(Request $request, array $params): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $studentRowId = trim((string)($params['id'] ?? ''));
        $stu = $this->db->fetchOne('SELECT id FROM academy_students WHERE id = :id AND deleted_at IS NULL LIMIT 1', ['id' => $studentRowId]);
        if (!$stu) {
            Response::notFound('Student not found.');
        }
        $eligibility = AcademyLmsService::recomputeStudentMetrics($this->db, $studentRowId);
        Response::success(['eligibility' => $eligibility]);
    }

    /**
     * POST /api/admin/academy/lms/students/:id/issue-certificate
     */
    public function adminIssueCertificate(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'academy']);
        $studentRowId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();
        $override = !empty($body['override_eligibility']);
        $overrideReason = trim((string)($body['override_reason'] ?? ''));

        $student = $this->db->fetchOne(
            'SELECT s.*, c.title AS course_title FROM academy_students s LEFT JOIN academy_courses c ON c.id = s.course_id WHERE s.id = :id AND s.deleted_at IS NULL LIMIT 1',
            ['id' => $studentRowId]
        );
        if (!$student) {
            Response::notFound('Enrolled student record not found.');
        }

        $existingActive = $this->db->fetchOne(
            'SELECT * FROM academy_certificates WHERE student_id = :sid AND course_id = :cid AND status = "active" LIMIT 1',
            ['sid' => $studentRowId, 'cid' => $student['course_id']]
        );
        if ($existingActive) {
            Response::error("An active certificate ({$existingActive['certificate_no']}) has already been issued for this student.", 409);
        }

        $eligibility = AcademyLmsService::recomputeStudentMetrics($this->db, $studentRowId);
        if (empty($eligibility['eligible'])) {
            if (!$override) {
                Response::error(
                    'Student has not met all completion & tuition eligibility requirements.',
                    422,
                    ['unmet_reasons' => $eligibility['unmet_reasons'] ?? []],
                    'CERTIFICATE_ELIGIBILITY_NOT_MET'
                );
            }
            if (strlen($overrideReason) < 8) {
                Response::error('An administrative override reason of at least 8 characters is required.', 422);
            }
        }

        $certId = Security::generateUuid();
        $certNo = AcademyLmsService::nextCertificateNo($this->db);
        $qrToken = bin2hex(random_bytes(16));
        $gradeLabel = trim((string)($body['grade_label'] ?? ($eligibility['grade_label'] ?? 'Pass'))) ?: 'Pass';

        $this->db->withTransaction(function (Database $db) use ($certId, $certNo, $qrToken, $student, $eligibility, $gradeLabel, $admin, $override, $overrideReason) {
            $db->execute(
                'INSERT INTO academy_certificates
                 (id, certificate_no, student_id, course_id, cohort_id, qr_token, student_name_snapshot,
                  course_title_snapshot, grade_label, final_score, attendance_rate, completion_rate,
                  issued_by, issued_at, status, override_eligibility, override_reason)
                 VALUES
                 (:id, :cno, :sid, :cid, :coh, :qt, :sname, :ctitle, :gl, :fs, :ar, :cr, :iby, NOW(), "active", :ov, :ovr)',
                [
                    'id' => $certId,
                    'cno' => $certNo,
                    'sid' => $student['id'],
                    'cid' => $student['course_id'],
                    'coh' => $student['cohort_id'] ?? null,
                    'qt' => $qrToken,
                    'sname' => $student['full_name'],
                    'ctitle' => $student['course_title'] ?? 'Digital Training Programme',
                    'gl' => $gradeLabel,
                    'fs' => (float)($eligibility['assessment_average_percent'] ?? 0),
                    'ar' => (float)($eligibility['attendance_percent'] ?? 0),
                    'cr' => (float)($eligibility['lesson_completion_percent'] ?? 0),
                    'iby' => $admin['id'],
                    'ov' => $override ? 1 : 0,
                    'ovr' => $override ? $overrideReason : null,
                ]
            );

            $db->execute(
                'UPDATE academy_students
                 SET academic_status = "graduated", completion_date = COALESCE(completion_date, CURDATE()), updated_at = NOW()
                 WHERE id = :sid',
                ['sid' => $student['id']]
            );
        });

        if (!empty($student['user_id'])) {
            AcademyLmsService::notifyUser(
                $this->db,
                (string)$student['user_id'],
                'Graduation & Official Certificate Issued!',
                "Congratulations! You have graduated from {$student['course_title']}. Certificate Number: {$certNo}. Download your official PDF certificate in the Student Portal.",
                'success',
                '#portal',
                true,
                (string)$student['email'],
                (string)$student['full_name']
            );
        }

        FootprintService::record('academy', 'ACADEMY_CERTIFICATE_ISSUED', $admin, 'academy_certificate', $certId, $certNo, 'active', null, null, ['student_id' => $student['student_id'], 'override' => $override], $request->getIp());

        $certRow = $this->db->fetchOne('SELECT * FROM academy_certificates WHERE id = :id', ['id' => $certId]);
        $certRow['pdf_download_url'] = "/api/student/academy/certificates/{$certId}/pdf";
        Response::success(['certificate' => $certRow], "Certificate {$certNo} issued and student graduated.", 201);
    }

    /**
     * POST /api/admin/academy/lms/certificates/:id/status
     */
    public function adminToggleCertificateStatus(Request $request, array $params): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'academy']);
        $certId = trim((string)($params['id'] ?? ''));
        $body = $request->getBody();
        $status = strtolower(trim((string)($body['status'] ?? 'revoked')));
        if (!in_array($status, ['active', 'revoked'], true)) {
            Response::error('Invalid certificate status.', 422);
        }
        $reason = trim((string)($body['reason'] ?? ''));

        $cert = $this->db->fetchOne('SELECT * FROM academy_certificates WHERE id = :id LIMIT 1', ['id' => $certId]);
        if (!$cert) {
            Response::notFound('Certificate not found.');
        }

        if ($status === 'revoked' && $reason === '') {
            Response::error('Please provide a reason when revoking a certificate.', 422);
        }

        $this->db->execute(
            'UPDATE academy_certificates
             SET status = :st,
                 revoked_by = CASE WHEN :st2 = "revoked" THEN :rby ELSE NULL END,
                 revoked_at = CASE WHEN :st3 = "revoked" THEN NOW() ELSE NULL END,
                 revoke_reason = CASE WHEN :st4 = "revoked" THEN :rr ELSE NULL END,
                 updated_at = NOW()
             WHERE id = :id',
            [
                'st' => $status,
                'st2' => $status,
                'st3' => $status,
                'st4' => $status,
                'rby' => $admin['id'],
                'rr' => $reason,
                'id' => $certId,
            ]
        );

        FootprintService::record('academy', 'ACADEMY_CERTIFICATE_' . strtoupper($status), $admin, 'academy_certificate', $certId, (string)$cert['certificate_no'], $status, null, null, ['reason' => $reason], $request->getIp());
        Response::success(['certificate' => $this->db->fetchOne('SELECT * FROM academy_certificates WHERE id = :id', ['id' => $certId])], "Certificate status updated to {$status}.");
    }

    /**
     * POST /api/admin/academy/lms/announcements
     */
    public function adminPostAnnouncement(Request $request): void
    {
        $admin = Auth::requireAnyPermission($request, ['services', 'academy']);
        $ann = $this->createAndDispatchAnnouncement($admin, $request->getBody());
        Response::success(['announcement' => $ann], 'Academy announcement published.', 201);
    }

    /**
     * DELETE /api/admin/academy/lms/announcements/:id
     */
    public function adminDeleteAnnouncement(Request $request, array $params): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        $id = trim((string)($params['id'] ?? ''));
        $this->db->execute('DELETE FROM academy_announcements WHERE id = :id', ['id' => $id]);
        Response::success(null, 'Announcement deleted.');
    }

    /**
     * GET /api/admin/academy/lms/reports
     */
    public function adminReports(Request $request): void
    {
        Auth::requireAnyPermission($request, ['services', 'academy']);
        Response::success(['reports' => AcademyLmsService::buildAdminReports($this->db)]);
    }

    private function createAndDispatchAnnouncement(array $actor, array $body): array
    {
        $title = trim((string)($body['title'] ?? ''));
        $message = trim((string)($body['message'] ?? ''));
        if ($title === '' || $message === '') {
            Response::error('Announcement title and message are required.', 422);
        }

        $courseId = trim((string)($body['course_id'] ?? '')) ?: null;
        $cohortId = trim((string)($body['cohort_id'] ?? '')) ?: null;
        $targetRole = in_array((string)($body['target_role'] ?? 'all'), ['all', 'student', 'instructor'], true) ? (string)$body['target_role'] : 'all';
        $priority = in_array((string)($body['priority'] ?? 'normal'), ['normal', 'important', 'urgent'], true) ? (string)$body['priority'] : 'normal';
        $sendInApp = array_key_exists('send_in_app', $body) ? !empty($body['send_in_app']) : true;
        $sendEmail = !empty($body['send_email']);

        $id = Security::generateUuid();
        $this->db->execute(
            'INSERT INTO academy_announcements
             (id, course_id, cohort_id, target_role, title, message, priority, send_in_app, send_email, whatsapp_broadcast_text, created_by, created_by_name)
             VALUES (:id, :cid, :coh, :tr, :t, :m, :pr, :sia, :se, :wa, :cby, :cbn)',
            [
                'id' => $id,
                'cid' => $courseId,
                'coh' => $cohortId,
                'tr' => $targetRole,
                't' => $title,
                'm' => $message,
                'pr' => $priority,
                'sia' => $sendInApp ? 1 : 0,
                'se' => $sendEmail ? 1 : 0,
                'wa' => $title . "\n\n" . $message,
                'cby' => $actor['id'] ?? null,
                'cbn' => $actor['full_name'] ?? 'Academy Administration',
            ]
        );

        if ($sendInApp || $sendEmail) {
            if ($targetRole === 'all' || $targetRole === 'student') {
                $sql = 'SELECT DISTINCT user_id, email, full_name FROM academy_students WHERE deleted_at IS NULL AND academic_status = "active"';
                $params = [];
                if ($courseId !== null) {
                    $sql .= ' AND course_id = :cid';
                    $params['cid'] = $courseId;
                }
                if ($cohortId !== null) {
                    $sql .= ' AND cohort_id = :coh';
                    $params['coh'] = $cohortId;
                }
                foreach ($this->db->fetchAll($sql, $params) as $st) {
                    if (!empty($st['user_id'])) {
                        AcademyLmsService::notifyUser(
                            $this->db,
                            (string)$st['user_id'],
                            'Academy Notice: ' . $title,
                            $message,
                            $priority === 'urgent' ? 'warning' : 'info',
                            '#portal',
                            $sendEmail,
                            $st['email'] ?? null,
                            $st['full_name'] ?? null
                        );
                    }
                }
            }
            if ($targetRole === 'all' || $targetRole === 'instructor') {
                foreach ($this->db->fetchAll('SELECT user_id, email, full_name FROM academy_instructors WHERE status = "active" AND user_id IS NOT NULL') as $ins) {
                    AcademyLmsService::notifyUser(
                        $this->db,
                        (string)$ins['user_id'],
                        'Faculty Notice: ' . $title,
                        $message,
                        'info',
                        '#portal',
                        $sendEmail,
                        $ins['email'] ?? null,
                        $ins['full_name'] ?? null
                    );
                }
            }
        }

        return $this->db->fetchOne('SELECT * FROM academy_announcements WHERE id = :id', ['id' => $id]);
    }
}
