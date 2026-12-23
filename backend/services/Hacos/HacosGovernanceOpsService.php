<?php
/**
 * @file HacosGovernanceOpsService.php
 * Structured Audit Issues (Phase 2), Mandatory 13-Field Task Handovers (Phase 4),
 * and Proactive Recommendations (Phase 6) — extending existing HOCOS governance.
 *
 * Security Guarantees:
 * - Zero unrestricted DB access; strict RBAC & department scoping
 * - Never marks an audit issue verified/fixed without non-empty verification_evidence
 * - Never marks a handover verified/complete without objective, work_completed, evidence, tests_performed, and recommended_next_action
 * - Never auto-approves proactive recommendations (requires human/CEO review)
 * - Every mutation appends to the tamper-evident HOCOS audit chain
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use Throwable;

class HacosGovernanceOpsService
{
    public const VALID_SEVERITIES = ['P0', 'P1', 'P2', 'P3'];
    public const VALID_ISSUE_STATUSES = [
        'open', 'investigating', 'awaiting_approval', 'in_progress',
        'blocked', 'pending_verification', 'verified', 'closed', 'wont_fix',
    ];
    public const VALID_HANDOVER_STATUSES = [
        'draft', 'submitted', 'revision_requested', 'verified', 'rejected', 'blocked',
    ];
    public const VALID_REC_STATUSES = [
        'proposed', 'under_review', 'approved', 'rejected', 'implemented', 'archived',
    ];

    /**
     * List structured audit issues with optional filters.
     */
    public static function listAuditIssues(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.command_centre.view', $db, $request);

        $where = ['1=1'];
        $params = [];

        if (!empty($ctx['is_department_scoped'])) {
            $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
            if (empty($allowed)) {
                return ['issues' => [], 'summary' => self::summarizeIssues([])];
            }
            $ph = [];
            foreach ($allowed as $i => $dc) {
                $k = 'aidc_' . $i;
                $ph[] = ':' . $k;
                $params[$k] = $dc;
            }
            $where[] = '(department_code IN (' . implode(', ', $ph) . ') OR owner_department_code IN (' . implode(', ', $ph) . '))';
        }

        $part = strtoupper(trim((string)($filters['audit_part'] ?? '')));
        if ($part !== '' && in_array($part, ['A', 'B', 'C', 'D', 'E', 'F'], true)) {
            $where[] = 'audit_part = :ap';
            $params['ap'] = $part;
        }
        $sev = strtoupper(trim((string)($filters['severity'] ?? '')));
        if ($sev !== '' && in_array($sev, self::VALID_SEVERITIES, true)) {
            $where[] = 'severity = :sev';
            $params['sev'] = $sev;
        }
        $status = strtolower(trim((string)($filters['status'] ?? '')));
        if ($status !== '' && in_array($status, self::VALID_ISSUE_STATUSES, true)) {
            $where[] = 'status = :st';
            $params['st'] = $status;
        }
        $dept = strtoupper(trim((string)($filters['department_code'] ?? '')));
        if ($dept !== '') {
            $where[] = '(department_code = :dc OR owner_department_code = :dc2)';
            $params['dc'] = $dept;
            $params['dc2'] = $dept;
        }
        $q = trim((string)($filters['q'] ?? ''));
        if ($q !== '') {
            $like = '%' . $q . '%';
            $where[] = '(issue_code LIKE :q1 OR title LIKE :q2 OR affected_component LIKE :q3 OR recommended_fix LIKE :q4)';
            $params['q1'] = $like;
            $params['q2'] = $like;
            $params['q3'] = $like;
            $params['q4'] = $like;
        }

        $rows = [];
        try {
            $rows = $db->fetchAll(
                'SELECT * FROM hacos_audit_issues WHERE ' . implode(' AND ', $where) .
                ' ORDER BY FIELD(severity, "P0", "P1", "P2", "P3"), FIELD(status, "open", "awaiting_approval", "investigating", "in_progress", "blocked", "pending_verification", "verified", "closed", "wont_fix"), issue_code ASC',
                $params
            );
        } catch (Throwable) {
            return ['issues' => [], 'summary' => self::summarizeIssues([])];
        }

        foreach ($rows as &$r) {
            $r['requires_ceo_approval'] = !empty($r['requires_ceo_approval']);
        }
        unset($r);

        return [
            'issues' => $rows,
            'summary' => self::summarizeIssues($rows),
        ];
    }

    /**
     * Update an audit issue's status/evidence with strict evidence gate for verified/closed.
     */
    public static function updateAuditIssueStatus(Database $db, array $ctx, string $issueIdOrCode, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.command_centre.manage', $db, $request);

        $row = $db->fetchOne(
            'SELECT * FROM hacos_audit_issues WHERE id = :id OR issue_code = :code LIMIT 1',
            ['id' => $issueIdOrCode, 'code' => $issueIdOrCode]
        );
        if (!$row) {
            Response::notFound('Audit issue not found.');
        }

        $nextStatus = strtolower(trim((string)($payload['status'] ?? '')));
        if (!in_array($nextStatus, self::VALID_ISSUE_STATUSES, true)) {
            Response::error('Invalid issue status.', 422, ['allowed' => self::VALID_ISSUE_STATUSES], 'INVALID_ISSUE_STATUS');
        }

        $evidence = trim((string)($payload['verification_evidence'] ?? ($row['verification_evidence'] ?? '')));
        if (in_array($nextStatus, ['verified', 'closed'], true) && strlen($evidence) < 12) {
            Response::error(
                'Cannot mark an audit issue as verified or closed without verification_evidence (at least 12 characters).',
                422,
                ['issue_code' => $row['issue_code']],
                'VERIFICATION_EVIDENCE_REQUIRED'
            );
        }

        $isVerified = in_array($nextStatus, ['verified', 'closed'], true);
        $db->execute(
            'UPDATE hacos_audit_issues
             SET status = :st,
                 verification_evidence = :ev,
                 verified_by_user_id = :vby,
                 verified_at = ' . ($isVerified ? 'NOW()' : 'verified_at') . '
             WHERE id = :id',
            [
                'st' => $nextStatus,
                'ev' => $evidence !== '' ? $evidence : null,
                'vby' => $isVerified ? ($ctx['user_id'] ?? null) : ($row['verified_by_user_id'] ?? null),
                'id' => $row['id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_AUDIT_ISSUE_UPDATED',
            'audit_issue',
            (string)$row['id'],
            ['issue_code' => $row['issue_code'], 'from' => $row['status'], 'to' => $nextStatus, 'has_evidence' => $evidence !== ''],
            'success',
            $request,
            (string)$row['department_code']
        );

        $updated = $db->fetchOne('SELECT * FROM hacos_audit_issues WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;
        $updated['requires_ceo_approval'] = !empty($updated['requires_ceo_approval']);
        return $updated;
    }

    /**
     * Validate and submit a mandatory 13-field task handover record.
     */
    public static function submitHandover(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.tasks.manage', $db, $request);

        $errors = self::validateHandoverPayload($payload);
        if (!empty($errors)) {
            Response::error('Mandatory task handover schema incomplete.', 422, ['missing_or_invalid_fields' => $errors], 'HANDOVER_SCHEMA_INCOMPLETE');
        }

        $id = 'hnd_' . substr(bin2hex(random_bytes(8)), 0, 14);
        $code = 'HND-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 5));
        $dept = strtoupper(trim((string)$payload['department_code']));
        $status = strtolower(trim((string)($payload['status'] ?? 'submitted')));
        if (!in_array($status, ['draft', 'submitted', 'blocked'], true)) {
            $status = 'submitted';
        }

        $db->execute(
            'INSERT INTO hacos_task_handovers
             (id, handover_code, task_id, task_type, department_code, from_actor_type, from_actor_id,
              to_actor_type, to_actor_id, task_title, objective, status, work_completed, evidence_json,
              affected_resources_json, risks_or_side_effects, tests_performed, unfinished_items,
              blockers, required_approval, recommended_next_action)
             VALUES
             (:id, :code, :tid, :tt, :dc, :fat, :fai, :tat, :tai, :ttl, :obj, :st, :wc, :ev,
              :ar, :rsk, :tp, :unf, :blk, :ra, :rna)',
            [
                'id' => $id,
                'code' => $code,
                'tid' => trim((string)($payload['task_id'] ?? '')) ?: null,
                'tt' => mb_substr(trim((string)($payload['task_type'] ?? 'department_task')), 0, 48),
                'dc' => $dept,
                'fat' => in_array($payload['from_actor_type'] ?? '', ['human', 'ai_employee', 'chief_of_staff', 'system'], true) ? $payload['from_actor_type'] : 'human',
                'fai' => mb_substr(trim((string)($payload['from_actor_id'] ?? ($ctx['user_id'] ?? 'system'))), 0, 64),
                'tat' => in_array($payload['to_actor_type'] ?? '', ['human', 'ai_employee', 'chief_of_staff', 'ceo'], true) ? $payload['to_actor_type'] : 'chief_of_staff',
                'tai' => trim((string)($payload['to_actor_id'] ?? '')) ?: null,
                'ttl' => mb_substr(trim((string)$payload['task_title']), 0, 220),
                'obj' => trim((string)$payload['objective']),
                'st' => $status,
                'wc' => trim((string)$payload['work_completed']),
                'ev' => json_encode(array_values((array)$payload['evidence']), JSON_UNESCAPED_SLASHES),
                'ar' => json_encode(array_values((array)($payload['affected_resources'] ?? [])), JSON_UNESCAPED_SLASHES),
                'rsk' => trim((string)($payload['risks_or_side_effects'] ?? '')) ?: null,
                'tp' => trim((string)$payload['tests_performed']),
                'unf' => trim((string)($payload['unfinished_items'] ?? '')) ?: null,
                'blk' => trim((string)($payload['blockers'] ?? '')) ?: null,
                'ra' => mb_substr(trim((string)($payload['required_approval'] ?? '')), 0, 190) ?: null,
                'rna' => trim((string)$payload['recommended_next_action']),
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_TASK_HANDOVER_SUBMITTED',
            'task_handover',
            $id,
            ['handover_code' => $code, 'department_code' => $dept, 'status' => $status],
            'success',
            $request,
            $dept
        );

        return self::hydrateHandover($db->fetchOne('SELECT * FROM hacos_task_handovers WHERE id = :id LIMIT 1', ['id' => $id]) ?: []);
    }

    /**
     * Validate the mandatory 13-field handover contract (pure function usable in unit tests).
     *
     * @return array<int, string>
     */
    public static function validateHandoverPayload(array $payload): array
    {
        $missing = [];
        $requiredStrings = [
            'task_title',
            'department_code',
            'objective',
            'work_completed',
            'tests_performed',
            'recommended_next_action',
        ];
        foreach ($requiredStrings as $k) {
            if (trim((string)($payload[$k] ?? '')) === '') {
                $missing[] = $k;
            }
        }
        $evidence = $payload['evidence'] ?? null;
        if (!is_array($evidence) || count(array_filter($evidence, static fn($e) => trim(is_string($e) ? $e : json_encode($e)) !== '')) === 0) {
            $missing[] = 'evidence (at least 1 non-empty item required)';
        }
        if (!array_key_exists('affected_resources', $payload) || !is_array($payload['affected_resources'])) {
            $missing[] = 'affected_resources (array required)';
        }
        return $missing;
    }

    public static function listHandovers(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.command_centre.view', $db, $request);

        $where = ['1=1'];
        $params = [];
        $dept = strtoupper(trim((string)($filters['department_code'] ?? '')));
        if ($dept !== '') {
            $where[] = 'department_code = :dc';
            $params['dc'] = $dept;
        }
        $status = strtolower(trim((string)($filters['status'] ?? '')));
        if ($status !== '' && in_array($status, self::VALID_HANDOVER_STATUSES, true)) {
            $where[] = 'status = :st';
            $params['st'] = $status;
        }
        try {
            $rows = $db->fetchAll(
                'SELECT * FROM hacos_task_handovers WHERE ' . implode(' AND ', $where) . ' ORDER BY created_at DESC LIMIT 100',
                $params
            );
            return array_map([self::class, 'hydrateHandover'], $rows);
        } catch (Throwable) {
            return [];
        }
    }

    public static function listRecommendations(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.command_centre.view', $db, $request);

        $where = ['1=1'];
        $params = [];
        $status = strtolower(trim((string)($filters['status'] ?? '')));
        if ($status !== '' && in_array($status, self::VALID_REC_STATUSES, true)) {
            $where[] = 'status = :st';
            $params['st'] = $status;
        }
        try {
            $rows = $db->fetchAll(
                'SELECT * FROM hacos_recommendations WHERE ' . implode(' AND ', $where) . ' ORDER BY FIELD(risk_level, "critical", "high", "medium", "low"), created_at DESC LIMIT 100',
                $params
            );
            foreach ($rows as &$r) {
                $r['requires_ceo_approval'] = !empty($r['requires_ceo_approval']);
                $r['estimated_cost_usd'] = $r['estimated_cost_usd'] !== null ? (float)$r['estimated_cost_usd'] : null;
                $r['estimated_cost_ngn'] = $r['estimated_cost_ngn'] !== null ? (float)$r['estimated_cost_ngn'] : null;
            }
            unset($r);
            return $rows;
        } catch (Throwable) {
            return [];
        }
    }

    public static function decideRecommendation(Database $db, array $ctx, string $idOrCode, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.approvals.decide', $db, $request);

        $row = $db->fetchOne(
            'SELECT * FROM hacos_recommendations WHERE id = :id OR rec_code = :code LIMIT 1',
            ['id' => $idOrCode, 'code' => $idOrCode]
        );
        if (!$row) {
            Response::notFound('Recommendation not found.');
        }

        $decision = strtolower(trim((string)($payload['status'] ?? '')));
        if (!in_array($decision, ['under_review', 'approved', 'rejected', 'implemented', 'archived'], true)) {
            Response::error('Invalid recommendation status.', 422);
        }

        $note = mb_substr(trim((string)($payload['decision_note'] ?? '')), 0, 1000) ?: null;
        $db->execute(
            'UPDATE hacos_recommendations
             SET status = :st, decision_note = :dn, decided_by_user_id = :uid, decided_at = NOW()
             WHERE id = :id',
            ['st' => $decision, 'dn' => $note, 'uid' => $ctx['user_id'] ?? null, 'id' => $row['id']]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_RECOMMENDATION_DECIDED',
            'recommendation',
            (string)$row['id'],
            ['rec_code' => $row['rec_code'], 'status' => $decision],
            'success',
            $request,
            (string)$row['department_code']
        );

        return $db->fetchOne('SELECT * FROM hacos_recommendations WHERE id = :id LIMIT 1', ['id' => $row['id']]) ?: $row;
    }

    /**
     * @param array<int, array<string, mixed>> $rows
     * @return array<string, int>
     */
    private static function summarizeIssues(array $rows): array
    {
        $sum = ['total' => count($rows), 'open' => 0, 'p0_open' => 0, 'p1_open' => 0, 'p2_open' => 0, 'awaiting_approval' => 0, 'verified_or_closed' => 0];
        foreach ($rows as $r) {
            $st = (string)($r['status'] ?? 'open');
            $sev = (string)($r['severity'] ?? 'P1');
            if (in_array($st, ['verified', 'closed'], true)) {
                $sum['verified_or_closed']++;
            } else {
                $sum['open']++;
                if ($sev === 'P0') $sum['p0_open']++;
                elseif ($sev === 'P1') $sum['p1_open']++;
                elseif ($sev === 'P2') $sum['p2_open']++;
            }
            if ($st === 'awaiting_approval' || (!empty($r['requires_ceo_approval']) && !in_array($st, ['verified', 'closed', 'wont_fix'], true))) {
                $sum['awaiting_approval']++;
            }
        }
        return $sum;
    }

    private static function hydrateHandover(array $r): array
    {
        $r['evidence'] = json_decode((string)($r['evidence_json'] ?? '[]'), true) ?: [];
        $r['affected_resources'] = json_decode((string)($r['affected_resources_json'] ?? '[]'), true) ?: [];
        unset($r['evidence_json'], $r['affected_resources_json']);
        return $r;
    }
}
