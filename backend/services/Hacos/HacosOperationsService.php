<?php
/**
 * @file HacosOperationsService.php
 * HACOS Phase X — Production Operations & Continuous Improvement Service
 *
 * Enforces:
 * - Incident management (SEV-1/SEV-2 cannot resolve/close without linked postmortem -> 422 POSTMORTEM_REQUIRED_FOR_HIGH_SEV)
 * - Change management (mandatory rollback plan -> 422 ROLLBACK_PLAN_REQUIRED; production/migration/high/critical changes require Tier 3/4 hacos_approvals -> 403 CHANGE_APPROVAL_REQUIRED)
 * - Release readiness tracking (blocks verified/released transitions when tests_failed_count > 0 -> 422 FAILED_TESTS_BLOCK_RELEASE; production releases require approved change -> 403 PRODUCTION_RELEASE_REQUIRES_APPROVED_CHANGE)
 * - Periodic operational, security, and backup review calendar
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\AdminAuditService;
use Throwable;

class HacosOperationsService
{
    public const ALLOWED_SEVERITIES = ['sev1', 'sev2', 'sev3', 'sev4'];
    public const ALLOWED_INCIDENT_STATUSES = ['open', 'investigating', 'mitigated', 'resolved', 'closed'];
    public const ALLOWED_CHANGE_TYPES = ['config', 'migration', 'deployment', 'security_patch', 'ai_policy'];
    public const ALLOWED_ENVS = ['local', 'staging', 'production'];
    public const ALLOWED_RISKS = ['low', 'medium', 'high', 'critical'];
    public const ALLOWED_RELEASE_STATUSES = ['prepared', 'staged', 'verified', 'approved', 'released', 'rolled_back'];
    public const ALLOWED_REVIEW_TYPES = ['access_audit', 'ai_provider_audit', 'backup_restore_drill', 'cost_efficiency', 'security_posture'];

    private static function newId(string $prefix): string
    {
        return $prefix . '_' . substr(str_replace('-', '', Security::generateUuid()), 0, 20);
    }

    private static function cleanDept(?string $dept, string $fallback = 'OPS'): string
    {
        $c = strtoupper(preg_replace('/[^A-Z0-9_]/i', '', trim((string)($dept ?: $fallback))) ?? '');
        return $c !== '' ? substr($c, 0, 32) : $fallback;
    }

    /**
     * @return array<string, mixed>
     */
    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.ops.view', $db, $request);

        $whereDept = '';
        $params = [];
        if (!empty($ctx['is_department_scoped']) && !empty($ctx['scoped_departments'])) {
            $placeholders = [];
            foreach (array_values($ctx['scoped_departments']) as $idx => $d) {
                $k = 'd_' . $idx;
                $placeholders[] = ':' . $k;
                $params[$k] = strtoupper((string)$d);
            }
            $whereDept = ' WHERE department_code IN (' . implode(', ', $placeholders) . ')';
        }

        $incidents = $db->fetchAll('SELECT * FROM hacos_ops_incidents' . $whereDept . ' ORDER BY created_at DESC LIMIT 80', $params);
        $postmortems = $db->fetchAll('SELECT * FROM hacos_ops_postmortems' . $whereDept . ' ORDER BY created_at DESC LIMIT 60', $params);
        $changes = $db->fetchAll('SELECT * FROM hacos_change_records' . $whereDept . ' ORDER BY created_at DESC LIMIT 80', $params);
        $releases = $db->fetchAll('SELECT * FROM hacos_release_records' . $whereDept . ' ORDER BY created_at DESC LIMIT 60', $params);
        $reviews = $db->fetchAll('SELECT * FROM hacos_periodic_reviews' . $whereDept . ' ORDER BY next_due_at ASC LIMIT 60', $params);

        $openIncidents = count(array_filter($incidents, fn($i) => in_array((string)$i['status'], ['open', 'investigating', 'mitigated'], true)));
        $highSevOpen = count(array_filter($incidents, fn($i) => in_array((string)$i['severity'], ['sev1', 'sev2'], true) && !in_array((string)$i['status'], ['resolved', 'closed'], true)));
        $pendingChanges = count(array_filter($changes, fn($c) => (string)$c['status'] === 'pending_approval'));
        $dueReviews = count(array_filter($reviews, fn($r) => in_array((string)$r['status'], ['due_soon', 'overdue'], true)));

        return [
            'summary' => [
                'open_incidents' => $openIncidents,
                'high_sev_open_incidents' => $highSevOpen,
                'postmortems_published' => count(array_filter($postmortems, fn($p) => (string)$p['status'] === 'published')),
                'pending_change_approvals' => $pendingChanges,
                'total_releases' => count($releases),
                'periodic_reviews_total' => count($reviews),
                'due_or_overdue_reviews' => $dueReviews,
            ],
            'incidents' => $incidents,
            'postmortems' => $postmortems,
            'changes' => $changes,
            'releases' => $releases,
            'periodic_reviews' => $reviews,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function saveIncident(Database $db, array $ctx, array $payload, ?string $incidentId, Request $request): array
    {
        $dept = self::cleanDept($payload['department_code'] ?? null, 'OPS');
        HacosPermissionService::requirePermission($ctx, 'hacos.incidents.manage', $db, $request, $dept);

        $existing = null;
        if ($incidentId) {
            $existing = $db->fetchOne('SELECT * FROM hacos_ops_incidents WHERE id = :id LIMIT 1', ['id' => $incidentId]);
            if (!$existing) {
                Response::notFound('Incident record not found.');
            }
            $dept = (string)$existing['department_code'];
            HacosPermissionService::assertDepartmentScope($ctx, $dept, $db, $request);
        }

        $title = trim((string)($payload['title'] ?? $existing['title'] ?? ''));
        $component = trim((string)($payload['affected_component'] ?? $existing['affected_component'] ?? 'platform'));
        $summary = trim((string)($payload['summary'] ?? $existing['summary'] ?? ''));
        $severity = strtolower(trim((string)($payload['severity'] ?? $existing['severity'] ?? 'sev3')));
        $status = strtolower(trim((string)($payload['status'] ?? $existing['status'] ?? 'open')));
        $postmortemId = array_key_exists('postmortem_id', $payload)
            ? (trim((string)$payload['postmortem_id']) ?: null)
            : ($existing['postmortem_id'] ?? null);

        if ($title === '' || $summary === '') {
            Response::error('title and summary are required.', 422);
        }
        if (!in_array($severity, self::ALLOWED_SEVERITIES, true)) {
            Response::error('Invalid severity. Must be sev1, sev2, sev3, or sev4.', 422);
        }
        if (!in_array($status, self::ALLOWED_INCIDENT_STATUSES, true)) {
            Response::error('Invalid incident status.', 422);
        }

        $postmortemRequired = in_array($severity, ['sev1', 'sev2'], true) ? 1 : 0;
        if ($postmortemRequired === 1 && in_array($status, ['resolved', 'closed'], true) && empty($postmortemId)) {
            Response::error(
                'SEV-1 and SEV-2 incidents cannot be resolved or closed without a linked blameless postmortem.',
                422,
                ['severity' => $severity],
                'POSTMORTEM_REQUIRED_FOR_HIGH_SEV'
            );
        }

        $resolvedAt = in_array($status, ['resolved', 'closed'], true) ? ($existing['resolved_at'] ?? gmdate('Y-m-d H:i:s')) : null;
        $id = $existing ? (string)$existing['id'] : self::newId('hoi');
        $code = $existing ? (string)$existing['incident_code'] : ('INC-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8)));

        if ($existing) {
            $db->execute(
                'UPDATE hacos_ops_incidents SET title = :t, severity = :sev, status = :st, affected_component = :comp, summary = :sum, postmortem_id = :pmid, postmortem_required = :pmreq, resolved_at = :rat WHERE id = :id',
                [
                    't' => substr($title, 0, 180),
                    'sev' => $severity,
                    'st' => $status,
                    'comp' => substr($component, 0, 120),
                    'sum' => $summary,
                    'pmid' => $postmortemId,
                    'pmreq' => $postmortemRequired,
                    'rat' => $resolvedAt,
                    'id' => $id,
                ]
            );
        } else {
            $db->execute(
                'INSERT INTO hacos_ops_incidents (id, incident_code, title, severity, status, department_code, country_code, affected_component, summary, postmortem_id, postmortem_required, opened_by_user_id, resolved_at)
                 VALUES (:id, :code, :t, :sev, :st, :dept, :cc, :comp, :sum, :pmid, :pmreq, :uid, :rat)',
                [
                    'id' => $id,
                    'code' => $code,
                    't' => substr($title, 0, 180),
                    'sev' => $severity,
                    'st' => $status,
                    'dept' => $dept,
                    'cc' => substr((string)($ctx['country_scope'] ?? 'NG'), 0, 2),
                    'comp' => substr($component, 0, 120),
                    'sum' => $summary,
                    'pmid' => $postmortemId,
                    'pmreq' => $postmortemRequired,
                    'uid' => $ctx['user_id'],
                    'rat' => $resolvedAt,
                ]
            );
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $existing ? 'HACOS_OPS_INCIDENT_UPDATED' : 'HACOS_OPS_INCIDENT_CREATED',
            'ops_incident',
            $id,
            ['incident_code' => $code, 'severity' => $severity, 'status' => $status, 'department_code' => $dept],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_ops_incidents WHERE id = :id LIMIT 1', ['id' => $id]) ?? [];
    }

    /**
     * @return array<string, mixed>
     */
    public static function createPostmortem(Database $db, array $ctx, array $payload, Request $request): array
    {
        $incidentId = trim((string)($payload['incident_id'] ?? ''));
        if ($incidentId === '') {
            Response::error('incident_id is required.', 422);
        }
        $incident = $db->fetchOne('SELECT * FROM hacos_ops_incidents WHERE id = :id LIMIT 1', ['id' => $incidentId]);
        if (!$incident) {
            Response::notFound('Linked incident not found.');
        }

        $dept = (string)$incident['department_code'];
        HacosPermissionService::requirePermission($ctx, 'hacos.incidents.manage', $db, $request, $dept);

        $title = trim((string)($payload['title'] ?? ('Postmortem: ' . $incident['title'])));
        $rootCause = trim((string)($payload['root_cause_summary'] ?? ''));
        $impact = trim((string)($payload['impact_summary'] ?? ''));
        $actionItems = is_array($payload['action_items'] ?? null) ? $payload['action_items'] : [];
        if ($rootCause === '' || $impact === '') {
            Response::error('root_cause_summary and impact_summary are required.', 422);
        }

        $pmId = self::newId('hop');
        $pmCode = 'PM-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
        $now = gmdate('Y-m-d H:i:s');

        $db->execute(
            'INSERT INTO hacos_ops_postmortems (id, postmortem_code, incident_id, title, department_code, root_cause_summary, impact_summary, action_items_json, blameless_verified, status, author_user_id, published_at)
             VALUES (:id, :code, :iid, :t, :dept, :rc, :imp, :acts, 1, "published", :uid, :pat)',
            [
                'id' => $pmId,
                'code' => $pmCode,
                'iid' => $incidentId,
                't' => substr($title, 0, 180),
                'dept' => $dept,
                'rc' => $rootCause,
                'imp' => $impact,
                'acts' => json_encode($actionItems, JSON_UNESCAPED_UNICODE) ?: '[]',
                'uid' => $ctx['user_id'],
                'pat' => $now,
            ]
        );
        $db->execute('UPDATE hacos_ops_incidents SET postmortem_id = :pmid WHERE id = :iid', ['pmid' => $pmId, 'iid' => $incidentId]);

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_OPS_POSTMORTEM_PUBLISHED',
            'ops_postmortem',
            $pmId,
            ['incident_id' => $incidentId, 'postmortem_code' => $pmCode],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_ops_postmortems WHERE id = :id LIMIT 1', ['id' => $pmId]) ?? [];
    }

    /**
     * @return array<string, mixed>
     */
    public static function createChangeRecord(Database $db, array $ctx, array $payload, Request $request): array
    {
        $dept = self::cleanDept($payload['department_code'] ?? null, 'TECH');
        HacosPermissionService::requirePermission($ctx, 'hacos.changes.manage', $db, $request, $dept);

        $title = trim((string)($payload['title'] ?? ''));
        $changeType = strtolower(trim((string)($payload['change_type'] ?? 'config')));
        $env = strtolower(trim((string)($payload['target_environment'] ?? 'staging')));
        $risk = strtolower(trim((string)($payload['risk_level'] ?? 'medium')));
        $rollback = trim((string)($payload['rollback_plan'] ?? ''));
        $evidence = trim((string)($payload['verification_evidence'] ?? ''));

        if ($title === '') {
            Response::error('title is required.', 422);
        }
        if (!in_array($changeType, self::ALLOWED_CHANGE_TYPES, true)) {
            Response::error('Invalid change_type.', 422);
        }
        if (!in_array($env, self::ALLOWED_ENVS, true)) {
            Response::error('Invalid target_environment.', 422);
        }
        if (!in_array($risk, self::ALLOWED_RISKS, true)) {
            Response::error('Invalid risk_level.', 422);
        }
        if (strlen($rollback) < 10) {
            Response::error('A clear rollback_plan (>= 10 characters) is mandatory for every change record.', 422, [], 'ROLLBACK_PLAN_REQUIRED');
        }

        $requiresApproval = ($env === 'production' || $changeType === 'migration' || in_array($risk, ['high', 'critical'], true));
        $tier = ($env === 'production' || $risk === 'critical') ? 4 : 3;
        $changeId = self::newId('hcr');
        $changeCode = 'CHG-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));

        $approvalId = null;
        $approvalStatus = 'not_required';
        $status = 'approved';

        if ($requiresApproval) {
            $approvalId = Security::generateUuid();
            $approvalCode = 'APR-CHG-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
            $snapshotPayload = ['change_id' => $changeId, 'change_code' => $changeCode, 'target_environment' => $env, 'change_type' => $changeType, 'title' => $title];
            $payloadJson = HacosApprovalService::canonicalJson($snapshotPayload);
            $payloadSha = hash('sha256', $payloadJson);
            $auditRef = AdminAuditService::resolveRequestReference($request);
            $expiresAt = gmdate('Y-m-d H:i:s', time() + (72 * 3600));
            $reqRole = $tier >= 4 ? 'ceo' : 'chief_of_staff';
            $reasonText = substr("Change Approval ({$env}): {$title} | Rollback: {$rollback}", 0, 500);

            $db->execute(
                'INSERT INTO hacos_approvals
                 (id, approval_code, tier, action_type, resource_type, resource_id, department_code, country_code, risk_level, reason, requested_by_type, requested_by_user_id, required_role, payload_snapshot_json, payload_sha256, status, expires_at, audit_ref)
                 VALUES (:id, :acode, :tier, "ops_change_control", "ops_change_record", :rid, :dept, :cc, :risk, :reason, "human", :uid, :rrole, :pjson, :psha, "pending", :exp, :aref)',
                [
                    'id' => $approvalId,
                    'acode' => $approvalCode,
                    'tier' => $tier,
                    'rid' => $changeId,
                    'dept' => $dept,
                    'cc' => substr((string)($ctx['country_scope'] ?? 'NG'), 0, 2),
                    'risk' => $risk,
                    'reason' => $reasonText,
                    'uid' => $ctx['user_id'] ?? null,
                    'rrole' => $reqRole,
                    'pjson' => $payloadJson,
                    'psha' => $payloadSha,
                    'exp' => $expiresAt,
                    'aref' => $auditRef,
                ]
            );
            $db->execute(
                'INSERT INTO hacos_approval_history (id, approval_id, from_status, to_status, actor_type, actor_user_id, note, audit_ref)
                 VALUES (:id, :aid, NULL, "pending", "human", :auid, :note, :aref)',
                [
                    'id' => Security::generateUuid(),
                    'aid' => $approvalId,
                    'auid' => $ctx['user_id'] ?? null,
                    'note' => $reasonText,
                    'aref' => $auditRef,
                ]
            );
            $approvalStatus = 'pending';
            $status = 'pending_approval';
        }

        $db->execute(
            'INSERT INTO hacos_change_records (id, change_code, title, change_type, target_environment, risk_level, department_code, rollback_plan, verification_evidence, approval_id, approval_tier, approval_status, status, requested_by_user_id)
             VALUES (:id, :code, :t, :ct, :env, :risk, :dept, :rb, :ev, :aid, :tier, :ast, :st, :uid)',
            [
                'id' => $changeId,
                'code' => $changeCode,
                't' => substr($title, 0, 180),
                'ct' => $changeType,
                'env' => $env,
                'risk' => $risk,
                'dept' => $dept,
                'rb' => $rollback,
                'ev' => $evidence ?: null,
                'aid' => $approvalId,
                'tier' => $requiresApproval ? $tier : 1,
                'ast' => $approvalStatus,
                'st' => $status,
                'uid' => $ctx['user_id'],
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_OPS_CHANGE_CREATED',
            'ops_change_record',
            $changeId,
            ['change_code' => $changeCode, 'target_environment' => $env, 'approval_status' => $approvalStatus],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_change_records WHERE id = :id LIMIT 1', ['id' => $changeId]) ?? [];
    }

    /**
     * @return array<string, mixed>
     */
    public static function transitionChangeRecord(Database $db, array $ctx, string $changeId, array $payload, Request $request): array
    {
        $existing = $db->fetchOne('SELECT * FROM hacos_change_records WHERE id = :id LIMIT 1', ['id' => $changeId]);
        if (!$existing) {
            Response::notFound('Change record not found.');
        }
        HacosPermissionService::requirePermission($ctx, 'hacos.changes.manage', $db, $request, (string)$existing['department_code']);

        $action = strtolower(trim((string)($payload['action'] ?? 'execute')));
        if ($action === 'approve') {
            if (!empty($existing['approval_id'])) {
                $note = substr(trim((string)($payload['decision_note'] ?? 'Approved operational change record')), 0, 500);
                HacosApprovalService::decideApproval(
                    $db,
                    $ctx,
                    (string)$existing['approval_id'],
                    ['decision' => 'approved', 'note' => $note],
                    $request
                );
            } elseif (!empty($existing['requested_by_user_id']) && (string)$existing['requested_by_user_id'] === (string)$ctx['user_id'] && empty($ctx['is_primary_superadmin'])) {
                HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_SELF_APPROVAL_BLOCKED', 'ops_change_record', $changeId, ['action' => 'approve'], 'denied', $request);
                Response::error('Security policy blocks self-approval of your own change request.', 403, [], 'SELF_APPROVAL_FORBIDDEN');
            }
            $db->execute('UPDATE hacos_change_records SET approval_status = "approved", status = "approved" WHERE id = :id', ['id' => $changeId]);
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_OPS_CHANGE_TRANSITIONED', 'ops_change_record', $changeId, ['action' => 'approve', 'status' => 'approved'], 'success', $request, (string)$existing['department_code']);
        } elseif ($action === 'execute') {
            $approvalStatus = (string)$existing['approval_status'];
            if (!empty($existing['approval_id'])) {
                $chk = HacosApprovalService::assertExecutableApproval($db, (string)$existing['approval_id'], (string)$existing['department_code'], null, 'ops_change_control');
                if (empty($chk['ok'])) {
                    $code = (string)($chk['code'] ?? 'CHANGE_APPROVAL_REQUIRED');
                    if ($code === 'APPROVAL_NOT_APPROVED') {
                        Response::error(
                            'Change requires approved Tier 3/4 governance authorization before execution.',
                            403,
                            ['approval_id' => $existing['approval_id']],
                            'CHANGE_APPROVAL_REQUIRED'
                        );
                    }
                    Response::error(
                        (string)($chk['message'] ?? 'Change approval verification failed.'),
                        $code === 'APPROVAL_PAYLOAD_TAMPERED' ? 409 : 403,
                        ['approval_id' => $existing['approval_id']],
                        $code
                    );
                }
                $approvalStatus = 'approved';
            } elseif ($approvalStatus !== 'not_required' && $approvalStatus !== 'approved') {
                Response::error(
                    'Change requires approved Tier 3/4 governance authorization before execution.',
                    403,
                    ['approval_id' => $existing['approval_id']],
                    'CHANGE_APPROVAL_REQUIRED'
                );
            }
            $db->execute('UPDATE hacos_change_records SET status = "executed", approval_status = :ast, executed_at = :dt WHERE id = :id', [
                'ast' => $approvalStatus,
                'dt' => gmdate('Y-m-d H:i:s'),
                'id' => $changeId,
            ]);
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_OPS_CHANGE_TRANSITIONED', 'ops_change_record', $changeId, ['action' => 'execute', 'status' => 'executed'], 'success', $request, (string)$existing['department_code']);
        } elseif ($action === 'rollback') {
            $db->execute('UPDATE hacos_change_records SET status = "rolled_back" WHERE id = :id', ['id' => $changeId]);
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_OPS_CHANGE_TRANSITIONED', 'ops_change_record', $changeId, ['action' => 'rollback', 'status' => 'rolled_back'], 'success', $request, (string)$existing['department_code']);
        } else {
            Response::error('Invalid change action. Use approve, execute, or rollback.', 422);
        }

        return $db->fetchOne('SELECT * FROM hacos_change_records WHERE id = :id LIMIT 1', ['id' => $changeId]) ?? [];
    }

    /**
     * @return array<string, mixed>
     */
    public static function saveReleaseRecord(Database $db, array $ctx, array $payload, Request $request): array
    {
        $dept = self::cleanDept($payload['department_code'] ?? null, 'TECH');
        HacosPermissionService::requirePermission($ctx, 'hacos.ops.manage', $db, $request, $dept);

        $versionTag = trim((string)($payload['version_tag'] ?? ''));
        $env = strtolower(trim((string)($payload['target_environment'] ?? 'staging')));
        $status = strtolower(trim((string)($payload['status'] ?? 'staged')));
        $summary = trim((string)($payload['test_suite_summary'] ?? ''));
        $passed = (int)($payload['tests_passed_count'] ?? 0);
        $failed = (int)($payload['tests_failed_count'] ?? 0);
        $changeId = trim((string)($payload['change_record_id'] ?? '')) ?: null;
        $snapRef = trim((string)($payload['rollback_snapshot_ref'] ?? '')) ?: null;

        if ($versionTag === '' || $summary === '') {
            Response::error('version_tag and test_suite_summary are required.', 422);
        }
        if (!in_array($env, ['staging', 'production'], true)) {
            Response::error('target_environment must be staging or production.', 422);
        }
        if (!in_array($status, self::ALLOWED_RELEASE_STATUSES, true)) {
            Response::error('Invalid release status.', 422);
        }
        if (in_array($status, ['verified', 'approved', 'released'], true) && ($failed > 0 || $passed <= 0)) {
            Response::error('Releases cannot be verified or released when tests fail or zero tests ran.', 422, [], 'FAILED_TESTS_BLOCK_RELEASE');
        }
        if ($env === 'production' && in_array($status, ['approved', 'released'], true)) {
            $chg = $changeId ? $db->fetchOne('SELECT id, approval_status, status FROM hacos_change_records WHERE id = :id LIMIT 1', ['id' => $changeId]) : null;
            if (!$chg || !in_array((string)$chg['approval_status'], ['approved'], true)) {
                Response::error('Production releases require a linked Tier-4 approved change record.', 403, [], 'PRODUCTION_RELEASE_REQUIRES_APPROVED_CHANGE');
            }
        }

        $relId = self::newId('hrr');
        $relCode = 'REL-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
        $db->execute(
            'INSERT INTO hacos_release_records (id, release_code, version_tag, target_environment, change_record_id, department_code, test_suite_summary, tests_passed_count, tests_failed_count, rollback_snapshot_ref, status, released_by_user_id, released_at)
             VALUES (:id, :code, :ver, :env, :cid, :dept, :ts, :tp, :tf, :sr, :st, :uid, :rat)',
            [
                'id' => $relId,
                'code' => $relCode,
                'ver' => substr($versionTag, 0, 64),
                'env' => $env,
                'cid' => $changeId,
                'dept' => $dept,
                'ts' => $summary,
                'tp' => $passed,
                'tf' => $failed,
                'sr' => $snapRef,
                'st' => $status,
                'uid' => $ctx['user_id'],
                'rat' => $status === 'released' ? gmdate('Y-m-d H:i:s') : null,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_OPS_RELEASE_RECORDED',
            'ops_release_record',
            $relId,
            ['release_code' => $relCode, 'version_tag' => $versionTag, 'target_environment' => $env, 'status' => $status],
            'success',
            $request
        );

        return $db->fetchOne('SELECT * FROM hacos_release_records WHERE id = :id LIMIT 1', ['id' => $relId]) ?? [];
    }

    /**
     * @return array<string, mixed>
     */
    public static function saveOrCompletePeriodicReview(Database $db, array $ctx, array $payload, ?string $reviewId, Request $request): array
    {
        $dept = self::cleanDept($payload['department_code'] ?? null, 'OPS');
        HacosPermissionService::requirePermission($ctx, 'hacos.ops.manage', $db, $request, $dept);

        if ($reviewId) {
            $existing = $db->fetchOne('SELECT * FROM hacos_periodic_reviews WHERE id = :id LIMIT 1', ['id' => $reviewId]);
            if (!$existing) {
                Response::notFound('Periodic review record not found.');
            }
            HacosPermissionService::assertDepartmentScope($ctx, (string)$existing['department_code'], $db, $request);
            $cadenceDays = max(1, (int)($existing['cadence_days'] ?? 30));
            $notes = trim((string)($payload['findings_notes'] ?? $existing['findings_notes'] ?? 'Completed'));
            $now = gmdate('Y-m-d H:i:s');
            $nextDue = gmdate('Y-m-d H:i:s', time() + ($cadenceDays * 86400));

            $db->execute(
                'UPDATE hacos_periodic_reviews SET status = "completed", findings_notes = :notes, last_completed_at = :lca, next_due_at = :nda, completed_by_user_id = :uid WHERE id = :id',
                ['notes' => $notes, 'lca' => $now, 'nda' => $nextDue, 'uid' => $ctx['user_id'], 'id' => $reviewId]
            );
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_OPS_PERIODIC_REVIEW_COMPLETED',
                'ops_periodic_review',
                $reviewId,
                ['review_code' => $existing['review_code'], 'next_due_at' => $nextDue],
                'success',
                $request
            );
            return $db->fetchOne('SELECT * FROM hacos_periodic_reviews WHERE id = :id LIMIT 1', ['id' => $reviewId]) ?? [];
        }

        $title = trim((string)($payload['title'] ?? ''));
        $reviewType = strtolower(trim((string)($payload['review_type'] ?? 'access_audit')));
        $cadenceDays = max(1, min(365, (int)($payload['cadence_days'] ?? 30)));
        if ($title === '') {
            Response::error('title is required.', 422);
        }
        if (!in_array($reviewType, self::ALLOWED_REVIEW_TYPES, true)) {
            Response::error('Invalid review_type.', 422);
        }

        $id = self::newId('hpr');
        $code = 'REV-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
        $nextDue = gmdate('Y-m-d H:i:s', time() + ($cadenceDays * 86400));
        $db->execute(
            'INSERT INTO hacos_periodic_reviews (id, review_code, review_type, title, department_code, owner_role, cadence_days, next_due_at, status, findings_notes)
             VALUES (:id, :code, :rt, :t, :dept, :orole, :cd, :nda, "scheduled", :notes)',
            [
                'id' => $id,
                'code' => $code,
                'rt' => $reviewType,
                't' => substr($title, 0, 180),
                'dept' => $dept,
                'orole' => substr(trim((string)($payload['owner_role'] ?? 'chief_of_staff')), 0, 64),
                'cd' => $cadenceDays,
                'nda' => $nextDue,
                'notes' => trim((string)($payload['findings_notes'] ?? '')) ?: null,
            ]
        );
        return $db->fetchOne('SELECT * FROM hacos_periodic_reviews WHERE id = :id LIMIT 1', ['id' => $id]) ?? [];
    }
}
