<?php
/**
 * @file AcademyLmsService.php
 * Core LMS Domain Engine for HAMBAK Tech Academy (HTDA):
 * - Confined private storage for lesson materials, assessment submissions, and tuition proofs
 * - Tuition invoice creation & payment reconciliation
 * - Student learning progress, attendance, assessment weighting & certificate eligibility
 * - Certificate/Receipt/Invoice monotonic code generators
 * - Multi-channel notification & WhatsApp link dispatchers
 * - Comprehensive admin LMS analytics & reporting aggregator
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\Security;
use RuntimeException;
use Throwable;

class AcademyLmsService
{
    public const ALLOWED_BUCKETS = ['lessons', 'submissions', 'proofs'];

    /**
     * Resolves and ensures confined private storage directory for an LMS bucket.
     */
    public static function getBucketDir(string $bucket): string
    {
        if (!in_array($bucket, self::ALLOWED_BUCKETS, true)) {
            throw new RuntimeException('Invalid LMS storage bucket requested.');
        }

        $cfg = ResultDocumentService::resolveStorageConfig();
        $base = rtrim((string)$cfg['root'], '/\\') . DIRECTORY_SEPARATOR . 'academy_lms';
        $dir = $base . DIRECTORY_SEPARATOR . $bucket;

        if (!is_dir($dir)) {
            if (!@mkdir($dir, 0750, true) && !is_dir($dir)) {
                throw new RuntimeException('Unable to provision LMS private storage directory.');
            }
        }

        if (!is_file($base . DIRECTORY_SEPARATOR . '.htaccess')) {
            @file_put_contents($base . DIRECTORY_SEPARATOR . '.htaccess', "Options -Indexes\n<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\nOrder allow,deny\nDeny from all\n</IfModule>\n");
        }

        $real = realpath($dir);
        if ($real === false) {
            throw new RuntimeException('Unable to resolve LMS private storage path.');
        }
        return $real;
    }

    /**
     * Validates MIME / magic bytes and stores an uploaded file inside confined LMS storage.
     *
     * @return array{stored_name:string,original_name:string,mime:string,size:int}
     */
    public static function storeUploadedFile(array $file, string $bucket, array $allowedExts = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'docx', 'zip', 'txt']): array
    {
        if (empty($file['tmp_name']) || !is_uploaded_file((string)$file['tmp_name']) || (int)($file['error'] ?? UPLOAD_ERR_OK) !== UPLOAD_ERR_OK) {
            throw new RuntimeException('Valid file upload is required.');
        }

        $size = (int)($file['size'] ?? 0);
        if ($size <= 0 || $size > 12 * 1024 * 1024) {
            throw new RuntimeException('File size must be between 1 byte and 12 MB.');
        }

        $origName = basename((string)($file['name'] ?? 'document'));
        $origName = preg_replace('/[^a-zA-Z0-9._ -]/', '_', $origName) ?: 'document';
        $ext = strtolower(pathinfo($origName, PATHINFO_EXTENSION));
        if (!in_array($ext, $allowedExts, true)) {
            throw new RuntimeException('Unsupported file extension. Allowed: ' . implode(', ', $allowedExts));
        }

        $tmp = (string)$file['tmp_name'];
        $head = @file_get_contents($tmp, false, null, 0, 16) ?: '';

        // Magic-byte validation for high-risk formats
        $mime = 'application/octet-stream';
        if ($ext === 'pdf') {
            if (!str_starts_with($head, '%PDF-')) {
                throw new RuntimeException('Invalid PDF file signature.');
            }
            $mime = 'application/pdf';
        } elseif ($ext === 'png') {
            if (!str_starts_with($head, "\x89PNG\r\n\x1a\n")) {
                throw new RuntimeException('Invalid PNG image signature.');
            }
            $mime = 'image/png';
        } elseif ($ext === 'jpg' || $ext === 'jpeg') {
            if (!str_starts_with($head, "\xFF\xD8\xFF")) {
                throw new RuntimeException('Invalid JPEG image signature.');
            }
            $mime = 'image/jpeg';
        } elseif ($ext === 'webp') {
            if (substr($head, 0, 4) !== 'RIFF' || substr($head, 8, 4) !== 'WEBP') {
                throw new RuntimeException('Invalid WEBP image signature.');
            }
            $mime = 'image/webp';
        } elseif ($ext === 'zip' || $ext === 'docx') {
            if (!str_starts_with($head, "PK\x03\x04") && !str_starts_with($head, "PK\x05\x06")) {
                throw new RuntimeException('Invalid archive/DOCX file signature.');
            }
            $mime = $ext === 'docx'
                ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                : 'application/zip';
        } elseif ($ext === 'txt') {
            $mime = 'text/plain; charset=utf-8';
        }

        $dir = self::getBucketDir($bucket);
        $storedName = sprintf('lms_%s_%s.%s', $bucket, bin2hex(random_bytes(12)), $ext);
        $dest = $dir . DIRECTORY_SEPARATOR . $storedName;

        if (!@move_uploaded_file($tmp, $dest)) {
            throw new RuntimeException('Failed to store uploaded file securely.');
        }
        @chmod($dest, 0640);

        return [
            'stored_name' => $storedName,
            'original_name' => $origName,
            'mime' => $mime,
            'size' => $size,
        ];
    }

    /**
     * Streams a confined private LMS file after caller has verified authorization.
     */
    public static function streamStoredFile(string $bucket, string $storedName, string $downloadName = 'document'): void
    {
        $clean = basename(trim($storedName));
        if ($clean === '' || !preg_match('/^lms_[a-z]+_[a-f0-9]{16,40}\.[a-z0-9]{2,8}$/', $clean)) {
            http_response_code(404);
            exit('File not found.');
        }

        $dir = self::getBucketDir($bucket);
        $fullPath = realpath($dir . DIRECTORY_SEPARATOR . $clean);
        if ($fullPath === false || !str_starts_with($fullPath, $dir . DIRECTORY_SEPARATOR) || !is_file($fullPath)) {
            http_response_code(404);
            exit('File not found.');
        }

        $ext = strtolower(pathinfo($clean, PATHINFO_EXTENSION));
        $mimeMap = [
            'pdf' => 'application/pdf',
            'png' => 'image/png',
            'jpg' => 'image/jpeg',
            'jpeg' => 'image/jpeg',
            'webp' => 'image/webp',
            'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'zip' => 'application/zip',
            'txt' => 'text/plain; charset=utf-8',
        ];
        $mime = $mimeMap[$ext] ?? 'application/octet-stream';
        $safeDownload = preg_replace('/[^a-zA-Z0-9._ -]/', '_', basename($downloadName)) ?: $clean;
        $disposition = in_array($ext, ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'txt'], true) ? 'inline' : 'attachment';

        header('Content-Type: ' . $mime);
        header('Content-Disposition: ' . $disposition . '; filename="' . $safeDownload . '"');
        header('Content-Length: ' . (string)filesize($fullPath));
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: private, max-age=300');
        readfile($fullPath);
        exit;
    }

    public static function nextInstructorCode(Database $db): string
    {
        $rows = $db->fetchAll('SELECT instructor_code FROM academy_instructors WHERE instructor_code LIKE "HTDA-FAC-%"');
        $max = 0;
        foreach ($rows as $r) {
            if (preg_match('/^HTDA-FAC-(\d+)$/', (string)$r['instructor_code'], $m)) {
                $max = max($max, (int)$m[1]);
            }
        }
        return sprintf('HTDA-FAC-%04d', $max + 1);
    }

    public static function nextInvoiceNo(Database $db): string
    {
        $year = date('Y');
        $prefix = "HTDA-INV-{$year}-";
        $rows = $db->fetchAll('SELECT invoice_no FROM academy_tuition_invoices WHERE invoice_no LIKE :p', ['p' => $prefix . '%']);
        $max = 0;
        foreach ($rows as $r) {
            if (preg_match('/-(\d+)$/', (string)$r['invoice_no'], $m)) {
                $max = max($max, (int)$m[1]);
            }
        }
        return $prefix . sprintf('%04d', $max + 1);
    }

    public static function nextReceiptNo(Database $db): string
    {
        $day = date('Ymd');
        return 'HTDA-RCPT-' . $day . '-' . strtoupper(bin2hex(random_bytes(3)));
    }

    public static function nextCertificateNo(Database $db): string
    {
        $year = date('Y');
        $prefix = "HTDA-CERT-{$year}-";
        $rows = $db->fetchAll('SELECT certificate_no FROM academy_certificates WHERE certificate_no LIKE :p', ['p' => $prefix . '%']);
        $max = 0;
        foreach ($rows as $r) {
            if (preg_match('/-(\d+)$/', (string)$r['certificate_no'], $m)) {
                $max = max($max, (int)$m[1]);
            }
        }
        return $prefix . sprintf('%04d', $max + 1);
    }

    /**
     * Ensures a tuition invoice record exists and stays synced with course pricing & confirmed payments.
     */
    public static function ensureStudentInvoice(Database $db, array $student): array
    {
        $studentRecordId = (string)$student['id'];
        $courseId = (string)$student['course_id'];

        $course = $db->fetchOne('SELECT * FROM academy_courses WHERE id = :cid LIMIT 1', ['cid' => $courseId]);
        $coursePriceIsUnconfigured = (!$course || $course['price'] === null);
        $coursePrice = $coursePriceIsUnconfigured ? 0.0 : max(0.0, (float)$course['price']);
        $instAllowed = $course ? (bool)($course['installment_allowed'] ?? 1) : true;
        $instMinPct = $course ? max(10.0, min(100.0, (float)($course['installment_min_percent'] ?? 50.0))) : 50.0;

        $inv = $db->fetchOne(
            'SELECT * FROM academy_tuition_invoices WHERE student_id = :sid AND course_id = :cid LIMIT 1',
            ['sid' => $studentRecordId, 'cid' => $courseId]
        );

        $confirmedRow = $db->fetchOne(
            'SELECT COALESCE(SUM(amount), 0) AS total_paid
             FROM academy_payments
             WHERE student_id = :sid AND course_id = :cid AND status = "confirmed"',
            ['sid' => $studentRecordId, 'cid' => $courseId]
        );
        $paidAmount = round((float)($confirmedRow['total_paid'] ?? 0), 2);

        if (!$inv) {
            $invId = Security::generateUuid();
            $invNo = self::nextInvoiceNo($db);
            $totalAmount = round($coursePrice, 2);
            $balance = max(0.0, round($totalAmount - $paidAmount, 2));
            $minInitial = $instAllowed ? round($totalAmount * ($instMinPct / 100.0), 2) : $totalAmount;
            $status = $coursePriceIsUnconfigured
                ? 'unpaid'
                : ($totalAmount <= 0 ? 'waived' : ($balance <= 0 ? 'paid' : ($paidAmount > 0 ? 'partially_paid' : 'unpaid')));

            $db->execute(
                'INSERT INTO academy_tuition_invoices
                 (id, invoice_no, student_id, application_id, course_id, cohort_id, total_amount, paid_amount, balance_due, installment_allowed, min_initial_amount, status)
                 VALUES (:id, :no, :sid, :aid, :cid, :coh, :tot, :paid, :bal, :ia, :min, :st)',
                [
                    'id' => $invId,
                    'no' => $invNo,
                    'sid' => $studentRecordId,
                    'aid' => $student['application_id'] ?? null,
                    'cid' => $courseId,
                    'coh' => $student['cohort_id'] ?? null,
                    'tot' => $totalAmount,
                    'paid' => $paidAmount,
                    'bal' => $balance,
                    'ia' => $instAllowed ? 1 : 0,
                    'min' => $minInitial,
                    'st' => $status,
                ]
            );
            $inv = $db->fetchOne('SELECT * FROM academy_tuition_invoices WHERE id = :id LIMIT 1', ['id' => $invId]);
        } else {
            $totalAmount = (float)$inv['total_amount'];
            // If invoice was auto-created at 0 before course price was set and no manual adjustment note exists, keep non-zero
            if ($totalAmount <= 0 && $coursePrice > 0 && $inv['status'] !== 'waived') {
                $totalAmount = round($coursePrice, 2);
            }
            $balance = max(0.0, round($totalAmount - $paidAmount, 2));
            $newStatus = $inv['status'] === 'waived'
                ? 'waived'
                : ($coursePriceIsUnconfigured && $totalAmount <= 0
                    ? 'unpaid'
                    : ($totalAmount <= 0 ? 'waived' : ($balance <= 0 ? 'paid' : ($paidAmount > 0 ? 'partially_paid' : 'unpaid'))));

            $db->execute(
                'UPDATE academy_tuition_invoices
                 SET total_amount = :tot, paid_amount = :paid, balance_due = :bal, status = :st, cohort_id = COALESCE(:coh, cohort_id), updated_at = NOW()
                 WHERE id = :id',
                [
                    'tot' => $totalAmount,
                    'paid' => $paidAmount,
                    'bal' => $balance,
                    'st' => $newStatus,
                    'coh' => $student['cohort_id'] ?? null,
                    'id' => $inv['id'],
                ]
            );
            $inv = $db->fetchOne('SELECT * FROM academy_tuition_invoices WHERE id = :id LIMIT 1', ['id' => $inv['id']]);
        }

        $db->execute(
            'UPDATE academy_students SET tuition_total = :tot, tuition_paid = :paid WHERE id = :id',
            ['tot' => (float)$inv['total_amount'], 'paid' => (float)$inv['paid_amount'], 'id' => $studentRecordId]
        );

        return $inv;
    }

    /**
     * Recomputes and persists student progress, attendance rate, assessment average,
     * tuition totals, and certificate eligibility.
     */
    public static function recomputeStudentMetrics(Database $db, string $studentRecordId): array
    {
        $student = $db->fetchOne(
            'SELECT s.*, c.title AS course_title, c.price AS course_price,
                    c.passing_score_percent, c.min_attendance_percent, c.min_lesson_completion_percent
             FROM academy_students s
             LEFT JOIN academy_courses c ON c.id = s.course_id
             WHERE s.id = :id LIMIT 1',
            ['id' => $studentRecordId]
        );
        if (!$student) {
            return [];
        }

        $courseId = (string)$student['course_id'];
        $cohortId = !empty($student['cohort_id']) ? (string)$student['cohort_id'] : null;

        // 1. Lessons Completion
        $totalLessonsRow = $db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM academy_lessons WHERE course_id = :cid AND is_published = 1',
            ['cid' => $courseId]
        );
        $totalLessons = (int)($totalLessonsRow['cnt'] ?? 0);

        $completedLessonsRow = $db->fetchOne(
            'SELECT COUNT(*) AS cnt
             FROM academy_lesson_progress p
             JOIN academy_lessons l ON l.id = p.lesson_id
             WHERE p.student_id = :sid AND l.course_id = :cid AND l.is_published = 1 AND p.status = "completed"',
            ['sid' => $studentRecordId, 'cid' => $courseId]
        );
        $completedLessons = (int)($completedLessonsRow['cnt'] ?? 0);
        $lessonPct = $totalLessons > 0 ? round(($completedLessons / $totalLessons) * 100.0, 2) : 0.0;

        // 2. Attendance Rate
        $attRows = $db->fetchAll(
            'SELECT status FROM academy_attendance WHERE student_id = :sid',
            ['sid' => $studentRecordId]
        );
        $attCount = count($attRows);
        $attPoints = 0.0;
        foreach ($attRows as $ar) {
            $st = (string)$ar['status'];
            if ($st === 'present' || $st === 'excused') {
                $attPoints += 1.0;
            } elseif ($st === 'late') {
                $attPoints += 0.8;
            }
        }
        $attendancePct = $attCount > 0 ? round(($attPoints / $attCount) * 100.0, 2) : 0.0;

        // 3. Assessment Weighted Average
        $assessSql = 'SELECT id, max_score, weight_percent FROM academy_assessments WHERE course_id = :cid AND is_published = 1';
        $assessParams = ['cid' => $courseId];
        if ($cohortId !== null) {
            $assessSql .= ' AND (cohort_id IS NULL OR cohort_id = "" OR cohort_id = :coh)';
            $assessParams['coh'] = $cohortId;
        }
        $assessments = $db->fetchAll($assessSql, $assessParams);

        $totalWeight = 0.0;
        $weightedScoreSum = 0.0;
        $gradedAssessments = 0;

        foreach ($assessments as $as) {
            $w = max(0.0, (float)($as['weight_percent'] ?? 100.0));
            $maxS = max(1.0, (float)($as['max_score'] ?? 100.0));
            $sub = $db->fetchOne(
                'SELECT final_score, auto_score, status FROM academy_submissions WHERE assessment_id = :aid AND student_id = :sid LIMIT 1',
                ['aid' => $as['id'], 'sid' => $studentRecordId]
            );
            $scoreVal = 0.0;
            if ($sub && in_array((string)$sub['status'], ['graded', 'submitted'], true)) {
                $rawScore = $sub['final_score'] !== null ? (float)$sub['final_score'] : (float)($sub['auto_score'] ?? 0);
                $scoreVal = min(100.0, max(0.0, ($rawScore / $maxS) * 100.0));
                if ((string)$sub['status'] === 'graded' || $sub['final_score'] !== null) {
                    $gradedAssessments++;
                }
            }
            $totalWeight += $w;
            $weightedScoreSum += ($scoreVal * $w);
        }
        $assessAvgPct = $totalWeight > 0 ? round($weightedScoreSum / $totalWeight, 2) : 0.0;

        // 4. Tuition Reconciliation
        $inv = self::ensureStudentInvoice($db, $student);
        $tuitionTotal = (float)$inv['total_amount'];
        $tuitionPaid = (float)$inv['paid_amount'];
        $tuitionCleared = ($inv['status'] === 'waived') || ($tuitionTotal <= 0.0) || ((float)$inv['balance_due'] <= 0.01);

        // 5. Overall LMS Progress & Eligibility Evaluation
        $reqLesson = (float)($student['min_lesson_completion_percent'] ?? 80.0);
        $reqAttend = (float)($student['min_attendance_percent'] ?? 75.0);
        $reqPass = (float)($student['passing_score_percent'] ?? 60.0);

        $unmet = [];
        if ($totalLessons === 0) {
            $unmet[] = 'Course curriculum lessons have not been published yet.';
        } elseif ($lessonPct < $reqLesson) {
            $unmet[] = sprintf('Lesson completion is %.1f%% (minimum %.0f%% required).', $lessonPct, $reqLesson);
        }
        if ($attCount === 0) {
            $unmet[] = 'Attendance has not been recorded yet.';
        } elseif ($attendancePct < $reqAttend) {
            $unmet[] = sprintf('Attendance rate is %.1f%% (minimum %.0f%% required).', $attendancePct, $reqAttend);
        }
        if (count($assessments) === 0 || $gradedAssessments === 0) {
            $unmet[] = 'No graded assessments recorded yet.';
        } elseif ($assessAvgPct < $reqPass) {
            $unmet[] = sprintf('Assessment average is %.1f%% (minimum %.0f%% required).', $assessAvgPct, $reqPass);
        }
        if (!$tuitionCleared) {
            $unmet[] = sprintf('Outstanding tuition balance of NGN %s remains unpaid.', number_format((float)$inv['balance_due'], 2));
        }

        $eligible = empty($unmet) && ($student['academic_status'] !== 'withdrawn') && ($student['academic_status'] !== 'suspended');

        // Grade label
        $gradeLabel = 'In Progress';
        if ($assessAvgPct >= 85.0) {
            $gradeLabel = 'Distinction';
        } elseif ($assessAvgPct >= 70.0) {
            $gradeLabel = 'Credit';
        } elseif ($assessAvgPct >= 60.0) {
            $gradeLabel = 'Merit';
        } elseif ($assessAvgPct >= $reqPass) {
            $gradeLabel = 'Pass';
        }

        $overallProgress = $totalLessons > 0
            ? $lessonPct
            : round(($lessonPct + $attendancePct + $assessAvgPct) / 3.0, 2);

        $db->execute(
            'UPDATE academy_students
             SET overall_progress_percent = :op,
                 attendance_percent = :ap,
                 assessment_average_percent = :asp,
                 certificate_eligible = :ce,
                 tuition_total = :tt,
                 tuition_paid = :tp
             WHERE id = :id',
            [
                'op' => $overallProgress,
                'ap' => $attendancePct,
                'asp' => $assessAvgPct,
                'ce' => $eligible ? 1 : 0,
                'tt' => $tuitionTotal,
                'tp' => $tuitionPaid,
                'id' => $studentRecordId,
            ]
        );

        return [
            'eligible' => $eligible,
            'lesson_completion_percent' => $lessonPct,
            'required_lesson_completion_percent' => $reqLesson,
            'completed_lessons' => $completedLessons,
            'total_lessons' => $totalLessons,
            'attendance_percent' => $attendancePct,
            'required_attendance_percent' => $reqAttend,
            'attendance_sessions' => $attCount,
            'assessment_average_percent' => $assessAvgPct,
            'required_passing_score_percent' => $reqPass,
            'tuition_paid' => $tuitionPaid,
            'tuition_total' => $tuitionTotal,
            'tuition_cleared' => $tuitionCleared,
            'unmet_reasons' => $unmet,
            'grade_label' => $gradeLabel,
        ];
    }

    /**
     * Dispatches in-app notification & optional email for an LMS user.
     */
    public static function notifyUser(
        Database $db,
        string $userId,
        string $title,
        string $message,
        string $type = 'info',
        string $actionLink = '#portal',
        bool $sendEmail = false,
        ?string $email = null,
        ?string $fullName = null
    ): void {
        if ($userId !== '') {
            try {
                $db->execute(
                    'INSERT INTO notifications (id, user_id, title, message, type, category, is_read, action_link, created_at)
                     VALUES (:id, :uid, :title, :msg, :tp, "academy", 0, :lnk, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $userId,
                        'title' => substr($title, 0, 190),
                        'msg' => $message,
                        'tp' => in_array($type, ['info', 'success', 'warning', 'alert', 'security'], true) ? $type : 'info',
                        'lnk' => $actionLink,
                    ]
                );
            } catch (Throwable) {
            }
        }

        if ($sendEmail && $email && filter_var($email, FILTER_VALIDATE_EMAIL)) {
            try {
                $mailer = new MailService();
                $safeName = htmlspecialchars($fullName ?: 'Academy Member', ENT_QUOTES, 'UTF-8');
                $safeTitle = htmlspecialchars($title, ENT_QUOTES, 'UTF-8');
                $safeBody = nl2br(htmlspecialchars($message, ENT_QUOTES, 'UTF-8'));
                $html = "<div style='font-family:Inter,Arial,sans-serif;max-width:620px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                    . "<div style='font-size:12px;font-weight:700;color:#1d4ed8;text-transform:uppercase;letter-spacing:0.06em;margin-bottom:8px;'>HAMBAK TECH ACADEMY (HTDA)</div>"
                    . "<h2 style='margin:0 0 12px;color:#0f172a;font-size:18px;'>{$safeTitle}</h2>"
                    . "<p style='color:#334155;font-size:14px;'>Hello <strong>{$safeName}</strong>,</p>"
                    . "<div style='color:#334155;font-size:14px;line-height:1.6;'>{$safeBody}</div>"
                    . "<hr style='border:none;border-top:1px solid #e2e8f0;margin:20px 0;'>"
                    . "<p style='color:#64748b;font-size:12px;'>Log in to your HAMBAKTECH Academy Portal for full details.</p>"
                    . "</div>";
                $mailer->send($email, $fullName ?: 'Academy Member', 'HTDA Notice: ' . $title, $html, null, MailService::NOTIFICATION_OPTIONS + ['audit_action' => 'ACADEMY_LMS_NOTICE']);
            } catch (Throwable) {
            }
        }
    }

    public static function buildWhatsappUrl(?string $rawPhone, string $prefillText = ''): ?string
    {
        $digits = preg_replace('/\D+/', '', (string)$rawPhone) ?: '';
        if ($digits === '') {
            return null;
        }
        if (str_starts_with($digits, '0') && strlen($digits) === 11) {
            $digits = '234' . substr($digits, 1);
        }
        $url = 'https://wa.me/' . $digits;
        if (trim($prefillText) !== '') {
            $url .= '?text=' . rawurlencode(trim($prefillText));
        }
        return $url;
    }

    /**
     * Builds comprehensive Admin LMS Analytics & Reports data from live MySQL tables.
     */
    public static function buildAdminReports(Database $db): array
    {
        $admRows = $db->fetchAll(
            'SELECT status, COUNT(*) AS cnt FROM academy_applications WHERE deleted_at IS NULL GROUP BY status'
        );
        $admissionsByStatus = array_map(fn($r) => ['status' => (string)$r['status'], 'count' => (int)$r['cnt']], $admRows);

        $enrRows = $db->fetchAll(
            'SELECT c.id AS course_id, c.title,
                    COUNT(s.id) AS enrolled_count,
                    SUM(CASE WHEN s.academic_status = "active" THEN 1 ELSE 0 END) AS active_count,
                    SUM(CASE WHEN s.academic_status = "graduated" THEN 1 ELSE 0 END) AS graduated_count
             FROM academy_courses c
             LEFT JOIN academy_students s ON s.course_id = c.id AND s.deleted_at IS NULL
             GROUP BY c.id, c.title, c.display_order
             ORDER BY c.display_order ASC, c.title ASC'
        );
        $enrollmentByCourse = array_map(fn($r) => [
            'course_id' => (string)$r['course_id'],
            'title' => (string)$r['title'],
            'enrolled_count' => (int)$r['enrolled_count'],
            'active_count' => (int)($r['active_count'] ?? 0),
            'graduated_count' => (int)($r['graduated_count'] ?? 0),
        ], $enrRows);

        $invAgg = $db->fetchOne(
            'SELECT COALESCE(SUM(total_amount), 0) AS total_billed,
                    COALESCE(SUM(paid_amount), 0) AS total_collected,
                    COALESCE(SUM(balance_due), 0) AS total_outstanding
             FROM academy_tuition_invoices'
        ) ?: [];
        $pendingPay = $db->fetchOne('SELECT COUNT(*) AS cnt FROM academy_payments WHERE status = "pending"') ?: [];

        $stuAgg = $db->fetchOne(
            'SELECT COALESCE(AVG(attendance_percent), 0) AS avg_att,
                    COALESCE(AVG(overall_progress_percent), 0) AS avg_prog
             FROM academy_students WHERE deleted_at IS NULL'
        ) ?: [];

        $certActive = $db->fetchOne('SELECT COUNT(*) AS cnt FROM academy_certificates WHERE status = "active"') ?: [];
        $certRev = $db->fetchOne('SELECT COUNT(*) AS cnt FROM academy_certificates WHERE status = "revoked"') ?: [];
        $labDone = $db->fetchOne('SELECT COUNT(*) AS cnt FROM academy_practical_bookings WHERE status = "completed"') ?: [];

        return [
            'admissions_by_status' => $admissionsByStatus,
            'enrollment_by_course' => $enrollmentByCourse,
            'tuition_summary' => [
                'total_billed' => round((float)($invAgg['total_billed'] ?? 0), 2),
                'total_collected' => round((float)($invAgg['total_collected'] ?? 0), 2),
                'total_outstanding' => round((float)($invAgg['total_outstanding'] ?? 0), 2),
                'pending_verifications' => (int)($pendingPay['cnt'] ?? 0),
            ],
            'attendance_average_percent' => round((float)($stuAgg['avg_att'] ?? 0), 2),
            'progress_average_percent' => round((float)($stuAgg['avg_prog'] ?? 0), 2),
            'certificates_issued' => (int)($certActive['cnt'] ?? 0),
            'certificates_revoked' => (int)($certRev['cnt'] ?? 0),
            'practical_bookings_completed' => (int)($labDone['cnt'] ?? 0),
        ];
    }
}
