<?php
/**
 * @file NecoAdminFulfilmentService.php
 * NECO NCEE Registration Project — Phase 5: Admin Manual Processing & Fulfilment Service
 *
 * Strictly reuses HAMBAK's existing manual fulfilment engine:
 *   - Shared Auth RBAC permissions (`manual_fulfilment.*`, `canAccessManualRecord`)
 *   - Shared `manual_fulfilment_notes` and `manual_fulfilment_assignment_history` tables
 *   - Shared `ResultDocumentService::storeAdminUploadedResultDocument()` & private storage
 *   - Shared `identity_result_documents` (`domain = 'neco_ncee'`) with locked -> verified -> released lifecycle
 *   - Shared `WalletService::attemptConfirmedRefund()` (`category = 'neco_ncee_refund'`)
 *   - Shared `FootprintService::record()` audit trail
 *
 * Enforces:
 *   - `internal_manual` / `hambak_manual` route mode check
 *   - Independent Maker-Checker photo-card verification (non-superadmin cannot verify own upload)
 *   - SHA-256 disk integrity check on verification & release
 *   - Senior role hard gate (`manager`, `admin`, `superadmin`) on completion approval & document release
 *   - Confidential internal/portal cost stripping for non-finance operators
 *   - Formula-injection-safe CSV export (`csvSafeCell`) with masked NIN
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Security;
use RuntimeException;
use Throwable;
use ZipArchive;

class NecoAdminFulfilmentService
{
    public const SENIOR_APPROVAL_ROLES = ['manager', 'admin', 'superadmin'];
    private const TERMINAL_BATCH_STATUSES = ['completed', 'rejected', 'refunded', 'cancelled'];
    private const TERMINAL_CANDIDATE_STATUSES = ['completed', 'rejected', 'refunded', 'cancelled'];

    private Database $db;
    private WalletService $walletService;

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
        $this->walletService = new WalletService();
    }

    /**
     * Throws a RuntimeException carrying an HTTP status code and machine-readable error code.
     */
    private function fail(string $message, int $httpStatus = 400, string $errorCode = 'NECO_ADMIN_ERROR', array $meta = []): never
    {
        $ex = new RuntimeException($message, $httpStatus);
        $payload = json_encode(['code' => $errorCode, 'status' => $httpStatus, 'message' => $message, 'meta' => $meta]);
        throw new RuntimeException($payload !== false ? $payload : $message, $httpStatus, $ex);
    }

    public static function decodeServiceException(Throwable $e): array
    {
        $raw = $e->getMessage();
        $decoded = json_decode($raw, true);
        if (is_array($decoded) && isset($decoded['code'], $decoded['status'], $decoded['message'])) {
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
            'code' => 'NECO_ADMIN_ERROR',
            'message' => $raw !== '' ? $raw : 'An unexpected error occurred during NECO fulfilment processing.',
            'meta' => [],
        ];
    }

    public static function canViewFinancialCosts(array $actor): bool
    {
        $role = strtolower(trim((string)($actor['role'] ?? '')));
        if (in_array($role, self::SENIOR_APPROVAL_ROLES, true)) {
            return true;
        }
        return Auth::hasAnyPermission($actor, ['routing_config', 'reports', 'accounting']);
    }

    public static function isSeniorApprover(array $actor): bool
    {
        $role = strtolower(trim((string)($actor['role'] ?? '')));
        return in_array($role, self::SENIOR_APPROVAL_ROLES, true)
            && Auth::hasPermission($actor, 'manual_fulfilment.approve');
    }

    public static function csvSafeCell(mixed $value): string
    {
        $str = trim((string)($value ?? ''));
        if ($str === '') {
            return '';
        }
        $first = $str[0];
        if (in_array($first, ['=', '+', '-', '@', "\t", "\r"], true)) {
            return "'" . $str;
        }
        return $str;
    }

    private function actorDisplayName(array $actor): string
    {
        $name = trim((string)($actor['full_name'] ?? $actor['name'] ?? ''));
        if ($name !== '') {
            return $name;
        }
        return trim((string)($actor['email'] ?? 'Staff'));
    }

    private function loadBatchOrFail(string $idOrRef): array
    {
        $clean = trim($idOrRef);
        if ($clean === '') {
            $this->fail('NECO batch ID or reference is required.', 400, 'INVALID_BATCH_ID');
        }
        $row = $this->db->fetchOne(
            'SELECT * FROM neco_registration_batches WHERE id = :id OR batch_reference = :ref LIMIT 1',
            ['id' => $clean, 'ref' => $clean]
        );
        if (!$row) {
            $this->fail('NECO registration batch not found.', 404, 'BATCH_NOT_FOUND');
        }
        return $row;
    }

    private function loadCandidateOrFail(string $idOrRef): array
    {
        $clean = trim($idOrRef);
        if ($clean === '') {
            $this->fail('NECO candidate ID or application reference is required.', 400, 'INVALID_CANDIDATE_ID');
        }
        $row = $this->db->fetchOne(
            'SELECT * FROM neco_candidates WHERE id = :id OR application_reference = :ref LIMIT 1',
            ['id' => $clean, 'ref' => $clean]
        );
        if (!$row) {
            $this->fail('NECO candidate record not found.', 404, 'CANDIDATE_NOT_FOUND');
        }
        return $row;
    }

    private function assertInternalManualRoute(array $batch): void
    {
        $mode = strtolower(trim((string)($batch['fulfilment_mode'] ?? '')));
        $prov = strtolower(trim((string)($batch['provider_id'] ?? '')));
        if ($mode !== 'internal_manual' && $prov !== 'hambak_manual') {
            $this->fail('Order is not routed to HAMBAK MANUAL (internal_manual).', 422, 'INVALID_ROUTE_MODE');
        }
    }

    private function assertBatchAccess(array $actor, array $batch): void
    {
        $this->assertInternalManualRoute($batch);
        if (!Auth::canAccessManualRecord($actor, $batch)) {
            $this->fail(
                'Access denied. This NECO order is assigned to another staff member.',
                403,
                'MANUAL_RECORD_ACCESS_DENIED'
            );
        }
    }

    private function sanitizeRoutingSnapshot(mixed $raw, bool $canSeeCosts): ?array
    {
        if (is_string($raw) && trim($raw) !== '') {
            $decoded = json_decode($raw, true);
            $raw = is_array($decoded) ? $decoded : null;
        }
        if (!is_array($raw)) {
            return null;
        }
        if ($canSeeCosts) {
            return $raw;
        }
        $costKeys = [
            'internal_cost', 'portal_cost', 'unit_cost', 'provider_cost', 'total_internal_cost',
            'total_portal_cost', 'hambak_cost', 'cost_price', 'margin', 'estimated_margin', 'profit',
            'official_neco_fee', 'internal_fulfilment_cost_per_candidate',
        ];
        foreach ($costKeys as $k) {
            unset($raw[$k]);
        }
        return $raw;
    }

    private function insertInternalNote(
        string $batchId,
        string $batchRef,
        array $actor,
        string $category,
        string $content
    ): void {
        $allowed = ['general', 'document_review', 'verification', 'clarification', 'escalation', 'supervision'];
        $cat = in_array($category, $allowed, true) ? $category : 'general';
        try {
            $this->db->execute(
                'INSERT INTO manual_fulfilment_notes
                 (id, domain, record_id, reference_number, author_id, author_name, category, content, created_at)
                 VALUES (:id, "neco_ncee", :rid, :ref, :aid, :aname, :cat, :content, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'rid' => $batchId,
                    'ref' => $batchRef,
                    'aid' => (string)$actor['id'],
                    'aname' => $this->actorDisplayName($actor),
                    'cat' => $cat,
                    'content' => substr(trim($content), 0, 2000),
                ]
            );
        } catch (Throwable) {
            // Non-blocking audit note write
        }
    }

    private function formatBatchSummary(array $row, bool $canSeeCosts, array $candidateCounts = []): array
    {
        $totalAmount = round((float)($row['total_amount'] ?? 0), 2);
        $totalRefunded = round((float)($row['total_refunded'] ?? 0), 2);
        $slaDue = $row['sla_due_at'] ?? null;
        $status = (string)($row['status'] ?? 'pending');
        $slaBreached = $slaDue !== null
            && !in_array($status, self::TERMINAL_BATCH_STATUSES, true)
            && strtotime((string)$slaDue) < time();

        $out = [
            'id' => (string)$row['id'],
            'batch_reference' => (string)$row['batch_reference'],
            'user_id' => (string)$row['user_id'],
            'school_profile_id' => $row['school_profile_id'] ?? null,
            'session_id' => (string)$row['session_id'],
            'session_title' => $row['session_title'] ?? null,
            'session_code' => $row['session_code'] ?? null,
            'exam_year' => isset($row['exam_year']) ? (int)$row['exam_year'] : null,
            'service_key' => (string)($row['service_key'] ?? 'neco_ncee_bulk'),
            'registration_type' => (string)($row['registration_type'] ?? 'school_bulk'),
            'batch_title' => $row['batch_title'] ?? null,
            'school_name' => $row['school_name'] ?? null,
            'school_type' => $row['school_type'] ?? null,
            'customer_name' => $row['customer_name'] ?? null,
            'customer_email' => $row['customer_email'] ?? null,
            'customer_phone' => $row['customer_phone'] ?? null,
            'primary_candidate_name' => $row['primary_candidate_name'] ?? null,
            'primary_candidate_ref' => $row['primary_candidate_ref'] ?? null,
            'candidate_count' => (int)($row['candidate_count'] ?? 0),
            'paid_candidate_count' => (int)($row['paid_candidate_count'] ?? 0),
            'completed_candidate_count' => (int)($row['completed_candidate_count'] ?? 0),
            'failed_or_cancelled_count' => (int)($row['failed_or_cancelled_count'] ?? 0),
            'uploaded_photocard_count' => (int)($candidateCounts['uploaded'] ?? $row['uploaded_photocard_count'] ?? 0),
            'pending_verification_count' => (int)($candidateCounts['pending_verification'] ?? $row['pending_verification_count'] ?? 0),
            'verified_candidate_count' => (int)($candidateCounts['verified'] ?? $row['verified_candidate_count'] ?? 0),
            'query_candidate_count' => (int)($candidateCounts['query_required'] ?? $row['query_candidate_count'] ?? 0),
            'total_amount' => $totalAmount,
            'total_refunded' => $totalRefunded,
            'fulfilment_mode' => (string)($row['fulfilment_mode'] ?? 'internal_manual'),
            'provider_id' => (string)($row['provider_id'] ?? 'hambak_manual'),
            'routing_snapshot' => $this->sanitizeRoutingSnapshot($row['routing_snapshot'] ?? null, $canSeeCosts),
            'sla_due_at' => $slaDue,
            'sla_breached' => $slaBreached,
            'payment_reference' => $row['payment_reference'] ?? null,
            'fulfilment_reference' => $row['fulfilment_reference'] ?? null,
            'remita_rrr' => $row['remita_rrr'] ?? null,
            'neco_quota_reference' => $row['neco_quota_reference'] ?? null,
            'quota_slots_purchased' => isset($row['quota_slots_purchased']) && $row['quota_slots_purchased'] !== null
                ? (int)$row['quota_slots_purchased']
                : null,
            'status' => $status,
            'claimed_by' => $row['claimed_by'] ?? null,
            'claimed_at' => $row['claimed_at'] ?? null,
            'assigned_by' => $row['assigned_by'] ?? null,
            'assigned_to' => $row['assigned_to'] ?? null,
            'assigned_staff_name' => $row['assigned_staff_name'] ?? null,
            'assigned_at' => $row['assigned_at'] ?? null,
            'assignment_accepted_at' => $row['assignment_accepted_at'] ?? null,
            'awaiting_admin_review' => !empty($row['awaiting_admin_review']),
            'result_verification_status' => (string)($row['result_verification_status'] ?? 'none'),
            'result_verified_by' => $row['result_verified_by'] ?? null,
            'result_verified_at' => $row['result_verified_at'] ?? null,
            'result_verification_notes' => $row['result_verification_notes'] ?? null,
            'completion_approved_by' => $row['completion_approved_by'] ?? null,
            'completion_approved_at' => $row['completion_approved_at'] ?? null,
            'clarification_deadline' => $row['clarification_deadline'] ?? null,
            'requested_corrections' => $row['requested_corrections'] ?? null,
            'admin_notes' => $row['admin_notes'] ?? null,
            'document_review_checklist' => is_string($row['document_review_checklist'] ?? null)
                ? (json_decode((string)$row['document_review_checklist'], true) ?: null)
                : ($row['document_review_checklist'] ?? null),
            'submitted_at' => $row['submitted_at'] ?? null,
            'completed_at' => $row['completed_at'] ?? null,
            'cancelled_at' => $row['cancelled_at'] ?? null,
            'cancelled_by' => $row['cancelled_by'] ?? null,
            'cancellation_reason' => $row['cancellation_reason'] ?? null,
            'created_at' => $row['created_at'] ?? null,
            'updated_at' => $row['updated_at'] ?? null,
        ];

        if ($canSeeCosts) {
            $portalCost = round((float)($row['total_portal_cost'] ?? 0), 2);
            $internalCost = round((float)($row['total_internal_cost'] ?? 0), 2);
            $netRevenue = max(0.0, round($totalAmount - $totalRefunded, 2));
            $out['total_portal_cost'] = $portalCost;
            $out['total_internal_cost'] = $internalCost;
            $out['estimated_margin'] = round($netRevenue - $portalCost - $internalCost, 2);
        }

        return $out;
    }

    /**
     * Recomputes batch-level verification summary & awaiting_admin_review from paid active candidates.
     */
    private function syncBatchAggregateVerification(Database $db, string $batchId): void
    {
        $rows = $db->fetchAll(
            'SELECT application_status, result_verification_status, result_document_ref
             FROM neco_candidates
             WHERE batch_id = :bid
               AND payment_status = "paid"
               AND application_status NOT IN ("cancelled", "refunded", "rejected")',
            ['bid' => $batchId]
        );

        $totalActive = count($rows);
        if ($totalActive === 0) {
            return;
        }

        $pendingVerif = 0;
        $verified = 0;
        $rejected = 0;
        $completed = 0;

        foreach ($rows as $r) {
            $vs = (string)($r['result_verification_status'] ?? 'none');
            $as = (string)($r['application_status'] ?? 'pending');
            if ($as === 'completed') {
                $completed++;
            }
            if ($vs === 'pending_verification') {
                $pendingVerif++;
            } elseif ($vs === 'verified') {
                $verified++;
            } elseif ($vs === 'rejected') {
                $rejected++;
            }
        }

        $batchVerif = 'none';
        if ($verified === $totalActive) {
            $batchVerif = 'verified';
        } elseif ($pendingVerif > 0) {
            $batchVerif = 'pending_verification';
        } elseif ($rejected > 0) {
            $batchVerif = 'rejected';
        }

        $awaiting = ($pendingVerif > 0 || ($verified > $completed)) ? 1 : 0;

        $db->execute(
            'UPDATE neco_registration_batches
             SET result_verification_status = :vs,
                 completed_candidate_count = :comp,
                 awaiting_admin_review = CASE WHEN status IN ("completed","rejected","refunded","cancelled") THEN 0 ELSE :aw END,
                 updated_at = NOW()
             WHERE id = :bid',
            [
                'vs' => $batchVerif,
                'comp' => $completed,
                'aw' => $awaiting,
                'bid' => $batchId,
            ]
        );
    }

    /**
     * GET /api/admin/neco/queue
     */
    public function listQueue(array $actor, array $filters = []): array
    {
        $canSeeCosts = self::canViewFinancialCosts($actor);
        $isSupervisor = Auth::isManualFulfilmentSupervisor($actor);
        $canVerify = Auth::hasPermission($actor, 'manual_fulfilment.verify_result');
        $actorId = (string)($actor['id'] ?? '');

        $regType = strtolower(trim((string)($filters['registration_type'] ?? 'all')));
        $status = strtolower(trim((string)($filters['status'] ?? 'all')));
        $verifStatus = strtolower(trim((string)($filters['verification_status'] ?? 'all')));
        $assignee = trim((string)($filters['assignee'] ?? 'all'));
        $sessionId = trim((string)($filters['session_id'] ?? ''));
        $search = trim((string)($filters['search'] ?? ''));
        $limit = max(1, min(100, (int)($filters['limit'] ?? 50)));
        $offset = max(0, (int)($filters['offset'] ?? 0));

        // Base scope clause (enforces internal_manual + excludes unpaid drafts + non-supervisor scoping)
        $scopeWhere = [
            '(b.fulfilment_mode = "internal_manual" OR b.provider_id = "hambak_manual")',
            'b.status <> "draft"',
        ];
        $scopeParams = [];

        if (!$isSupervisor) {
            if ($canVerify) {
                $scopeWhere[] = '(
                    ((b.assigned_to IS NULL OR b.assigned_to = "") AND (b.claimed_by IS NULL OR b.claimed_by = ""))
                    OR b.assigned_to = :scope_uid1
                    OR b.claimed_by = :scope_uid2
                    OR b.result_verification_status = "pending_verification"
                )';
            } else {
                $scopeWhere[] = '(
                    ((b.assigned_to IS NULL OR b.assigned_to = "") AND (b.claimed_by IS NULL OR b.claimed_by = ""))
                    OR b.assigned_to = :scope_uid1
                    OR b.claimed_by = :scope_uid2
                )';
            }
            $scopeParams['scope_uid1'] = $actorId;
            $scopeParams['scope_uid2'] = $actorId;
        }

        if ($sessionId !== '') {
            $scopeWhere[] = 'b.session_id = :scope_sid';
            $scopeParams['scope_sid'] = $sessionId;
        }

        $scopeSql = implode(' AND ', $scopeWhere);

        // KPI counts across actor's visible scope
        $kpiRow = $this->db->fetchOne(
            "SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN b.registration_type = 'individual' THEN 1 ELSE 0 END) AS individual_count,
                SUM(CASE WHEN b.registration_type = 'school_bulk' THEN 1 ELSE 0 END) AS bulk_count,
                SUM(CASE WHEN b.status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN b.status IN ('under_review','assigned','processing') THEN 1 ELSE 0 END) AS in_progress_count,
                SUM(CASE WHEN b.status = 'query_required' THEN 1 ELSE 0 END) AS query_required_count,
                SUM(CASE WHEN b.result_verification_status = 'pending_verification' AND b.status NOT IN ('completed','rejected','refunded','cancelled') THEN 1 ELSE 0 END) AS pending_verification_count,
                SUM(CASE WHEN b.result_verification_status = 'verified' AND b.status NOT IN ('completed','rejected','refunded','cancelled') THEN 1 ELSE 0 END) AS ready_for_approval_count,
                SUM(CASE WHEN b.status = 'completed' THEN 1 ELSE 0 END) AS completed_count,
                SUM(CASE WHEN b.status IN ('rejected','refunded','cancelled','failed') THEN 1 ELSE 0 END) AS rejected_or_refunded_count,
                SUM(CASE WHEN (b.assigned_to IS NULL OR b.assigned_to = '') AND (b.claimed_by IS NULL OR b.claimed_by = '') AND b.status NOT IN ('completed','rejected','refunded','cancelled') THEN 1 ELSE 0 END) AS unassigned_count,
                SUM(CASE WHEN b.sla_due_at IS NOT NULL AND b.sla_due_at < NOW() AND b.status NOT IN ('completed','rejected','refunded','cancelled') THEN 1 ELSE 0 END) AS sla_breached_count,
                COALESCE(SUM(b.paid_candidate_count), 0) AS total_paid_candidates,
                COALESCE(SUM(b.completed_candidate_count), 0) AS total_completed_candidates
             FROM neco_registration_batches b
             WHERE {$scopeSql}",
            $scopeParams
        ) ?: [];

        // Filtered query
        $where = $scopeWhere;
        $params = $scopeParams;

        if (in_array($regType, ['individual', 'school_bulk'], true)) {
            $where[] = 'b.registration_type = :reg_type';
            $params['reg_type'] = $regType;
        }

        if ($status !== '' && $status !== 'all') {
            if ($status === 'active') {
                $where[] = 'b.status NOT IN ("completed","rejected","refunded","cancelled")';
            } elseif ($status === 'in_progress') {
                $where[] = 'b.status IN ("under_review","assigned","processing")';
            } elseif ($status === 'closed') {
                $where[] = 'b.status IN ("rejected","refunded","cancelled","failed")';
            } else {
                $where[] = 'b.status = :status';
                $params['status'] = $status;
            }
        }

        if ($verifStatus !== '' && $verifStatus !== 'all') {
            $where[] = 'b.result_verification_status = :vstatus';
            $params['vstatus'] = $verifStatus;
        }

        if ($assignee !== '' && $assignee !== 'all') {
            if ($assignee === 'me') {
                $where[] = '(b.assigned_to = :as_me1 OR b.claimed_by = :as_me2)';
                $params['as_me1'] = $actorId;
                $params['as_me2'] = $actorId;
            } elseif ($assignee === 'unassigned') {
                $where[] = '((b.assigned_to IS NULL OR b.assigned_to = "") AND (b.claimed_by IS NULL OR b.claimed_by = ""))';
            } else {
                $where[] = 'b.assigned_to = :as_id';
                $params['as_id'] = $assignee;
            }
        }

        if ($search !== '') {
            $like = '%' . $search . '%';
            $where[] = '(
                b.batch_reference LIKE :q1
                OR b.batch_title LIKE :q2
                OR b.payment_reference LIKE :q3
                OR b.remita_rrr LIKE :q4
                OR sp.school_name LIKE :q5
                OR u.full_name LIKE :q6
                OR u.email LIKE :q7
                OR EXISTS (
                    SELECT 1 FROM neco_candidates nc
                    WHERE nc.batch_id = b.id
                      AND (
                          nc.application_reference LIKE :q8
                          OR nc.surname LIKE :q9
                          OR nc.first_name LIKE :q10
                          OR CONCAT(nc.surname, " ", nc.first_name) LIKE :q11
                          OR nc.neco_exam_number LIKE :q12
                      )
                )
            )';
            for ($i = 1; $i <= 12; $i++) {
                $params['q' . $i] = $like;
            }
        }

        $whereSql = implode(' AND ', $where);

        $countRow = $this->db->fetchOne(
            "SELECT COUNT(*) AS cnt
             FROM neco_registration_batches b
             LEFT JOIN school_profiles sp ON sp.id = b.school_profile_id
             LEFT JOIN users u ON u.id = b.user_id
             WHERE {$whereSql}",
            $params
        );
        $totalFiltered = (int)($countRow['cnt'] ?? 0);

        $rows = $this->db->fetchAll(
            "SELECT b.*,
                    s.title AS session_title,
                    s.session_code,
                    s.exam_year,
                    sp.school_name,
                    sp.school_type,
                    u.full_name AS customer_name,
                    u.email AS customer_email,
                    u.phone_number AS customer_phone,
                    (SELECT CONCAT(nc1.surname, ' ', nc1.first_name) FROM neco_candidates nc1 WHERE nc1.batch_id = b.id ORDER BY nc1.`row_number` ASC LIMIT 1) AS primary_candidate_name,
                    (SELECT nc2.application_reference FROM neco_candidates nc2 WHERE nc2.batch_id = b.id ORDER BY nc2.`row_number` ASC LIMIT 1) AS primary_candidate_ref,
                    (SELECT COUNT(*) FROM neco_candidates nc3 WHERE nc3.batch_id = b.id AND nc3.payment_status = 'paid' AND nc3.result_document_ref IS NOT NULL AND nc3.result_document_ref <> '') AS uploaded_photocard_count,
                    (SELECT COUNT(*) FROM neco_candidates nc4 WHERE nc4.batch_id = b.id AND nc4.payment_status = 'paid' AND nc4.result_verification_status = 'pending_verification') AS pending_verification_count,
                    (SELECT COUNT(*) FROM neco_candidates nc5 WHERE nc5.batch_id = b.id AND nc5.payment_status = 'paid' AND nc5.result_verification_status = 'verified') AS verified_candidate_count,
                    (SELECT COUNT(*) FROM neco_candidates nc6 WHERE nc6.batch_id = b.id AND nc6.payment_status = 'paid' AND nc6.application_status = 'query_required') AS query_candidate_count
             FROM neco_registration_batches b
             LEFT JOIN neco_exam_sessions s ON s.id = b.session_id
             LEFT JOIN school_profiles sp ON sp.id = b.school_profile_id
             LEFT JOIN users u ON u.id = b.user_id
             WHERE {$whereSql}
             ORDER BY
                CASE
                    WHEN b.status IN ('completed','rejected','refunded','cancelled') THEN 2
                    WHEN b.result_verification_status = 'pending_verification' THEN 0
                    ELSE 1
                END ASC,
                COALESCE(b.submitted_at, b.created_at) DESC
             LIMIT {$limit} OFFSET {$offset}",
            $params
        );

        $orders = array_map(fn(array $r) => $this->formatBatchSummary($r, $canSeeCosts), $rows);

        return [
            'orders' => $orders,
            'total' => $totalFiltered,
            'limit' => $limit,
            'offset' => $offset,
            'can_view_financial_costs' => $canSeeCosts,
            'is_supervisor' => $isSupervisor,
            'is_senior_approver' => self::isSeniorApprover($actor),
            'kpis' => [
                'total' => (int)($kpiRow['total'] ?? 0),
                'individual_count' => (int)($kpiRow['individual_count'] ?? 0),
                'bulk_count' => (int)($kpiRow['bulk_count'] ?? 0),
                'pending_count' => (int)($kpiRow['pending_count'] ?? 0),
                'in_progress_count' => (int)($kpiRow['in_progress_count'] ?? 0),
                'query_required_count' => (int)($kpiRow['query_required_count'] ?? 0),
                'pending_verification_count' => (int)($kpiRow['pending_verification_count'] ?? 0),
                'ready_for_approval_count' => (int)($kpiRow['ready_for_approval_count'] ?? 0),
                'completed_count' => (int)($kpiRow['completed_count'] ?? 0),
                'rejected_or_refunded_count' => (int)($kpiRow['rejected_or_refunded_count'] ?? 0),
                'unassigned_count' => (int)($kpiRow['unassigned_count'] ?? 0),
                'sla_breached_count' => (int)($kpiRow['sla_breached_count'] ?? 0),
                'total_paid_candidates' => (int)($kpiRow['total_paid_candidates'] ?? 0),
                'total_completed_candidates' => (int)($kpiRow['total_completed_candidates'] ?? 0),
            ],
        ];
    }

    /**
     * GET /api/admin/neco/batches/:id
     */
    public function getBatchDetail(array $actor, string $batchIdOrRef, bool $skipAccessCheck = false): array
    {
        $batch = $this->loadBatchOrFail($batchIdOrRef);
        if (!$skipAccessCheck) {
            $this->assertBatchAccess($actor, $batch);
        } else {
            $this->assertInternalManualRoute($batch);
        }

        $canSeeCosts = self::canViewFinancialCosts($actor);
        $batchId = (string)$batch['id'];

        $enriched = $this->db->fetchOne(
            'SELECT b.*,
                    s.title AS session_title,
                    s.session_code,
                    s.exam_year,
                    s.exam_date,
                    s.sla_hours,
                    sp.school_name,
                    sp.school_type,
                    sp.registration_number AS school_reg_number,
                    sp.principal_name,
                    sp.contact_person AS school_contact_person,
                    sp.phone_number AS school_phone,
                    sp.email AS school_email,
                    sp.state AS school_state,
                    sp.lga AS school_lga,
                    sp.address AS school_address,
                    u.full_name AS customer_name,
                    u.email AS customer_email,
                    u.phone_number AS customer_phone
             FROM neco_registration_batches b
             LEFT JOIN neco_exam_sessions s ON s.id = b.session_id
             LEFT JOIN school_profiles sp ON sp.id = b.school_profile_id
             LEFT JOIN users u ON u.id = b.user_id
             WHERE b.id = :id LIMIT 1',
            ['id' => $batchId]
        ) ?: $batch;

        $candidateRows = $this->db->fetchAll(
            'SELECT c.*,
                    ec.centre_code,
                    ec.centre_name,
                    ec.state AS centre_state,
                    ec.lga AS centre_lga,
                    ec.max_capacity AS centre_max_capacity,
                    ec.hambak_committed_count AS centre_committed_count,
                    ec.portal_status AS centre_portal_status
             FROM neco_candidates c
             LEFT JOIN neco_exam_centres ec ON ec.id = c.exam_centre_id
             WHERE c.batch_id = :bid
             ORDER BY c.`row_number` ASC, c.created_at ASC',
            ['bid' => $batchId]
        );

        // Bulk resolve Unity College choices
        $collegeIds = [];
        $docIds = [];
        foreach ($candidateRows as $cr) {
            foreach (['choice_nc_college_id', 'choice_ne_college_id', 'choice_nw_college_id', 'choice_se_college_id', 'choice_ss_college_id', 'choice_sw_college_id'] as $ck) {
                $v = trim((string)($cr[$ck] ?? ''));
                if ($v !== '') {
                    $collegeIds[$v] = true;
                }
            }
            $dr = trim((string)($cr['result_document_ref'] ?? ''));
            if ($dr !== '') {
                $docIds[$dr] = true;
            }
        }

        $collegesMap = [];
        if (!empty($collegeIds)) {
            $placeholders = [];
            $cParams = [];
            $idx = 0;
            foreach (array_keys($collegeIds) as $cid) {
                $ph = ':col_' . $idx++;
                $placeholders[] = $ph;
                $cParams[ltrim($ph, ':')] = $cid;
            }
            $cRows = $this->db->fetchAll(
                'SELECT id, college_code, name, geopolitical_zone, state, gender_policy
                 FROM neco_unity_colleges WHERE id IN (' . implode(',', $placeholders) . ')',
                $cParams
            );
            foreach ($cRows as $col) {
                $collegesMap[(string)$col['id']] = $col;
            }
        }

        $docsMap = [];
        if (!empty($docIds)) {
            $placeholders = [];
            $dParams = [];
            $idx = 0;
            foreach (array_keys($docIds) as $did) {
                $ph = ':doc_' . $idx++;
                $placeholders[] = $ph;
                $dParams[ltrim($ph, ':')] = $did;
            }
            $dRows = $this->db->fetchAll(
                'SELECT d.id, d.record_id, d.original_name, d.mime_type, d.file_size, d.sha256_hash,
                        d.version_number, d.uploaded_by, d.verification_status, d.verified_by,
                        d.verified_at, d.verification_notes, d.release_status, d.released_at,
                        d.retrieval_status, d.created_at,
                        up.full_name AS uploaded_by_name,
                        vf.full_name AS verified_by_name
                 FROM identity_result_documents d
                 LEFT JOIN users up ON up.id = d.uploaded_by
                 LEFT JOIN users vf ON vf.id = d.verified_by
                 WHERE d.domain = "neco_ncee" AND d.id IN (' . implode(',', $placeholders) . ')',
                $dParams
            );
            foreach ($dRows as $dr) {
                $docsMap[(string)$dr['id']] = $dr;
            }
        }

        $counts = ['uploaded' => 0, 'pending_verification' => 0, 'verified' => 0, 'query_required' => 0];
        $candidates = [];
        foreach ($candidateRows as $cr) {
            $docRef = trim((string)($cr['result_document_ref'] ?? ''));
            $doc = $docRef !== '' ? ($docsMap[$docRef] ?? null) : null;

            if ((string)$cr['payment_status'] === 'paid') {
                if ($docRef !== '') {
                    $counts['uploaded']++;
                }
                if ((string)($cr['result_verification_status'] ?? '') === 'pending_verification') {
                    $counts['pending_verification']++;
                }
                if ((string)($cr['result_verification_status'] ?? '') === 'verified') {
                    $counts['verified']++;
                }
                if ((string)($cr['application_status'] ?? '') === 'query_required') {
                    $counts['query_required']++;
                }
            }

            $choices = [];
            foreach (['NC' => 'choice_nc_college_id', 'NE' => 'choice_ne_college_id', 'NW' => 'choice_nw_college_id', 'SE' => 'choice_se_college_id', 'SS' => 'choice_ss_college_id', 'SW' => 'choice_sw_college_id'] as $zone => $colKey) {
                $cid = trim((string)($cr[$colKey] ?? ''));
                $col = $cid !== '' ? ($collegesMap[$cid] ?? null) : null;
                $choices[$zone] = $col ? [
                    'id' => (string)$col['id'],
                    'college_code' => $col['college_code'] ?? null,
                    'name' => (string)$col['name'],
                    'state' => (string)$col['state'],
                    'gender_policy' => (string)$col['gender_policy'],
                ] : null;
            }

            $passportRef = trim((string)($cr['passport_document_ref'] ?? ''));
            $candOut = [
                'id' => (string)$cr['id'],
                'application_reference' => (string)$cr['application_reference'],
                'batch_id' => (string)$cr['batch_id'],
                'row_number' => (int)($cr['row_number'] ?? 1),
                'surname' => (string)$cr['surname'],
                'first_name' => (string)$cr['first_name'],
                'middle_name' => $cr['middle_name'] ?? null,
                'full_name' => trim(implode(' ', array_filter([$cr['surname'] ?? '', $cr['first_name'] ?? '', $cr['middle_name'] ?? '']))),
                'gender' => (string)$cr['gender'],
                'date_of_birth' => (string)$cr['date_of_birth'],
                'nin_last4' => $cr['nin_last4'] ?? null,
                'state_of_origin' => (string)$cr['state_of_origin'],
                'lga_of_origin' => (string)$cr['lga_of_origin'],
                'primary_school_name' => (string)$cr['primary_school_name'],
                'contact_address' => (string)$cr['contact_address'],
                'guardian_name' => $cr['guardian_name'] ?? null,
                'guardian_phone' => $cr['guardian_phone'] ?? null,
                'guardian_email' => $cr['guardian_email'] ?? null,
                'disability_status' => (string)($cr['disability_status'] ?? 'None'),
                'exam_country' => (string)($cr['exam_country'] ?? 'Nigeria'),
                'exam_state' => (string)($cr['exam_state'] ?? ''),
                'exam_lga' => (string)($cr['exam_lga'] ?? ''),
                'exam_centre_id' => $cr['exam_centre_id'] ?? null,
                'exam_centre' => !empty($cr['exam_centre_id']) ? [
                    'id' => (string)$cr['exam_centre_id'],
                    'centre_code' => $cr['centre_code'] ?? null,
                    'centre_name' => $cr['centre_name'] ?? null,
                    'state' => $cr['centre_state'] ?? null,
                    'lga' => $cr['centre_lga'] ?? null,
                    'max_capacity' => $cr['centre_max_capacity'] !== null ? (int)$cr['centre_max_capacity'] : null,
                    'hambak_committed_count' => (int)($cr['centre_committed_count'] ?? 0),
                    'portal_status' => $cr['centre_portal_status'] ?? null,
                ] : null,
                'choices' => $choices,
                'passport_document_ref' => $passportRef !== '' ? $passportRef : null,
                'passport_url' => $passportRef !== '' ? '/api/neco/passport/' . rawurlencode($passportRef) : null,
                'result_document_ref' => $docRef !== '' ? $docRef : null,
                'photocard_url' => $docRef !== '' ? '/api/admin/neco/candidates/' . rawurlencode((string)$cr['id']) . '/photocard' : null,
                'result_document' => $doc ? [
                    'id' => (string)$doc['id'],
                    'original_name' => (string)$doc['original_name'],
                    'mime_type' => (string)$doc['mime_type'],
                    'file_size' => (int)($doc['file_size'] ?? 0),
                    'sha256_hash' => (string)($doc['sha256_hash'] ?? ''),
                    'version_number' => (int)($doc['version_number'] ?? 1),
                    'uploaded_by' => $doc['uploaded_by'] ?? null,
                    'uploaded_by_name' => $doc['uploaded_by_name'] ?? null,
                    'verification_status' => (string)($doc['verification_status'] ?? 'pending_verification'),
                    'verified_by' => $doc['verified_by'] ?? null,
                    'verified_by_name' => $doc['verified_by_name'] ?? null,
                    'verified_at' => $doc['verified_at'] ?? null,
                    'verification_notes' => $doc['verification_notes'] ?? null,
                    'release_status' => (string)($doc['release_status'] ?? 'locked'),
                    'released_at' => $doc['released_at'] ?? null,
                    'created_at' => $doc['created_at'] ?? null,
                    'can_actor_verify' => Auth::hasPermission($actor, 'manual_fulfilment.verify_result')
                        && (strtolower((string)($actor['role'] ?? '')) === 'superadmin' || (string)($doc['uploaded_by'] ?? '') !== (string)$actor['id']),
                ] : null,
                'payment_reference' => $cr['payment_reference'] ?? null,
                'payment_status' => (string)($cr['payment_status'] ?? 'unpaid'),
                'paid_at' => $cr['paid_at'] ?? null,
                'unit_price' => round((float)($cr['unit_price'] ?? 0), 2),
                'validation_status' => (string)($cr['validation_status'] ?? 'pending'),
                'application_status' => (string)($cr['application_status'] ?? 'pending'),
                'neco_exam_number' => $cr['neco_exam_number'] ?? null,
                'result_verification_status' => (string)($cr['result_verification_status'] ?? 'none'),
                'result_verified_by' => $cr['result_verified_by'] ?? null,
                'result_verified_at' => $cr['result_verified_at'] ?? null,
                'result_verification_notes' => $cr['result_verification_notes'] ?? null,
                'completion_approved_by' => $cr['completion_approved_by'] ?? null,
                'completion_approved_at' => $cr['completion_approved_at'] ?? null,
                'clarification_note' => $cr['clarification_note'] ?? null,
                'refund_reference' => $cr['refund_reference'] ?? null,
                'refunded_at' => $cr['refunded_at'] ?? null,
                'updated_at' => $cr['updated_at'] ?? null,
            ];

            if ($canSeeCosts) {
                $candOut['portal_cost'] = round((float)($cr['portal_cost'] ?? 0), 2);
                $candOut['internal_cost'] = round((float)($cr['internal_cost'] ?? 0), 2);
            }

            $candidates[] = $candOut;
        }

        // Payments linked to batch
        $paymentsRaw = $this->db->fetchAll(
            'SELECT id, payment_reference, registration_type, candidate_count, total_amount, refunded_amount,
                    portal_cost_total, internal_cost_total, transaction_id, status, paid_at, refunded_at, created_at
             FROM neco_batch_payments
             WHERE batch_id = :bid OR payment_reference = :pref
             ORDER BY created_at DESC',
            ['bid' => $batchId, 'pref' => (string)($batch['payment_reference'] ?? '')]
        );
        $payments = array_map(function (array $p) use ($canSeeCosts): array {
            $item = [
                'id' => (string)$p['id'],
                'payment_reference' => (string)$p['payment_reference'],
                'registration_type' => (string)($p['registration_type'] ?? 'school_bulk'),
                'candidate_count' => (int)($p['candidate_count'] ?? 0),
                'total_amount' => round((float)($p['total_amount'] ?? 0), 2),
                'refunded_amount' => round((float)($p['refunded_amount'] ?? 0), 2),
                'transaction_id' => $p['transaction_id'] ?? null,
                'status' => (string)($p['status'] ?? 'pending'),
                'paid_at' => $p['paid_at'] ?? null,
                'refunded_at' => $p['refunded_at'] ?? null,
                'created_at' => $p['created_at'] ?? null,
            ];
            if ($canSeeCosts) {
                $item['portal_cost_total'] = round((float)($p['portal_cost_total'] ?? 0), 2);
                $item['internal_cost_total'] = round((float)($p['internal_cost_total'] ?? 0), 2);
            }
            return $item;
        }, $paymentsRaw);

        // Shared manual fulfilment notes & assignment history
        $notes = $this->db->fetchAll(
            'SELECT id, author_id, author_name, category, content, created_at
             FROM manual_fulfilment_notes
             WHERE domain = "neco_ncee" AND record_id = :rid
             ORDER BY created_at DESC LIMIT 100',
            ['rid' => $batchId]
        );

        $history = $this->db->fetchAll(
            'SELECT id, action, previous_assignee_id, new_assignee_id, new_assignee_name,
                    actor_id, actor_name, reason, created_at
             FROM manual_fulfilment_assignment_history
             WHERE domain = "neco_ncee" AND record_id = :rid
             ORDER BY created_at DESC LIMIT 100',
            ['rid' => $batchId]
        );

        // Assignable staff list (only needed by supervisors/assigners)
        $staff = [];
        if (Auth::hasPermission($actor, 'manual_fulfilment.assign') || Auth::isManualFulfilmentSupervisor($actor)) {
            $staff = $this->db->fetchAll(
                'SELECT id, full_name, email, role
                 FROM users
                 WHERE role IN ("staff", "support", "manager", "admin", "superadmin")
                   AND status = "active"
                 ORDER BY full_name ASC'
            );
        }

        $school = !empty($enriched['school_profile_id']) ? [
            'id' => (string)$enriched['school_profile_id'],
            'school_name' => $enriched['school_name'] ?? null,
            'school_type' => $enriched['school_type'] ?? null,
            'registration_number' => $enriched['school_reg_number'] ?? null,
            'principal_name' => $enriched['principal_name'] ?? null,
            'contact_person' => $enriched['school_contact_person'] ?? null,
            'phone_number' => $enriched['school_phone'] ?? null,
            'email' => $enriched['school_email'] ?? null,
            'state' => $enriched['school_state'] ?? null,
            'lga' => $enriched['school_lga'] ?? null,
            'address' => $enriched['school_address'] ?? null,
        ] : null;

        return [
            'batch' => $this->formatBatchSummary($enriched, $canSeeCosts, $counts),
            'school' => $school,
            'candidates' => $candidates,
            'payments' => $payments,
            'notes' => $notes,
            'assignment_history' => $history,
            'assignable_staff' => $staff,
            'can_view_financial_costs' => $canSeeCosts,
            'is_senior_approver' => self::isSeniorApprover($actor),
        ];
    }

    /**
     * POST /api/admin/neco/batches/:id/quota-reference
     */
    public function saveQuotaReference(array $actor, string $batchIdOrRef, array $payload): array
    {
        $batch = $this->loadBatchOrFail($batchIdOrRef);
        $this->assertBatchAccess($actor, $batch);

        if (in_array((string)$batch['status'], self::TERMINAL_BATCH_STATUSES, true)) {
            $this->fail('Cannot modify quota reference on a terminal batch.', 409, 'BATCH_TERMINAL');
        }

        $remitaRrr = trim((string)($payload['remita_rrr'] ?? ''));
        $quotaRef = trim((string)($payload['neco_quota_reference'] ?? ''));
        $slotsRaw = $payload['quota_slots_purchased'] ?? null;
        $markProcessing = !empty($payload['mark_processing']);

        if ($remitaRrr === '' && $quotaRef === '' && ($slotsRaw === null || $slotsRaw === '')) {
            $this->fail('Provide at least Remita RRR, NECO quota reference, or quota slots purchased.', 422, 'MISSING_QUOTA_FIELDS');
        }
        if (strlen($remitaRrr) > 120 || strlen($quotaRef) > 120) {
            $this->fail('Remita RRR and quota reference must be 120 characters or fewer.', 422, 'FIELD_TOO_LONG');
        }
        if ($remitaRrr !== '' && !preg_match('/^[A-Za-z0-9\-_\/ ]+$/', $remitaRrr)) {
            $this->fail('Remita RRR contains invalid characters.', 422, 'INVALID_REMITA_RRR');
        }
        $slots = null;
        if ($slotsRaw !== null && $slotsRaw !== '') {
            if (!is_numeric($slotsRaw) || (int)$slotsRaw < 0 || (int)$slotsRaw > 100000) {
                $this->fail('Quota slots purchased must be a valid non-negative integer.', 422, 'INVALID_QUOTA_SLOTS');
            }
            $slots = (int)$slotsRaw;
        }

        $batchId = (string)$batch['id'];
        $nextStatus = (string)$batch['status'];
        if ($markProcessing && in_array($nextStatus, ['pending', 'under_review', 'assigned'], true)) {
            $nextStatus = 'processing';
        }

        $this->db->withTransaction(function (Database $tx) use ($batchId, $remitaRrr, $quotaRef, $slots, $nextStatus, $markProcessing): void {
            $tx->execute(
                'UPDATE neco_registration_batches
                 SET remita_rrr = :rrr,
                     neco_quota_reference = :qref,
                     quota_slots_purchased = :slots,
                     status = :st,
                     updated_at = NOW()
                 WHERE id = :bid',
                [
                    'rrr' => $remitaRrr !== '' ? $remitaRrr : null,
                    'qref' => $quotaRef !== '' ? $quotaRef : null,
                    'slots' => $slots,
                    'st' => $nextStatus,
                    'bid' => $batchId,
                ]
            );
            if ($markProcessing) {
                $tx->execute(
                    'UPDATE neco_candidates
                     SET application_status = "processing", updated_at = NOW()
                     WHERE batch_id = :bid
                       AND payment_status = "paid"
                       AND application_status IN ("pending", "under_review", "assigned")',
                    ['bid' => $batchId]
                );
            }
        });

        $summaryParts = [];
        if ($remitaRrr !== '') {
            $summaryParts[] = "Remita RRR: {$remitaRrr}";
        }
        if ($quotaRef !== '') {
            $summaryParts[] = "Quota Ref: {$quotaRef}";
        }
        if ($slots !== null) {
            $summaryParts[] = "Slots: {$slots}";
        }
        $this->insertInternalNote(
            $batchId,
            (string)$batch['batch_reference'],
            $actor,
            'general',
            'NECO portal quota payment logged — ' . implode(' | ', $summaryParts)
        );

        FootprintService::record([
            'category' => 'admin',
            'action' => 'NECO_QUOTA_REFERENCE_SAVED',
            'user' => $actor,
            'service_type' => (string)$batch['service_key'],
            'reference' => (string)$batch['batch_reference'],
            'provider' => 'hambak_manual',
            'status' => $nextStatus,
            'metadata' => [
                'batch_id' => $batchId,
                'remita_rrr' => $remitaRrr !== '' ? $remitaRrr : null,
                'neco_quota_reference' => $quotaRef !== '' ? $quotaRef : null,
                'quota_slots_purchased' => $slots,
                'mark_processing' => $markProcessing,
            ],
        ]);

        if ($markProcessing && $nextStatus === 'processing') {
            NecoNotificationService::notifyProcessingStarted(
                $this->db,
                (string)$batch['user_id'],
                $batchId,
                (string)$batch['batch_reference'],
                (string)($batch['registration_type'] ?? '') === 'school_bulk',
                max(1, (int)($batch['paid_candidate_count'] ?? 1))
            );
        }

        return $this->getBatchDetail($actor, $batchId);
    }

    /**
     * GET /api/admin/neco/batches/:id/export-sheet
     * Returns ['filename' => string, 'csv' => string] (formula-injection-safe, masked NIN).
     */
    public function buildOperatorCsvExport(array $actor, string $batchIdOrRef): array
    {
        $detail = $this->getBatchDetail($actor, $batchIdOrRef);
        $batch = $detail['batch'];
        $candidates = $detail['candidates'];

        $fh = fopen('php://temp', 'r+');
        if ($fh === false) {
            $this->fail('Unable to initialize CSV export buffer.', 500, 'EXPORT_FAILED');
        }

        // UTF-8 BOM for clean Excel opening
        fwrite($fh, "\xEF\xBB\xBF");

        $headers = [
            'Row',
            'Application Ref',
            'Surname',
            'First Name',
            'Middle Name',
            'Gender',
            'Date of Birth',
            'State of Origin',
            'LGA of Origin',
            'Primary School',
            'Exam State',
            'Exam LGA',
            'Exam Centre Code',
            'Exam Centre Name',
            'Choice 1 (NC)',
            'Choice 2 (NE)',
            'Choice 3 (NW)',
            'Choice 4 (SE)',
            'Choice 5 (SS)',
            'Choice 6 (SW)',
            'Disability Status',
            'Guardian Name',
            'Guardian Phone',
            'Guardian Email',
            'Contact Address',
            'NIN (Masked)',
            'Payment Status',
            'Application Status',
            'NECO Exam Number',
            'Verification Status',
            'Passport Ref',
        ];
        fputcsv($fh, $headers);

        foreach ($candidates as $c) {
            $ec = $c['exam_centre'] ?? null;
            $ch = $c['choices'] ?? [];
            $fmtChoice = static function (?array $col): string {
                if (!$col) {
                    return '';
                }
                $code = trim((string)($col['college_code'] ?? ''));
                $name = trim((string)($col['name'] ?? ''));
                return $code !== '' ? "{$code} - {$name}" : $name;
            };
            $ninMasked = !empty($c['nin_last4']) ? ('*******' . $c['nin_last4']) : '';

            $line = [
                $c['row_number'],
                $c['application_reference'],
                $c['surname'],
                $c['first_name'],
                $c['middle_name'] ?? '',
                $c['gender'],
                $c['date_of_birth'],
                $c['state_of_origin'],
                $c['lga_of_origin'],
                $c['primary_school_name'],
                $c['exam_state'],
                $c['exam_lga'],
                $ec['centre_code'] ?? '',
                $ec['centre_name'] ?? '',
                $fmtChoice($ch['NC'] ?? null),
                $fmtChoice($ch['NE'] ?? null),
                $fmtChoice($ch['NW'] ?? null),
                $fmtChoice($ch['SE'] ?? null),
                $fmtChoice($ch['SS'] ?? null),
                $fmtChoice($ch['SW'] ?? null),
                $c['disability_status'],
                $c['guardian_name'] ?? '',
                $c['guardian_phone'] ?? '',
                $c['guardian_email'] ?? '',
                $c['contact_address'],
                $ninMasked,
                $c['payment_status'],
                $c['application_status'],
                $c['neco_exam_number'] ?? '',
                $c['result_verification_status'],
                $c['passport_document_ref'] ?? '',
            ];
            fputcsv($fh, array_map([self::class, 'csvSafeCell'], $line));
        }

        rewind($fh);
        $csv = stream_get_contents($fh) ?: '';
        fclose($fh);

        $safeRef = preg_replace('/[^A-Za-z0-9_-]/', '_', (string)$batch['batch_reference']);

        FootprintService::record([
            'category' => 'admin',
            'action' => 'NECO_OPERATOR_SHEET_EXPORTED',
            'user' => $actor,
            'service_type' => (string)$batch['service_key'],
            'reference' => (string)$batch['batch_reference'],
            'provider' => 'hambak_manual',
            'status' => 'completed',
            'metadata' => ['batch_id' => $batch['id'], 'candidate_count' => count($candidates)],
        ]);

        return [
            'filename' => "NECO_NCEE_Operator_Sheet_{$safeRef}.csv",
            'csv' => $csv,
        ];
    }

    /**
     * GET /api/admin/neco/batches/:id/passports-zip
     * Builds a temporary ZIP archive of candidate passports and returns ['path' => string, 'filename' => string].
     * Caller MUST unlink('path') after streaming.
     */
    public function buildPassportsZip(array $actor, string $batchIdOrRef): array
    {
        if (!class_exists(ZipArchive::class)) {
            $this->fail('ZIP packaging is unavailable on this server (ZipArchive extension missing).', 500, 'ZIP_UNAVAILABLE');
        }

        $batch = $this->loadBatchOrFail($batchIdOrRef);
        $this->assertBatchAccess($actor, $batch);

        $candidates = $this->db->fetchAll(
            'SELECT id, `row_number`, application_reference, surname, first_name, passport_document_ref
             FROM neco_candidates
             WHERE batch_id = :bid
             ORDER BY `row_number` ASC, created_at ASC',
            ['bid' => (string)$batch['id']]
        );

        $tmpSub = ResultDocumentService::getStorageSubdir('.tmp');
        $zipPath = $tmpSub['dir'] . '/neco_passports_' . bin2hex(random_bytes(8)) . '.zip';

        $zip = new ZipArchive();
        if ($zip->open($zipPath, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            $this->fail('Failed to create temporary passports ZIP archive.', 500, 'ZIP_CREATE_FAILED');
        }

        $manifestLines = [
            'HAMBAK TECH & SERVICES — NECO NCEE Passports Archive',
            'Batch Reference: ' . (string)$batch['batch_reference'],
            'Generated At (UTC): ' . gmdate('Y-m-d H:i:s'),
            '----------------------------------------------------',
        ];
        $added = 0;

        $passportRefs = [];
        foreach ($candidates as $c) {
            $ref = trim((string)($c['passport_document_ref'] ?? ''));
            if ($ref !== '') {
                $passportRefs[$ref] = true;
            }
        }
        $docsById = [];
        foreach (array_chunk(array_keys($passportRefs), 200) as $refChunk) {
            $inPh = implode(', ', array_fill(0, count($refChunk), '?'));
            $rows = $this->db->fetchAll(
                "SELECT * FROM uploaded_documents WHERE id IN ({$inPh})",
                $refChunk
            );
            foreach ($rows as $row) {
                $docsById[(string)$row['id']] = $row;
            }
        }

        foreach ($candidates as $c) {
            $ref = trim((string)($c['passport_document_ref'] ?? ''));
            $appRef = (string)$c['application_reference'];
            $rowNum = str_pad((string)(int)($c['row_number'] ?? 1), 3, '0', STR_PAD_LEFT);
            if ($ref === '') {
                $manifestLines[] = "[MISSING] Row {$rowNum} | {$appRef} | {$c['surname']} {$c['first_name']} — no passport attached";
                continue;
            }
            $doc = $docsById[$ref] ?? null;
            if (!$doc) {
                $manifestLines[] = "[MISSING] Row {$rowNum} | {$appRef} | {$c['surname']} {$c['first_name']} — record not found ({$ref})";
                continue;
            }
            $resolved = ResultDocumentService::resolveStoredFilePath($doc);
            if ($resolved === null || !is_file($resolved['path'])) {
                $manifestLines[] = "[MISSING] Row {$rowNum} | {$appRef} | {$c['surname']} {$c['first_name']} — file missing on disk";
                continue;
            }
            $ext = strtolower(pathinfo((string)($doc['stored_name'] ?? $doc['original_name'] ?? 'jpg'), PATHINFO_EXTENSION));
            if (!in_array($ext, ['jpg', 'jpeg', 'png', 'webp'], true)) {
                $ext = 'jpg';
            }
            $safeSurname = preg_replace('/[^A-Za-z0-9]/', '', (string)$c['surname']);
            $safeFirst = preg_replace('/[^A-Za-z0-9]/', '', (string)$c['first_name']);
            $safeAppRef = preg_replace('/[^A-Za-z0-9_-]/', '', $appRef);
            $entryName = "{$rowNum}_{$safeAppRef}_{$safeSurname}_{$safeFirst}.{$ext}";
            if ($zip->addFile($resolved['path'], $entryName)) {
                $added++;
                $manifestLines[] = "[OK]      {$entryName}";
            } else {
                $manifestLines[] = "[ERROR]   Row {$rowNum} | {$appRef} — could not add to archive";
            }
        }

        $manifestLines[] = '----------------------------------------------------';
        $manifestLines[] = "Total Candidates: " . count($candidates) . " | Passports Packaged: {$added}";
        $zip->addFromString('MANIFEST.txt', implode("\n", $manifestLines) . "\n");
        $zip->close();

        $safeRef = preg_replace('/[^A-Za-z0-9_-]/', '_', (string)$batch['batch_reference']);

        FootprintService::record([
            'category' => 'admin',
            'action' => 'NECO_PASSPORTS_ZIP_DOWNLOADED',
            'user' => $actor,
            'service_type' => (string)$batch['service_key'],
            'reference' => (string)$batch['batch_reference'],
            'provider' => 'hambak_manual',
            'status' => 'completed',
            'metadata' => ['batch_id' => $batch['id'], 'passports_packaged' => $added],
        ]);

        return [
            'path' => $zipPath,
            'filename' => "NECO_NCEE_Passports_{$safeRef}.zip",
        ];
    }

    /**
     * POST /api/admin/neco/candidates/:id/status
     */
    public function updateCandidateStatus(array $actor, string $candidateIdOrRef, array $payload): array
    {
        $candidate = $this->loadCandidateOrFail($candidateIdOrRef);
        $batchId = trim((string)($candidate['batch_id'] ?? ''));
        if ($batchId === '') {
            $this->fail('Candidate is not linked to a submitted payment batch.', 422, 'CANDIDATE_UNSUBMITTED');
        }
        $batch = $this->loadBatchOrFail($batchId);
        $this->assertBatchAccess($actor, $batch);

        if ((string)$candidate['payment_status'] !== 'paid') {
            $this->fail('Cannot update fulfilment status for an unpaid candidate.', 422, 'CANDIDATE_NOT_PAID');
        }
        if (in_array((string)$candidate['application_status'], self::TERMINAL_CANDIDATE_STATUSES, true)) {
            $this->fail('Candidate is already in a terminal status and cannot be modified.', 409, 'CANDIDATE_TERMINAL');
        }

        $nextStatus = strtolower(trim((string)($payload['status'] ?? '')));
        $allowed = ['under_review', 'processing', 'query_required'];
        if (!in_array($nextStatus, $allowed, true)) {
            $this->fail('Allowed candidate statuses here are: under_review, processing, query_required.', 422, 'INVALID_STATUS');
        }

        $clarificationNote = trim((string)($payload['clarification_note'] ?? ''));
        if ($nextStatus === 'query_required') {
            if (!Auth::hasPermission($actor, 'manual_fulfilment.query')) {
                $this->fail("Access denied. Missing required 'manual_fulfilment.query' permission.", 403, 'FORBIDDEN');
            }
            if (strlen($clarificationNote) < 5) {
                $this->fail('A clear clarification_note (at least 5 characters) is required when flagging query_required.', 422, 'CLARIFICATION_NOTE_REQUIRED');
            }
        }

        $examNo = isset($payload['neco_exam_number']) ? trim((string)$payload['neco_exam_number']) : null;
        if ($examNo !== null && $examNo !== '') {
            if (strlen($examNo) > 64 || !preg_match('/^[A-Za-z0-9\-_\/]+$/', $examNo)) {
                $this->fail('Invalid NECO examination number format.', 422, 'INVALID_EXAM_NUMBER');
            }
        }

        $this->db->withTransaction(function (Database $tx) use ($candidate, $batch, $nextStatus, $clarificationNote, $examNo): void {
            $set = ['application_status = :st', 'updated_at = NOW()'];
            $params = ['st' => $nextStatus, 'cid' => (string)$candidate['id']];

            if ($nextStatus === 'query_required') {
                $set[] = 'clarification_note = :cnote';
                $params['cnote'] = substr($clarificationNote, 0, 2000);
            } elseif ($clarificationNote !== '') {
                $set[] = 'clarification_note = :cnote';
                $params['cnote'] = substr($clarificationNote, 0, 2000);
            }

            if ($examNo !== null && $examNo !== '') {
                $set[] = 'neco_exam_number = :eno';
                $params['eno'] = $examNo;
            }

            $tx->execute('UPDATE neco_candidates SET ' . implode(', ', $set) . ' WHERE id = :cid', $params);

            $curBatchStatus = (string)$batch['status'];
            if (!in_array($curBatchStatus, self::TERMINAL_BATCH_STATUSES, true)) {
                if ($nextStatus === 'query_required') {
                    $tx->execute(
                        'UPDATE neco_registration_batches
                         SET status = "query_required", requested_corrections = :rc, updated_at = NOW()
                         WHERE id = :bid',
                        ['rc' => substr("{$candidate['application_reference']}: {$clarificationNote}", 0, 2000), 'bid' => (string)$batch['id']]
                    );
                } elseif ($nextStatus === 'processing' && in_array($curBatchStatus, ['pending', 'under_review', 'assigned'], true)) {
                    $tx->execute(
                        'UPDATE neco_registration_batches SET status = "processing", updated_at = NOW() WHERE id = :bid',
                        ['bid' => (string)$batch['id']]
                    );
                } elseif ($nextStatus === 'under_review' && $curBatchStatus === 'pending') {
                    $tx->execute(
                        'UPDATE neco_registration_batches SET status = "under_review", updated_at = NOW() WHERE id = :bid',
                        ['bid' => (string)$batch['id']]
                    );
                }
            }
        });

        $noteBody = "Candidate {$candidate['application_reference']} ({$candidate['surname']} {$candidate['first_name']}) moved to {$nextStatus}.";
        if ($clarificationNote !== '') {
            $noteBody .= " Note: {$clarificationNote}";
        }
        $this->insertInternalNote(
            $batchId,
            (string)$batch['batch_reference'],
            $actor,
            $nextStatus === 'query_required' ? 'clarification' : 'general',
            $noteBody
        );

        FootprintService::record([
            'category' => 'admin',
            'action' => 'NECO_CANDIDATE_STATUS_UPDATED',
            'user' => $actor,
            'service_type' => (string)$candidate['service_key'],
            'reference' => (string)$candidate['application_reference'],
            'provider' => 'hambak_manual',
            'status' => $nextStatus,
            'metadata' => [
                'batch_id' => $batchId,
                'candidate_id' => (string)$candidate['id'],
                'previous_status' => (string)$candidate['application_status'],
                'new_status' => $nextStatus,
                'neco_exam_number' => $examNo ?: ($candidate['neco_exam_number'] ?? null),
            ],
        ]);

        if ($nextStatus === 'processing') {
            NecoNotificationService::notifyProcessingStarted(
                $this->db,
                (string)$batch['user_id'],
                $batchId,
                (string)$batch['batch_reference'],
                (string)($batch['registration_type'] ?? '') === 'school_bulk',
                max(1, (int)($batch['paid_candidate_count'] ?? 1))
            );
        } elseif ($nextStatus === 'query_required') {
            $candFullName = trim((string)$candidate['surname'] . ' ' . (string)$candidate['first_name'] . ' ' . (string)($candidate['middle_name'] ?? ''));
            $isBulkBatch = (string)($batch['registration_type'] ?? '') === 'school_bulk';
            NecoNotificationService::notifyAdditionalInfoRequired(
                $this->db,
                (string)$candidate['user_id'],
                (string)$candidate['id'],
                (string)$candidate['application_reference'],
                $candFullName,
                $clarificationNote !== '' ? $clarificationNote : 'Please review your application details or contact support.',
                $isBulkBatch ? (string)$batch['batch_reference'] : null
            );
        }

        return $this->getBatchDetail($actor, $batchId);
    }

    /**
     * POST /api/admin/neco/candidates/:id/upload-photocard
     * Stores official NECO NCEE Photo Card / Confirmation Slip (PDF/JPG/PNG/WEBP) via ResultDocumentService.
     * Strictly locked (`release_status = 'locked'`, `verification_status = 'pending_verification'`).
     */
    public function uploadCandidatePhotocard(
        array $actor,
        string $candidateIdOrRef,
        array $uploadedFile,
        ?string $necoExamNumber = null,
        ?string $note = null
    ): array {
        $candidate = $this->loadCandidateOrFail($candidateIdOrRef);
        $batchId = trim((string)($candidate['batch_id'] ?? ''));
        if ($batchId === '') {
            $this->fail('Candidate is not linked to a submitted payment batch.', 422, 'CANDIDATE_UNSUBMITTED');
        }
        $batch = $this->loadBatchOrFail($batchId);
        $this->assertBatchAccess($actor, $batch);

        if ((string)$candidate['payment_status'] !== 'paid') {
            $this->fail('Cannot upload photo card for an unpaid candidate.', 422, 'CANDIDATE_NOT_PAID');
        }
        if (in_array((string)$candidate['application_status'], ['rejected', 'refunded', 'cancelled'], true)) {
            $this->fail('Cannot upload photo card for a cancelled, rejected, or refunded candidate.', 409, 'CANDIDATE_TERMINAL');
        }

        $cleanExamNo = $necoExamNumber !== null ? trim($necoExamNumber) : '';
        if ($cleanExamNo !== '' && (strlen($cleanExamNo) > 64 || !preg_match('/^[A-Za-z0-9\-_\/]+$/', $cleanExamNo))) {
            $this->fail('Invalid NECO examination number format.', 422, 'INVALID_EXAM_NUMBER');
        }

        $recordForStorage = $candidate;
        $recordForStorage['reference'] = (string)$candidate['application_reference'];

        $doc = ResultDocumentService::storeAdminUploadedResultDocument(
            $this->db,
            'neco_ncee',
            $recordForStorage,
            $uploadedFile,
            (string)$actor['id'],
            $cleanExamNo !== '' ? $cleanExamNo : null,
            true
        );

        $docId = (string)($doc['id'] ?? '');
        if ($docId === '') {
            $this->fail('Failed to persist uploaded photo card document.', 500, 'UPLOAD_PERSIST_FAILED');
        }

        $this->db->withTransaction(function (Database $tx) use ($candidate, $batchId, $docId, $cleanExamNo): void {
            // Guarantee locked & pending_verification state
            $tx->execute(
                'UPDATE identity_result_documents
                 SET verification_status = "pending_verification",
                     release_status = "locked",
                     released_at = NULL,
                     verified_by = NULL,
                     verified_at = NULL,
                     verification_notes = NULL,
                     updated_at = NOW()
                 WHERE id = :did',
                ['did' => $docId]
            );

            $set = [
                'result_document_ref = :did',
                'application_status = "photocard_uploaded"',
                'result_verification_status = "pending_verification"',
                'result_verified_by = NULL',
                'result_verified_at = NULL',
                'result_verification_notes = NULL',
                'completion_approved_by = NULL',
                'completion_approved_at = NULL',
                'updated_at = NOW()',
            ];
            $params = ['did' => $docId, 'cid' => (string)$candidate['id']];
            if ($cleanExamNo !== '') {
                $set[] = 'neco_exam_number = :eno';
                $params['eno'] = $cleanExamNo;
            }

            $tx->execute('UPDATE neco_candidates SET ' . implode(', ', $set) . ' WHERE id = :cid', $params);

            $tx->execute(
                'UPDATE neco_registration_batches
                 SET status = CASE WHEN status IN ("pending","under_review","assigned") THEN "processing" ELSE status END,
                     updated_at = NOW()
                 WHERE id = :bid',
                ['bid' => $batchId]
            );

            $this->syncBatchAggregateVerification($tx, $batchId);
        });

        $noteText = "Photo card v" . (int)($doc['version_number'] ?? 1) . " uploaded for {$candidate['application_reference']} ({$doc['original_name']}).";
        if ($cleanExamNo !== '') {
            $noteText .= " NECO Exam No: {$cleanExamNo}.";
        }
        if ($note !== null && trim($note) !== '') {
            $noteText .= ' ' . trim($note);
        }
        $this->insertInternalNote($batchId, (string)$batch['batch_reference'], $actor, 'document_review', $noteText);

        FootprintService::record([
            'category' => 'admin',
            'action' => 'NECO_PHOTOCARD_UPLOADED',
            'user' => $actor,
            'service_type' => (string)$candidate['service_key'],
            'reference' => (string)$candidate['application_reference'],
            'provider' => 'hambak_manual',
            'status' => 'pending_verification',
            'metadata' => [
                'batch_id' => $batchId,
                'candidate_id' => (string)$candidate['id'],
                'document_id' => $docId,
                'mime_type' => $doc['mime_type'] ?? null,
                'file_size' => (int)($doc['file_size'] ?? 0),
                'sha256_hash' => $doc['sha256_hash'] ?? null,
                'version_number' => (int)($doc['version_number'] ?? 1),
                'neco_exam_number' => $cleanExamNo !== '' ? $cleanExamNo : ($candidate['neco_exam_number'] ?? null),
            ],
        ]);

        return [
            'document' => [
                'id' => $docId,
                'original_name' => (string)($doc['original_name'] ?? ''),
                'mime_type' => (string)($doc['mime_type'] ?? ''),
                'file_size' => (int)($doc['file_size'] ?? 0),
                'sha256_hash' => (string)($doc['sha256_hash'] ?? ''),
                'version_number' => (int)($doc['version_number'] ?? 1),
                'verification_status' => 'pending_verification',
                'release_status' => 'locked',
            ],
            'detail' => $this->getBatchDetail($actor, $batchId),
        ];
    }

    /**
     * GET /api/admin/neco/candidates/:id/photocard
     * Returns file metadata + resolved private disk path for authorised staff preview (even while locked).
     */
    public function getCandidatePhotocardForStaff(array $actor, string $candidateIdOrRef): array
    {
        $candidate = $this->loadCandidateOrFail($candidateIdOrRef);
        $batchId = trim((string)($candidate['batch_id'] ?? ''));
        if ($batchId !== '') {
            $batch = $this->loadBatchOrFail($batchId);
            $this->assertBatchAccess($actor, $batch);
        }

        $docRef = trim((string)($candidate['result_document_ref'] ?? ''));
        if ($docRef === '') {
            $this->fail('No photo card has been uploaded for this candidate yet.', 404, 'DOCUMENT_NOT_FOUND');
        }

        $doc = $this->db->fetchOne(
            'SELECT * FROM identity_result_documents WHERE id = :id AND domain = "neco_ncee" LIMIT 1',
            ['id' => $docRef]
        );
        if (!$doc) {
            $this->fail('Uploaded photo card record not found.', 404, 'DOCUMENT_NOT_FOUND');
        }

        $resolved = ResultDocumentService::resolveStoredFilePath($doc);
        if ($resolved === null || !is_file($resolved['path'])) {
            $this->fail('Photo card file is missing from private storage.', 404, 'DOCUMENT_FILE_MISSING');
        }

        return [
            'doc' => $doc,
            'path' => $resolved['path'],
            'candidate' => $candidate,
        ];
    }

    /**
     * POST /api/admin/neco/candidates/:id/verify-photocard
     * Independent Maker-Checker verification with SHA-256 disk integrity check.
     */
    public function verifyCandidatePhotocard(
        array $actor,
        string $candidateIdOrRef,
        string $decision,
        string $notes = ''
    ): array {
        $cleanDecision = strtolower(trim($decision));
        if (!in_array($cleanDecision, ['verify', 'reject'], true)) {
            $this->fail("Decision must be 'verify' or 'reject'.", 422, 'INVALID_DECISION');
        }
        $cleanNotes = trim($notes);
        if ($cleanDecision === 'reject' && strlen($cleanNotes) < 5) {
            $this->fail('Please provide rejection notes (at least 5 characters) explaining what needs to be re-uploaded.', 422, 'REJECTION_NOTES_REQUIRED');
        }

        $candidate = $this->loadCandidateOrFail($candidateIdOrRef);
        $batchId = trim((string)($candidate['batch_id'] ?? ''));
        if ($batchId === '') {
            $this->fail('Candidate is not linked to a submitted payment batch.', 422, 'CANDIDATE_UNSUBMITTED');
        }
        $batch = $this->loadBatchOrFail($batchId);
        $this->assertBatchAccess($actor, $batch);

        if ((string)$candidate['payment_status'] !== 'paid') {
            $this->fail('Cannot verify photo card for an unpaid candidate.', 422, 'CANDIDATE_NOT_PAID');
        }
        if ((string)$candidate['application_status'] === 'completed') {
            $this->fail('Candidate has already been approved and completed.', 409, 'ALREADY_COMPLETED');
        }

        $docRef = trim((string)($candidate['result_document_ref'] ?? ''));
        if ($docRef === '') {
            $this->fail('No photo card uploaded for this candidate yet.', 422, 'NO_DOCUMENT_UPLOADED');
        }

        $doc = $this->db->fetchOne(
            'SELECT * FROM identity_result_documents WHERE id = :id AND domain = "neco_ncee" LIMIT 1',
            ['id' => $docRef]
        );
        if (!$doc || (string)($doc['retrieval_status'] ?? '') !== 'ready') {
            $this->fail('Photo card document record is missing or not ready.', 422, 'DOCUMENT_NOT_READY');
        }

        // Enforce independent Maker-Checker rule (non-superadmin cannot verify their own upload)
        $actorRole = strtolower(trim((string)($actor['role'] ?? '')));
        $uploadedBy = trim((string)($doc['uploaded_by'] ?? ''));
        if ($cleanDecision === 'verify' && $uploadedBy !== '' && $uploadedBy === (string)$actor['id'] && $actorRole !== 'superadmin') {
            $this->fail(
                'Independent reviewer required: you cannot verify a photo card that you uploaded yourself.',
                403,
                'MAKER_CHECKER_VIOLATION'
            );
        }

        if ($cleanDecision === 'verify') {
            $resolved = ResultDocumentService::resolveStoredFilePath($doc);
            if ($resolved === null || !is_file($resolved['path']) || (@filesize($resolved['path']) ?: 0) <= 0) {
                $this->fail('Photo card file is missing or empty on disk; re-upload required.', 422, 'DOCUMENT_INTEGRITY_FAILED');
            }
            $expectedSha = strtolower(trim((string)($doc['sha256_hash'] ?? '')));
            $actualSha = strtolower((string)@hash_file('sha256', $resolved['path']));
            if ($expectedSha === '' || $actualSha === '' || !hash_equals($expectedSha, $actualSha)) {
                $this->fail('Photo card SHA-256 integrity checksum mismatch; verification blocked.', 422, 'CHECKSUM_MISMATCH');
            }
        }

        $now = date('Y-m-d H:i:s');
        $this->db->withTransaction(function (Database $tx) use ($candidate, $batchId, $doc, $actor, $cleanDecision, $cleanNotes, $now): void {
            if ($cleanDecision === 'verify') {
                $tx->execute(
                    'UPDATE identity_result_documents
                     SET verification_status = "verified",
                         verified_by = :vby,
                         verified_at = :vat,
                         verification_notes = :vnotes,
                         release_status = "locked",
                         updated_at = NOW()
                     WHERE id = :did',
                    [
                        'vby' => (string)$actor['id'],
                        'vat' => $now,
                        'vnotes' => $cleanNotes !== '' ? substr($cleanNotes, 0, 1500) : null,
                        'did' => (string)$doc['id'],
                    ]
                );
                $tx->execute(
                    'UPDATE neco_candidates
                     SET result_verification_status = "verified",
                         application_status = "verified",
                         result_verified_by = :vby,
                         result_verified_at = :vat,
                         result_verification_notes = :vnotes,
                         updated_at = NOW()
                     WHERE id = :cid',
                    [
                        'vby' => (string)$actor['id'],
                        'vat' => $now,
                        'vnotes' => $cleanNotes !== '' ? substr($cleanNotes, 0, 1500) : null,
                        'cid' => (string)$candidate['id'],
                    ]
                );
            } else {
                $tx->execute(
                    'UPDATE identity_result_documents
                     SET verification_status = "rejected",
                         verified_by = :vby,
                         verified_at = :vat,
                         verification_notes = :vnotes,
                         release_status = "locked",
                         updated_at = NOW()
                     WHERE id = :did',
                    [
                        'vby' => (string)$actor['id'],
                        'vat' => $now,
                        'vnotes' => substr($cleanNotes, 0, 1500),
                        'did' => (string)$doc['id'],
                    ]
                );
                $tx->execute(
                    'UPDATE neco_candidates
                     SET result_verification_status = "rejected",
                         application_status = "processing",
                         result_verified_by = :vby,
                         result_verified_at = :vat,
                         result_verification_notes = :vnotes,
                         updated_at = NOW()
                     WHERE id = :cid',
                    [
                        'vby' => (string)$actor['id'],
                        'vat' => $now,
                        'vnotes' => substr($cleanNotes, 0, 1500),
                        'cid' => (string)$candidate['id'],
                    ]
                );
            }

            $this->syncBatchAggregateVerification($tx, $batchId);
        });

        $label = $cleanDecision === 'verify' ? 'VERIFIED' : 'REJECTED';
        $noteBody = "Photo card {$label} for {$candidate['application_reference']} ({$candidate['surname']} {$candidate['first_name']}).";
        if ($cleanNotes !== '') {
            $noteBody .= " Notes: {$cleanNotes}";
        }
        $this->insertInternalNote($batchId, (string)$batch['batch_reference'], $actor, 'verification', $noteBody);

        FootprintService::record([
            'category' => 'admin',
            'action' => $cleanDecision === 'verify' ? 'NECO_PHOTOCARD_VERIFIED' : 'NECO_PHOTOCARD_REJECTED',
            'user' => $actor,
            'service_type' => (string)$candidate['service_key'],
            'reference' => (string)$candidate['application_reference'],
            'provider' => 'hambak_manual',
            'status' => $cleanDecision === 'verify' ? 'verified' : 'rejected',
            'metadata' => [
                'batch_id' => $batchId,
                'candidate_id' => (string)$candidate['id'],
                'document_id' => (string)$doc['id'],
                'uploaded_by' => $uploadedBy,
                'notes' => $cleanNotes !== '' ? $cleanNotes : null,
            ],
        ]);

        return $this->getBatchDetail($actor, $batchId, true);
    }

    /**
     * POST /api/admin/neco/batches/:id/approve-completion
     * Senior role (`manager`, `admin`, `superadmin`) hard gate.
     * Supports single `candidate_id` milestone release OR full batch completion release.
     */
    public function approveCompletion(
        array $actor,
        string $batchIdOrRef,
        ?string $candidateId = null,
        string $notes = ''
    ): array {
        if (!self::isSeniorApprover($actor)) {
            $this->fail(
                'Restricted action. Only Manager, Admin, or Super Admin with approval permission can release photo cards and approve completion.',
                403,
                'SENIOR_APPROVAL_REQUIRED'
            );
        }

        $batch = $this->loadBatchOrFail($batchIdOrRef);
        $this->assertInternalManualRoute($batch);

        if (in_array((string)$batch['status'], ['rejected', 'refunded', 'cancelled'], true)) {
            $this->fail('Cannot approve completion for a rejected, refunded, or cancelled batch.', 409, 'BATCH_TERMINAL');
        }

        $batchId = (string)$batch['id'];
        $cleanCandId = $candidateId !== null ? trim($candidateId) : '';
        $cleanNotes = trim($notes);
        $now = date('Y-m-d H:i:s');

        $summary = $this->db->withTransaction(function (Database $tx) use ($batchId, $cleanCandId, $actor, $now): array {
            $lockedBatch = $tx->fetchOne('SELECT * FROM neco_registration_batches WHERE id = :bid FOR UPDATE', ['bid' => $batchId]);
            if (!$lockedBatch) {
                $this->fail('NECO registration batch not found.', 404, 'BATCH_NOT_FOUND');
            }

            $allActive = $tx->fetchAll(
                'SELECT * FROM neco_candidates
                 WHERE batch_id = :bid
                   AND payment_status = "paid"
                   AND application_status NOT IN ("cancelled", "refunded", "rejected")
                 ORDER BY `row_number` ASC FOR UPDATE',
                ['bid' => $batchId]
            );

            if (empty($allActive)) {
                $this->fail('No active paid candidates exist in this batch to complete.', 422, 'NO_ACTIVE_CANDIDATES');
            }

            $targets = [];
            if ($cleanCandId !== '') {
                foreach ($allActive as $c) {
                    if ((string)$c['id'] === $cleanCandId || (string)$c['application_reference'] === $cleanCandId) {
                        $targets[] = $c;
                        break;
                    }
                }
                if (empty($targets)) {
                    $this->fail('Specified candidate not found among active paid candidates in this batch.', 404, 'CANDIDATE_NOT_FOUND');
                }
            } else {
                $targets = $allActive;
            }

            $targetDocRefs = [];
            foreach ($targets as $c) {
                $docRef = trim((string)($c['result_document_ref'] ?? ''));
                if ($docRef !== '') {
                    $targetDocRefs[$docRef] = true;
                }
            }
            $resultDocsById = [];
            foreach (array_chunk(array_keys($targetDocRefs), 200) as $docChunk) {
                $inPh = implode(', ', array_fill(0, count($docChunk), '?'));
                $docRows = $tx->fetchAll(
                    "SELECT * FROM identity_result_documents WHERE domain = 'neco_ncee' AND id IN ({$inPh}) FOR UPDATE",
                    $docChunk
                );
                foreach ($docRows as $dr) {
                    $resultDocsById[(string)$dr['id']] = $dr;
                }
            }

            $blocking = [];
            $docsToRelease = [];
            foreach ($targets as $c) {
                $ref = (string)$c['application_reference'];
                $docRef = trim((string)($c['result_document_ref'] ?? ''));
                if ($docRef === '') {
                    $blocking[] = "{$ref} (no photo card uploaded)";
                    continue;
                }
                $doc = $resultDocsById[$docRef] ?? null;
                if (!$doc || (string)($doc['retrieval_status'] ?? '') !== 'ready') {
                    $blocking[] = "{$ref} (document not ready)";
                    continue;
                }
                if ((string)($doc['verification_status'] ?? '') !== 'verified') {
                    $blocking[] = "{$ref} (verification status: {$doc['verification_status']})";
                    continue;
                }
                $resolved = ResultDocumentService::resolveStoredFilePath($doc);
                if ($resolved === null || !is_file($resolved['path']) || (@filesize($resolved['path']) ?: 0) <= 0) {
                    $blocking[] = "{$ref} (file missing on disk)";
                    continue;
                }
                $expectedSha = strtolower(trim((string)($doc['sha256_hash'] ?? '')));
                $actualSha = strtolower((string)@hash_file('sha256', $resolved['path']));
                if ($expectedSha === '' || !hash_equals($expectedSha, $actualSha)) {
                    $blocking[] = "{$ref} (SHA-256 mismatch)";
                    continue;
                }
                $docsToRelease[] = [
                    'candidate_id' => (string)$c['id'],
                    'doc_id' => (string)$doc['id'],
                    'version_number' => max(1, (int)($doc['version_number'] ?? 1)),
                    'application_reference' => $ref,
                    'full_name' => trim((string)$c['surname'] . ' ' . (string)$c['first_name'] . ' ' . (string)($c['middle_name'] ?? '')),
                    'neco_exam_number' => !empty($c['neco_exam_number']) ? (string)$c['neco_exam_number'] : null,
                ];
            }

            if (!empty($blocking)) {
                $this->fail(
                    'Completion approval blocked until all targeted candidates have verified photo cards: ' . implode(', ', array_slice($blocking, 0, 5)),
                    422,
                    'RESULT_VERIFICATION_REQUIRED',
                    ['blocking_candidates' => $blocking]
                );
            }

            $releaseDocIds = array_values(array_unique(array_column($docsToRelease, 'doc_id')));
            foreach (array_chunk($releaseDocIds, 200) as $docIdChunk) {
                $inPh = implode(', ', array_fill(0, count($docIdChunk), '?'));
                $tx->execute(
                    "UPDATE identity_result_documents
                     SET release_status = 'released',
                         released_at = COALESCE(released_at, ?),
                         updated_at = NOW()
                     WHERE id IN ({$inPh})",
                    array_merge([$now], $docIdChunk)
                );
            }

            $releaseCandidateIds = array_values(array_unique(array_column($docsToRelease, 'candidate_id')));
            foreach (array_chunk($releaseCandidateIds, 200) as $candIdChunk) {
                $inPh = implode(', ', array_fill(0, count($candIdChunk), '?'));
                $tx->execute(
                    "UPDATE neco_candidates
                     SET application_status = 'completed',
                         completion_approved_by = ?,
                         completion_approved_at = COALESCE(completion_approved_at, ?),
                         updated_at = NOW()
                     WHERE id IN ({$inPh})",
                    array_merge([(string)$actor['id'], $now], $candIdChunk)
                );
            }

            $compRow = $tx->fetchOne(
                'SELECT COUNT(*) AS cnt FROM neco_candidates
                 WHERE batch_id = :bid AND payment_status = "paid" AND application_status = "completed"',
                ['bid' => $batchId]
            );
            $completedCount = (int)($compRow['cnt'] ?? 0);
            $batchCompleted = $completedCount >= count($allActive);

            if ($batchCompleted) {
                $tx->execute(
                    'UPDATE neco_registration_batches
                     SET status = "completed",
                         completed_candidate_count = :comp,
                         result_verification_status = "verified",
                         awaiting_admin_review = 0,
                         completion_approved_by = :aby,
                         completion_approved_at = :aat,
                         completed_at = COALESCE(completed_at, :cat),
                         updated_at = NOW()
                     WHERE id = :bid',
                    [
                        'comp' => $completedCount,
                        'aby' => (string)$actor['id'],
                        'aat' => $now,
                        'cat' => $now,
                        'bid' => $batchId,
                    ]
                );
            } else {
                $tx->execute(
                    'UPDATE neco_registration_batches
                     SET completed_candidate_count = :comp,
                         updated_at = NOW()
                     WHERE id = :bid',
                    ['comp' => $completedCount, 'bid' => $batchId]
                );
                $this->syncBatchAggregateVerification($tx, $batchId);
            }

            return [
                'released_count' => count($docsToRelease),
                'completed_candidate_count' => $completedCount,
                'total_active_candidates' => count($allActive),
                'batch_completed' => $batchCompleted,
                'released_candidates' => $docsToRelease,
            ];
        });

        $noteBody = $summary['batch_completed']
            ? "Batch completion APPROVED & released ({$summary['released_count']} photo card(s))."
            : "Milestone approval: released {$summary['released_count']} candidate photo card(s) ({$summary['completed_candidate_count']}/{$summary['total_active_candidates']} completed).";
        if ($cleanNotes !== '') {
            $noteBody .= " Notes: {$cleanNotes}";
        }
        $this->insertInternalNote($batchId, (string)$batch['batch_reference'], $actor, 'supervision', $noteBody);

        FootprintService::record([
            'category' => 'admin',
            'action' => $summary['batch_completed'] ? 'NECO_BATCH_COMPLETION_APPROVED' : 'NECO_CANDIDATE_MILESTONE_APPROVED',
            'user' => $actor,
            'service_type' => (string)$batch['service_key'],
            'reference' => (string)$batch['batch_reference'],
            'provider' => 'hambak_manual',
            'status' => $summary['batch_completed'] ? 'completed' : 'processing',
            'metadata' => array_merge($summary, [
                'batch_id' => $batchId,
                'candidate_id' => $cleanCandId !== '' ? $cleanCandId : null,
                'notes' => $cleanNotes !== '' ? $cleanNotes : null,
            ]),
        ]);

        $isBulkBatch = (string)($batch['registration_type'] ?? '') === 'school_bulk';
        $releasedList = is_array($summary['released_candidates'] ?? null) ? $summary['released_candidates'] : [];
        $sendPerCandidateEmail = !$isBulkBatch || empty($summary['batch_completed']);
        foreach ($releasedList as $rc) {
            NecoNotificationService::notifyPhotocardAvailable(
                $this->db,
                (string)$batch['user_id'],
                (string)$rc['candidate_id'],
                (string)$rc['application_reference'],
                (string)$rc['full_name'],
                (string)$rc['doc_id'],
                (int)($rc['version_number'] ?? 1),
                $rc['neco_exam_number'] ?? null,
                $isBulkBatch ? (string)$batch['batch_reference'] : null,
                $sendPerCandidateEmail
            );
        }

        // Only send batch/registration completed notification when ALL active paid candidates are completed & released
        if (!empty($summary['batch_completed'])) {
            $firstCandName = !$isBulkBatch && !empty($releasedList[0]['full_name'])
                ? (string)$releasedList[0]['full_name']
                : null;
            $completionRef = !$isBulkBatch && !empty($releasedList[0]['application_reference'])
                ? (string)$releasedList[0]['application_reference']
                : (string)$batch['batch_reference'];
            NecoNotificationService::notifyRegistrationCompleted(
                $this->db,
                (string)$batch['user_id'],
                $batchId,
                $completionRef,
                $isBulkBatch,
                (int)$summary['completed_candidate_count'],
                $firstCandName
            );
        }

        unset($summary['released_candidates']);

        return [
            'approval' => $summary,
            'detail' => $this->getBatchDetail($actor, $batchId),
        ];
    }

    /**
     * POST /api/admin/neco/batches/:id/reject
     * Rejects batch with mandatory reason, triggers atomic wallet refund via WalletService::attemptConfirmedRefund(),
     * and releases committed exam centre capacity slots.
     */
    public function rejectAndRefundBatch(array $actor, string $batchIdOrRef, string $reason): array
    {
        $cleanReason = trim($reason);
        if (strlen($cleanReason) < 5) {
            $this->fail('A rejection reason (at least 5 characters) is required.', 422, 'REASON_REQUIRED');
        }

        $batch = $this->loadBatchOrFail($batchIdOrRef);
        $this->assertBatchAccess($actor, $batch);

        $batchId = (string)$batch['id'];
        $actorId = (string)$actor['id'];

        $refundSummary = $this->db->withTransaction(function (Database $tx) use ($batchId, $actorId, $cleanReason): array {
            $lockedBatch = $tx->fetchOne('SELECT * FROM neco_registration_batches WHERE id = :bid FOR UPDATE', ['bid' => $batchId]);
            if (!$lockedBatch) {
                $this->fail('NECO registration batch not found.', 404, 'BATCH_NOT_FOUND');
            }

            $curStatus = strtolower((string)$lockedBatch['status']);
            if (in_array($curStatus, self::TERMINAL_BATCH_STATUSES, true)) {
                $this->fail("Batch is already in terminal status '{$curStatus}' and cannot be rejected/refunded again.", 409, 'ALREADY_TERMINAL');
            }

            $candidates = $tx->fetchAll(
                'SELECT * FROM neco_candidates WHERE batch_id = :bid ORDER BY id ASC FOR UPDATE',
                ['bid' => $batchId]
            );

            $centreReleases = [];
            $paidCandidates = [];
            foreach ($candidates as $c) {
                if ((string)$c['application_status'] === 'completed') {
                    $this->fail(
                        "Cannot reject entire batch: candidate {$c['application_reference']} is already completed and released.",
                        409,
                        'CANNOT_REJECT_COMPLETED_CANDIDATES'
                    );
                }
                if ((string)$c['payment_status'] === 'paid') {
                    $paidCandidates[] = $c;
                    if (!empty($c['exam_centre_id'])) {
                        $ecId = (string)$c['exam_centre_id'];
                        $centreReleases[$ecId] = ($centreReleases[$ecId] ?? 0) + 1;
                    }
                }
            }

            $paymentRef = trim((string)($lockedBatch['payment_reference'] ?? ''));
            $payment = $paymentRef !== ''
                ? $tx->fetchOne('SELECT * FROM neco_batch_payments WHERE payment_reference = :pref LIMIT 1 FOR UPDATE', ['pref' => $paymentRef])
                : null;

            $now = date('Y-m-d H:i:s');
            $refundedAmount = 0.0;
            $confirmedRefundRef = null;
            $alreadyRefunded = false;

            if ($payment && !empty($paidCandidates)) {
                if ((string)$payment['status'] === 'refunded') {
                    $this->fail('Batch payment has already been refunded.', 409, 'ALREADY_REFUNDED');
                }
                $remaining = round((float)$payment['total_amount'] - (float)($payment['refunded_amount'] ?? 0), 2);
                if ($remaining <= 0.0) {
                    $this->fail('No refundable balance remains on this batch payment.', 409, 'ALREADY_REFUNDED');
                }

                $userId = (string)$lockedBatch['user_id'];
                $refundRef = 'REFUND_' . $paymentRef;
                $refundResult = $this->walletService->attemptConfirmedRefund(
                    $userId,
                    $remaining,
                    'neco_ncee_refund',
                    $refundRef,
                    "NECO NCEE Admin Rejection Refund — {$lockedBatch['batch_reference']} ({$paymentRef})",
                    [
                        'domain' => 'neco_ncee',
                        'registration_type' => (string)$lockedBatch['registration_type'],
                        'original_reference' => $paymentRef,
                        'original_transaction_id' => (string)($payment['transaction_id'] ?? ''),
                        'batch_id' => $batchId,
                        'batch_reference' => (string)$lockedBatch['batch_reference'],
                        'candidate_count' => count($paidCandidates),
                        'rejected_by' => $actorId,
                        'reason' => $cleanReason,
                    ],
                    [
                        'original_reference' => $paymentRef,
                        'original_transaction_id' => (string)($payment['transaction_id'] ?? ''),
                        'idempotency_key' => 'neco_ref_' . substr(hash('sha256', $refundRef . '|' . $userId), 0, 48),
                    ]
                );

                if (!empty($refundResult['blocked']) || empty($refundResult['confirmed'])) {
                    $this->fail(
                        (string)($refundResult['reason'] ?? 'Unable to confirm wallet refund at this time.'),
                        409,
                        'REFUND_BLOCKED'
                    );
                }

                $confirmedRefundRef = (string)($refundResult['refund_reference'] ?? $refundRef);
                $refundedAmount = $remaining;
                $alreadyRefunded = !empty($refundResult['already_refunded']);

                if (!$alreadyRefunded) {
                    ksort($centreReleases, SORT_STRING);
                    foreach ($centreReleases as $ecId => $qty) {
                        $tx->fetchOne('SELECT id FROM neco_exam_centres WHERE id = :id FOR UPDATE', ['id' => $ecId]);
                        $tx->execute(
                            'UPDATE neco_exam_centres
                             SET hambak_committed_count = GREATEST(0, CAST(hambak_committed_count AS SIGNED) - :qty),
                                 portal_status = CASE
                                     WHEN portal_status = "full_locked" AND (max_capacity IS NULL OR GREATEST(0, CAST(hambak_committed_count AS SIGNED) - :qty2) < max_capacity)
                                     THEN "open"
                                     ELSE portal_status
                                 END,
                                 updated_at = NOW()
                             WHERE id = :id',
                            ['qty' => $qty, 'qty2' => $qty, 'id' => $ecId]
                        );
                    }
                }

                $seq = 1;
                foreach ($paidCandidates as $c) {
                    $itemRef = count($paidCandidates) === 1 ? $confirmedRefundRef : ($confirmedRefundRef . '-' . $seq);
                    $tx->execute(
                        'UPDATE neco_candidates
                         SET payment_status = "refunded",
                             application_status = "refunded",
                             refund_reference = :rref,
                             refunded_at = :rat,
                             cancelled_at = :cat,
                             cancelled_by = :cby,
                             cancellation_reason = :reason,
                             updated_at = NOW()
                         WHERE id = :cid',
                        [
                            'rref' => $itemRef,
                            'rat' => $now,
                            'cat' => $now,
                            'cby' => $actorId,
                            'reason' => substr($cleanReason, 0, 2000),
                            'cid' => (string)$c['id'],
                        ]
                    );
                    $tx->execute(
                        'UPDATE neco_batch_payment_items
                         SET refund_status = "refunded", refund_reference = :rref, refunded_at = :rat
                         WHERE payment_id = :pid AND candidate_id = :cid',
                        ['rref' => $itemRef, 'rat' => $now, 'pid' => (string)$payment['id'], 'cid' => (string)$c['id']]
                    );
                    $seq++;
                }

                $tx->execute(
                    'UPDATE neco_batch_payments
                     SET status = "refunded",
                         refunded_amount = total_amount,
                         refunded_at = :rat,
                         updated_at = NOW()
                     WHERE id = :pid',
                    ['rat' => $now, 'pid' => (string)$payment['id']]
                );
            } else {
                foreach ($candidates as $c) {
                    $tx->execute(
                        'UPDATE neco_candidates
                         SET application_status = "rejected",
                             cancelled_at = :cat,
                             cancelled_by = :cby,
                             cancellation_reason = :reason,
                             updated_at = NOW()
                         WHERE id = :cid',
                        ['cat' => $now, 'cby' => $actorId, 'reason' => substr($cleanReason, 0, 2000), 'cid' => (string)$c['id']]
                    );
                }
            }

            $tx->execute(
                'UPDATE neco_registration_batches
                 SET status = "rejected",
                     total_refunded = total_refunded + :ramt,
                     failed_or_cancelled_count = :fcnt,
                     awaiting_admin_review = 0,
                     cancelled_at = :cat,
                     cancelled_by = :cby,
                     cancellation_reason = :reason,
                     updated_at = NOW()
                 WHERE id = :bid',
                [
                    'ramt' => $alreadyRefunded ? 0.0 : $refundedAmount,
                    'fcnt' => count($candidates),
                    'cat' => $now,
                    'cby' => $actorId,
                    'reason' => substr($cleanReason, 0, 2000),
                    'bid' => $batchId,
                ]
            );

            return [
                'batch_id' => $batchId,
                'batch_reference' => (string)$lockedBatch['batch_reference'],
                'payment_reference' => $paymentRef !== '' ? $paymentRef : null,
                'refund_reference' => $confirmedRefundRef,
                'refund_amount' => $refundedAmount,
                'candidates_refunded' => count($paidCandidates),
                'slots_released' => array_sum($centreReleases),
                'reason' => $cleanReason,
            ];
        });

        $this->insertInternalNote(
            $batchId,
            (string)$batch['batch_reference'],
            $actor,
            'supervision',
            "Batch REJECTED & refunded (₦" . number_format($refundSummary['refund_amount'], 2) . "). Reason: {$cleanReason}"
        );

        FootprintService::record([
            'category' => 'financial',
            'action' => 'NECO_BATCH_REJECTED_REFUNDED',
            'user' => $actor,
            'service_type' => (string)$batch['service_key'],
            'reference' => (string)($refundSummary['refund_reference'] ?? $batch['batch_reference']),
            'provider' => 'hambak_manual',
            'status' => 'rejected',
            'amount' => (float)$refundSummary['refund_amount'],
            'metadata' => $refundSummary,
        ]);

        return [
            'rejection' => $refundSummary,
            'detail' => $this->getBatchDetail($actor, $batchId),
        ];
    }
}
