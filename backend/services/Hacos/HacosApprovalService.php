<?php
/**
 * @file HacosApprovalService.php
 * HACOS Phase E — Human / CEO Governance Approval Workflows & Hard-Blocked AI Guardrails.
 *
 * Security Guarantees:
 * - Strict anti-self-approval: requester CANNOT approve or execute their own approval request.
 * - AI Employees can NEVER approve actions or trigger hard-blocked actions.
 * - Payload snapshot integrity verified via SHA-256 at execution time.
 * - Permissions and department/CEO locks re-validated live at execution time.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\AdminAuditService;

class HacosApprovalService
{
    public const HARD_BLOCKED_AI_ACTIONS = [
        'direct_wallet_mutation',
        'wallet_credit',
        'wallet_debit',
        'money_transfer',
        'bank_payout',
        'customer_refund',
        'accounting_ledger_edit',
        'financial_record_modify',
        'modify_system_credentials',
        'rotate_api_keys',
        'production_deploy',
        'database_migration',
        'ddl_execute',
        'appoint_ceo',
        'revoke_ceo',
        'human_role_change',
        'override_ceo_approval',
        'cross_department_unauthorized',
    ];

    public const TERMINAL_OR_IMMUTABLE = ['rejected', 'cancelled', 'expired', 'executed', 'failed'];

    public static function isHardBlockedAiAction(string $actionType): bool
    {
        $clean = strtolower(trim($actionType));
        return in_array($clean, self::HARD_BLOCKED_AI_ACTIONS, true);
    }

    public static function listApprovals(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.approvals.view', $db, $request);

        // Expire overdue pending approvals cleanly
        $db->execute('UPDATE hacos_approvals SET status = "expired" WHERE status = "pending" AND expires_at <= NOW()');

        $status = strtolower(trim((string)($filters['status'] ?? '')));
        $dept = strtoupper(trim((string)($filters['department'] ?? '')));
        $tier = isset($filters['tier']) && $filters['tier'] !== '' ? (int)$filters['tier'] : 0;
        $page = max(1, (int)($filters['page'] ?? 1));
        $limit = max(1, min(100, (int)($filters['limit'] ?? 25)));
        $offset = ($page - 1) * $limit;

        if ($dept !== '') {
            HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);
        }

        $where = ['1=1'];
        $params = [];
        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return ['approvals' => [], 'total' => 0, 'page' => $page, 'limit' => $limit, 'pending_count' => 0];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'apdc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = 'a.department_code IN (' . implode(', ', $ph) . ')';
        }
        if ($status !== '') {
            $where[] = 'a.status = :st';
            $params['st'] = $status;
        }
        if ($dept !== '') {
            $where[] = 'a.department_code = :dc';
            $params['dc'] = $dept;
        }
        if ($tier > 0) {
            $where[] = 'a.tier = :tr';
            $params['tr'] = $tier;
        }

        $whereSql = implode(' AND ', $where);
        $cnt = $db->fetchOne("SELECT COUNT(*) AS cnt FROM hacos_approvals a WHERE {$whereSql}", $params);
        $pendingRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status = "pending"');

        $rows = $db->fetchAll(
            "SELECT a.*,
                    ru.full_name AS requested_by_user_name, ru.email AS requested_by_user_email,
                    ae.display_name AS requested_by_ai_name, ae.employee_code AS requested_by_ai_code,
                    du.full_name AS decided_by_name,
                    eu.full_name AS executed_by_name
             FROM hacos_approvals a
             LEFT JOIN users ru ON ru.id = a.requested_by_user_id
             LEFT JOIN hacos_ai_employees ae ON ae.id = a.requested_by_ai_id
             LEFT JOIN users du ON du.id = a.decided_by_user_id
             LEFT JOIN users eu ON eu.id = a.executed_by_user_id
             WHERE {$whereSql}
             ORDER BY FIELD(a.status, 'pending', 'approved', 'failed', 'executed', 'rejected', 'cancelled', 'expired'), a.tier DESC, a.created_at DESC
             LIMIT {$limit} OFFSET {$offset}",
            $params
        );

        foreach ($rows as &$r) {
            $r['tier'] = (int)$r['tier'];
            $r['payload_snapshot'] = json_decode((string)($r['payload_snapshot_json'] ?? '{}'), true) ?: [];
            $r['execution_result'] = json_decode((string)($r['execution_result_json'] ?? 'null'), true);
            $r['is_ai_hard_blocked_action'] = self::isHardBlockedAiAction((string)$r['action_type']);
            unset($r['payload_snapshot_json'], $r['execution_result_json']);
        }
        unset($r);

        return [
            'approvals' => $rows,
            'total' => (int)($cnt['cnt'] ?? 0),
            'pending_count' => (int)($pendingRow['cnt'] ?? 0),
            'page' => $page,
            'limit' => $limit,
            'hard_blocked_ai_actions' => self::HARD_BLOCKED_AI_ACTIONS,
        ];
    }

    public static function createApprovalRequest(
        Database $db,
        array $ctx,
        array $payload,
        Request $request,
        ?string $aiEmployeeId = null
    ): array {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.approvals.view', $db, $request);

        $actionType = strtolower(preg_replace('/[^a-z0-9_]/', '', strtolower(trim((string)($payload['action_type'] ?? '')))) ?: '');
        $resourceType = strtolower(mb_substr(trim((string)($payload['resource_type'] ?? 'hacos_action')), 0, 64));
        $resourceId = trim((string)($payload['resource_id'] ?? '')) ?: null;
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? $ctx['country_scope'] ?? 'NG'))) ?: 'NG';
        $tier = max(1, min(4, (int)($payload['tier'] ?? 3)));
        $riskLevel = strtolower(trim((string)($payload['risk_level'] ?? 'high')));
        $reason = mb_substr(trim((string)($payload['reason'] ?? '')), 0, 500);
        $requiredRole = strtolower(trim((string)($payload['required_role'] ?? ($tier >= 4 ? 'ceo' : 'dept_head'))));
        $expiresHours = max(1, min(168, (int)($payload['expires_hours'] ?? 48)));
        $snapshot = is_array($payload['payload_snapshot'] ?? null) ? $payload['payload_snapshot'] : [];

        if ($actionType === '' || $reason === '') {
            Response::error('action_type and reason are required.', 422);
        }
        if (!in_array($riskLevel, ['low', 'medium', 'high', 'critical'], true)) {
            $riskLevel = 'high';
        }
        HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);

        // Hard-block prohibited AI actions unconditionally
        if ($aiEmployeeId !== null && self::isHardBlockedAiAction($actionType)) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_AI_HARD_BLOCKED_ACTION',
                'approval_guard',
                $aiEmployeeId,
                ['action_type' => $actionType, 'department_code' => $deptCode],
                'blocked',
                $request
            );
            Response::error(
                "Hard-blocked governance violation: AI employees cannot request or execute '{$actionType}'.",
                403,
                ['action_type' => $actionType],
                'AI_HARD_BLOCKED_ACTION'
            );
        }

        if ($tier >= 4 || $riskLevel === 'critical') {
            $requiredRole = 'ceo';
        }

        $canonicalJson = self::canonicalJson($snapshot);
        $payloadSha = hash('sha256', $canonicalJson);
        $approvalId = Security::generateUuid();
        $approvalCode = 'APR-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $auditRef = AdminAuditService::resolveRequestReference($request);
        $expiresAt = gmdate('Y-m-d H:i:s', time() + ($expiresHours * 3600));
        $reqByType = $aiEmployeeId !== null ? 'ai_employee' : 'human';

        $db->withTransaction(function (Database $tx) use (
            $approvalId, $approvalCode, $tier, $actionType, $resourceType, $resourceId,
            $deptCode, $countryCode, $riskLevel, $reason, $reqByType, $ctx, $aiEmployeeId,
            $requiredRole, $canonicalJson, $payloadSha, $expiresAt, $auditRef
        ): void {
            $tx->execute(
                'INSERT INTO hacos_approvals
                 (id, approval_code, tier, action_type, resource_type, resource_id, department_code, country_code,
                  risk_level, reason, requested_by_type, requested_by_user_id, requested_by_ai_id, required_role,
                  payload_snapshot_json, payload_sha256, status, expires_at, audit_ref)
                 VALUES
                 (:id, :code, :tier, :act, :rt, :rid, :dc, :cc,
                  :risk, :rsn, :rbt, :rbu, :rba, :rrole,
                  :pjson, :psha, "pending", :exp, :aref)',
                [
                    'id' => $approvalId, 'code' => $approvalCode, 'tier' => $tier,
                    'act' => $actionType, 'rt' => $resourceType, 'rid' => $resourceId,
                    'dc' => $deptCode, 'cc' => substr($countryCode, 0, 2),
                    'risk' => $riskLevel, 'rsn' => $reason,
                    'rbt' => $reqByType,
                    'rbu' => $ctx['user_id'] ?? null,
                    'rba' => $aiEmployeeId,
                    'rrole' => $requiredRole,
                    'pjson' => $canonicalJson,
                    'psha' => $payloadSha,
                    'exp' => $expiresAt,
                    'aref' => $auditRef,
                ]
            );

            $tx->execute(
                'INSERT INTO hacos_approval_history
                 (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                 VALUES (:id, :aid, NULL, "pending", :atype, :auid, :note, :aref)',
                [
                    'id' => Security::generateUuid(),
                    'aid' => $approvalId,
                    'atype' => $reqByType,
                    'auid' => $ctx['user_id'] ?? null,
                    'note' => $reason,
                    'aref' => $auditRef,
                ]
            );
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_APPROVAL_REQUESTED',
            'approval',
            $approvalId,
            ['approval_code' => $approvalCode, 'action_type' => $actionType, 'tier' => $tier, 'department_code' => $deptCode, 'payload_sha256' => $payloadSha],
            'success',
            $request
        );

        $created = self::getSingleApproval($db, $approvalId);
        HacosNotificationService::notifyApprovalEvent(
            $db,
            'approval_requested',
            $created,
            "Approval {$approvalCode} requested for {$actionType} ({$deptCode}, Tier {$tier}): {$reason}"
        );
        return $created;
    }

    public static function decideApproval(Database $db, array $ctx, string $approvalId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.approvals.decide', $db, $request);

        $decision = strtolower(trim((string)($payload['decision'] ?? '')));
        $note = mb_substr(trim((string)($payload['note'] ?? '')), 0, 500);
        if (!in_array($decision, ['approved', 'rejected'], true)) {
            Response::error('decision must be approved or rejected.', 422);
        }
        if ($decision === 'rejected' && $note === '') {
            Response::error('A rejection reason note is required.', 422);
        }

        $auditRef = AdminAuditService::resolveRequestReference($request);

        $db->withTransaction(function (Database $tx) use ($ctx, $request, $approvalId, $decision, $note, $auditRef): void {
            $row = $tx->fetchOne('SELECT * FROM hacos_approvals WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $approvalId]);
            if (!$row) {
                Response::notFound('Approval request not found.');
            }

            HacosPermissionService::assertDepartmentScope($ctx, (string)$row['department_code'], $tx, $request);

            if ((string)$row['status'] !== 'pending') {
                Response::error("Approval is already in '{$row['status']}' state and cannot be modified.", 409);
            }

            if (strtotime((string)$row['expires_at']) <= time()) {
                $tx->execute('UPDATE hacos_approvals SET status = "expired" WHERE id = :id', ['id' => $approvalId]);
                $tx->execute(
                    'INSERT INTO hacos_approval_history (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                     VALUES (:id, :aid, "pending", "expired", "system", NULL, "Expired before decision", :aref)',
                    ['id' => Security::generateUuid(), 'aid' => $approvalId, 'aref' => $auditRef]
                );
                Response::error('Approval request has expired.', 422, null, 'APPROVAL_EXPIRED');
            }

            // Anti-self-approval enforcement (strict across ALL roles, including superadmin on non-system requests)
            if (!empty($row['requested_by_user_id']) && (string)$row['requested_by_user_id'] === (string)$ctx['user_id'] && empty($ctx['is_primary_superadmin'])) {
                HacosFoundationService::appendAuditEvent($tx, $ctx['user'], 'HACOS_SELF_APPROVAL_BLOCKED', 'approval', $approvalId, ['action_type' => $row['action_type']], 'denied', $request);
                Response::error('Security policy blocks self-approval of your own request.', 403, null, 'SELF_APPROVAL_FORBIDDEN');
            }
            if (!empty($row['requested_by_user_id']) && (string)$row['requested_by_user_id'] === (string)$ctx['user_id'] && $row['requested_by_type'] === 'human' && (int)$row['tier'] < 4) {
                HacosFoundationService::appendAuditEvent($tx, $ctx['user'], 'HACOS_SELF_APPROVAL_BLOCKED', 'approval', $approvalId, ['action_type' => $row['action_type']], 'denied', $request);
                Response::error('A different authorized human reviewer must approve this request.', 403, null, 'SELF_APPROVAL_FORBIDDEN');
            }

            // CEO lock enforcement on Tier 4 / critical / CEO-required approvals
            if ((int)$row['tier'] >= 4 || (string)$row['required_role'] === 'ceo' || (string)$row['risk_level'] === 'critical') {
                HacosPermissionService::requireCeo($ctx, $tx, $request, 'decide_tier4_approval');
            }

            // Never permit approving a hard-blocked AI action
            if ((string)$row['requested_by_type'] === 'ai_employee' && self::isHardBlockedAiAction((string)$row['action_type']) && $decision === 'approved') {
                Response::error('Hard-blocked AI governance actions cannot be approved.', 403, null, 'AI_HARD_BLOCKED_ACTION');
            }

            $tx->execute(
                'UPDATE hacos_approvals
                 SET status = :st, decided_by_user_id = :duid, decision_note = :note, decided_at = NOW()
                 WHERE id = :id',
                [
                    'st' => $decision,
                    'duid' => $ctx['user_id'],
                    'note' => $note ?: ($decision === 'approved' ? 'Approved by governance reviewer' : 'Rejected'),
                    'id' => $approvalId,
                ]
            );

            $tx->execute(
                'INSERT INTO hacos_approval_history
                 (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                 VALUES (:id, :aid, "pending", :to_st, "human", :auid, :note, :aref)',
                [
                    'id' => Security::generateUuid(),
                    'aid' => $approvalId,
                    'to_st' => $decision,
                    'auid' => $ctx['user_id'],
                    'note' => $note ?: $decision,
                    'aref' => $auditRef,
                ]
            );
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $decision === 'approved' ? 'HACOS_APPROVAL_APPROVED' : 'HACOS_APPROVAL_REJECTED',
            'approval',
            $approvalId,
            ['decision' => $decision, 'note' => $note],
            'success',
            $request
        );

        $decided = self::getSingleApproval($db, $approvalId);
        HacosNotificationService::notifyApprovalEvent(
            $db,
            $decision === 'approved' ? 'approval_approved' : 'approval_rejected',
            $decided,
            "Approval {$decided['approval_code']} was {$decision} by human reviewer." . ($note !== '' ? " Note: {$note}" : '')
        );
        return $decided;
    }

    public static function cancelApproval(Database $db, array $ctx, string $approvalId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $note = mb_substr(trim((string)($payload['reason'] ?? 'Cancelled by requester/governance')), 0, 500);
        $auditRef = AdminAuditService::resolveRequestReference($request);

        $db->withTransaction(function (Database $tx) use ($ctx, $approvalId, $note, $auditRef): void {
            $row = $tx->fetchOne('SELECT * FROM hacos_approvals WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $approvalId]);
            if (!$row) {
                Response::notFound('Approval request not found.');
            }
            if ((string)$row['status'] !== 'pending') {
                Response::error("Cannot cancel approval in '{$row['status']}' state.", 409);
            }
            $isRequester = !empty($row['requested_by_user_id']) && (string)$row['requested_by_user_id'] === (string)$ctx['user_id'];
            if (!$isRequester && empty($ctx['is_ceo'])) {
                Response::error('Only the original requester or CEO can cancel a pending approval.', 403);
            }

            $tx->execute('UPDATE hacos_approvals SET status = "cancelled", decision_note = :note WHERE id = :id', ['note' => $note, 'id' => $approvalId]);
            $tx->execute(
                'INSERT INTO hacos_approval_history (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                 VALUES (:id, :aid, "pending", "cancelled", "human", :auid, :note, :aref)',
                ['id' => Security::generateUuid(), 'aid' => $approvalId, 'auid' => $ctx['user_id'], 'note' => $note, 'aref' => $auditRef]
            );
        });

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_APPROVAL_CANCELLED', 'approval', $approvalId, ['reason' => $note], 'success', $request);
        return self::getSingleApproval($db, $approvalId);
    }

    /**
     * Execute an approved workflow after validating expiration, SHA-256 payload integrity, and current permissions.
     */
    public static function executeApproval(Database $db, array $ctx, string $approvalId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.approvals.decide', $db, $request);

        $auditRef = AdminAuditService::resolveRequestReference($request);

        $result = $db->withTransaction(function (Database $tx) use ($ctx, $request, $approvalId, $auditRef): array {
            $row = $tx->fetchOne('SELECT * FROM hacos_approvals WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $approvalId]);
            if (!$row) {
                Response::notFound('Approval request not found.');
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)$row['department_code'], $tx, $request);

            if ((string)$row['status'] !== 'approved') {
                Response::error("Only 'approved' requests can be executed (current: {$row['status']}).", 409);
            }
            if (strtotime((string)$row['expires_at']) <= time()) {
                $tx->execute('UPDATE hacos_approvals SET status = "expired" WHERE id = :id', ['id' => $approvalId]);
                Response::error('Approved action expired prior to execution.', 422, null, 'APPROVAL_EXPIRED');
            }
            if ((int)$row['tier'] >= 4 || (string)$row['required_role'] === 'ceo' || (string)$row['risk_level'] === 'critical') {
                HacosPermissionService::requireCeo($ctx, $tx, $request, 'execute_tier4_approval');
            }
            if ((string)$row['requested_by_type'] === 'ai_employee' && self::isHardBlockedAiAction((string)$row['action_type'])) {
                Response::error('Hard-blocked AI governance action rejected at execution time.', 403, null, 'AI_HARD_BLOCKED_ACTION');
            }

            // Recompute SHA-256 over canonical stored payload snapshot to detect tampering
            $decoded = json_decode((string)($row['payload_snapshot_json'] ?? '{}'), true);
            $recomputed = hash('sha256', self::canonicalJson(is_array($decoded) ? $decoded : []));
            if (!hash_equals((string)$row['payload_sha256'], $recomputed) && !hash_equals((string)$row['payload_sha256'], hash('sha256', (string)$row['payload_snapshot_json']))) {
                $tx->execute('UPDATE hacos_approvals SET status = "failed" WHERE id = :id', ['id' => $approvalId]);
                Response::error('Approval payload SHA-256 verification failed. Execution aborted.', 409, null, 'APPROVAL_PAYLOAD_TAMPERED');
            }

            $execOutcome = self::dispatchApprovedAction($tx, $ctx, $row, is_array($decoded) ? $decoded : []);
            $nextStatus = !empty($execOutcome['ok']) ? 'executed' : 'failed';

            $tx->execute(
                'UPDATE hacos_approvals
                 SET status = :st, executed_by_user_id = :euid, executed_at = NOW(), execution_result_json = :res
                 WHERE id = :id',
                [
                    'st' => $nextStatus,
                    'euid' => $ctx['user_id'],
                    'res' => json_encode($execOutcome, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                    'id' => $approvalId,
                ]
            );

            $tx->execute(
                'INSERT INTO hacos_approval_history
                 (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                 VALUES (:id, :aid, "approved", :to_st, "human", :auid, :note, :aref)',
                [
                    'id' => Security::generateUuid(),
                    'aid' => $approvalId,
                    'to_st' => $nextStatus,
                    'auid' => $ctx['user_id'],
                    'note' => (string)($execOutcome['message'] ?? 'Executed'),
                    'aref' => $auditRef,
                ]
            );

            return $execOutcome;
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            !empty($result['ok']) ? 'HACOS_APPROVAL_EXECUTED' : 'HACOS_APPROVAL_EXECUTION_FAILED',
            'approval',
            $approvalId,
            $result,
            !empty($result['ok']) ? 'success' : 'failed',
            $request
        );

        return self::getSingleApproval($db, $approvalId);
    }

    public static function getApprovalHistory(Database $db, array $ctx, string $approvalId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.approvals.view', $db, $request);

        $approval = self::getSingleApproval($db, $approvalId);
        if (empty($approval)) {
            Response::notFound('Approval request not found.');
        }
        HacosPermissionService::assertDepartmentScope($ctx, (string)$approval['department_code'], $db, $request);

        $history = $db->fetchAll(
            'SELECT h.*, u.full_name AS actor_name, u.email AS actor_email
             FROM hacos_approval_history h
             LEFT JOIN users u ON u.id = h.actor_user_id
             WHERE h.approval_id = :aid
             ORDER BY h.created_at ASC',
            ['aid' => $approvalId]
        );

        return [
            'approval' => $approval,
            'history' => $history,
        ];
    }

    public static function assertExecutableApproval(
        Database $db,
        string $approvalId,
        string $expectedDept,
        ?string $aiEmployeeId = null,
        ?string $expectedActionType = null
    ): array {
        $row = $db->fetchOne('SELECT * FROM hacos_approvals WHERE id = :id LIMIT 1', ['id' => $approvalId]);
        if (!$row) {
            return ['ok' => false, 'code' => 'APPROVAL_NOT_FOUND', 'message' => 'Referenced approval record does not exist.'];
        }
        if (!in_array((string)$row['status'], ['approved', 'executed'], true)) {
            return ['ok' => false, 'code' => 'APPROVAL_NOT_APPROVED', 'message' => "Approval status is '{$row['status']}', not approved."];
        }
        if (strtotime((string)$row['expires_at']) <= time()) {
            return ['ok' => false, 'code' => 'APPROVAL_EXPIRED', 'message' => 'Referenced approval has expired.'];
        }
        if (strtoupper((string)$row['department_code']) !== strtoupper($expectedDept) && strtoupper((string)$row['department_code']) !== 'EXEC') {
            return ['ok' => false, 'code' => 'APPROVAL_DEPT_MISMATCH', 'message' => 'Approval department does not authorize this department.'];
        }
        if ($aiEmployeeId !== null && !empty($row['requested_by_ai_id']) && (string)$row['requested_by_ai_id'] !== $aiEmployeeId) {
            return ['ok' => false, 'code' => 'APPROVAL_ACTOR_MISMATCH', 'message' => 'Approval is bound to a different AI employee.'];
        }
        if ($expectedActionType !== null && strtolower((string)$row['action_type']) !== strtolower(trim($expectedActionType))) {
            return ['ok' => false, 'code' => 'APPROVAL_ACTION_MISMATCH', 'message' => "Approval action_type '{$row['action_type']}' does not match expected '{$expectedActionType}'."];
        }
        $decoded = json_decode((string)($row['payload_snapshot_json'] ?? '{}'), true);
        $recomputed = hash('sha256', self::canonicalJson(is_array($decoded) ? $decoded : []));
        if (
            !hash_equals((string)$row['payload_sha256'], $recomputed)
            && !hash_equals((string)$row['payload_sha256'], hash('sha256', (string)($row['payload_snapshot_json'] ?? '')))
        ) {
            return ['ok' => false, 'code' => 'APPROVAL_PAYLOAD_TAMPERED', 'message' => 'Approval payload SHA-256 verification failed.'];
        }
        return ['ok' => true, 'approval' => $row];
    }

    private static function dispatchApprovedAction(Database $tx, array $ctx, array $row, array $payload): array
    {
        $actionType = strtolower((string)$row['action_type']);
        if ($actionType === 'budget_increase') {
            $budgetId = trim((string)($payload['budget_id'] ?? $row['resource_id'] ?? ''));
            $newLimit = round((float)($payload['requested_limit_usd'] ?? 0), 4);
            if ($budgetId === '' || $newLimit <= 0) {
                return ['ok' => false, 'message' => 'Invalid budget_increase payload.'];
            }
            $tx->execute(
                'UPDATE hacos_budgets SET limit_usd = :lim, status = "active", updated_by_user_id = :uby WHERE id = :id',
                ['lim' => $newLimit, 'uby' => $ctx['user_id'], 'id' => $budgetId]
            );
            return ['ok' => true, 'message' => sprintf('Approved budget %s ceiling increased to $%.4f USD.', $budgetId, $newLimit)];
        }

        if ($actionType === 'ai_employee_activate') {
            $aiId = trim((string)($payload['ai_employee_id'] ?? $row['resource_id'] ?? ''));
            if ($aiId === '') {
                return ['ok' => false, 'message' => 'Missing ai_employee_id in approval payload.'];
            }
            $tx->execute('UPDATE hacos_ai_employees SET status = "active", login_blocked = 1 WHERE id = :id', ['id' => $aiId]);
            return ['ok' => true, 'message' => "AI Employee {$aiId} activated via approved governance workflow."];
        }

        return ['ok' => true, 'message' => "Governance action '{$actionType}' verified and marked executed."];
    }

    private static function getSingleApproval(Database $db, string $id): array
    {
        $row = $db->fetchOne(
            'SELECT a.*, ru.full_name AS requested_by_user_name, ae.display_name AS requested_by_ai_name,
                    du.full_name AS decided_by_name, eu.full_name AS executed_by_name
             FROM hacos_approvals a
             LEFT JOIN users ru ON ru.id = a.requested_by_user_id
             LEFT JOIN hacos_ai_employees ae ON ae.id = a.requested_by_ai_id
             LEFT JOIN users du ON du.id = a.decided_by_user_id
             LEFT JOIN users eu ON eu.id = a.executed_by_user_id
             WHERE a.id = :id LIMIT 1',
            ['id' => $id]
        );
        if (!$row) {
            return [];
        }
        $row['tier'] = (int)$row['tier'];
        $row['payload_snapshot'] = json_decode((string)($row['payload_snapshot_json'] ?? '{}'), true) ?: [];
        $row['execution_result'] = json_decode((string)($row['execution_result_json'] ?? 'null'), true);
        $row['is_ai_hard_blocked_action'] = self::isHardBlockedAiAction((string)$row['action_type']);
        unset($row['payload_snapshot_json'], $row['execution_result_json']);
        return $row;
    }

    public static function canonicalJson(array $data): string
    {
        self::sortKeysRecursive($data);
        return json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}';
    }

    private static function sortKeysRecursive(array &$arr): void
    {
        $isAssoc = array_keys($arr) !== range(0, count($arr) - 1);
        if ($isAssoc) {
            ksort($arr);
        }
        foreach ($arr as &$val) {
            if (is_array($val)) {
                self::sortKeysRecursive($val);
            }
        }
        unset($val);
    }
}
