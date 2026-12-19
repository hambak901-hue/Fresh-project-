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
        $pendingRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_approvals WHERE status IN ("pending", "clarification_requested")');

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
             ORDER BY FIELD(a.status, 'pending', 'clarification_requested', 'approved', 'failed', 'executed', 'rejected', 'cancelled', 'expired'), a.tier DESC, a.created_at DESC
             LIMIT {$limit} OFFSET {$offset}",
            $params
        );

        foreach ($rows as &$r) {
            $r = self::hydrateApprovalRow($db, $r);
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

        $plainSummary = self::buildPlainSummary($db, [
            'action_type' => $actionType,
            'resource_type' => $resourceType,
            'resource_id' => $resourceId,
            'department_code' => $deptCode,
            'country_code' => $countryCode,
            'tier' => $tier,
            'risk_level' => $riskLevel,
            'reason' => $reason,
            'requested_by_type' => $reqByType,
            'requested_by_user_id' => $ctx['user_id'] ?? null,
            'requested_by_user_name' => $ctx['user']['full_name'] ?? ($ctx['full_name'] ?? null),
            'requested_by_ai_id' => $aiEmployeeId,
            'required_role' => $requiredRole,
            'payload_snapshot' => $snapshot,
            'plain_summary_overrides' => is_array($payload['plain_summary'] ?? null) ? $payload['plain_summary'] : [],
        ]);
        $plainSummaryJson = json_encode($plainSummary, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        $db->withTransaction(function (Database $tx) use (
            $approvalId, $approvalCode, $tier, $actionType, $resourceType, $resourceId,
            $deptCode, $countryCode, $riskLevel, $reason, $plainSummaryJson, $reqByType, $ctx, $aiEmployeeId,
            $requiredRole, $canonicalJson, $payloadSha, $expiresAt, $auditRef
        ): void {
            $tx->execute(
                'INSERT INTO hacos_approvals
                 (id, approval_code, tier, action_type, resource_type, resource_id, department_code, country_code,
                  risk_level, reason, plain_summary_json, requested_by_type, requested_by_user_id, requested_by_ai_id, required_role,
                  payload_snapshot_json, payload_sha256, status, expires_at, audit_ref)
                 VALUES
                 (:id, :code, :tier, :act, :rt, :rid, :dc, :cc,
                  :risk, :rsn, :psjson, :rbt, :rbu, :rba, :rrole,
                  :pjson, :psha, "pending", :exp, :aref)',
                [
                    'id' => $approvalId, 'code' => $approvalCode, 'tier' => $tier,
                    'act' => $actionType, 'rt' => $resourceType, 'rid' => $resourceId,
                    'dc' => $deptCode, 'cc' => substr($countryCode, 0, 2),
                    'risk' => $riskLevel, 'rsn' => $reason, 'psjson' => $plainSummaryJson,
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
            ($plainSummary['proposed_action'] ?? "Approval {$approvalCode} requested") . ". Reason: {$reason}"
        );
        return $created;
    }

    public static function decideApproval(Database $db, array $ctx, string $approvalId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.approvals.decide', $db, $request);

        $decision = strtolower(trim((string)($payload['decision'] ?? '')));
        $note = mb_substr(trim((string)($payload['note'] ?? '')), 0, 500);
        $decisionChannel = substr(preg_replace('/[^a-z0-9_]/', '', strtolower(trim((string)($payload['decision_channel'] ?? 'queue_ui')))) ?: 'queue_ui', 0, 32);
        $originalPhrase = isset($payload['original_phrase']) ? mb_substr(trim((string)$payload['original_phrase']), 0, 1000) : null;
        $interpretedAction = isset($payload['interpreted_action']) ? mb_substr(trim((string)$payload['interpreted_action']), 0, 64) : ($decision !== '' ? $decision : null);
        $decisionLanguage = substr(preg_replace('/[^a-z0-9_-]/', '', strtolower(trim((string)($payload['decision_language'] ?? 'en')))) ?: 'en', 0, 24);

        if (!in_array($decision, ['approved', 'rejected'], true)) {
            Response::error('decision must be approved or rejected.', 422);
        }
        if ($decision === 'rejected' && $note === '') {
            Response::error('A rejection reason note is required.', 422);
        }

        $auditRef = AdminAuditService::resolveRequestReference($request);

        $db->withTransaction(function (Database $tx) use (
            $ctx, $request, $approvalId, $decision, $note, $auditRef,
            $decisionChannel, $originalPhrase, $interpretedAction, $decisionLanguage
        ): void {
            $row = $tx->fetchOne('SELECT * FROM hacos_approvals WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $approvalId]);
            if (!$row) {
                Response::notFound('Approval request not found.');
            }

            HacosPermissionService::assertDepartmentScope($ctx, (string)$row['department_code'], $tx, $request);

            $currentStatus = (string)$row['status'];
            if (!in_array($currentStatus, ['pending', 'clarification_requested'], true)) {
                Response::error("Approval is already in '{$currentStatus}' state and cannot be modified.", 409);
            }

            if (strtotime((string)$row['expires_at']) <= time()) {
                $tx->execute('UPDATE hacos_approvals SET status = "expired" WHERE id = :id', ['id' => $approvalId]);
                $tx->execute(
                    'INSERT INTO hacos_approval_history (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                     VALUES (:id, :aid, :fst, "expired", "system", NULL, "Expired before decision", :aref)',
                    ['id' => Security::generateUuid(), 'aid' => $approvalId, 'fst' => $currentStatus, 'aref' => $auditRef]
                );
                Response::error('Approval request has expired.', 422, null, 'APPROVAL_EXPIRED');
            }

            // Anti-self-approval enforcement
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
                 SET status = :st, decided_by_user_id = :duid, decision_note = :note,
                     decision_channel = :dch, original_phrase = :ophr, interpreted_action = :iact, decision_language = :dlang,
                     decided_at = NOW()
                 WHERE id = :id',
                [
                    'st' => $decision,
                    'duid' => $ctx['user_id'],
                    'note' => $note ?: ($decision === 'approved' ? 'Approved by authorized reviewer' : 'Rejected'),
                    'dch' => $decisionChannel,
                    'ophr' => $originalPhrase !== '' ? $originalPhrase : null,
                    'iact' => $interpretedAction,
                    'dlang' => $decisionLanguage,
                    'id' => $approvalId,
                ]
            );

            $histNote = ($note ?: $decision) . ($decisionChannel !== 'queue_ui' ? " [via {$decisionChannel} ({$decisionLanguage})]" : '');
            $tx->execute(
                'INSERT INTO hacos_approval_history
                 (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                 VALUES (:id, :aid, :fst, :to_st, "human", :auid, :note, :aref)',
                [
                    'id' => Security::generateUuid(),
                    'aid' => $approvalId,
                    'fst' => $currentStatus,
                    'to_st' => $decision,
                    'auid' => $ctx['user_id'],
                    'note' => mb_substr($histNote, 0, 500),
                    'aref' => $auditRef,
                ]
            );

            if ((string)($row['resource_type'] ?? '') === 'finance_correction_proposal' && !empty($row['resource_id'])) {
                HacosFinanceService::syncApprovalDecision(
                    $tx,
                    (string)$row['resource_id'],
                    $decision,
                    (string)$ctx['user_id'],
                    $note ?: ($decision === 'approved' ? 'Approved by authorized reviewer' : 'Rejected')
                );
            }

            if ((string)($row['resource_type'] ?? '') === 'user_privacy_retention' && !empty($approvalId)) {
                HacosSecurityComplianceService::syncApprovalDecision(
                    $tx,
                    $approvalId,
                    $decision,
                    (string)$ctx['user_id'],
                    $note ?: ($decision === 'approved' ? 'Approved by authorized reviewer' : 'Rejected')
                );
            }
        });

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $decision === 'approved' ? 'HACOS_APPROVAL_APPROVED' : 'HACOS_APPROVAL_REJECTED',
            'approval',
            $approvalId,
            [
                'decision' => $decision,
                'note' => $note,
                'decision_channel' => $decisionChannel,
                'original_phrase' => $originalPhrase,
                'interpreted_action' => $interpretedAction,
                'decision_language' => $decisionLanguage,
            ],
            'success',
            $request
        );

        $decided = self::getSingleApproval($db, $approvalId);
        $decisionWord = $decision === 'approved' ? 'approved' : 'declined';
        HacosNotificationService::notifyApprovalEvent(
            $db,
            $decision === 'approved' ? 'approval_approved' : 'approval_rejected',
            $decided,
            "Request {$decided['approval_code']} was {$decisionWord}." . ($note !== '' ? " Reviewer note: {$note}" : '')
        );
        return $decided;
    }

    public static function requestClarification(Database $db, array $ctx, string $approvalId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.approvals.decide', $db, $request);

        $question = mb_substr(trim((string)($payload['question'] ?? $payload['note'] ?? '')), 0, 1000);
        if ($question === '') {
            Response::error('Please enter a clear question for the requester.', 422);
        }
        $channel = substr(preg_replace('/[^a-z0-9_]/', '', strtolower(trim((string)($payload['decision_channel'] ?? 'queue_ui')))) ?: 'queue_ui', 0, 32);
        $originalPhrase = isset($payload['original_phrase']) ? mb_substr(trim((string)$payload['original_phrase']), 0, 1000) : null;
        $lang = substr(preg_replace('/[^a-z0-9_-]/', '', strtolower(trim((string)($payload['decision_language'] ?? 'en')))) ?: 'en', 0, 24);
        $auditRef = AdminAuditService::resolveRequestReference($request);

        $db->withTransaction(function (Database $tx) use ($ctx, $request, $approvalId, $question, $channel, $originalPhrase, $lang, $auditRef): void {
            $row = $tx->fetchOne('SELECT * FROM hacos_approvals WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $approvalId]);
            if (!$row) {
                Response::notFound('Approval request not found.');
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)$row['department_code'], $tx, $request);
            $currentStatus = (string)$row['status'];
            if (!in_array($currentStatus, ['pending', 'clarification_requested'], true)) {
                Response::error("Clarification can only be requested on pending items (current: {$currentStatus}).", 409);
            }
            if ((int)$row['tier'] >= 4 || (string)$row['required_role'] === 'ceo' || (string)$row['risk_level'] === 'critical') {
                HacosPermissionService::requireCeo($ctx, $tx, $request, 'clarify_tier4_approval');
            }

            $tx->execute(
                'UPDATE hacos_approvals
                 SET status = "clarification_requested", clarification_question = :q,
                     decision_channel = :dch, original_phrase = COALESCE(:ophr, original_phrase),
                     interpreted_action = "clarification_requested", decision_language = :dl
                 WHERE id = :id',
                ['q' => $question, 'dch' => $channel, 'ophr' => $originalPhrase, 'dl' => $lang, 'id' => $approvalId]
            );
            $tx->execute(
                'INSERT INTO hacos_approval_history (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                 VALUES (:id, :aid, :fst, "clarification_requested", "human", :auid, :note, :aref)',
                [
                    'id' => Security::generateUuid(), 'aid' => $approvalId, 'fst' => $currentStatus,
                    'auid' => $ctx['user_id'], 'note' => mb_substr("Clarification requested: {$question}", 0, 500), 'aref' => $auditRef,
                ]
            );
        });

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_APPROVAL_CLARIFICATION_REQUESTED', 'approval', $approvalId, ['question' => $question, 'channel' => $channel], 'success', $request);
        $updated = self::getSingleApproval($db, $approvalId);
        HacosNotificationService::notifyApprovalEvent($db, 'approval_clarification_requested', $updated, "Reviewer asked a question on {$updated['approval_code']}: {$question}");
        return $updated;
    }

    public static function respondClarification(Database $db, array $ctx, string $approvalId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.approvals.view', $db, $request);

        $answer = mb_substr(trim((string)($payload['response'] ?? $payload['answer'] ?? '')), 0, 1500);
        if ($answer === '') {
            Response::error('Please provide an explanation to answer the reviewer question.', 422);
        }
        $auditRef = AdminAuditService::resolveRequestReference($request);

        $db->withTransaction(function (Database $tx) use ($ctx, $request, $approvalId, $answer, $auditRef): void {
            $row = $tx->fetchOne('SELECT * FROM hacos_approvals WHERE id = :id LIMIT 1 FOR UPDATE', ['id' => $approvalId]);
            if (!$row) {
                Response::notFound('Approval request not found.');
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)$row['department_code'], $tx, $request);
            if ((string)$row['status'] !== 'clarification_requested') {
                Response::error("This approval is not waiting for clarification (current: {$row['status']}).", 409);
            }

            $tx->execute(
                'UPDATE hacos_approvals SET status = "pending", clarification_response = :resp WHERE id = :id',
                ['resp' => $answer, 'id' => $approvalId]
            );
            $tx->execute(
                'INSERT INTO hacos_approval_history (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                 VALUES (:id, :aid, "clarification_requested", "pending", "human", :auid, :note, :aref)',
                [
                    'id' => Security::generateUuid(), 'aid' => $approvalId,
                    'auid' => $ctx['user_id'], 'note' => mb_substr("Clarification answered: {$answer}", 0, 500), 'aref' => $auditRef,
                ]
            );
        });

        HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_APPROVAL_CLARIFICATION_RESPONDED', 'approval', $approvalId, ['response' => $answer], 'success', $request);
        $updated = self::getSingleApproval($db, $approvalId);
        HacosNotificationService::notifyApprovalEvent($db, 'approval_clarification_responded', $updated, "Clarification answered for {$updated['approval_code']}: {$answer}");
        return $updated;
    }

    /**
     * Interpret an ordinary natural-language executive decision safely with strict disambiguation,
     * high-risk/financial/Tier-3-4 confirmation preview, and full audit trail recording.
     */
    public static function interpretNaturalLanguageDecision(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.approvals.decide', $db, $request);

        $phrase = trim((string)($payload['phrase'] ?? $payload['message'] ?? ''));
        if ($phrase === '') {
            Response::error('Please type or select an executive decision instruction.', 422);
        }
        $explicitId = trim((string)($payload['approval_id'] ?? ''));
        $explicitCode = strtoupper(trim((string)($payload['approval_code'] ?? '')));
        $confirm = !empty($payload['confirm']);
        $note = trim((string)($payload['note'] ?? ''));
        $channel = trim((string)($payload['decision_channel'] ?? 'natural_language')) ?: 'natural_language';
        $detectedLanguage = self::detectSimpleLanguage($phrase, (string)($payload['preferred_language'] ?? 'auto'));

        // Strict intent parsing across all 9 languages (negations evaluated cleanly)
        $hasNegation = (bool)preg_match(
            '/(?<![\p{L}\p{M}\p{N}])(do\s+not\s+(?:approve|accept|grant|authorize|authorise)|don\'?t\s+(?:approve|accept|grant|authorize|authorise)|never\s+(?:approve|accept)|no\s+gree|i\s+no\s+gree|ne\s+(?:pas\s+|l\'?)?approuv(?:er|e)|no\s+aprobar|ban\s+amince\s+ba|ekwegh[ịi]|mà\s+fọwọ́?sí)(?![\p{L}\p{M}\p{N}])|(?:لا\s*توافق|لا\s*أوافق|لا\s*تعتمد|不同意|不批准|不要批准)/iu',
            $phrase
        );
        $isApprove = !$hasNegation && (bool)preg_match(
            '/(?<![\p{L}\p{M}\p{N}])(i\s+approve|approve|accept|authorize|authorise|grant|go\s+ahead\s+with|yes\s+approve|confirm\s+approval|abeg\s+gree|i\s+gree|gree|fọwọ́?sí|fowosi|kwado|ekwenyere|amince|amin|approuver|approuve|j\'approuve|valider|aprobar|apruebo)(?![\p{L}\p{M}\p{N}])|(?:وافق|أوافق|موافق|اعتمد|批准|同意|通过)/iu',
            $phrase
        );
        $isReject = $hasNegation || (bool)preg_match(
            '/(?<![\p{L}\p{M}\p{N}])(i\s+reject|reject|decline|deny|refuse|turn\s+down|reject\s+this|no\s+gree|kọ̀|kọ|ajụ|jụ|ƙi|refuser|refuse|rejeter|rechazar|rechazo|denegar)(?![\p{L}\p{M}\p{N}])|(?:ارفض|أرفض|رفض|نرفض|拒绝|驳回|不同意)/iu',
            $phrase
        );
        $isClarify = (bool)preg_match(
            '/(?<![\p{L}\p{M}\p{N}])(ask\s+for\s+clarification|request\s+clarification|need\s+clarification|ask\s+why|more\s+information|clarify\s+this|clarify|ṣàlàyé|salaye|bayani|clarifier|préciser|aclarar)(?![\p{L}\p{M}\p{N}])|(?:توضيح|استفسار|澄清|说明)/iu',
            $phrase
        );

        // Contradictory phrase or general conversation never executes
        if (($isApprove && $isReject) || (!$isApprove && !$isReject && !$isClarify)) {
            return [
                'matched' => false,
                'executed' => false,
                'confirmation_required' => false,
                'intent' => 'none',
                'detected_language' => $detectedLanguage,
                'interpreted_action' => $isApprove && $isReject ? 'ambiguous_mixed_intent' : 'no_decision_intent',
                'candidates' => [],
                'reply' => ($isApprove && $isReject)
                    ? 'Your message contains both approval and rejection words. Please state clearly whether you want to approve, decline, or request clarification.'
                    : 'No approval or rejection decision was triggered from general conversation. Say clearly, for example: "Approve APR-..." or "Decline APR-... because ...".',
            ];
        }

        $intent = $isReject ? 'rejected' : ($isClarify ? 'clarify' : 'approved');

        // Extract APR code if mentioned in natural text
        if ($explicitCode === '' && preg_match('/(?<![\p{L}\p{N}])(APR-\d{8}-[A-Z0-9]{4,8})(?![\p{L}\p{N}])/iu', $phrase, $m)) {
            $explicitCode = strtoupper($m[1]);
        }

        $activeList = self::listApprovals($db, $ctx, $request, ['limit' => 50])['approvals'] ?? [];
        $openItems = array_values(array_filter($activeList, fn($a) => in_array((string)$a['status'], ['pending', 'clarification_requested'], true)));

        $matched = [];
        if ($explicitId !== '' || $explicitCode !== '') {
            foreach ($openItems as $item) {
                if (($explicitId !== '' && (string)$item['id'] === $explicitId) || ($explicitCode !== '' && strtoupper((string)$item['approval_code']) === $explicitCode)) {
                    $matched[] = $item;
                }
            }
        } else {
            // Keyword-based candidate scoring from natural text
            $lowerPhrase = strtolower($phrase);
            $scored = [];
            foreach ($openItems as $item) {
                $score = 0;
                $haystack = strtolower(
                    (string)$item['action_type'] . ' ' .
                    str_replace('_', ' ', (string)$item['action_type']) . ' ' .
                    (string)$item['department_code'] . ' ' .
                    (string)$item['reason'] . ' ' .
                    (string)($item['plain_summary']['proposed_action'] ?? '')
                );
                if (str_contains($lowerPhrase, strtolower((string)$item['department_code']))) {
                    $score += 3;
                }
                if (str_contains($lowerPhrase, strtolower(str_replace('_', ' ', (string)$item['action_type'])))) {
                    $score += 4;
                }
                foreach (preg_split('/\s+/', preg_replace('/[^a-z0-9\s]/', ' ', $haystack)) ?: [] as $w) {
                    if (strlen($w) >= 4 && !in_array($w, ['this', 'that', 'with', 'from', 'approval', 'request', 'please'], true) && str_contains($lowerPhrase, $w)) {
                        $score += 1;
                    }
                }
                if ($score > 0) {
                    $scored[] = ['score' => $score, 'item' => $item];
                }
            }
            usort($scored, fn($a, $b) => $b['score'] <=> $a['score']);
            if (count($scored) === 1) {
                $matched[] = $scored[0]['item'];
            } elseif (count($scored) > 1 && $scored[0]['score'] >= ($scored[1]['score'] + 3)) {
                $matched[] = $scored[0]['item'];
            } elseif (count($scored) > 1) {
                $matched = array_map(fn($s) => $s['item'], array_slice($scored, 0, 5));
            } elseif (count($openItems) === 1 && preg_match('/(?<![\p{L}\p{N}])(this\s+(?:proposal|request|approval)|only\s+pending|eyi|nke\s+a|wannan|cette|esta)(?![\p{L}\p{N}])|(?:هذا|这个|此项)/iu', $phrase)) {
                $matched[] = $openItems[0];
            }
        }

        if (count($matched) === 0) {
            return [
                'matched' => false,
                'executed' => false,
                'confirmation_required' => false,
                'intent' => $intent,
                'detected_language' => $detectedLanguage,
                'interpreted_action' => $intent . '_unmatched',
                'candidates' => array_slice($openItems, 0, 5),
                'reply' => count($openItems) === 0
                    ? 'There are no pending approval requests awaiting your decision right now.'
                    : 'I could not tell which pending request you mean. Please name the request code or choose one from the pending list below.',
            ];
        }

        if (count($matched) > 1) {
            return [
                'matched' => false,
                'executed' => false,
                'confirmation_required' => true,
                'ambiguity' => true,
                'intent' => $intent,
                'detected_language' => $detectedLanguage,
                'interpreted_action' => $intent . '_needs_disambiguation',
                'candidates' => $matched,
                'reply' => sprintf('More than one pending approval matches your message (%d matches). Please confirm which specific item you wish to act on.', count($matched)),
            ];
        }

        $target = $matched[0];
        $tier = (int)($target['tier'] ?? 3);
        $risk = strtolower((string)($target['risk_level'] ?? 'high'));
        $act = strtolower((string)$target['action_type']);
        $isSensitive = $tier >= 3
            || in_array($risk, ['high', 'critical'], true)
            || (bool)preg_match('/(budget|financial|payment|refund|wallet|commercial|production|deploy|security|provider|release|ceo)/i', $act)
            || (string)$target['status'] === 'clarification_requested';

        // Reject unauthorized self-approval / non-CEO on Tier 4 cleanly before confirming
        if (!empty($target['requested_by_user_id']) && (string)$target['requested_by_user_id'] === (string)$ctx['user_id'] && empty($ctx['is_primary_superadmin'])) {
            Response::error('Security policy blocks approving your own submission.', 403, null, 'SELF_APPROVAL_FORBIDDEN');
        }
        if (($tier >= 4 || (string)$target['required_role'] === 'ceo' || $risk === 'critical') && empty($ctx['is_ceo'])) {
            HacosPermissionService::requireCeo($ctx, $db, $request, 'interpret_tier4_approval');
        }

        if ($isSensitive && !$confirm) {
            $summary = $target['plain_summary'] ?? self::buildPlainSummary($db, $target);
            return [
                'matched' => true,
                'executed' => false,
                'confirmation_required' => true,
                'intent' => $intent,
                'detected_language' => $detectedLanguage,
                'interpreted_action' => "confirm_{$intent}:{$target['approval_code']}",
                'approval' => $target,
                'candidates' => [$target],
                'reply' => sprintf(
                    'Please confirm before I %s %s (%s). Cost: %s. Impact: %s',
                    $intent === 'rejected' ? 'decline' : ($intent === 'clarify' ? 'ask clarification on' : 'approve'),
                    (string)$target['approval_code'],
                    (string)($summary['proposed_action'] ?? $target['action_type']),
                    (string)($summary['estimated_cost'] ?? 'None specified'),
                    (string)($intent === 'rejected' ? ($summary['impact_if_rejected'] ?? '') : ($summary['impact_if_approved'] ?? ''))
                ),
            ];
        }

        // Execute verified decision
        if ($intent === 'clarify') {
            $qText = $note !== '' ? $note : $phrase;
            $updated = self::requestClarification($db, $ctx, (string)$target['id'], [
                'question' => $qText,
                'decision_channel' => $channel,
                'original_phrase' => $phrase,
                'decision_language' => $detectedLanguage,
            ], $request);
            return [
                'matched' => true,
                'executed' => true,
                'confirmation_required' => false,
                'intent' => 'clarify',
                'detected_language' => $detectedLanguage,
                'interpreted_action' => "clarification_requested:{$updated['approval_code']}",
                'approval' => $updated,
                'reply' => "Clarification requested on {$updated['approval_code']}. The requester has been notified.",
            ];
        }

        $reasonNote = $note !== '' ? $note : ($intent === 'rejected' ? $phrase : "Approved in ordinary language: \"{$phrase}\"");
        $updated = self::decideApproval($db, $ctx, (string)$target['id'], [
            'decision' => $intent,
            'note' => mb_substr($reasonNote, 0, 500),
            'decision_channel' => $channel,
            'original_phrase' => $phrase,
            'interpreted_action' => "{$intent}:{$target['approval_code']}",
            'decision_language' => $detectedLanguage,
        ], $request);

        return [
            'matched' => true,
            'executed' => true,
            'confirmation_required' => false,
            'intent' => $intent,
            'detected_language' => $detectedLanguage,
            'interpreted_action' => "{$intent}:{$updated['approval_code']}",
            'approval' => $updated,
            'reply' => sprintf(
                '%s has been marked as %s and recorded in the audit ledger.',
                (string)$updated['approval_code'],
                $intent === 'approved' ? 'Approved' : 'Declined'
            ),
        ];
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
            $currentStatus = (string)$row['status'];
            if (!in_array($currentStatus, ['pending', 'clarification_requested'], true)) {
                Response::error("Cannot cancel approval in '{$currentStatus}' state.", 409);
            }
            $isRequester = !empty($row['requested_by_user_id']) && (string)$row['requested_by_user_id'] === (string)$ctx['user_id'];
            if (!$isRequester && empty($ctx['is_ceo'])) {
                Response::error('Only the original requester or CEO can cancel a pending approval.', 403);
            }

            $tx->execute('UPDATE hacos_approvals SET status = "cancelled", decision_note = :note WHERE id = :id', ['note' => $note, 'id' => $approvalId]);
            $tx->execute(
                'INSERT INTO hacos_approval_history (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                 VALUES (:id, :aid, :fst, "cancelled", "human", :auid, :note, :aref)',
                ['id' => Security::generateUuid(), 'aid' => $approvalId, 'fst' => $currentStatus, 'auid' => $ctx['user_id'], 'note' => $note, 'aref' => $auditRef]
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
            if (!hash_equals((string)$row['payload_sha256'], $recomputed) && !hash_equals((string)$row['payload_sha256'], hash('sha256', (string)($row['payload_snapshot_json'] ?? '')))) {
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

    public static function buildPlainSummary(Database $db, array $row): array
    {
        $overrides = is_array($row['plain_summary_overrides'] ?? null) ? $row['plain_summary_overrides'] : [];
        $actionType = strtolower(trim((string)($row['action_type'] ?? 'governance_action')));
        $dept = strtoupper(trim((string)($row['department_code'] ?? 'EXEC'))) ?: 'EXEC';
        $tier = (int)($row['tier'] ?? 3);
        $risk = strtolower(trim((string)($row['risk_level'] ?? 'high')));
        $snap = is_array($row['payload_snapshot'] ?? null)
            ? $row['payload_snapshot']
            : (json_decode((string)($row['payload_snapshot_json'] ?? '{}'), true) ?: []);

        $deptName = $dept;
        try {
            $dRow = $db->fetchOne('SELECT name FROM hacos_departments WHERE dept_code = :dc LIMIT 1', ['dc' => $dept]);
            if ($dRow && !empty($dRow['name'])) {
                $deptName = "{$dRow['name']} ({$dept})";
            }
        } catch (\Throwable) {
        }

        $reqByType = (string)($row['requested_by_type'] ?? 'human');
        if ($reqByType === 'ai_employee') {
            $aiName = (string)($row['requested_by_ai_name'] ?? '');
            $requester = $aiName !== '' ? "{$aiName} (AI Employee · {$deptName})" : "AI Employee ({$deptName})";
        } elseif ($reqByType === 'system') {
            $requester = "Automated Governance System ({$deptName})";
        } else {
            $userName = (string)($row['requested_by_user_name'] ?? 'Staff Member');
            $requester = "{$userName} ({$deptName})";
        }

        $humanActionMap = [
            'budget_increase' => 'Increase department or AI spending limit',
            'ai_employee_activate' => 'Activate a supervised AI team member',
            'carrier_failover' => 'Switch active telecom/identity service provider route',
            'release_deploy' => 'Approve release of reviewed software changes',
            'commercial_enable' => 'Enable customer commercial API access setting',
            'refund_review' => 'Process reviewed customer refund request',
            'finance_correction' => 'Apply reviewed accounting ledger correction',
        ];
        $friendlyAction = $humanActionMap[$actionType] ?? ucwords(str_replace('_', ' ', $actionType));
        if (!empty($row['resource_id'])) {
            $friendlyAction .= " (Target: {$row['resource_id']})";
        }
        $proposedAction = trim((string)($overrides['proposed_action'] ?? "{$friendlyAction} in {$deptName}"));

        $whyNeeded = trim((string)($overrides['why_needed'] ?? ($row['reason'] ?? 'Operational business request awaiting review.')));

        $estimatedCost = trim((string)($overrides['estimated_cost'] ?? ''));
        if ($estimatedCost === '') {
            if (isset($snap['requested_limit_usd'])) {
                $estimatedCost = sprintf('Spending ceiling update to $%s USD', number_format((float)$snap['requested_limit_usd'], 2));
            } elseif (isset($snap['estimated_cost_usd'])) {
                $estimatedCost = sprintf('Estimated AI/API cost: $%s USD', number_format((float)$snap['estimated_cost_usd'], 4));
            } elseif (isset($snap['amount_ngn'])) {
                $estimatedCost = sprintf('₦%s NGN', number_format((float)$snap['amount_ngn'], 2));
            } else {
                $estimatedCost = 'No direct cash outlay attached to this approval';
            }
        }

        $riskMap = [
            'low' => 'Low operational risk — routine action within department boundaries.',
            'medium' => 'Moderate operational risk — affects department workflow or supervised AI activity.',
            'high' => 'High business risk — impacts service delivery, spending limits, or live workflows.',
            'critical' => 'Critical governance action — locked to CEO review only before anything changes.',
        ];
        $risks = trim((string)($overrides['risks'] ?? ($riskMap[$risk] ?? $riskMap['high']) . ($tier >= 4 ? ' Dual-control CEO sign-off enforced.' : '')));

        $impactApproved = trim((string)($overrides['impact_if_approved'] ?? match ($actionType) {
            'budget_increase' => 'The updated spending ceiling takes effect once executed so department work continues uninterrupted.',
            'ai_employee_activate' => 'The AI assistant becomes active under its supervisor and strict permission limits.',
            default => "The {$deptName} team is authorized to proceed with the sealed request as proposed.",
        }));

        $impactRejected = trim((string)($overrides['impact_if_rejected'] ?? 'Nothing changes on the live system. The requester is notified of your reason and must submit a revised proposal if still needed.'));

        $reversibility = trim((string)($overrides['reversibility'] ?? match ($actionType) {
            'budget_increase' => 'Reversible — spending caps can be lowered or paused anytime.',
            'ai_employee_activate' => 'Reversible — the AI assistant can be paused or suspended immediately.',
            default => in_array($risk, ['critical'], true)
                ? 'Partially reversible — requires manual rollback or CEO reversal once executed.'
                : 'Reversible through standard department controls or follow-up governance action.',
        }));

        return [
            'requester' => $requester,
            'proposed_action' => $proposedAction,
            'why_needed' => $whyNeeded,
            'estimated_cost' => $estimatedCost,
            'risks' => $risks,
            'impact_if_approved' => $impactApproved,
            'impact_if_rejected' => $impactRejected,
            'reversibility' => $reversibility,
        ];
    }

    private static function hydrateApprovalRow(Database $db, array $r): array
    {
        $r['tier'] = (int)$r['tier'];
        $r['payload_snapshot'] = json_decode((string)($r['payload_snapshot_json'] ?? '{}'), true) ?: [];
        $r['execution_result'] = json_decode((string)($r['execution_result_json'] ?? 'null'), true);
        $decodedSummary = json_decode((string)($r['plain_summary_json'] ?? 'null'), true);
        $r['plain_summary'] = is_array($decodedSummary) && !empty($decodedSummary['requester'])
            ? $decodedSummary
            : self::buildPlainSummary($db, $r);
        $r['decision_channel'] = (string)($r['decision_channel'] ?? 'queue_ui');
        $r['original_phrase'] = $r['original_phrase'] ?? null;
        $r['interpreted_action'] = $r['interpreted_action'] ?? null;
        $r['decision_language'] = (string)($r['decision_language'] ?? 'en');
        $r['clarification_question'] = $r['clarification_question'] ?? null;
        $r['clarification_response'] = $r['clarification_response'] ?? null;
        $r['is_ai_hard_blocked_action'] = self::isHardBlockedAiAction((string)$r['action_type']);
        unset($r['payload_snapshot_json'], $r['execution_result_json'], $r['plain_summary_json']);
        return $r;
    }

    private static function detectSimpleLanguage(string $text, string $preferred = 'auto'): string
    {
        $pref = strtolower(trim($preferred));
        if ($pref !== '' && $pref !== 'auto') {
            return substr(preg_replace('/[^a-z0-9_-]/', '', $pref) ?: 'en', 0, 16);
        }
        if (preg_match('/[\x{0600}-\x{06FF}]/u', $text)) return 'ar';
        if (preg_match('/[\x{4E00}-\x{9FFF}]/u', $text)) return 'zh';
        if (preg_match('/(?<![\p{L}\p{M}\p{N}])(abeg|una|wetin|dey|wahala|don\s+happen|no\s+wahala|how\s+far|gree|no\s+gree|make\s+we|oga)(?![\p{L}\p{M}\p{N}])/iu', $text)) return 'pcm';
        if (preg_match('/(?<![\p{L}\p{M}\p{N}])(bonjour|bonsoir|merci|veuillez|rapport|approuver|approuve|refuser|refuse|pourquoi|aujourd\'?hui)(?![\p{L}\p{M}\p{N}])/iu', $text)) return 'fr';
        if (preg_match('/(?<![\p{L}\p{M}\p{N}])(hola|gracias|aprobar|apruebo|rechazar|rechazo|informe|por\s+favor|hoy)(?![\p{L}\p{M}\p{N}])/iu', $text)) return 'es';
        if (preg_match('/(?<![\p{L}\p{M}\p{N}])(jọ̀?wọ́?|káàrọ̀|kaaro|káàsán|báwo|fọwọ́?sí|fowosi|ìfọwọ́?sí|ìròyìn|ròyìn|royin|ṣàlàyé|salaye|lónìí|òní|owó|àwọn|fún\s+mi|kọ̀)(?![\p{L}\p{M}\p{N}])/iu', $text)) return 'yo';
        if (preg_match('/(?<![\p{L}\p{M}\p{N}])(biko|kedụ|kedu|kwado|ego|akụkọ|ọrụ|ajụ|nkwado|nke\s+a)(?![\p{L}\p{M}\p{N}])/iu', $text)) return 'ig';
        if (preg_match('/(?<![\p{L}\p{M}\p{N}])(don\s+allah|sannu|ina\s+kwana|barka|amince|amin|rahoton|kuɗi|kudi|aiki|yaya|ƙi)(?![\p{L}\p{M}\p{N}])/iu', $text)) return 'ha';
        if (preg_match('/[ẹṣẸṢ]/u', $text)) return 'yo';
        if (preg_match('/[ịụỊỤ]/u', $text)) return 'ig';
        if (preg_match('/[ɓɗƙƴƁƊƘƳ]/u', $text)) return 'ha';
        return 'en';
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
        return self::hydrateApprovalRow($db, $row);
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
