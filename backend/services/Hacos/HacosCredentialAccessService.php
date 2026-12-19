<?php
/**
 * @file HacosCredentialAccessService.php
 * HACOS Phase AC-3 — CEO-Controlled Credential Access, Temporary Scoped Grants,
 * Approval Queue, Secret-Free Audit Ledger & MR CRIS Developer Authority Exception.
 *
 * NON-NEGOTIABLE SECURITY CONTRACT:
 * 1. MR CRIS (AIDEV / DEV) may inspect approved config metadata & integration status,
 *    request temporary task-scoped credentials, and execute ONLY CEO-approved operations
 *    through secret references — NEVER receiving raw secret values.
 * 2. MR CRIS login_blocked = true remains permanently enforced (cannot authenticate interactively).
 * 3. Every credential access request requires explicit CEO approval (approve / restrict / reject).
 * 4. Grants are strictly scoped (identity, category, secret_ref_ids, environment, access_level,
 *    task_reference, expiry) and revocable instantaneously by the CEO.
 * 5. Hard-boundary operations (wallet mutations, transfers, ledgers, customer KYC edits,
 *    role/policy self-escalation, full .env browsing/download, unrestricted shell/SFTP/SSH,
 *    raw secret disclosure) are unconditionally blocked even if a grant exists.
 * 6. Zero plaintext secrets are stored, logged, or returned anywhere.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use Throwable;

class HacosCredentialAccessService
{
    public const IDENTITY_TYPES = ['human_user', 'ai_employee', 'service_identity'];
    public const ENVIRONMENTS = ['local', 'staging', 'production'];
    public const ACCESS_LEVELS = ['metadata_only', 'read_status', 'use_only', 'scoped_ops'];

    public const ACCESS_LEVEL_RANK = [
        'none' => 0,
        'metadata_only' => 1,
        'read_status' => 2,
        'use_only' => 3,
        'scoped_ops' => 4,
    ];

    /**
     * Hard-blocked operations that NO AI employee (including MR CRIS) or credential grant
     * may ever execute through this mechanism.
     */
    public const BLOCKED_BOUNDARY_OPERATIONS = [
        'wallet_balance_change',
        'wallet_credit',
        'wallet_debit',
        'financial_transfer',
        'bank_payout',
        'customer_refund',
        'payment_record_edit',
        'accounting_ledger_edit',
        'customer_identity_edit',
        'kyc_record_edit',
        'role_permission_change',
        'ceo_policy_override',
        'appoint_ceo',
        'revoke_ceo',
        'env_full_read',
        'env_download',
        'unrestricted_shell',
        'unrestricted_sftp',
        'unrestricted_ssh',
        'return_raw_secret',
        'export_raw_secrets',
        'rotate_api_keys',
        'modify_system_credentials',
    ];

    /** Operations mapped to minimum required access level. */
    private const OPERATION_MIN_LEVEL = [
        'inspect_metadata' => 'metadata_only',
        'check_integration_status' => 'read_status',
        'run_diagnostic_probe' => 'read_status',
        'execute_approved_provider_check' => 'use_only',
        'execute_approved_dev_tool' => 'scoped_ops',
        'trigger_staging_diagnostic' => 'scoped_ops',
    ];

    /**
     * Identifies MR CRIS (internal AI developer employee AIDEV / DEV).
     */
    public static function isMrCrisIdentity(Database $db, string $identityType, string $identityId, string $label = ''): bool
    {
        if ($identityType !== 'ai_employee') {
            return false;
        }
        $idUpper = strtoupper(trim($identityId));
        $labelUpper = strtoupper(trim($label));
        if (
            in_array($idUpper, ['AIDEV', 'MR_CRIS', 'MR-CRIS', 'MRCRIS', 'AIE_E00A6CE5F3687C'], true)
            || str_contains($labelUpper, 'MR CRIS')
            || str_contains($labelUpper, 'AIDEV')
        ) {
            return true;
        }

        try {
            $row = $db->fetchOne(
                'SELECT employee_code, display_name, department_code FROM hacos_ai_employees
                 WHERE id = :id OR UPPER(employee_code) = :code LIMIT 1',
                ['id' => $identityId, 'code' => $idUpper]
            );
            if ($row) {
                $code = strtoupper((string)($row['employee_code'] ?? ''));
                $name = strtoupper((string)($row['display_name'] ?? ''));
                return $code === 'AIDEV' || str_contains($name, 'MR CRIS') || str_contains($name, 'AIDEV');
            }
        } catch (Throwable) {
        }
        return false;
    }

    /**
     * Returns the explicit, enforceable MR CRIS developer authority profile.
     * @return array<string, mixed>
     */
    public static function getMrCrisProfile(Database $db): array
    {
        $record = null;
        try {
            $record = $db->fetchOne(
                'SELECT id, employee_code, display_name, department_code, status
                 FROM hacos_ai_employees
                 WHERE UPPER(employee_code) = "AIDEV" OR UPPER(display_name) LIKE "%MR CRIS%"
                 ORDER BY CASE WHEN status = "active" THEN 0 ELSE 1 END, created_at ASC
                 LIMIT 1'
            );
        } catch (Throwable) {
        }

        return [
            'identity_type' => 'ai_employee',
            'identity_id' => $record['id'] ?? 'aie_e00a6ce5f3687c',
            'employee_code' => $record['employee_code'] ?? 'AIDEV',
            'display_name' => $record['display_name'] ?? 'MR CRIS (Internal AI Developer)',
            'department_code' => $record['department_code'] ?? 'DEV',
            'status' => $record['status'] ?? 'active',
            'is_developer_exception' => true,
            'login_blocked' => true,
            'can_inspect_approved_metadata' => true,
            'can_request_task_credentials' => true,
            'requires_ceo_approval_before_use' => true,
            'raw_secret_exposure_allowed' => false,
            'env_full_access_allowed' => false,
            'unrestricted_shell_sftp_ssh_allowed' => false,
            'financial_mutations_allowed' => false,
            'customer_kyc_edits_allowed' => false,
            'privilege_escalation_allowed' => false,
            'approved_tools' => [
                'inspect_metadata',
                'check_integration_status',
                'run_diagnostic_probe',
                'execute_approved_provider_check',
                'execute_approved_dev_tool',
                'trigger_staging_diagnostic',
            ],
            'hard_blocked_operations' => self::BLOCKED_BOUNDARY_OPERATIONS,
        ];
    }

    /**
     * Marks any overdue pending requests or active grants as expired immediately.
     */
    public static function expireOverdueRecords(Database $db): array
    {
        $expiredReqs = 0;
        $expiredGrants = 0;
        try {
            $expiredReqs = $db->execute(
                'UPDATE hacos_credential_access_requests
                 SET status = "expired", updated_at = NOW()
                 WHERE status = "pending" AND expires_at <= NOW()'
            );
            $expiredGrants = $db->execute(
                'UPDATE hacos_credential_grants
                 SET status = "expired", updated_at = NOW()
                 WHERE status = "active" AND expires_at <= NOW()'
            );
        } catch (Throwable) {
        }
        return ['expired_requests' => $expiredReqs, 'expired_grants' => $expiredGrants];
    }

    /**
     * Full CEO/Admin overview of AC-3 credential governance.
     * @return array<string, mixed>
     */
    public static function getOverview(Database $db, array $ctx, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.identity.view', $db, $request);
        self::expireOverdueRecords($db);

        $categories = $db->fetchAll(
            'SELECT * FROM hacos_credential_categories ORDER BY risk_tier = "critical" DESC, display_name ASC'
        );
        foreach ($categories as &$cat) {
            $cat['env_vars'] = self::decodeJsonArray($cat['env_vars_json'] ?? '[]');
            $cat['requires_ceo_approval'] = !empty($cat['requires_ceo_approval']);
            $cat['mr_cris_eligible'] = !empty($cat['mr_cris_eligible']);
            unset($cat['env_vars_json']);
        }
        unset($cat);

        $requests = $db->fetchAll(
            'SELECT r.*,
                    ru.full_name AS requested_by_name,
                    du.full_name AS decided_by_name
             FROM hacos_credential_access_requests r
             LEFT JOIN users ru ON ru.id = r.requested_by_user_id
             LEFT JOIN users du ON du.id = r.decided_by_user_id
             ORDER BY FIELD(r.status, "pending", "restricted_approved", "approved", "rejected", "expired", "cancelled"), r.created_at DESC
             LIMIT 120'
        );
        foreach ($requests as &$req) {
            $req = self::normalizeRequestRow($req);
        }
        unset($req);

        $grants = $db->fetchAll(
            'SELECT g.*,
                    gu.full_name AS granted_by_name,
                    cu.full_name AS approved_by_ceo_name,
                    rv.full_name AS revoked_by_name
             FROM hacos_credential_grants g
             LEFT JOIN users gu ON gu.id = g.granted_by_user_id
             LEFT JOIN users cu ON cu.id = g.approved_by_ceo_user_id
             LEFT JOIN users rv ON rv.id = g.revoked_by_user_id
             ORDER BY FIELD(g.status, "active", "expired", "revoked"), g.expires_at DESC
             LIMIT 150'
        );
        foreach ($grants as &$gr) {
            $gr = self::normalizeGrantRow($gr);
        }
        unset($gr);

        $history = $db->fetchAll(
            'SELECT l.*,
                    au.full_name AS actor_name,
                    cu.full_name AS approver_name
             FROM hacos_credential_usage_logs l
             LEFT JOIN users au ON au.id = l.actor_user_id
             LEFT JOIN users cu ON cu.id = l.approver_user_id
             ORDER BY l.created_at DESC
             LIMIT 150'
        );

        $pendingCount = count(array_filter($requests, static fn($r) => ($r['status'] ?? '') === 'pending'));
        $activeGrantCount = count(array_filter($grants, static fn($g) => ($g['status'] ?? '') === 'active'));
        $deniedCount = count(array_filter($history, static fn($h) => ($h['outcome'] ?? '') !== 'allowed'));

        $identities = self::listAssignableIdentities($db);

        return [
            'summary' => [
                'pending_requests' => $pendingCount,
                'active_grants' => $activeGrantCount,
                'total_categories' => count($categories),
                'total_secret_references' => count(HacosSecretReferenceService::getCatalogMetadata()),
                'denied_attempts_recent' => $deniedCount,
                'zero_raw_secrets_exposed' => true,
            ],
            'mr_cris_profile' => self::getMrCrisProfile($db),
            'categories' => $categories,
            'secret_references' => HacosSecretReferenceService::getCatalogMetadata(),
            'requests' => $requests,
            'grants' => $grants,
            'history' => $history,
            'assignable_identities' => $identities,
            'blocked_boundary_operations' => self::BLOCKED_BOUNDARY_OPERATIONS,
        ];
    }

    /**
     * Submit a task-scoped credential access request (for MR CRIS or another authorized identity).
     * Requires explicit CEO approval before any grant becomes active.
     * @return array<string, mixed>
     */
    public static function createRequest(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.identity.view', $db, $request);

        $identityType = strtolower(trim((string)($payload['requester_identity_type'] ?? 'ai_employee')));
        $identityId = trim((string)($payload['requester_identity_id'] ?? ''));
        $identityLabel = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['requester_label'] ?? '')));
        $taskRef = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['task_reference'] ?? '')));
        $categoryKey = strtolower(trim((string)($payload['category_key'] ?? '')));
        $justification = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['justification'] ?? '')));
        $affectedSystem = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['affected_system'] ?? '')));
        $environment = strtolower(trim((string)($payload['environment'] ?? 'staging')));
        $accessLevel = strtolower(trim((string)($payload['requested_access_level'] ?? 'read_status')));
        $durationMinutes = max(5, min(1440, (int)($payload['requested_duration_minutes'] ?? 60)));
        $rawRefs = is_array($payload['secret_ref_ids'] ?? null) ? $payload['secret_ref_ids'] : [];

        if (!in_array($identityType, self::IDENTITY_TYPES, true)) {
            Response::error('Invalid requester identity type.', 422, [], 'INVALID_IDENTITY_TYPE');
        }
        if ($identityId === '' || $taskRef === '' || $categoryKey === '' || $justification === '' || $affectedSystem === '') {
            Response::error(
                'Task reference, identity, category, affected system, and justification are required.',
                422,
                [],
                'MISSING_REQUEST_FIELDS'
            );
        }
        if (!in_array($environment, self::ENVIRONMENTS, true)) {
            Response::error('Environment must be local, staging, or production.', 422, [], 'INVALID_ENVIRONMENT');
        }
        if (!in_array($accessLevel, self::ACCESS_LEVELS, true)) {
            Response::error('Invalid requested access level.', 422, [], 'INVALID_ACCESS_LEVEL');
        }

        // Prevent accidental raw secrets in submitted justification/label
        $rawJustification = (string)($payload['justification'] ?? '');
        if (HacosSecretReferenceService::containsRawSecretPattern($rawJustification)) {
            self::logUsage(
                $db,
                null,
                null,
                $identityType,
                $identityId,
                $identityLabel ?: $identityId,
                (string)($ctx['user']['id'] ?? ''),
                null,
                $categoryKey,
                null,
                $environment,
                'submit_request_secret_redacted',
                $taskRef,
                'denied_secret_exposure',
                'Blocked request payload containing potential raw secret material.'
            );
            Response::error(
                'Raw secret values must never be submitted in credential access requests. Use secret reference IDs only.',
                422,
                [],
                'RAW_SECRET_IN_REQUEST_BLOCKED'
            );
        }

        $category = $db->fetchOne('SELECT * FROM hacos_credential_categories WHERE category_key = ? LIMIT 1', [$categoryKey]);
        if (!$category) {
            Response::error('Unknown credential category.', 404, [], 'CATEGORY_NOT_FOUND');
        }

        // Check MR CRIS eligibility ceiling
        $isMrCris = self::isMrCrisIdentity($db, $identityType, $identityId, $identityLabel);
        if ($identityType === 'ai_employee') {
            if (!$isMrCris && empty($ctx['is_ceo'])) {
                Response::error(
                    'Only MR CRIS (AIDEV/DEV) or CEO-initiated requests may request credential access for an AI employee.',
                    403,
                    [],
                    'AI_CREDENTIAL_REQUEST_RESTRICTED'
                );
            }
            if ($isMrCris) {
                if (empty($category['mr_cris_eligible'])) {
                    Response::error('This credential category is not eligible for MR CRIS access.', 403, [], 'MR_CRIS_CATEGORY_BLOCKED');
                }
                $maxLvl = (string)($category['mr_cris_max_level'] ?? 'none');
                if ((self::ACCESS_LEVEL_RANK[$accessLevel] ?? 99) > (self::ACCESS_LEVEL_RANK[$maxLvl] ?? 0)) {
                    Response::error(
                        "MR CRIS cannot exceed '{$maxLvl}' for category '{$categoryKey}'.",
                        403,
                        ['max_allowed_level' => $maxLvl],
                        'MR_CRIS_LEVEL_CEILING_EXCEEDED'
                    );
                }
            }
        }

        // Validate secret references strictly belong to the requested category
        $validRefs = self::sanitizeSecretRefsForCategory($categoryKey, $rawRefs);
        if ($identityLabel === '') {
            $identityLabel = $isMrCris ? 'MR CRIS (AIDEV/DEV)' : $identityId;
        }

        $id = 'creq_' . substr(str_replace('-', '', Security::generateUuid()), 0, 20);
        $code = 'ACR-' . strtoupper(substr(str_replace('-', '', Security::generateUuid()), 0, 8));
        $expiresAt = gmdate('Y-m-d H:i:s', time() + (24 * 3600));

        $db->execute(
            'INSERT INTO hacos_credential_access_requests
                (id, request_code, requester_identity_type, requester_identity_id, requester_label,
                 requested_by_user_id, task_reference, category_key, secret_ref_ids_json,
                 justification, affected_system, environment, requested_access_level,
                 requested_duration_minutes, status, expires_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, "pending", ?)',
            [
                $id,
                $code,
                $identityType,
                $identityId,
                substr($identityLabel, 0, 160),
                (string)($ctx['user']['id'] ?? ''),
                substr($taskRef, 0, 120),
                $categoryKey,
                json_encode($validRefs),
                substr($justification, 0, 2000),
                substr($affectedSystem, 0, 160),
                $environment,
                $accessLevel,
                $durationMinutes,
                $expiresAt,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_CREDENTIAL_REQUEST_CREATED',
            'credential_request',
            $id,
            [
                'request_code' => $code,
                'identity_type' => $identityType,
                'identity_id' => $identityId,
                'category_key' => $categoryKey,
                'environment' => $environment,
                'requested_access_level' => $accessLevel,
                'requested_duration_minutes' => $durationMinutes,
                'secret_ref_ids' => $validRefs,
                'task_reference' => $taskRef,
            ],
            'success',
            $request
        );

        $row = $db->fetchOne('SELECT * FROM hacos_credential_access_requests WHERE id = ? LIMIT 1', [$id]);
        return self::normalizeRequestRow($row ?: ['id' => $id]);
    }

    /**
     * CEO decision on a pending credential request: approve, restrict_approve, or reject.
     * @return array<string, mixed>
     */
    public static function decideRequest(Database $db, array $ctx, string $requestId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'credential_access_decision');
        self::expireOverdueRecords($db);

        $req = $db->fetchOne('SELECT * FROM hacos_credential_access_requests WHERE id = ? LIMIT 1', [$requestId]);
        if (!$req) {
            Response::error('Credential access request not found.', 404, [], 'REQUEST_NOT_FOUND');
        }
        if (($req['status'] ?? '') !== 'pending') {
            Response::error(
                'This credential request is no longer pending (current status: ' . ($req['status'] ?? 'unknown') . ').',
                409,
                ['current_status' => $req['status'] ?? 'unknown'],
                'REQUEST_NOT_PENDING'
            );
        }

        $decision = strtolower(trim((string)($payload['decision'] ?? '')));
        if (!in_array($decision, ['approve', 'restrict_approve', 'reject'], true)) {
            Response::error('Decision must be approve, restrict_approve, or reject.', 422, [], 'INVALID_DECISION');
        }

        $note = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['decision_note'] ?? '')));
        $ceoUserId = (string)($ctx['user']['id'] ?? '');
        $nowSql = gmdate('Y-m-d H:i:s');

        if ($decision === 'reject') {
            $db->execute(
                'UPDATE hacos_credential_access_requests
                 SET status = "rejected", decided_by_user_id = ?, decision_note = ?, decided_at = ?, updated_at = NOW()
                 WHERE id = ?',
                [$ceoUserId, substr($note, 0, 1000), $nowSql, $requestId]
            );
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_CREDENTIAL_REQUEST_REJECTED',
                'credential_request',
                $requestId,
                ['request_code' => $req['request_code'], 'decision_note' => $note],
                'success',
                $request
            );
            $updated = $db->fetchOne('SELECT * FROM hacos_credential_access_requests WHERE id = ? LIMIT 1', [$requestId]);
            return ['request' => self::normalizeRequestRow($updated ?: $req), 'grant' => null];
        }

        // Approve or restrict_approve -> enforce category ceiling for MR CRIS
        $category = $db->fetchOne('SELECT * FROM hacos_credential_categories WHERE category_key = ? LIMIT 1', [$req['category_key']]);
        if (!$category) {
            Response::error('Credential category missing.', 404, [], 'CATEGORY_NOT_FOUND');
        }

        $approvedLevel = strtolower(trim((string)($payload['approved_access_level'] ?? $req['requested_access_level'])));
        if (!in_array($approvedLevel, self::ACCESS_LEVELS, true)) {
            Response::error('Invalid approved access level.', 422, [], 'INVALID_ACCESS_LEVEL');
        }
        $approvedDuration = max(5, min(1440, (int)($payload['approved_duration_minutes'] ?? $req['requested_duration_minutes'])));
        $requestedRefs = self::decodeJsonArray($req['secret_ref_ids_json'] ?? '[]');
        $approvedRefs = is_array($payload['approved_secret_ref_ids'] ?? null)
            ? self::sanitizeSecretRefsForCategory((string)$req['category_key'], $payload['approved_secret_ref_ids'])
            : $requestedRefs;

        $isMrCris = self::isMrCrisIdentity($db, (string)$req['requester_identity_type'], (string)$req['requester_identity_id'], (string)$req['requester_label']);
        if ($isMrCris) {
            $maxLvl = (string)($category['mr_cris_max_level'] ?? 'none');
            if (empty($category['mr_cris_eligible']) || (self::ACCESS_LEVEL_RANK[$approvedLevel] ?? 99) > (self::ACCESS_LEVEL_RANK[$maxLvl] ?? 0)) {
                Response::error(
                    "Approved level '{$approvedLevel}' exceeds MR CRIS safety ceiling '{$maxLvl}' for '{$req['category_key']}'.",
                    422,
                    ['max_allowed_level' => $maxLvl],
                    'MR_CRIS_LEVEL_CEILING_EXCEEDED'
                );
            }
        }

        $grant = self::insertGrant($db, [
            'identity_type' => (string)$req['requester_identity_type'],
            'identity_id' => (string)$req['requester_identity_id'],
            'identity_label' => (string)$req['requester_label'],
            'department_code' => $isMrCris ? 'DEV' : null,
            'category_key' => (string)$req['category_key'],
            'secret_ref_ids' => $approvedRefs,
            'environment' => (string)$req['environment'],
            'access_level' => $approvedLevel,
            'task_reference' => (string)$req['task_reference'],
            'request_id' => $requestId,
            'granted_by_user_id' => $ceoUserId,
            'approved_by_ceo_user_id' => $ceoUserId,
            'reason' => $note !== '' ? $note : (string)$req['justification'],
            'duration_minutes' => $approvedDuration,
        ]);

        $newStatus = $decision === 'restrict_approve' ? 'restricted_approved' : 'approved';
        $db->execute(
            'UPDATE hacos_credential_access_requests
             SET status = ?, approved_access_level = ?, approved_duration_minutes = ?,
                 approved_secret_ref_ids_json = ?, decided_by_user_id = ?, decision_note = ?,
                 decided_at = ?, created_grant_id = ?, updated_at = NOW()
             WHERE id = ?',
            [
                $newStatus,
                $approvedLevel,
                $approvedDuration,
                json_encode($approvedRefs),
                $ceoUserId,
                substr($note, 0, 1000),
                $nowSql,
                $grant['id'],
                $requestId,
            ]
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $decision === 'restrict_approve' ? 'HACOS_CREDENTIAL_REQUEST_RESTRICTED_APPROVED' : 'HACOS_CREDENTIAL_REQUEST_APPROVED',
            'credential_grant',
            (string)$grant['id'],
            [
                'request_id' => $requestId,
                'request_code' => $req['request_code'],
                'grant_code' => $grant['grant_code'],
                'identity_type' => $req['requester_identity_type'],
                'identity_id' => $req['requester_identity_id'],
                'category_key' => $req['category_key'],
                'approved_access_level' => $approvedLevel,
                'approved_duration_minutes' => $approvedDuration,
                'secret_ref_ids' => $approvedRefs,
                'expires_at' => $grant['expires_at'],
            ],
            'success',
            $request
        );

        $updated = $db->fetchOne('SELECT * FROM hacos_credential_access_requests WHERE id = ? LIMIT 1', [$requestId]);
        return ['request' => self::normalizeRequestRow($updated ?: $req), 'grant' => $grant];
    }

    /**
     * Direct CEO grant assignment for any human user, AI employee, or service identity.
     * @return array<string, mixed>
     */
    public static function assignGrant(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'credential_grant_assign');

        $identityType = strtolower(trim((string)($payload['identity_type'] ?? '')));
        $identityId = trim((string)($payload['identity_id'] ?? ''));
        $identityLabel = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['identity_label'] ?? '')));
        $departmentCode = strtoupper(trim((string)($payload['department_code'] ?? '')));
        $categoryKey = strtolower(trim((string)($payload['category_key'] ?? '')));
        $environment = strtolower(trim((string)($payload['environment'] ?? 'staging')));
        $accessLevel = strtolower(trim((string)($payload['access_level'] ?? 'read_status')));
        $taskRef = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['task_reference'] ?? '')));
        $reason = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['reason'] ?? '')));
        $durationMinutes = max(5, min(10080, (int)($payload['duration_minutes'] ?? 60)));
        $rawRefs = is_array($payload['secret_ref_ids'] ?? null) ? $payload['secret_ref_ids'] : [];

        if (!in_array($identityType, self::IDENTITY_TYPES, true)) {
            Response::error('Invalid identity type.', 422, [], 'INVALID_IDENTITY_TYPE');
        }
        if ($identityId === '' || $categoryKey === '' || $reason === '') {
            Response::error('Identity, category, and justification reason are required.', 422, [], 'MISSING_GRANT_FIELDS');
        }
        if (!in_array($environment, self::ENVIRONMENTS, true)) {
            Response::error('Environment must be local, staging, or production.', 422, [], 'INVALID_ENVIRONMENT');
        }
        if (!in_array($accessLevel, self::ACCESS_LEVELS, true)) {
            Response::error('Invalid access level.', 422, [], 'INVALID_ACCESS_LEVEL');
        }

        $category = $db->fetchOne('SELECT * FROM hacos_credential_categories WHERE category_key = ? LIMIT 1', [$categoryKey]);
        if (!$category) {
            Response::error('Unknown credential category.', 404, [], 'CATEGORY_NOT_FOUND');
        }

        if ($identityType === 'ai_employee') {
            $isMrCris = self::isMrCrisIdentity($db, $identityType, $identityId, $identityLabel);
            if ($isMrCris) {
                $maxLvl = (string)($category['mr_cris_max_level'] ?? 'none');
                if (empty($category['mr_cris_eligible']) || (self::ACCESS_LEVEL_RANK[$accessLevel] ?? 99) > (self::ACCESS_LEVEL_RANK[$maxLvl] ?? 0)) {
                    Response::error(
                        "MR CRIS cannot exceed '{$maxLvl}' for category '{$categoryKey}'.",
                        422,
                        ['max_allowed_level' => $maxLvl],
                        'MR_CRIS_LEVEL_CEILING_EXCEEDED'
                    );
                }
            } elseif (in_array($accessLevel, ['use_only', 'scoped_ops'], true)) {
                Response::error(
                    'Only MR CRIS (AIDEV/DEV) may hold use_only or scoped_ops credential grants among AI employees.',
                    403,
                    [],
                    'ORDINARY_AI_SCOPED_GRANT_BLOCKED'
                );
            }
        }

        $validRefs = self::sanitizeSecretRefsForCategory($categoryKey, $rawRefs);
        $ceoUserId = (string)($ctx['user']['id'] ?? '');
        $grant = self::insertGrant($db, [
            'identity_type' => $identityType,
            'identity_id' => $identityId,
            'identity_label' => $identityLabel !== '' ? $identityLabel : $identityId,
            'department_code' => $departmentCode !== '' ? $departmentCode : null,
            'category_key' => $categoryKey,
            'secret_ref_ids' => $validRefs,
            'environment' => $environment,
            'access_level' => $accessLevel,
            'task_reference' => $taskRef !== '' ? $taskRef : null,
            'request_id' => null,
            'granted_by_user_id' => $ceoUserId,
            'approved_by_ceo_user_id' => $ceoUserId,
            'reason' => $reason,
            'duration_minutes' => $durationMinutes,
        ]);

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_CREDENTIAL_GRANT_ASSIGNED',
            'credential_grant',
            (string)$grant['id'],
            [
                'grant_code' => $grant['grant_code'],
                'identity_type' => $identityType,
                'identity_id' => $identityId,
                'category_key' => $categoryKey,
                'environment' => $environment,
                'access_level' => $accessLevel,
                'secret_ref_ids' => $validRefs,
                'duration_minutes' => $durationMinutes,
                'expires_at' => $grant['expires_at'],
            ],
            'success',
            $request
        );

        return $grant;
    }

    /**
     * Immediate CEO revocation of an active credential grant.
     * @return array<string, mixed>
     */
    public static function revokeGrant(Database $db, array $ctx, string $grantId, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'credential_grant_revoke');

        $grant = $db->fetchOne('SELECT * FROM hacos_credential_grants WHERE id = ? LIMIT 1', [$grantId]);
        if (!$grant) {
            Response::error('Credential grant not found.', 404, [], 'GRANT_NOT_FOUND');
        }

        $reason = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['reason'] ?? 'Revoked by CEO')));
        $ceoUserId = (string)($ctx['user']['id'] ?? '');
        $nowSql = gmdate('Y-m-d H:i:s');

        $db->execute(
            'UPDATE hacos_credential_grants
             SET status = "revoked", revoked_by_user_id = ?, revoked_reason = ?, revoked_at = ?, updated_at = NOW()
             WHERE id = ?',
            [$ceoUserId, substr($reason, 0, 500), $nowSql, $grantId]
        );

        self::logUsage(
            $db,
            $grantId,
            $grant['request_id'] ?? null,
            (string)$grant['identity_type'],
            (string)$grant['identity_id'],
            (string)$grant['identity_label'],
            $ceoUserId,
            $ceoUserId,
            (string)$grant['category_key'],
            null,
            (string)$grant['environment'],
            'grant_revoked_by_ceo',
            $grant['task_reference'] ?? null,
            'denied_revoked',
            'Grant revoked immediately by CEO: ' . substr($reason, 0, 240)
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_CREDENTIAL_GRANT_REVOKED',
            'credential_grant',
            $grantId,
            ['grant_code' => $grant['grant_code'], 'reason' => $reason],
            'success',
            $request
        );

        $updated = $db->fetchOne('SELECT * FROM hacos_credential_grants WHERE id = ? LIMIT 1', [$grantId]);
        return self::normalizeGrantRow($updated ?: $grant);
    }

    /**
     * Gate and execute an approved credential-backed operation strictly using secret references.
     * NEVER returns raw secret values.
     * @return array<string, mixed>
     */
    public static function executeApprovedOperation(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.identity.view', $db, $request);
        self::expireOverdueRecords($db);

        $identityType = strtolower(trim((string)($payload['identity_type'] ?? 'ai_employee')));
        $identityId = trim((string)($payload['identity_id'] ?? ''));
        $identityLabel = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['identity_label'] ?? $identityId)));
        $categoryKey = strtolower(trim((string)($payload['category_key'] ?? '')));
        $secretRefId = strtolower(trim((string)($payload['secret_ref_id'] ?? '')));
        $environment = strtolower(trim((string)($payload['environment'] ?? 'staging')));
        $operation = strtolower(trim((string)($payload['operation'] ?? '')));
        $taskRef = HacosSecretReferenceService::redactSecretValues(trim((string)($payload['task_reference'] ?? '')));
        $actorUserId = (string)($ctx['user']['id'] ?? '');

        if ($identityId === '' || $categoryKey === '' || $operation === '') {
            Response::error('Identity, category, and operation are required.', 422, [], 'MISSING_EXECUTION_FIELDS');
        }

        // 1. Unconditional hard-boundary guard (blocks financial, KYC, role, .env, shell, raw secret reads)
        if (in_array($operation, self::BLOCKED_BOUNDARY_OPERATIONS, true)) {
            self::logUsage(
                $db, null, null, $identityType, $identityId, $identityLabel, $actorUserId, null,
                $categoryKey, $secretRefId ?: null, in_array($environment, self::ENVIRONMENTS, true) ? $environment : 'production',
                $operation, $taskRef ?: null, 'denied_boundary',
                'Hard-blocked sensitive operation rejected unconditionally.'
            );
            Response::error(
                "Operation '{$operation}' is hard-blocked by AC-3 security policy and cannot be executed.",
                403,
                ['operation' => $operation, 'outcome' => 'denied_boundary'],
                'CREDENTIAL_BOUNDARY_BLOCKED'
            );
        }

        $requiredLevel = self::OPERATION_MIN_LEVEL[$operation] ?? null;
        if ($requiredLevel === null) {
            self::logUsage(
                $db, null, null, $identityType, $identityId, $identityLabel, $actorUserId, null,
                $categoryKey, $secretRefId ?: null, in_array($environment, self::ENVIRONMENTS, true) ? $environment : 'staging',
                $operation, $taskRef ?: null, 'denied_scope',
                'Unrecognized operation rejected by allowlist.'
            );
            Response::error('Operation is not in the approved allowlist.', 403, [], 'OPERATION_NOT_ALLOWLISTED');
        }

        // 2. Find matching grants (check active first, then detect expired / revoked for precise audit)
        $candidates = $db->fetchAll(
            'SELECT * FROM hacos_credential_grants
             WHERE identity_type = ? AND identity_id = ? AND category_key = ?
             ORDER BY FIELD(status, "active", "revoked", "expired"), expires_at DESC
             LIMIT 20',
            [$identityType, $identityId, $categoryKey]
        );

        if (empty($candidates)) {
            self::logUsage(
                $db, null, null, $identityType, $identityId, $identityLabel, $actorUserId, null,
                $categoryKey, $secretRefId ?: null, in_array($environment, self::ENVIRONMENTS, true) ? $environment : 'staging',
                $operation, $taskRef ?: null, 'denied_unapproved',
                'No CEO-approved credential grant found for this identity and category.'
            );
            Response::error('No CEO-approved credential grant exists for this operation.', 403, ['outcome' => 'denied_unapproved'], 'CREDENTIAL_UNAPPROVED');
        }

        $matchingActive = null;
        $sawRevoked = false;
        $sawExpired = false;
        $sawScopeMismatch = false;
        $nowTs = time();

        foreach ($candidates as $cand) {
            $status = (string)($cand['status'] ?? '');
            $expTs = strtotime((string)($cand['expires_at'] ?? '') . ' UTC') ?: 0;
            if ($status === 'revoked') {
                $sawRevoked = true;
                continue;
            }
            if ($status === 'expired' || ($expTs > 0 && $expTs <= $nowTs)) {
                $sawExpired = true;
                continue;
            }
            if ($status !== 'active') {
                continue;
            }
            if (strtolower((string)$cand['environment']) !== $environment) {
                $sawScopeMismatch = true;
                continue;
            }
            $grantLevelRank = self::ACCESS_LEVEL_RANK[(string)$cand['access_level']] ?? 0;
            if ($grantLevelRank < (self::ACCESS_LEVEL_RANK[$requiredLevel] ?? 99)) {
                $sawScopeMismatch = true;
                continue;
            }
            $allowedRefs = self::decodeJsonArray($cand['secret_ref_ids_json'] ?? '[]');
            if ($secretRefId !== '' && !empty($allowedRefs) && !in_array($secretRefId, array_map('strtolower', $allowedRefs), true)) {
                $sawScopeMismatch = true;
                continue;
            }
            $matchingActive = $cand;
            break;
        }

        if ($matchingActive === null) {
            $outcome = $sawScopeMismatch
                ? 'denied_scope'
                : ($sawRevoked ? 'denied_revoked' : ($sawExpired ? 'denied_expired' : 'denied_unapproved'));
            $msg = match ($outcome) {
                'denied_scope' => 'Active grant does not cover the requested environment, access level, or secret reference.',
                'denied_revoked' => 'Credential grant has been revoked by the CEO.',
                'denied_expired' => 'Credential grant has expired and is no longer valid.',
                default => 'No valid CEO-approved credential grant found.',
            };
            self::logUsage(
                $db, null, null, $identityType, $identityId, $identityLabel, $actorUserId, null,
                $categoryKey, $secretRefId ?: null, in_array($environment, self::ENVIRONMENTS, true) ? $environment : 'staging',
                $operation, $taskRef ?: null, $outcome, $msg
            );
            Response::error($msg, 403, ['outcome' => $outcome], strtoupper($outcome));
        }

        // 3. Record authorized use & return strictly secret-free status summary
        $db->execute(
            'UPDATE hacos_credential_grants
             SET last_used_at = NOW(), use_count = use_count + 1, updated_at = NOW()
             WHERE id = ?',
            [$matchingActive['id']]
        );

        $refMeta = $secretRefId !== '' ? HacosSecretReferenceService::getReferenceById($secretRefId) : null;
        $statusLabel = $refMeta !== null ? (string)$refMeta['status'] : 'scoped_category_ready';
        $detail = HacosSecretReferenceService::redactSecretValues(
            sprintf(
                'Authorized %s executed via grant %s (%s/%s). Secret reference status: %s. Raw value withheld.',
                $operation,
                (string)$matchingActive['grant_code'],
                $categoryKey,
                $environment,
                $statusLabel
            )
        );

        self::logUsage(
            $db,
            (string)$matchingActive['id'],
            $matchingActive['request_id'] ?? null,
            $identityType,
            $identityId,
            (string)$matchingActive['identity_label'],
            $actorUserId,
            (string)$matchingActive['approved_by_ceo_user_id'],
            $categoryKey,
            $secretRefId !== '' ? $secretRefId : null,
            $environment,
            $operation,
            $taskRef !== '' ? $taskRef : ($matchingActive['task_reference'] ?? null),
            'allowed',
            $detail
        );

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_CREDENTIAL_OPERATION_ALLOWED',
            'credential_grant',
            (string)$matchingActive['id'],
            [
                'grant_code' => $matchingActive['grant_code'],
                'identity_type' => $identityType,
                'identity_id' => $identityId,
                'category_key' => $categoryKey,
                'secret_ref_id' => $secretRefId !== '' ? $secretRefId : null,
                'environment' => $environment,
                'operation' => $operation,
                'ref_status' => $statusLabel,
                'raw_secret_returned' => false,
            ],
            'success',
            $request
        );

        return [
            'allowed' => true,
            'outcome' => 'allowed',
            'grant_id' => $matchingActive['id'],
            'grant_code' => $matchingActive['grant_code'],
            'access_level' => $matchingActive['access_level'],
            'environment' => $matchingActive['environment'],
            'operation' => $operation,
            'secret_ref_id' => $secretRefId !== '' ? $secretRefId : null,
            'secret_status' => $statusLabel,
            'secret_configured' => $refMeta !== null ? (($refMeta['status'] ?? '') === 'configured') : null,
            'raw_secret_exposed' => false,
            'expires_at' => $matchingActive['expires_at'],
            'message' => $detail,
        ];
    }

    /**
     * Returns secret-free credential usage/audit history.
     * @return array<int, array<string, mixed>>
     */
    public static function listHistory(Database $db, array $ctx, Request $request, int $limit = 100): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.identity.view', $db, $request);
        $safeLimit = max(1, min(300, $limit));
        return $db->fetchAll(
            "SELECT l.*,
                    au.full_name AS actor_name,
                    cu.full_name AS approver_name
             FROM hacos_credential_usage_logs l
             LEFT JOIN users au ON au.id = l.actor_user_id
             LEFT JOIN users cu ON cu.id = l.approver_user_id
             ORDER BY l.created_at DESC
             LIMIT {$safeLimit}"
        );
    }

    /**
     * @param array<string, mixed> $data
     * @return array<string, mixed>
     */
    private static function insertGrant(Database $db, array $data): array
    {
        $id = 'cgrt_' . substr(str_replace('-', '', Security::generateUuid()), 0, 20);
        $code = 'ACG-' . strtoupper(substr(str_replace('-', '', Security::generateUuid()), 0, 8));
        $startsAt = gmdate('Y-m-d H:i:s');
        $expiresAt = gmdate('Y-m-d H:i:s', time() + ((int)$data['duration_minutes'] * 60));

        $db->execute(
            'INSERT INTO hacos_credential_grants
                (id, grant_code, identity_type, identity_id, identity_label, department_code,
                 category_key, secret_ref_ids_json, environment, access_level, task_reference,
                 request_id, granted_by_user_id, approved_by_ceo_user_id, reason,
                 status, starts_at, expires_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, "active", ?, ?)',
            [
                $id,
                $code,
                $data['identity_type'],
                $data['identity_id'],
                substr((string)$data['identity_label'], 0, 160),
                $data['department_code'],
                $data['category_key'],
                json_encode($data['secret_ref_ids']),
                $data['environment'],
                $data['access_level'],
                $data['task_reference'] !== null ? substr((string)$data['task_reference'], 0, 120) : null,
                $data['request_id'],
                $data['granted_by_user_id'],
                $data['approved_by_ceo_user_id'],
                substr((string)$data['reason'], 0, 1500),
                $startsAt,
                $expiresAt,
            ]
        );

        $row = $db->fetchOne('SELECT * FROM hacos_credential_grants WHERE id = ? LIMIT 1', [$id]);
        return self::normalizeGrantRow($row ?: ['id' => $id, 'grant_code' => $code, 'expires_at' => $expiresAt]);
    }

    private static function logUsage(
        Database $db,
        ?string $grantId,
        ?string $requestId,
        string $identityType,
        string $identityId,
        string $identityLabel,
        ?string $actorUserId,
        ?string $approverUserId,
        string $categoryKey,
        ?string $secretRefId,
        string $environment,
        string $operation,
        ?string $taskReference,
        string $outcome,
        string $detail
    ): void {
        try {
            $id = 'cul_' . substr(str_replace('-', '', Security::generateUuid()), 0, 20);
            $safeDetail = substr(HacosSecretReferenceService::redactSecretValues($detail), 0, 600);
            $safeEnv = in_array($environment, self::ENVIRONMENTS, true) ? $environment : 'staging';
            $safeType = in_array($identityType, self::IDENTITY_TYPES, true) ? $identityType : 'ai_employee';
            $db->execute(
                'INSERT INTO hacos_credential_usage_logs
                    (id, grant_id, request_id, identity_type, identity_id, identity_label,
                     actor_user_id, approver_user_id, category_key, secret_ref_id,
                     environment, operation, task_reference, outcome, detail_sanitized)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [
                    $id,
                    $grantId,
                    $requestId,
                    $safeType,
                    substr($identityId, 0, 64),
                    substr(HacosSecretReferenceService::redactSecretValues($identityLabel), 0, 160),
                    $actorUserId !== '' ? $actorUserId : null,
                    $approverUserId !== '' ? $approverUserId : null,
                    substr($categoryKey, 0, 64),
                    $secretRefId !== null ? substr($secretRefId, 0, 128) : null,
                    $safeEnv,
                    substr($operation, 0, 120),
                    $taskReference !== null ? substr($taskReference, 0, 120) : null,
                    $outcome,
                    $safeDetail,
                ]
            );
        } catch (Throwable) {
        }
    }

    /**
     * @param array<int, mixed> $rawRefs
     * @return array<int, string>
     */
    private static function sanitizeSecretRefsForCategory(string $categoryKey, array $rawRefs): array
    {
        $catalogForCat = HacosSecretReferenceService::getCatalogMetadata($categoryKey);
        $allowedMap = [];
        foreach ($catalogForCat as $item) {
            $allowedMap[strtolower((string)$item['secret_id'])] = (string)$item['secret_id'];
            $allowedMap[strtolower((string)$item['env_var'])] = (string)$item['secret_id'];
        }
        $clean = [];
        foreach ($rawRefs as $ref) {
            $k = strtolower(trim((string)$ref));
            if ($k !== '' && isset($allowedMap[$k])) {
                $clean[] = $allowedMap[$k];
            }
        }
        return array_values(array_unique($clean));
    }

    /** @return array<int, array<string, string>> */
    private static function listAssignableIdentities(Database $db): array
    {
        $items = [];
        try {
            $aiRows = $db->fetchAll(
                'SELECT id, employee_code, display_name, department_code FROM hacos_ai_employees
                 WHERE status IN ("active","paused") ORDER BY employee_code ASC LIMIT 60'
            );
            foreach ($aiRows as $ai) {
                $items[] = [
                    'identity_type' => 'ai_employee',
                    'identity_id' => (string)$ai['id'],
                    'label' => sprintf('%s (%s)', (string)$ai['display_name'], (string)$ai['employee_code']),
                    'department_code' => (string)($ai['department_code'] ?? ''),
                ];
            }
        } catch (Throwable) {
        }
        try {
            $users = $db->fetchAll(
                'SELECT id, full_name, role FROM users
                 WHERE role IN ("superadmin","admin","staff","manager","developer","auditor")
                 ORDER BY full_name ASC LIMIT 80'
            );
            foreach ($users as $u) {
                $items[] = [
                    'identity_type' => 'human_user',
                    'identity_id' => (string)$u['id'],
                    'label' => sprintf('%s (%s)', (string)$u['full_name'], (string)$u['role']),
                    'department_code' => '',
                ];
            }
        } catch (Throwable) {
        }
        $items[] = [
            'identity_type' => 'service_identity',
            'identity_id' => 'svc_hacos_cron_worker',
            'label' => 'HOCOS Scheduled Cron Worker',
            'department_code' => 'OPS',
        ];
        $items[] = [
            'identity_type' => 'service_identity',
            'identity_id' => 'svc_staging_diag_runner',
            'label' => 'Staging Diagnostics Runner',
            'department_code' => 'DEV',
        ];
        return $items;
    }

    /** @return array<string, mixed> */
    private static function normalizeRequestRow(array $row): array
    {
        $row['secret_ref_ids'] = self::decodeJsonArray($row['secret_ref_ids_json'] ?? '[]');
        $row['approved_secret_ref_ids'] = self::decodeJsonArray($row['approved_secret_ref_ids_json'] ?? '[]');
        unset($row['secret_ref_ids_json'], $row['approved_secret_ref_ids_json']);
        return $row;
    }

    /** @return array<string, mixed> */
    private static function normalizeGrantRow(array $row): array
    {
        $row['secret_ref_ids'] = self::decodeJsonArray($row['secret_ref_ids_json'] ?? '[]');
        unset($row['secret_ref_ids_json']);
        return $row;
    }

    /** @return array<int, string> */
    private static function decodeJsonArray(mixed $raw): array
    {
        if (is_array($raw)) {
            return array_values(array_map('strval', $raw));
        }
        if (!is_string($raw) || trim($raw) === '') {
            return [];
        }
        $decoded = json_decode($raw, true);
        return is_array($decoded) ? array_values(array_map('strval', $decoded)) : [];
    }
}
