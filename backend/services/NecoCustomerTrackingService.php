<?php
/**
 * @file NecoCustomerTrackingService.php
 * NECO NCEE Registration Project — Phase 6: Customer & School Tracking,
 * Secure Document Downloads (Single, Multi-Select & Batch ZIP) and Notification History.
 *
 * Strictly reuses:
 *   - `ResultDocumentService` (private storage outside public webroot, SHA-256 verification)
 *   - `FootprintService` + `neco_document_downloads` audit log
 *   - Existing `notifications` table populated by `CustomerNotificationDispatcher`
 *
 * Security Guarantees:
 *   - Strict ownership isolation (`user_id === authenticated user.id`) on every query & download
 *   - Cross-user IDOR rejection (`403`) on modified candidate IDs or batch references
 *   - Verifies `identity_result_documents.record_id === candidate.id` AND `user_id === candidate.user_id`
 *   - Enforces `application_status === 'completed'`, `verification_status === 'verified'`, `release_status === 'released'`, and live SHA-256 disk check
 *   - Zero permanent public URLs; zero confidential internal/portal costs or admin notes exposed
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Security;
use RuntimeException;
use Throwable;
use ZipArchive;

class NecoCustomerTrackingService
{
    private Database $db;

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
    }

    private function fail(string $message, int $status = 400, string $code = 'NECO_TRACKING_ERROR', array $meta = []): never
    {
        $encoded = json_encode(['status' => $status, 'code' => $code, 'message' => $message, 'meta' => $meta]);
        throw new RuntimeException($encoded !== false ? $encoded : $message, $status);
    }

    public static function decodeException(Throwable $e): array
    {
        $decoded = json_decode($e->getMessage(), true);
        if (is_array($decoded) && isset($decoded['status'], $decoded['code'], $decoded['message'])) {
            return [
                'status' => max(400, min(599, (int)$decoded['status'])),
                'code' => (string)$decoded['code'],
                'message' => (string)$decoded['message'],
                'meta' => is_array($decoded['meta'] ?? null) ? $decoded['meta'] : [],
            ];
        }
        $code = (int)$e->getCode();
        return [
            'status' => ($code >= 400 && $code < 600) ? $code : 500,
            'code' => 'NECO_TRACKING_ERROR',
            'message' => $e->getMessage() ?: 'Unexpected tracking service error.',
            'meta' => [],
        ];
    }

    private static function statusHumanMessage(array $cand): string
    {
        $st = strtolower((string)($cand['application_status'] ?? 'draft'));
        $pay = strtolower((string)($cand['payment_status'] ?? 'unpaid'));
        return match ($st) {
            'draft' => $pay === 'paid' ? 'Paid — preparing queue submission.' : 'Draft saved — awaiting wallet payment.',
            'pending' => 'Payment confirmed — queued for HAMBAK manual processing.',
            'under_review' => 'Application is under staff document review.',
            'assigned' => 'Assigned to a HAMBAK processing officer.',
            'processing' => 'Actively being processed on the official NECO portal.',
            'query_required' => !empty($cand['clarification_note'])
                ? 'Additional info required: ' . (string)$cand['clarification_note']
                : 'Additional information required — please contact support.',
            'photocard_uploaded' => 'Registration submitted — awaiting independent photo card verification.',
            'verified' => 'Photo card verified — awaiting final release approval.',
            'completed' => 'Registration completed — official photo card released for download.',
            'rejected' => !empty($cand['cancellation_reason'])
                ? 'Rejected: ' . (string)$cand['cancellation_reason']
                : 'Application rejected.',
            'refunded' => 'Cancelled/Rejected — payment refunded to wallet.',
            'cancelled' => 'Application cancelled.',
            default => ucwords(str_replace('_', ' ', $st)),
        };
    }

    /**
     * Computes exact candidate breakdown directly from actual `neco_candidates` rows (never estimated).
     */
    public static function computeActualBatchTotals(array $candidates, array $releasedDocMap = []): array
    {
        $totalRegistered = count($candidates);
        $paid = 0;
        $unpaid = 0;
        $completed = 0;
        $inProgress = 0;
        $queryRequired = 0;
        $rejectedCancelled = 0;
        $releasedPhotocards = 0;

        foreach ($candidates as $c) {
            $ps = strtolower((string)($c['payment_status'] ?? 'unpaid'));
            $as = strtolower((string)($c['application_status'] ?? 'draft'));
            $isRejectedOrCancelled = in_array($as, ['rejected', 'cancelled', 'refunded'], true) || $ps === 'refunded';

            if ($ps === 'paid') {
                $paid++;
            } elseif ($ps === 'unpaid' && !$isRejectedOrCancelled) {
                $unpaid++;
            }

            if ($isRejectedOrCancelled) {
                $rejectedCancelled++;
                continue;
            }

            if ($as === 'completed') {
                $completed++;
                $cid = (string)$c['id'];
                if (!empty($releasedDocMap[$cid])) {
                    $releasedPhotocards++;
                }
            } elseif ($as === 'query_required') {
                $queryRequired++;
            } elseif ($ps === 'paid') {
                $inProgress++;
            }
        }

        $activePaid = max(0, $paid - 0); // paid rows exclude refunded rows above
        $outstanding = max(0, $totalRegistered - $completed - $rejectedCancelled);
        $progressPct = $activePaid > 0 ? (int)floor(($completed / $activePaid) * 100) : 0;
        if ($activePaid > 0 && $completed >= $activePaid) {
            $progressPct = 100;
        }

        // One candidate's completion MUST NEVER mark an incomplete batch as completed
        if ($totalRegistered === 0) {
            $completionState = 'empty';
        } elseif ($activePaid === 0 && $rejectedCancelled === $totalRegistered) {
            $completionState = 'closed';
        } elseif ($activePaid === 0) {
            $completionState = 'draft';
        } elseif ($completed >= $activePaid && $activePaid > 0) {
            $completionState = 'completed';
        } elseif ($completed > 0) {
            $completionState = 'partially_completed';
        } elseif ($queryRequired > 0) {
            $completionState = 'query_required';
        } else {
            $completionState = 'in_progress';
        }

        return [
            'total_registered' => $totalRegistered,
            'paid_candidates' => $paid,
            'unpaid_candidates' => $unpaid,
            'completed_candidates' => $completed,
            'outstanding_candidates' => $outstanding,
            'in_progress_candidates' => $inProgress,
            'query_required_candidates' => $queryRequired,
            'rejected_cancelled_candidates' => $rejectedCancelled,
            'released_photocards_count' => $releasedPhotocards,
            'progress_percent' => $progressPct,
            'is_partially_completed' => $completed > 0 && $completed < $activePaid,
            'is_fully_completed' => $activePaid > 0 && $completed >= $activePaid,
            'batch_completion_state' => $completionState,
        ];
    }

    /**
     * GET /api/neco/tracking/overview
     * Strictly scoped to the authenticated customer / school account.
     */
    public function getTrackingOverview(array $user): array
    {
        $userId = (string)$user['id'];

        $schoolProfile = $this->db->fetchOne(
            'SELECT id, school_name, school_type, registration_number, state, lga, verification_status
             FROM school_profiles
             WHERE user_id = :uid LIMIT 1',
            ['uid' => $userId]
        );

        // Fetch all candidates strictly owned by $userId
        $allCandidates = $this->db->fetchAll(
            'SELECT c.id, c.application_reference, c.batch_id, c.session_id, c.registration_type,
                    c.`row_number`, c.surname, c.first_name, c.middle_name, c.gender, c.date_of_birth,
                    c.exam_state, c.exam_lga, c.exam_centre_id, c.payment_status, c.payment_reference,
                    c.paid_at, c.unit_price, c.application_status, c.neco_exam_number,
                    c.result_document_ref, c.result_verification_status, c.clarification_note,
                    c.cancellation_reason, c.refund_reference, c.refunded_at, c.created_at, c.updated_at,
                    c.completion_approved_at,
                    s.exam_year, s.title AS session_title, s.session_code,
                    ec.centre_code, ec.centre_name,
                    b.batch_reference, b.submitted_at AS batch_submitted_at
             FROM neco_candidates c
             LEFT JOIN neco_exam_sessions s ON s.id = c.session_id
             LEFT JOIN neco_exam_centres ec ON ec.id = c.exam_centre_id
             LEFT JOIN neco_registration_batches b ON b.id = c.batch_id AND b.user_id = :uid_b
             WHERE c.user_id = :uid
             ORDER BY c.created_at DESC',
            ['uid' => $userId, 'uid_b' => $userId]
        );

        // Fetch released & verified identity_result_documents strictly owned by $userId
        $releasedDocs = $this->db->fetchAll(
            'SELECT id, record_id, original_name, mime_type, file_size, version_number, released_at
             FROM identity_result_documents
             WHERE domain = "neco_ncee"
               AND user_id = :uid
               AND retrieval_status = "ready"
               AND verification_status = "verified"
               AND release_status = "released"
               AND is_current = 1',
            ['uid' => $userId]
        );
        $releasedByCand = [];
        foreach ($releasedDocs as $rd) {
            $releasedByCand[(string)$rd['record_id']] = $rd;
        }

        // Fetch download counts per candidate strictly owned by $userId
        $dlCounts = [];
        try {
            $dlRows = $this->db->fetchAll(
                'SELECT candidate_id, COUNT(*) AS cnt, MAX(created_at) AS last_at
                 FROM neco_document_downloads
                 WHERE user_id = :uid AND candidate_id IS NOT NULL
                 GROUP BY candidate_id',
                ['uid' => $userId]
            );
            foreach ($dlRows as $dr) {
                $dlCounts[(string)$dr['candidate_id']] = [
                    'count' => (int)$dr['cnt'],
                    'last_at' => $dr['last_at'],
                ];
            }
        } catch (Throwable) {
            // Table may not exist on first call before sync
        }

        $formatCand = function (array $c) use ($releasedByCand, $dlCounts): array {
            $cid = (string)$c['id'];
            $doc = $releasedByCand[$cid] ?? null;
            $isReleased = $doc !== null
                && strtolower((string)$c['application_status']) === 'completed'
                && strtolower((string)($c['result_verification_status'] ?? '')) === 'verified'
                && (string)($c['result_document_ref'] ?? '') === (string)$doc['id'];
            $dl = $dlCounts[$cid] ?? null;

            return [
                'id' => $cid,
                'application_reference' => (string)$c['application_reference'],
                'batch_id' => $c['batch_id'] ? (string)$c['batch_id'] : null,
                'batch_reference' => $c['batch_reference'] ?? null,
                'row_number' => (int)($c['row_number'] ?? 1),
                'registration_type' => (string)$c['registration_type'],
                'candidate_name' => trim(implode(' ', array_filter([$c['surname'] ?? '', $c['first_name'] ?? '', $c['middle_name'] ?? '']))),
                'surname' => (string)$c['surname'],
                'first_name' => (string)$c['first_name'],
                'middle_name' => $c['middle_name'] ?? null,
                'gender' => (string)$c['gender'],
                'date_of_birth' => (string)$c['date_of_birth'],
                'exam_year' => isset($c['exam_year']) ? (int)$c['exam_year'] : null,
                'session_title' => $c['session_title'] ?? null,
                'exam_state' => (string)($c['exam_state'] ?? ''),
                'exam_centre_code' => $c['centre_code'] ?? null,
                'exam_centre_name' => $c['centre_name'] ?? null,
                'payment_status' => (string)$c['payment_status'],
                'payment_reference' => $c['payment_reference'] ?? null,
                'paid_at' => $c['paid_at'] ?? null,
                'unit_price' => round((float)($c['unit_price'] ?? 0), 2),
                'application_status' => (string)$c['application_status'],
                'neco_exam_number' => $c['neco_exam_number'] ?? null,
                'clarification_note' => $c['clarification_note'] ?? null,
                'cancellation_reason' => $c['cancellation_reason'] ?? null,
                'refund_reference' => $c['refund_reference'] ?? null,
                'submitted_at' => $c['paid_at'] ?? $c['batch_submitted_at'] ?? $c['created_at'],
                'updated_at' => $c['updated_at'] ?? $c['created_at'],
                'completed_at' => $c['completion_approved_at'] ?? ($isReleased ? ($doc['released_at'] ?? null) : null),
                'latest_status_update' => self::statusHumanMessage($c),
                'photocard_released' => $isReleased,
                'document_version' => $isReleased ? (int)$doc['version_number'] : null,
                'document_mime_type' => $isReleased ? (string)$doc['mime_type'] : null,
                'document_released_at' => $isReleased ? ($doc['released_at'] ?? null) : null,
                'photocard_download_url' => $isReleased ? '/api/neco/candidates/' . rawurlencode($cid) . '/photocard' : null,
                'download_count' => $dl ? $dl['count'] : 0,
                'last_downloaded_at' => $dl ? $dl['last_at'] : null,
            ];
        };

        $individualApps = [];
        $bulkCandsByBatch = [];
        foreach ($allCandidates as $c) {
            if ((string)$c['registration_type'] === 'individual') {
                $individualApps[] = $formatCand($c);
            } else {
                $bid = (string)($c['batch_id'] ?? '');
                if ($bid !== '') {
                    $bulkCandsByBatch[$bid][] = $c;
                }
            }
        }

        // Fetch strictly owned school_bulk batches
        $batchRows = $this->db->fetchAll(
            'SELECT b.id, b.batch_reference, b.batch_title, b.session_id, b.registration_type,
                    b.status, b.total_amount, b.total_refunded, b.payment_reference,
                    b.requested_corrections, b.submitted_at, b.completed_at, b.created_at, b.updated_at,
                    s.exam_year, s.title AS session_title, s.session_code
             FROM neco_registration_batches b
             LEFT JOIN neco_exam_sessions s ON s.id = b.session_id
             WHERE b.user_id = :uid AND b.registration_type = "school_bulk"
             ORDER BY COALESCE(b.submitted_at, b.created_at) DESC',
            ['uid' => $userId]
        );

        $schoolBatches = [];
        foreach ($batchRows as $br) {
            $bid = (string)$br['id'];
            $rawCands = $bulkCandsByBatch[$bid] ?? [];
            usort($rawCands, static fn(array $a, array $b) => ((int)$a['row_number']) <=> ((int)$b['row_number']));
            $totals = self::computeActualBatchTotals($rawCands, $releasedByCand);

            // Guard against stale batch.status claiming 'completed' if candidates are still outstanding
            $reportedStatus = (string)$br['status'];
            if ($reportedStatus === 'completed' && !$totals['is_fully_completed']) {
                $reportedStatus = 'processing';
            }

            $schoolBatches[] = [
                'id' => $bid,
                'batch_reference' => (string)$br['batch_reference'],
                'batch_title' => $br['batch_title'] ?? null,
                'exam_year' => isset($br['exam_year']) ? (int)$br['exam_year'] : null,
                'session_title' => $br['session_title'] ?? null,
                'status' => $reportedStatus,
                'payment_reference' => $br['payment_reference'] ?? null,
                'total_amount' => round((float)($br['total_amount'] ?? 0), 2),
                'total_refunded' => round((float)($br['total_refunded'] ?? 0), 2),
                'requested_corrections' => $br['requested_corrections'] ?? null,
                'submitted_at' => $br['submitted_at'] ?? null,
                'completed_at' => $totals['is_fully_completed'] ? ($br['completed_at'] ?? null) : null,
                'created_at' => $br['created_at'] ?? null,
                'updated_at' => $br['updated_at'] ?? null,
                'totals' => $totals,
                'report_json_url' => '/api/neco/batches/' . rawurlencode($bid) . '/report?format=json',
                'report_csv_url' => '/api/neco/batches/' . rawurlencode($bid) . '/report?format=csv',
                'photocards_zip_url' => $totals['released_photocards_count'] > 0
                    ? '/api/neco/batches/' . rawurlencode($bid) . '/photocards-zip'
                    : null,
                'candidates' => array_map($formatCand, $rawCands),
            ];
        }

        // Aggregate customer-level summary KPIs (actual rows)
        $overallTotals = self::computeActualBatchTotals($allCandidates, $releasedByCand);

        return [
            'summary' => [
                'total_candidates' => $overallTotals['total_registered'],
                'individual_count' => count($individualApps),
                'school_batch_count' => count($schoolBatches),
                'paid_candidates' => $overallTotals['paid_candidates'],
                'in_progress_candidates' => $overallTotals['in_progress_candidates'],
                'query_required_candidates' => $overallTotals['query_required_candidates'],
                'completed_candidates' => $overallTotals['completed_candidates'],
                'rejected_cancelled_candidates' => $overallTotals['rejected_cancelled_candidates'],
                'released_photocards_count' => $overallTotals['released_photocards_count'],
            ],
            'school_profile' => $schoolProfile ?: null,
            'individual_applications' => $individualApps,
            'school_batches' => $schoolBatches,
        ];
    }

    /**
     * GET /api/neco/notifications
     * Lists strictly owned NECO NCEE notification history from HAMBAK's shared `notifications` table.
     */
    public function listUserNecoNotifications(array $user, int $limit = 50): array
    {
        $userId = (string)$user['id'];
        $safeLimit = max(1, min(100, $limit));
        try {
            $rows = $this->db->fetchAll(
                "SELECT id, title, message, type, action_link, event_key, is_read, created_at
                 FROM notifications
                 WHERE user_id = :uid
                   AND (event_key LIKE 'neco_%' OR action_link LIKE '%neco%')
                 ORDER BY created_at DESC
                 LIMIT {$safeLimit}",
                ['uid' => $userId]
            );
            return array_map(static function (array $r): array {
                $ek = (string)($r['event_key'] ?? '');
                $eventType = 'update';
                if (str_starts_with($ek, 'neco_app_received:')) {
                    $eventType = 'application_received';
                } elseif (str_starts_with($ek, 'neco_pay_confirmed:')) {
                    $eventType = 'payment_confirmed';
                } elseif (str_starts_with($ek, 'neco_processing:')) {
                    $eventType = 'processing_started';
                } elseif (str_starts_with($ek, 'neco_query:')) {
                    $eventType = 'additional_info_required';
                } elseif (str_starts_with($ek, 'neco_batch_done:') || str_starts_with($ek, 'neco_cand_done:')) {
                    $eventType = 'registration_completed';
                } elseif (str_starts_with($ek, 'neco_photocard:')) {
                    $eventType = 'photocard_available';
                }
                return [
                    'id' => (string)$r['id'],
                    'event_type' => $eventType,
                    'event_key' => $ek !== '' ? $ek : null,
                    'title' => (string)$r['title'],
                    'message' => (string)$r['message'],
                    'type' => (string)($r['type'] ?? 'info'),
                    'action_link' => $r['action_link'] ?? null,
                    'is_read' => !empty($r['is_read']),
                    'created_at' => $r['created_at'] ?? null,
                ];
            }, $rows);
        } catch (Throwable) {
            // Fallback if event_key column is absent on legacy schemas
            $rows = $this->db->fetchAll(
                "SELECT id, title, message, type, action_link, is_read, created_at
                 FROM notifications
                 WHERE user_id = :uid AND action_link LIKE '%neco%'
                 ORDER BY created_at DESC
                 LIMIT {$safeLimit}",
                ['uid' => $userId]
            );
            return array_map(static fn(array $r) => [
                'id' => (string)$r['id'],
                'event_type' => 'update',
                'event_key' => null,
                'title' => (string)$r['title'],
                'message' => (string)$r['message'],
                'type' => (string)($r['type'] ?? 'info'),
                'action_link' => $r['action_link'] ?? null,
                'is_read' => !empty($r['is_read']),
                'created_at' => $r['created_at'] ?? null,
            ], $rows);
        }
    }

    /**
     * Resolves and verifies a single released official photo card for secure streaming.
     * Enforces:
     *   - Authentication & strict owner check (or authorised console staff)
     *   - Candidate completed + verified
     *   - Document belongs to requested candidate (`record_id === candidate.id`) AND owner (`user_id === candidate.user_id`)
     *   - `release_status === 'released'` & `verification_status === 'verified'`
     *   - File resides in private storage (resolved via ResultDocumentService)
     *   - Live SHA-256 disk checksum match
     */
    public function resolveSinglePhotocardForDownload(array $actor, string $candidateIdOrRef): array
    {
        $clean = trim($candidateIdOrRef);
        if ($clean === '') {
            $this->fail('Candidate ID or application reference is required.', 400, 'INVALID_CANDIDATE_ID');
        }

        $candidate = $this->db->fetchOne(
            'SELECT * FROM neco_candidates WHERE id = :id OR application_reference = :ref LIMIT 1',
            ['id' => $clean, 'ref' => $clean]
        );
        if (!$candidate) {
            $this->fail('NECO candidate application not found.', 404, 'CANDIDATE_NOT_FOUND');
        }

        $isOwner = (string)$candidate['user_id'] === (string)$actor['id'];
        $isStaff = Auth::isAdmin($actor) && (
            Auth::hasPermission($actor, 'services')
            || Auth::isManualFulfilmentSupervisor($actor)
            || Auth::hasPermission($actor, 'manual_fulfilment.view')
        );
        if (!$isOwner && !$isStaff) {
            $this->fail('Access denied. You do not own this NECO candidate record.', 403, 'FORBIDDEN_OWNERSHIP');
        }

        $appStatus = strtolower((string)($candidate['application_status'] ?? 'draft'));
        $verifStatus = strtolower((string)($candidate['result_verification_status'] ?? 'none'));
        $resultRef = trim((string)($candidate['result_document_ref'] ?? ''));

        if ($appStatus !== 'completed' || $verifStatus !== 'verified' || $resultRef === '') {
            $this->fail(
                'Official NECO NCEE photo card is not released yet (application must be completed and verified).',
                403,
                'DOCUMENT_NOT_RELEASED',
                ['application_status' => $appStatus]
            );
        }

        $doc = $this->db->fetchOne(
            'SELECT * FROM identity_result_documents
             WHERE id = :did AND domain = "neco_ncee" AND record_id = :cid AND user_id = :uid
             LIMIT 1',
            [
                'did' => $resultRef,
                'cid' => (string)$candidate['id'],
                'uid' => (string)$candidate['user_id'],
            ]
        );
        if (!$doc) {
            $this->fail('Released document record does not match this candidate and account.', 403, 'DOCUMENT_OWNERSHIP_MISMATCH');
        }

        if (
            (string)($doc['retrieval_status'] ?? '') !== 'ready'
            || (string)($doc['verification_status'] ?? '') !== 'verified'
            || (string)($doc['release_status'] ?? '') !== 'released'
        ) {
            $this->fail('Document has not passed final verification and release approval yet.', 403, 'DOCUMENT_NOT_RELEASED');
        }

        $resolved = ResultDocumentService::resolveStoredFilePath($doc);
        if ($resolved === null || !is_file($resolved['path']) || (@filesize($resolved['path']) ?: 0) <= 0) {
            $this->fail('Released photo card file is unavailable in private storage.', 404, 'DOCUMENT_FILE_MISSING');
        }

        $expectedSha = strtolower(trim((string)($doc['sha256_hash'] ?? '')));
        $actualSha = strtolower((string)@hash_file('sha256', $resolved['path']));
        if ($expectedSha === '' || $actualSha === '' || !hash_equals($expectedSha, $actualSha)) {
            $this->fail('Photo card integrity check failed. Please contact support.', 500, 'DOCUMENT_CHECKSUM_MISMATCH');
        }

        $ext = strtolower(pathinfo((string)($doc['stored_name'] ?? $doc['original_name'] ?? 'pdf'), PATHINFO_EXTENSION));
        if (!in_array($ext, ['pdf', 'jpg', 'jpeg', 'png', 'webp'], true)) {
            $ext = 'pdf';
        }
        $safeRef = preg_replace('/[^A-Za-z0-9_-]/', '_', (string)$candidate['application_reference']);
        $safeSurname = preg_replace('/[^A-Za-z0-9_-]/', '', (string)$candidate['surname']);
        $doc['original_name'] = "NECO_PhotoCard_{$safeRef}_{$safeSurname}.{$ext}";

        return [
            'candidate' => $candidate,
            'doc' => $doc,
            'path' => $resolved['path'],
            'sha256_verified' => true,
        ];
    }

    /**
     * Packages multiple released candidate photo cards into a temporary ZIP inside `<PRIVATE_STORAGE_ROOT>/.tmp/`.
     * Caller MUST unlink `path` inside a `finally {}` block.
     *
     * Supports:
     *   - Batch ZIP (`$batchIdOrRef !== null`)
     *   - Multi-selected candidate ZIP (`$candidateIds` non-empty)
     *
     * Strictly rejects cross-user IDOR attempts with HTTP 403.
     */
    public function buildReleasedPhotocardsZip(
        array $actor,
        ?string $batchIdOrRef = null,
        array $candidateIds = []
    ): array {
        if (!class_exists(ZipArchive::class)) {
            $this->fail('ZIP download is unavailable on this server.', 500, 'ZIP_UNAVAILABLE');
        }

        $actorId = (string)$actor['id'];
        $batch = null;
        $candidates = [];
        $downloadType = 'multi_photocard_zip';
        $reference = 'MULTI_SELECT';

        if ($batchIdOrRef !== null && trim($batchIdOrRef) !== '') {
            $cleanBatch = trim($batchIdOrRef);
            $batch = $this->db->fetchOne(
                'SELECT * FROM neco_registration_batches WHERE id = :id OR batch_reference = :ref LIMIT 1',
                ['id' => $cleanBatch, 'ref' => $cleanBatch]
            );
            if (!$batch) {
                $this->fail('NECO registration batch not found.', 404, 'BATCH_NOT_FOUND');
            }
            if ((string)$batch['user_id'] !== $actorId) {
                $this->fail('Access denied. You do not own this NECO batch.', 403, 'FORBIDDEN_OWNERSHIP');
            }
            $downloadType = empty($candidateIds) ? 'batch_photocard_zip' : 'multi_photocard_zip';
            $reference = (string)$batch['batch_reference'];

            $candidates = $this->db->fetchAll(
                'SELECT * FROM neco_candidates
                 WHERE batch_id = :bid AND user_id = :uid
                 ORDER BY `row_number` ASC, created_at ASC',
                ['bid' => (string)$batch['id'], 'uid' => $actorId]
            );

            if (!empty($candidateIds)) {
                $wanted = array_values(array_unique(array_filter(array_map('trim', $candidateIds))));
                $byId = [];
                foreach ($candidates as $c) {
                    $byId[(string)$c['id']] = $c;
                    $byId[(string)$c['application_reference']] = $c;
                }
                $filtered = [];
                foreach ($wanted as $w) {
                    if (!isset($byId[$w])) {
                        $this->fail('One or more requested candidates do not belong to your batch.', 403, 'FORBIDDEN_OWNERSHIP');
                    }
                    $filtered[(string)$byId[$w]['id']] = $byId[$w];
                }
                $candidates = array_values($filtered);
            }
        } else {
            $wanted = array_values(array_unique(array_filter(array_map('trim', $candidateIds))));
            if (empty($wanted)) {
                $this->fail('Please select at least one candidate to download.', 422, 'CANDIDATES_REQUIRED');
            }
            if (count($wanted) > 200) {
                $this->fail('Maximum 200 photo cards per multi-download archive.', 422, 'TOO_MANY_CANDIDATES');
            }

            $placeholders = [];
            $params = [];
            foreach ($wanted as $i => $w) {
                $ph = ':cid_' . $i;
                $placeholders[] = $ph;
                $params['cid_' . $i] = $w;
            }
            $rows = $this->db->fetchAll(
                'SELECT * FROM neco_candidates
                 WHERE id IN (' . implode(',', $placeholders) . ')
                    OR application_reference IN (' . implode(',', $placeholders) . ')
                 ORDER BY `row_number` ASC, created_at ASC',
                $params
            );

            // Anti-IDOR: strictly reject if ANY found candidate belongs to another user or count mismatches
            foreach ($rows as $r) {
                if ((string)$r['user_id'] !== $actorId) {
                    $this->fail('Access denied. You may only download photo cards belonging to your account.', 403, 'FORBIDDEN_OWNERSHIP');
                }
            }
            if (empty($rows)) {
                $this->fail('No matching NECO candidate applications found.', 404, 'CANDIDATE_NOT_FOUND');
            }
            $candidates = $rows;
            $reference = 'MULTI_' . count($rows) . '_CANDIDATES';
        }

        // Resolve only strictly released + verified + SHA-256-valid photo cards
        $readyItems = [];
        $skippedLines = [];
        foreach ($candidates as $c) {
            $appRef = (string)$c['application_reference'];
            $docRef = trim((string)($c['result_document_ref'] ?? ''));
            if (
                strtolower((string)$c['application_status']) !== 'completed'
                || strtolower((string)($c['result_verification_status'] ?? '')) !== 'verified'
                || $docRef === ''
            ) {
                $skippedLines[] = "[PENDING] {$appRef} | {$c['surname']} {$c['first_name']} — status: {$c['application_status']}";
                continue;
            }
            $doc = $this->db->fetchOne(
                'SELECT * FROM identity_result_documents
                 WHERE id = :did AND domain = "neco_ncee" AND record_id = :cid AND user_id = :uid
                   AND retrieval_status = "ready" AND verification_status = "verified" AND release_status = "released"
                 LIMIT 1',
                ['did' => $docRef, 'cid' => (string)$c['id'], 'uid' => $actorId]
            );
            if (!$doc) {
                $skippedLines[] = "[LOCKED]  {$appRef} | {$c['surname']} {$c['first_name']} — not yet released";
                continue;
            }
            $resolved = ResultDocumentService::resolveStoredFilePath($doc);
            if ($resolved === null || !is_file($resolved['path']) || (@filesize($resolved['path']) ?: 0) <= 0) {
                $skippedLines[] = "[MISSING] {$appRef} | {$c['surname']} {$c['first_name']} — file missing";
                continue;
            }
            $expectedSha = strtolower(trim((string)($doc['sha256_hash'] ?? '')));
            $actualSha = strtolower((string)@hash_file('sha256', $resolved['path']));
            if ($expectedSha === '' || !hash_equals($expectedSha, $actualSha)) {
                $skippedLines[] = "[ERROR]   {$appRef} | {$c['surname']} {$c['first_name']} — checksum verification failed";
                continue;
            }
            $ext = strtolower(pathinfo((string)($doc['stored_name'] ?? $doc['original_name'] ?? 'pdf'), PATHINFO_EXTENSION));
            if (!in_array($ext, ['pdf', 'jpg', 'jpeg', 'png', 'webp'], true)) {
                $ext = 'pdf';
            }
            $rowNum = str_pad((string)(int)($c['row_number'] ?? 1), 3, '0', STR_PAD_LEFT);
            $safeAppRef = preg_replace('/[^A-Za-z0-9_-]/', '', $appRef);
            $safeSurname = preg_replace('/[^A-Za-z0-9]/', '', (string)$c['surname']);
            $safeFirst = preg_replace('/[^A-Za-z0-9]/', '', (string)$c['first_name']);
            $readyItems[] = [
                'candidate_id' => (string)$c['id'],
                'doc_id' => (string)$doc['id'],
                'path' => $resolved['path'],
                'entry_name' => "{$rowNum}_NECO_PhotoCard_{$safeAppRef}_{$safeSurname}_{$safeFirst}.{$ext}",
                'sha256' => $expectedSha,
                'exam_no' => (string)($c['neco_exam_number'] ?? ''),
            ];
        }

        if (empty($readyItems)) {
            $this->fail(
                'No verified and released photo cards are available for download yet.',
                403,
                'DOCUMENT_NOT_RELEASED'
            );
        }

        $tmpSub = ResultDocumentService::getStorageSubdir('.tmp');
        $zipPath = $tmpSub['dir'] . '/neco_released_pc_' . bin2hex(random_bytes(8)) . '.zip';
        $zip = new ZipArchive();
        if ($zip->open($zipPath, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            $this->fail('Failed to create photo cards ZIP archive.', 500, 'ZIP_CREATE_FAILED');
        }

        $manifest = [
            'HAMBAK TECH & SERVICES — Official NECO NCEE Released Photo Cards',
            'Reference: ' . $reference,
            'Generated At (UTC): ' . gmdate('Y-m-d H:i:s'),
            'Released Cards Included: ' . count($readyItems) . ' of ' . count($candidates),
            '-----------------------------------------------------------------',
        ];
        foreach ($readyItems as $item) {
            $zip->addFile($item['path'], $item['entry_name']);
            $ex = $item['exam_no'] !== '' ? " | Exam No: {$item['exam_no']}" : '';
            $manifest[] = "[RELEASED] {$item['entry_name']}{$ex} | SHA-256: " . substr($item['sha256'], 0, 16) . '...';
        }
        if (!empty($skippedLines)) {
            $manifest[] = '-----------------------------------------------------------------';
            $manifest[] = 'Excluded (Not Yet Completed/Released):';
            foreach ($skippedLines as $sl) {
                $manifest[] = $sl;
            }
        }
        $zip->addFromString('MANIFEST.txt', implode("\n", $manifest) . "\n");
        $zip->close();

        $safeFileRef = preg_replace('/[^A-Za-z0-9_-]/', '_', $reference);

        return [
            'path' => $zipPath,
            'filename' => "NECO_NCEE_PhotoCards_{$safeFileRef}.zip",
            'download_type' => $downloadType,
            'batch_id' => $batch ? (string)$batch['id'] : null,
            'reference' => $reference,
            'item_count' => count($readyItems),
            'candidate_ids' => array_column($readyItems, 'candidate_id'),
        ];
    }

    /**
     * Records document download activity in both `neco_document_downloads` and `FootprintService`.
     */
    public function recordDownloadActivity(
        array $actor,
        string $ownerUserId,
        string $downloadType,
        array $meta = []
    ): void {
        $ip = substr((string)($_SERVER['HTTP_X_FORWARDED_FOR'] ?? $_SERVER['REMOTE_ADDR'] ?? ''), 0, 64);
        if (str_contains($ip, ',')) {
            $ip = trim(explode(',', $ip)[0]);
        }
        $ua = substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255);

        try {
            $this->db->execute(
                'INSERT INTO neco_document_downloads
                 (id, user_id, actor_id, actor_role, download_type, batch_id, candidate_id, document_id, item_count, reference, sha256_verified, ip_address, user_agent, created_at)
                 VALUES (:id, :uid, :aid, :arole, :dtype, :bid, :cid, :did, :cnt, :ref, :sha, :ip, :ua, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'uid' => $ownerUserId,
                    'aid' => (string)$actor['id'],
                    'arole' => substr((string)($actor['role'] ?? 'customer'), 0, 32),
                    'dtype' => $downloadType,
                    'bid' => $meta['batch_id'] ?? null,
                    'cid' => $meta['candidate_id'] ?? null,
                    'did' => $meta['document_id'] ?? null,
                    'cnt' => max(1, (int)($meta['item_count'] ?? 1)),
                    'ref' => isset($meta['reference']) ? substr((string)$meta['reference'], 0, 120) : null,
                    'sha' => !empty($meta['sha256_verified']) ? 1 : 0,
                    'ip' => $ip !== '' ? $ip : null,
                    'ua' => $ua !== '' ? $ua : null,
                ]
            );
        } catch (Throwable $e) {
            error_log('[NecoCustomerTrackingService] Non-blocking download log error: ' . $e->getMessage());
        }

        try {
            FootprintService::record([
                'category' => 'document',
                'action' => 'NECO_' . strtoupper($downloadType) . '_DOWNLOADED',
                'user' => $actor,
                'service_type' => 'neco_ncee',
                'reference' => (string)($meta['reference'] ?? ''),
                'provider' => 'hambak_manual',
                'status' => 'completed',
                'metadata' => [
                    'download_type' => $downloadType,
                    'batch_id' => $meta['batch_id'] ?? null,
                    'candidate_id' => $meta['candidate_id'] ?? null,
                    'document_id' => $meta['document_id'] ?? null,
                    'item_count' => (int)($meta['item_count'] ?? 1),
                    'sha256_verified' => !empty($meta['sha256_verified']),
                ],
            ]);
        } catch (Throwable) {
        }
    }
}
