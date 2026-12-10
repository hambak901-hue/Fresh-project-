<?php
/**
 * @file HacosIdentityService.php
 * HACOS Phase D — Identity Directory, CEO Governance, Scoped Role & Permission Overrides,
 * Session Security Enforcement, Non-Login AI Identity Registry & Change History
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Services\AdminAuditService;
use HambakTech\Services\DashboardConfigService;
use Throwable;

class HacosIdentityService
{
    /**
     * Build the Phase D Identity & Access Control directory snapshot.
     *
     * @return array<string, mixed>
     */
    public static function getDirectory(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);

        $search = strtolower(trim((string)($filters['q'] ?? '')));
        $deptFilter = strtoupper(trim((string)($filters['department'] ?? '')));
        $countryFilter = strtoupper(trim((string)($filters['country'] ?? '')));
        $roleFilter = strtolower(trim((string)($filters['role'] ?? '')));

        if ($deptFilter !== '') {
            HacosPermissionService::assertDepartmentScope($ctx, $deptFilter, $db, $request);
        }
        if ($countryFilter !== '' && $countryFilter !== '*') {
            HacosPermissionService::assertCountryScope($ctx, $countryFilter, $db, $request);
        }

        // 1. Fetch active/suspended internal console users ONLY (zero portal accounts)
        $users = $db->fetchAll(
            'SELECT u.id, u.full_name, u.email, u.role AS platform_role, u.assigned_dashboard,
                    u.assigned_permissions, u.status, u.mfa_enabled, u.mfa_method,
                    u.last_login_at, u.created_at, p.assigned_permissions AS profile_permissions
             FROM users u
             LEFT JOIN user_profiles p ON p.user_id = u.id
             WHERE u.role IN ("superadmin", "admin", "manager", "staff", "support")
             ORDER BY FIELD(u.role, "superadmin", "admin", "manager", "staff", "support"), u.full_name ASC'
        );

        // 2. Batch-load Phase D governance bindings
        $ceoAppointments = $db->fetchAll(
            'SELECT a.*, u.full_name AS user_name, u.email AS user_email, u.role AS platform_role,
                    ab.full_name AS appointed_by_name
             FROM hacos_ceo_appointments a
             INNER JOIN users u ON u.id = a.user_id
             LEFT JOIN users ab ON ab.id = a.appointed_by_user_id
             ORDER BY a.is_primary DESC, a.status ASC, a.created_at DESC'
        );

        $roleAssignments = $db->fetchAll(
            'SELECT ra.*, u.full_name AS user_name, u.email AS user_email,
                    ab.full_name AS assigned_by_name
             FROM hacos_user_role_assignments ra
             INNER JOIN users u ON u.id = ra.user_id
             LEFT JOIN users ab ON ab.id = ra.assigned_by_user_id
             WHERE ra.status = "active"
             ORDER BY ra.created_at DESC'
        );

        $permissionOverrides = $db->fetchAll(
            'SELECT po.*, u.full_name AS user_name, u.email AS user_email,
                    gb.full_name AS granted_by_name
             FROM hacos_user_permission_overrides po
             INNER JOIN users u ON u.id = po.user_id
             LEFT JOIN users gb ON gb.id = po.granted_by_user_id
             WHERE po.status = "active"
             ORDER BY po.created_at DESC'
        );

        $deptScopes = $db->fetchAll(
            'SELECT ds.id, ds.user_id, ds.country_code, ds.department_code, ds.hacos_role_override,
                    ds.is_department_head, ds.status
             FROM hacos_user_department_scopes ds
             WHERE ds.status = "active"'
        );

        $sessionCountsRaw = $db->fetchAll(
            'SELECT user_id, COUNT(*) AS active_sessions
             FROM user_sessions
             WHERE is_revoked = 0 AND expires_at > NOW()
             GROUP BY user_id'
        );
        $sessionCountByUser = [];
        foreach ($sessionCountsRaw as $row) {
            $sessionCountByUser[(string)$row['user_id']] = (int)$row['active_sessions'];
        }

        // Index governance records by user_id
        $ceoByUser = [];
        foreach ($ceoAppointments as $ca) {
            if (($ca['status'] ?? '') === 'active') {
                $ceoByUser[(string)$ca['user_id']][] = $ca;
            }
        }
        $rolesByUser = [];
        foreach ($roleAssignments as $ra) {
            $rolesByUser[(string)$ra['user_id']][] = $ra;
        }
        $overridesByUser = [];
        foreach ($permissionOverrides as $po) {
            $overridesByUser[(string)$po['user_id']][] = $po;
        }
        $scopesByUser = [];
        foreach ($deptScopes as $ds) {
            $scopesByUser[(string)$ds['user_id']][] = $ds;
        }

        $callerScopedDepts = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
        $callerScopedCountries = array_map('strtoupper', $ctx['scoped_countries'] ?? ['NG']);
        $isDeptScopedCaller = !empty($ctx['is_department_scoped']);
        $isPrimarySuper = !empty($ctx['is_primary_superadmin']);

        $directoryUsers = [];
        $activeCeoCount = 0;
        $totalActiveOverrides = 0;
        $totalActiveRoleAssignments = 0;
        $totalActiveSessions = 0;

        foreach ($users as $u) {
            $uid = (string)$u['id'];
            $pRole = DashboardConfigService::normalizeRole((string)$u['platform_role']);
            $basePerms = self::decodeBasePermissions($u, $pRole);
            $userCeos = $ceoByUser[$uid] ?? [];
            $userRoles = $rolesByUser[$uid] ?? [];
            $userOverrides = $overridesByUser[$uid] ?? [];
            $userScopes = $scopesByUser[$uid] ?? [];

            $userDepts = [];
            $userCountries = [];
            $roleSlugs = [];
            foreach ($userScopes as $sc) {
                if (!empty($sc['department_code'])) $userDepts[] = strtoupper((string)$sc['department_code']);
                if (!empty($sc['country_code'])) $userCountries[] = strtoupper((string)$sc['country_code']);
                if (!empty($sc['hacos_role_override'])) $roleSlugs[] = strtolower((string)$sc['hacos_role_override']);
            }
            foreach ($userRoles as $ra) {
                if (!empty($ra['department_code'])) $userDepts[] = strtoupper((string)$ra['department_code']);
                if (!empty($ra['country_code'])) $userCountries[] = strtoupper((string)$ra['country_code']);
                if (!empty($ra['role_slug'])) $roleSlugs[] = strtolower((string)$ra['role_slug']);
            }
            foreach ($userCeos as $ca) {
                if (!empty($ca['country_code'])) $userCountries[] = strtoupper((string)$ca['country_code']);
            }
            $userDepts = array_values(array_unique($userDepts));
            $userCountries = array_values(array_unique($userCountries ?: ['NG']));

            $isCeoActor = ($pRole === 'superadmin') || !empty($userCeos);
            if ($isCeoActor && ($u['status'] ?? '') === 'active') {
                $activeCeoCount++;
            }

            $effective = self::computeEffectivePermissions($pRole, $isCeoActor, $basePerms, $userOverrides);
            $resolvedHacosRole = $isCeoActor
                ? 'ceo'
                : self::resolveDisplayHacosRole($pRole, $effective['effective'], $roleSlugs);

            // Department & Country visibility enforcement
            if ($isDeptScopedCaller) {
                $deptOverlap = array_intersect($userDepts, $callerScopedDepts);
                if (empty($deptOverlap)) {
                    continue;
                }
            }
            if (!$isPrimarySuper && !in_array('*', $callerScopedCountries, true)) {
                $countryOverlap = array_intersect($userCountries, $callerScopedCountries);
                if (!in_array('*', $userCountries, true) && empty($countryOverlap)) {
                    continue;
                }
            }

            // Apply optional query filters
            if ($search !== '') {
                $haystack = strtolower(($u['full_name'] ?? '') . ' ' . ($u['email'] ?? '') . ' ' . $resolvedHacosRole);
                if (!str_contains($haystack, $search)) {
                    continue;
                }
            }
            if ($deptFilter !== '' && !in_array($deptFilter, $userDepts, true)) {
                continue;
            }
            if ($countryFilter !== '' && $countryFilter !== '*' && !in_array('*', $userCountries, true) && !in_array($countryFilter, $userCountries, true)) {
                continue;
            }
            if ($roleFilter !== '' && $resolvedHacosRole !== $roleFilter && $pRole !== $roleFilter) {
                continue;
            }

            $sessCnt = $sessionCountByUser[$uid] ?? 0;
            $totalActiveSessions += $sessCnt;
            $totalActiveRoleAssignments += count($userRoles);
            $totalActiveOverrides += count($userOverrides);

            $directoryUsers[] = [
                'user_id' => $uid,
                'full_name' => (string)$u['full_name'],
                'email' => (string)$u['email'],
                'platform_role' => $pRole,
                'hacos_role' => $resolvedHacosRole,
                'status' => (string)$u['status'],
                'mfa_enabled' => (bool)($u['mfa_enabled'] ?? false),
                'mfa_method' => (string)($u['mfa_method'] ?? 'none'),
                'last_login_at' => $u['last_login_at'],
                'is_ceo' => $isCeoActor,
                'is_primary_superadmin' => ($pRole === 'superadmin'),
                'departments' => $userDepts,
                'countries' => $userCountries,
                'role_assignments' => $userRoles,
                'permission_overrides' => $userOverrides,
                'department_scopes' => $userScopes,
                'effective_permissions' => $effective['effective'],
                'denied_permissions' => $effective['denied'],
                'active_sessions_count' => $sessCnt,
            ];
        }

        // Filter CEO appointments, role assignments, overrides for scoped non-CEO callers
        if ($isDeptScopedCaller) {
            $visibleIds = array_flip(array_column($directoryUsers, 'user_id'));
            $roleAssignments = array_values(array_filter($roleAssignments, fn ($r) => isset($visibleIds[(string)$r['user_id']])));
            $permissionOverrides = array_values(array_filter($permissionOverrides, fn ($o) => isset($visibleIds[(string)$o['user_id']])));
            $ceoAppointments = [];
        }

        $aiIdentities = $db->fetchAll(
            'SELECT ai.*, d.name AS department_name, su.full_name AS supervisor_name
             FROM hacos_ai_identity_registry ai
             LEFT JOIN hacos_departments d ON d.dept_code = ai.department_code
             LEFT JOIN users su ON su.id = ai.supervisor_user_id
             ORDER BY ai.department_code ASC, ai.employee_code ASC'
        );
        foreach ($aiIdentities as &$ai) {
            $ai['permission_ceiling'] = json_decode((string)($ai['permission_ceiling_json'] ?? '[]'), true) ?: [];
            $ai['login_blocked'] = true;
            unset($ai['permission_ceiling_json']);
        }
        unset($ai);

        if ($isDeptScopedCaller) {
            $aiIdentities = array_values(array_filter(
                $aiIdentities,
                fn ($ai) => in_array(strtoupper((string)$ai['department_code']), $callerScopedDepts, true)
            ));
        }

        $sessionPolicies = $db->fetchAll(
            'SELECT id, policy_key, display_name, idle_timeout_minutes, max_concurrent_sessions,
                    require_mfa_for_ceo_actions, require_ua_binding, revoke_on_role_change,
                    allow_ai_interactive_login, updated_at
             FROM hacos_session_policies
             ORDER BY FIELD(policy_key, "ceo_executive", "default_console"), policy_key ASC'
        );
        foreach ($sessionPolicies as &$sp) {
            $sp['idle_timeout_minutes'] = (int)$sp['idle_timeout_minutes'];
            $sp['max_concurrent_sessions'] = (int)$sp['max_concurrent_sessions'];
            $sp['require_mfa_for_ceo_actions'] = (bool)$sp['require_mfa_for_ceo_actions'];
            $sp['require_ua_binding'] = (bool)$sp['require_ua_binding'];
            $sp['revoke_on_role_change'] = (bool)$sp['revoke_on_role_change'];
            $sp['allow_ai_interactive_login'] = false;
        }
        unset($sp);

        $departments = $db->fetchAll(
            'SELECT dept_code, name, country_code, status FROM hacos_departments ORDER BY display_order ASC'
        );
        $roles = $db->fetchAll(
            'SELECT role_slug, display_name, actor_class, hierarchy_rank, is_system_locked FROM hacos_employee_roles ORDER BY hierarchy_rank ASC'
        );
        $countries = $db->fetchAll(
            'SELECT country_code, country_name, currency_code, status FROM hacos_country_configs ORDER BY country_code ASC'
        );

        return [
            'summary' => [
                'visible_employees_count' => count($directoryUsers),
                'active_ceo_appointments_count' => $activeCeoCount,
                'active_role_assignments_count' => $totalActiveRoleAssignments,
                'active_permission_overrides_count' => $totalActiveOverrides,
                'active_console_sessions_count' => $totalActiveSessions,
                'ai_identity_placeholders_count' => count($aiIdentities),
            ],
            'employees' => $directoryUsers,
            'ceo_appointments' => $ceoAppointments,
            'role_assignments' => $roleAssignments,
            'permission_overrides' => $permissionOverrides,
            'session_policies' => $sessionPolicies,
            'ai_identities' => $aiIdentities,
            'departments' => $departments,
            'roles' => $roles,
            'countries' => $countries,
            'assignable_permissions' => array_values(array_diff(
                DashboardConfigService::ALLOWED_PERMISSIONS,
                HacosPermissionService::CEO_LOCKED_PERMISSIONS
            )),
        ];
    }

    /**
     * Detailed effective identity & access inspection for one console user.
     *
     * @return array<string, mixed>
     */
    public static function inspectUserIdentity(Database $db, array $ctx, string $targetUserId, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        $target = self::requireConsoleTargetUser($db, $targetUserId);

        $dir = self::getDirectory($db, $ctx, $request);
        $matched = null;
        foreach ($dir['employees'] as $emp) {
            if ($emp['user_id'] === $targetUserId) {
                $matched = $emp;
                break;
            }
        }
        if ($matched === null) {
            Response::forbidden('Access denied. This employee is outside your department or country governance scope.');
        }

        $sessions = $db->fetchAll(
            'SELECT id, user_id, LEFT(jti, 8) AS jti_prefix, ip_address, device_label,
                    last_seen_at, expires_at, created_at, is_revoked
             FROM user_sessions
             WHERE user_id = :uid AND is_revoked = 0 AND expires_at > NOW()
             ORDER BY last_seen_at DESC',
            ['uid' => $targetUserId]
        );

        $history = $db->fetchAll(
            'SELECT h.*, au.full_name AS actor_name, au.email AS actor_email
             FROM hacos_permission_history h
             LEFT JOIN users au ON au.id = h.actor_user_id
             WHERE h.target_user_id = :uid
             ORDER BY h.seq_no DESC
             LIMIT 30',
            ['uid' => $targetUserId]
        );
        foreach ($history as &$row) {
            $row['before'] = json_decode((string)($row['before_json'] ?? 'null'), true);
            $row['after'] = json_decode((string)($row['after_json'] ?? 'null'), true);
            unset($row['before_json'], $row['after_json']);
        }
        unset($row);

        return [
            'employee' => $matched,
            'active_sessions' => $sessions,
            'permission_history' => $history,
            'base_role' => $target['role'],
        ];
    }

    /**
     * Primary SuperAdmin CEO-only appointment of global or regional CEOs.
     *
     * @return array<string, mixed>
     */
    public static function appointCeo(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'appoint_ceo', true);

        $targetUserId = trim((string)($payload['user_id'] ?? ''));
        $appointmentType = strtolower(trim((string)($payload['appointment_type'] ?? 'appointed_ceo')));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? '*'))) ?: '*';
        $title = mb_substr(trim((string)($payload['title'] ?? 'Chief Executive Officer')), 0, 120) ?: 'Chief Executive Officer';
        $notes = mb_substr(trim((string)($payload['notes'] ?? '')), 0, 500) ?: null;
        $expiresAt = self::normalizeOptionalDatetime($payload['expires_at'] ?? null);

        if ($targetUserId === '') {
            Response::error('user_id is required to appoint a CEO.', 422);
        }
        if ($targetUserId === (string)$ctx['user_id']) {
            Response::error('You cannot modify or re-appoint your own bootstrap primary CEO authority.', 403, null, 'SELF_ESCALATION_FORBIDDEN');
        }
        if (!in_array($appointmentType, ['appointed_ceo', 'regional_ceo'], true)) {
            Response::error('appointment_type must be appointed_ceo or regional_ceo.', 422);
        }
        if ($appointmentType === 'regional_ceo' && ($countryCode === '*' || !preg_match('/^[A-Z]{2}$/', $countryCode))) {
            Response::error('regional_ceo appointments require a valid 2-letter ISO country_code (e.g. NG, GH, KE).', 422);
        }
        if ($appointmentType === 'appointed_ceo' && $countryCode !== '*' && !preg_match('/^[A-Z]{2}$/', $countryCode)) {
            Response::error('country_code must be * or a valid 2-letter ISO country code.', 422);
        }

        $targetUser = self::requireConsoleTargetUser($db, $targetUserId, true);

        $id = Security::generateUuid();
        $saved = $db->withTransaction(function (Database $tx) use (
            $id,
            $targetUserId,
            $countryCode,
            $appointmentType,
            $title,
            $ctx,
            $expiresAt,
            $notes
        ): ?array {
            $tx->fetchOne(
                'SELECT id FROM hacos_ceo_appointments
                 WHERE user_id = :uid AND tenant_id = "hambak_ng" AND country_code = :cc
                 FOR UPDATE',
                ['uid' => $targetUserId, 'cc' => $countryCode]
            );

            $tx->execute(
                'INSERT INTO hacos_ceo_appointments
                 (id, user_id, tenant_id, country_code, appointment_type, title, appointed_by_user_id, is_primary, status, effective_from, expires_at, revoked_by_user_id, revoked_at, notes)
                 VALUES (:id, :uid, "hambak_ng", :cc, :atype, :title, :aby, 0, "active", NOW(), :exp, NULL, NULL, :notes)
                 ON DUPLICATE KEY UPDATE
                   appointment_type = :atype2,
                   title = :title2,
                   appointed_by_user_id = :aby2,
                   status = "active",
                   expires_at = :exp2,
                   revoked_by_user_id = NULL,
                   revoked_at = NULL,
                   notes = :notes2',
                [
                    'id' => $id,
                    'uid' => $targetUserId,
                    'cc' => $countryCode,
                    'atype' => $appointmentType,
                    'title' => $title,
                    'aby' => $ctx['user_id'],
                    'exp' => $expiresAt,
                    'notes' => $notes,
                    'atype2' => $appointmentType,
                    'title2' => $title,
                    'aby2' => $ctx['user_id'],
                    'exp2' => $expiresAt,
                    'notes2' => $notes,
                ]
            );

            return $tx->fetchOne(
                'SELECT a.*, u.full_name AS user_name, u.email AS user_email, u.role AS platform_role
                 FROM hacos_ceo_appointments a
                 INNER JOIN users u ON u.id = a.user_id
                 WHERE a.user_id = :uid AND a.tenant_id = "hambak_ng" AND a.country_code = :cc LIMIT 1',
                ['uid' => $targetUserId, 'cc' => $countryCode]
            );
        });

        Auth::revokeAllUserSessions($targetUserId, 'hacos_ceo_appointed', true);

        self::recordHistoryAndAudit(
            $db,
            $ctx,
            'CEO_APPOINTED',
            $targetUserId,
            'ceo',
            'hacos.ceo.governance',
            $countryCode,
            null,
            null,
            ['appointment_type' => $appointmentType, 'title' => $title, 'country_code' => $countryCode],
            $notes ?? 'CEO governance appointment created',
            $request,
            'ceo_appointment',
            (string)($saved['id'] ?? $id)
        );

        return $saved ?: [];
    }

    /**
     * Primary SuperAdmin CEO-only revocation of an appointed CEO.
     */
    public static function revokeCeoAppointment(Database $db, array $ctx, string $appointmentId, Request $request): void
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'revoke_ceo_appointment', true);

        $existing = $db->withTransaction(function (Database $tx) use ($appointmentId, $ctx): array {
            $row = $tx->fetchOne('SELECT * FROM hacos_ceo_appointments WHERE id = :id FOR UPDATE', ['id' => $appointmentId]);
            if (!$row) {
                Response::notFound('CEO appointment was not found.');
            }
            if (($row['appointment_type'] ?? '') === 'bootstrap_superadmin' || !empty($row['is_primary'])) {
                Response::error(
                    'Primary bootstrap Super Admin CEO authority cannot be revoked through this endpoint.',
                    403,
                    null,
                    'PRIMARY_CEO_PROTECTED'
                );
            }
            if ((string)$row['user_id'] === (string)$ctx['user_id']) {
                Response::error('You cannot revoke your own active CEO appointment.', 403, null, 'SELF_REVOKE_FORBIDDEN');
            }

            $activeRows = $tx->fetchAll(
                'SELECT id, is_primary FROM hacos_ceo_appointments WHERE status = "active" AND id != :id FOR UPDATE',
                ['id' => $appointmentId]
            );
            $activePrimaryCount = 0;
            foreach ($activeRows as $ar) {
                if (!empty($ar['is_primary'])) {
                    $activePrimaryCount++;
                }
            }
            if ($activePrimaryCount < 1) {
                Response::error('At least one active Primary CEO must remain registered on HAMBAKTECH.', 403, null, 'LAST_CEO_PROTECTED');
            }

            $tx->execute(
                'UPDATE hacos_ceo_appointments
                 SET status = "revoked", revoked_by_user_id = :rby, revoked_at = NOW()
                 WHERE id = :id',
                ['rby' => $ctx['user_id'], 'id' => $appointmentId]
            );

            return $row;
        });

        Auth::revokeAllUserSessions((string)$existing['user_id'], 'hacos_ceo_revoked', true);

        self::recordHistoryAndAudit(
            $db,
            $ctx,
            'CEO_REVOKED',
            (string)$existing['user_id'],
            'ceo',
            'hacos.ceo.governance',
            (string)($existing['country_code'] ?? '*'),
            null,
            ['status' => $existing['status'], 'appointment_type' => $existing['appointment_type']],
            ['status' => 'revoked'],
            'CEO appointment revoked by Primary Super Admin',
            $request,
            'ceo_appointment',
            $appointmentId
        );
    }

    /**
     * Assign a scoped HACOS role to an active internal console employee.
     *
     * @return array<string, mixed>
     */
    public static function assignRole(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.roles.manage', $db, $request);

        $targetUserId = trim((string)($payload['user_id'] ?? ''));
        $roleSlug = strtolower(trim((string)($payload['role_slug'] ?? '')));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? 'NG'))) ?: 'NG';
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? '')));
        $reason = mb_substr(trim((string)($payload['reason'] ?? 'Governance role assignment')), 0, 255);
        $expiresAt = self::normalizeOptionalDatetime($payload['expires_at'] ?? null);

        if ($targetUserId === '' || $roleSlug === '') {
            Response::error('user_id and role_slug are required.', 422);
        }
        if ($roleSlug === 'ceo') {
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_CEO_ROLE_ESCALATION_BLOCKED', 'role_assignment', $targetUserId, ['attempted_role' => 'ceo'], 'denied', $request);
            Response::error('CEO role cannot be granted via standard role assignment. Use Primary CEO Governance.', 403, null, 'CEO_ROLE_RESTRICTED');
        }
        if ($roleSlug === 'ai_employee') {
            Response::error('ai_employee cannot be assigned to human console accounts.', 403, null, 'AI_ROLE_RESTRICTED');
        }

        $roleRow = $db->fetchOne('SELECT role_slug, hierarchy_rank FROM hacos_employee_roles WHERE role_slug = :r LIMIT 1', ['r' => $roleSlug]);
        if (!$roleRow) {
            Response::error("Unknown HACOS role '{$roleSlug}'.", 422);
        }

        HacosPermissionService::assertNotSelfEscalation($ctx, $targetUserId, 'assign_role', $db, $request);

        $targetUser = self::requireConsoleTargetUser($db, $targetUserId, true);
        if (($targetUser['role'] ?? '') === 'superadmin' && empty($ctx['is_primary_superadmin'])) {
            Response::error('Only the Primary Super Admin CEO can modify Super Admin role bindings.', 403, null, 'CEO_AUTHORITY_REQUIRED');
        }

        // Rank check: non-CEO cannot assign a role equal or higher than their own rank
        if (empty($ctx['is_ceo'])) {
            $callerRank = HacosPermissionService::getRoleRank((string)$ctx['hacos_role']);
            $targetRank = HacosPermissionService::getRoleRank($roleSlug);
            if ($targetRank <= $callerRank) {
                Response::error(
                    "Hierarchy violation: Your role ({$ctx['hacos_role']}) cannot assign role '{$roleSlug}'.",
                    403,
                    null,
                    'ROLE_RANK_ESCALATION_BLOCKED'
                );
            }
        }

        if ($deptCode !== '') {
            $deptRow = $db->fetchOne('SELECT id, dept_code FROM hacos_departments WHERE dept_code = :c LIMIT 1', ['c' => $deptCode]);
            if (!$deptRow) {
                Response::notFound("Department '{$deptCode}' does not exist.");
            }
            HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);
        } elseif (!empty($ctx['is_department_scoped'])) {
            Response::error('Department-scoped managers must specify an authorized department_code.', 422);
        }

        if ($countryCode !== '*' && !preg_match('/^[A-Z]{2}$/', $countryCode)) {
            Response::error('country_code must be * or a 2-letter ISO code.', 422);
        }
        if ($countryCode !== '*') {
            HacosPermissionService::assertCountryScope($ctx, $countryCode, $db, $request);
        }

        $id = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_user_role_assignments
             (id, user_id, role_slug, tenant_id, country_code, department_code, assigned_by_user_id, reason, status, expires_at)
             VALUES (:id, :uid, :rslug, "hambak_ng", :cc, :dc, :aby, :rsn, "active", :exp)',
            [
                'id' => $id,
                'uid' => $targetUserId,
                'rslug' => $roleSlug,
                'cc' => $countryCode,
                'dc' => $deptCode !== '' ? $deptCode : null,
                'aby' => $ctx['user_id'],
                'rsn' => $reason ?: 'Governance role assignment',
                'exp' => $expiresAt,
            ]
        );

        self::revokeSessionsIfPolicyEnabled($db, $targetUserId, 'hacos_role_assigned');

        $saved = $db->fetchOne(
            'SELECT ra.*, u.full_name AS user_name, u.email AS user_email
             FROM hacos_user_role_assignments ra
             INNER JOIN users u ON u.id = ra.user_id
             WHERE ra.id = :id LIMIT 1',
            ['id' => $id]
        );

        self::recordHistoryAndAudit(
            $db,
            $ctx,
            'ROLE_ASSIGNED',
            $targetUserId,
            $roleSlug,
            null,
            $countryCode,
            $deptCode !== '' ? $deptCode : null,
            null,
            ['role_slug' => $roleSlug, 'country_code' => $countryCode, 'department_code' => $deptCode ?: null],
            $reason,
            $request,
            'role_assignment',
            $id
        );

        return $saved ?: [];
    }

    /**
     * Revoke a scoped role assignment.
     */
    public static function revokeRole(Database $db, array $ctx, string $assignmentId, Request $request): void
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.roles.manage', $db, $request);

        $existing = $db->fetchOne('SELECT * FROM hacos_user_role_assignments WHERE id = :id LIMIT 1', ['id' => $assignmentId]);
        if (!$existing) {
            Response::notFound('Role assignment record not found.');
        }

        $targetUserId = (string)$existing['user_id'];
        HacosPermissionService::assertNotSelfEscalation($ctx, $targetUserId, 'revoke_role', $db, $request);

        if (!empty($existing['department_code'])) {
            HacosPermissionService::assertDepartmentScope($ctx, (string)$existing['department_code'], $db, $request);
        }
        if (!empty($existing['country_code']) && $existing['country_code'] !== '*') {
            HacosPermissionService::assertCountryScope($ctx, (string)$existing['country_code'], $db, $request);
        }

        $db->execute('UPDATE hacos_user_role_assignments SET status = "revoked" WHERE id = :id', ['id' => $assignmentId]);
        self::revokeSessionsIfPolicyEnabled($db, $targetUserId, 'hacos_role_revoked');

        self::recordHistoryAndAudit(
            $db,
            $ctx,
            'ROLE_REVOKED',
            $targetUserId,
            (string)$existing['role_slug'],
            null,
            (string)($existing['country_code'] ?? 'NG'),
            $existing['department_code'] ?? null,
            ['status' => $existing['status'], 'role_slug' => $existing['role_slug']],
            ['status' => 'revoked'],
            'Scoped role assignment revoked',
            $request,
            'role_assignment',
            $assignmentId
        );
    }

    /**
     * Grant or explicitly deny a permission override for a console employee.
     *
     * @return array<string, mixed>
     */
    public static function setPermissionOverride(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.permissions.manage', $db, $request);

        $targetUserId = trim((string)($payload['user_id'] ?? ''));
        $permKey = trim((string)($payload['permission_key'] ?? ''));
        $effect = strtolower(trim((string)($payload['effect'] ?? 'allow')));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? '*'))) ?: '*';
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? '')));
        $reason = mb_substr(trim((string)($payload['reason'] ?? 'Granular permission override')), 0, 255);
        $expiresAt = self::normalizeOptionalDatetime($payload['expires_at'] ?? null);

        if ($targetUserId === '' || $permKey === '') {
            Response::error('user_id and permission_key are required.', 422);
        }
        if (!in_array($effect, ['allow', 'deny'], true)) {
            Response::error('effect must be allow or deny.', 422);
        }
        if (in_array($permKey, HacosPermissionService::CEO_LOCKED_PERMISSIONS, true)) {
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_CEO_LOCKED_PERMISSION_BLOCKED', 'permission_override', $targetUserId, ['permission_key' => $permKey], 'denied', $request);
            Response::error("Permission '{$permKey}' is CEO-locked and cannot be assigned via permission overrides.", 403, null, 'CEO_LOCKED_PERMISSION_FORBIDDEN');
        }
        if (!in_array($permKey, DashboardConfigService::ALLOWED_PERMISSIONS, true)) {
            Response::error("Permission '{$permKey}' is not in the authorized platform permission catalog.", 422);
        }

        HacosPermissionService::assertNotSelfEscalation($ctx, $targetUserId, 'set_permission_override', $db, $request);
        $targetUser = self::requireConsoleTargetUser($db, $targetUserId, true);

        if (($targetUser['role'] ?? '') === 'superadmin' && empty($ctx['is_primary_superadmin'])) {
            Response::error('Only the Primary Super Admin CEO can modify Super Admin permissions.', 403, null, 'CEO_AUTHORITY_REQUIRED');
        }

        if ($deptCode !== '') {
            $deptRow = $db->fetchOne('SELECT id FROM hacos_departments WHERE dept_code = :c LIMIT 1', ['c' => $deptCode]);
            if (!$deptRow) {
                Response::notFound("Department '{$deptCode}' does not exist.");
            }
            HacosPermissionService::assertDepartmentScope($ctx, $deptCode, $db, $request);
        } elseif (!empty($ctx['is_department_scoped'])) {
            Response::error('Department-scoped managers must specify an authorized department_code.', 422);
        }

        if ($countryCode !== '*' && !preg_match('/^[A-Z]{2}$/', $countryCode)) {
            Response::error('country_code must be * or a 2-letter ISO code.', 422);
        }
        if ($countryCode !== '*') {
            HacosPermissionService::assertCountryScope($ctx, $countryCode, $db, $request);
        }

        // Revoke any prior active override for same user/permission/scope before inserting cleanly
        $db->execute(
            'UPDATE hacos_user_permission_overrides
             SET status = "revoked"
             WHERE user_id = :uid AND permission_key = :pk AND country_code = :cc AND COALESCE(department_code, "") = :dc AND status = "active"',
            [
                'uid' => $targetUserId,
                'pk' => $permKey,
                'cc' => $countryCode,
                'dc' => $deptCode,
            ]
        );

        $id = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_user_permission_overrides
             (id, user_id, permission_key, effect, tenant_id, country_code, department_code, granted_by_user_id, reason, status, expires_at)
             VALUES (:id, :uid, :pk, :eff, "hambak_ng", :cc, :dc, :gby, :rsn, "active", :exp)',
            [
                'id' => $id,
                'uid' => $targetUserId,
                'pk' => $permKey,
                'eff' => $effect,
                'cc' => $countryCode,
                'dc' => $deptCode !== '' ? $deptCode : null,
                'gby' => $ctx['user_id'],
                'rsn' => $reason ?: 'Granular permission override',
                'exp' => $expiresAt,
            ]
        );

        self::revokeSessionsIfPolicyEnabled($db, $targetUserId, 'hacos_permission_override_updated');

        $saved = $db->fetchOne(
            'SELECT po.*, u.full_name AS user_name, u.email AS user_email
             FROM hacos_user_permission_overrides po
             INNER JOIN users u ON u.id = po.user_id
             WHERE po.id = :id LIMIT 1',
            ['id' => $id]
        );

        self::recordHistoryAndAudit(
            $db,
            $ctx,
            $effect === 'deny' ? 'PERMISSION_DENIED_OVERRIDE' : 'PERMISSION_GRANTED_OVERRIDE',
            $targetUserId,
            null,
            $permKey,
            $countryCode,
            $deptCode !== '' ? $deptCode : null,
            null,
            ['permission_key' => $permKey, 'effect' => $effect, 'country_code' => $countryCode, 'department_code' => $deptCode ?: null],
            $reason,
            $request,
            'permission_override',
            $id
        );

        return $saved ?: [];
    }

    /**
     * Revoke a permission override.
     */
    public static function revokePermissionOverride(Database $db, array $ctx, string $overrideId, Request $request): void
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.permissions.manage', $db, $request);

        $existing = $db->fetchOne('SELECT * FROM hacos_user_permission_overrides WHERE id = :id LIMIT 1', ['id' => $overrideId]);
        if (!$existing) {
            Response::notFound('Permission override not found.');
        }

        $targetUserId = (string)$existing['user_id'];
        HacosPermissionService::assertNotSelfEscalation($ctx, $targetUserId, 'revoke_permission_override', $db, $request);

        if (!empty($existing['department_code'])) {
            HacosPermissionService::assertDepartmentScope($ctx, (string)$existing['department_code'], $db, $request);
        }
        if (!empty($existing['country_code']) && $existing['country_code'] !== '*') {
            HacosPermissionService::assertCountryScope($ctx, (string)$existing['country_code'], $db, $request);
        }

        $db->execute('UPDATE hacos_user_permission_overrides SET status = "revoked" WHERE id = :id', ['id' => $overrideId]);
        self::revokeSessionsIfPolicyEnabled($db, $targetUserId, 'hacos_permission_override_revoked');

        self::recordHistoryAndAudit(
            $db,
            $ctx,
            'PERMISSION_OVERRIDE_REVOKED',
            $targetUserId,
            null,
            (string)$existing['permission_key'],
            (string)($existing['country_code'] ?? '*'),
            $existing['department_code'] ?? null,
            ['effect' => $existing['effect'], 'status' => $existing['status']],
            ['status' => 'revoked'],
            'Permission override revoked',
            $request,
            'permission_override',
            $overrideId
        );
    }

    /**
     * Register a non-interactive AI employee identity boundary record (CEO-only, zero `users` account, login blocked).
     *
     * @return array<string, mixed>
     */
    public static function registerAiIdentity(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'register_ai_identity');

        $employeeCode = strtoupper(preg_replace('/[^A-Za-z0-9_-]/', '', (string)($payload['employee_code'] ?? '')) ?? '');
        $displayName = mb_substr(trim((string)($payload['display_name'] ?? '')), 0, 120);
        $deptCode = strtoupper(trim((string)($payload['department_code'] ?? '')));
        $countryCode = strtoupper(trim((string)($payload['country_code'] ?? 'NG'))) ?: 'NG';
        $supervisorId = trim((string)($payload['supervisor_user_id'] ?? '')) ?: null;
        $rawCeiling = is_array($payload['permission_ceiling'] ?? null) ? $payload['permission_ceiling'] : ['hacos.data.read'];

        if ($employeeCode === '' || $displayName === '' || $deptCode === '') {
            Response::error('employee_code, display_name, and department_code are required.', 422);
        }
        $dept = $db->fetchOne('SELECT id FROM hacos_departments WHERE dept_code = :c LIMIT 1', ['c' => $deptCode]);
        if (!$dept) {
            Response::notFound("Department '{$deptCode}' does not exist.");
        }
        if ($supervisorId !== null) {
            self::requireConsoleTargetUser($db, $supervisorId, true);
        }

        $safeCeiling = array_values(array_diff(
            array_intersect(DashboardConfigService::ALLOWED_PERMISSIONS, array_map('strval', $rawCeiling)),
            HacosPermissionService::CEO_LOCKED_PERMISSIONS
        ));

        $id = Security::generateUuid();
        $db->execute(
            'INSERT INTO hacos_ai_identity_registry
             (id, employee_code, display_name, department_code, country_code, supervisor_user_id, permission_ceiling_json, login_blocked, status, created_by_user_id)
             VALUES (:id, :ecode, :dname, :dc, :cc, :sup, :ceil, 1, "locked_phase_d", :cby)',
            [
                'id' => $id,
                'ecode' => substr($employeeCode, 0, 48),
                'dname' => $displayName,
                'dc' => $deptCode,
                'cc' => substr($countryCode, 0, 2),
                'sup' => $supervisorId,
                'ceil' => json_encode($safeCeiling),
                'cby' => $ctx['user_id'],
            ]
        );

        self::recordHistoryAndAudit(
            $db,
            $ctx,
            'AI_IDENTITY_BOUNDARY_REGISTERED',
            null,
            'ai_employee',
            null,
            substr($countryCode, 0, 2),
            $deptCode,
            null,
            ['employee_code' => $employeeCode, 'login_blocked' => true, 'status' => 'locked_phase_d', 'permission_ceiling' => $safeCeiling],
            'Non-interactive AI identity placeholder created with strict login block',
            $request,
            'ai_identity',
            $id
        );

        $saved = $db->fetchOne('SELECT * FROM hacos_ai_identity_registry WHERE id = :id LIMIT 1', ['id' => $id]);
        if ($saved) {
            $saved['permission_ceiling'] = $safeCeiling;
            $saved['login_blocked'] = true;
            unset($saved['permission_ceiling_json']);
        }
        return $saved ?: [];
    }

    /**
     * List active internal console sessions + configured session security policies.
     *
     * @return array<string, mixed>
     */
    public static function listSessions(Database $db, array $ctx, Request $request, array $filters = []): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.identity.view', $db, $request);

        $userIdFilter = trim((string)($filters['user_id'] ?? ''));

        $sql = 'SELECT s.id, s.user_id, LEFT(s.jti, 8) AS jti_prefix, s.ip_address, s.device_label,
                       s.is_revoked, s.revoked_reason, s.last_seen_at, s.expires_at, s.created_at,
                       u.full_name AS user_name, u.email AS user_email, u.role AS platform_role, u.mfa_enabled
                FROM user_sessions s
                INNER JOIN users u ON u.id = s.user_id
                WHERE u.role IN ("superadmin", "admin", "manager", "staff", "support")
                  AND s.is_revoked = 0
                  AND s.expires_at > NOW()';
        $params = [];
        if ($userIdFilter !== '') {
            $sql .= ' AND s.user_id = :uid';
            $params['uid'] = $userIdFilter;
        }
        $sql .= ' ORDER BY s.last_seen_at DESC LIMIT 200';

        $sessions = $db->fetchAll($sql, $params);

        // Department-scoped actors may only inspect sessions of users within their department scope
        if (!empty($ctx['is_department_scoped'])) {
            $depts = array_values(array_filter(array_map('strval', $ctx['scoped_departments'] ?? [])));
            if (empty($depts)) {
                $sessions = [];
            } else {
                $phs = [];
                $scopeParams = [];
                foreach ($depts as $i => $d) {
                    $k = 'sd_' . $i;
                    $phs[] = ':' . $k;
                    $scopeParams[$k] = strtoupper($d);
                }
                $allowedUserRows = $db->fetchAll(
                    'SELECT DISTINCT user_id FROM hacos_user_department_scopes WHERE status = "active" AND department_code IN ('
                    . implode(', ', $phs) . ')',
                    $scopeParams
                );
                $allowedSet = array_flip(array_column($allowedUserRows, 'user_id'));
                $allowedSet[(string)$ctx['user_id']] = true;
                $sessions = array_values(array_filter($sessions, fn ($s) => isset($allowedSet[(string)$s['user_id']])));
            }
        }

        $policies = $db->fetchAll('SELECT * FROM hacos_session_policies ORDER BY FIELD(policy_key, "ceo_executive", "default_console")');
        foreach ($policies as &$p) {
            $p['idle_timeout_minutes'] = (int)$p['idle_timeout_minutes'];
            $p['max_concurrent_sessions'] = (int)$p['max_concurrent_sessions'];
            $p['require_mfa_for_ceo_actions'] = (bool)$p['require_mfa_for_ceo_actions'];
            $p['require_ua_binding'] = (bool)$p['require_ua_binding'];
            $p['revoke_on_role_change'] = (bool)$p['revoke_on_role_change'];
            $p['allow_ai_interactive_login'] = false;
        }
        unset($p);

        return [
            'sessions' => $sessions,
            'policies' => $policies,
        ];
    }

    /**
     * Revoke a single active console session by session ID.
     */
    public static function revokeSession(Database $db, array $ctx, string $sessionId, Request $request): void
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.sessions.manage', $db, $request);

        $session = $db->fetchOne(
            'SELECT s.id, s.user_id, s.jti, u.role AS platform_role, u.email AS user_email
             FROM user_sessions s
             INNER JOIN users u ON u.id = s.user_id
             WHERE s.id = :id LIMIT 1',
            ['id' => $sessionId]
        );
        if (!$session) {
            Response::notFound('Console session not found.');
        }

        $targetUserId = (string)$session['user_id'];
        if (($session['platform_role'] ?? '') === 'superadmin' && empty($ctx['is_primary_superadmin'])) {
            Response::error('Only the Primary Super Admin CEO can revoke Super Admin executive sessions.', 403, null, 'CEO_AUTHORITY_REQUIRED');
        }

        $db->execute(
            'UPDATE user_sessions SET is_revoked = 1, revoked_reason = :r, revoked_at = NOW() WHERE id = :id',
            ['r' => 'hacos_admin_session_revoked', 'id' => $sessionId]
        );

        self::recordHistoryAndAudit(
            $db,
            $ctx,
            'SESSION_REVOKED',
            $targetUserId,
            null,
            'hacos.sessions.manage',
            'NG',
            null,
            ['session_id' => $sessionId, 'status' => 'active'],
            ['session_id' => $sessionId, 'status' => 'revoked'],
            'Console session revoked by governance administrator',
            $request,
            'user_session',
            $sessionId
        );
    }

    /**
     * Revoke all active sessions & bump token_version for a target employee.
     */
    public static function revokeUserSessions(Database $db, array $ctx, string $targetUserId, Request $request): void
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requirePermission($ctx, 'hacos.sessions.manage', $db, $request);

        $targetUser = self::requireConsoleTargetUser($db, $targetUserId, false);
        if (($targetUser['role'] ?? '') === 'superadmin' && empty($ctx['is_primary_superadmin'])) {
            Response::error('Only the Primary Super Admin CEO can revoke all Super Admin sessions.', 403, null, 'CEO_AUTHORITY_REQUIRED');
        }

        Auth::revokeAllUserSessions($targetUserId, 'hacos_force_logout_all', true);

        self::recordHistoryAndAudit(
            $db,
            $ctx,
            'ALL_USER_SESSIONS_REVOKED',
            $targetUserId,
            null,
            'hacos.sessions.manage',
            'NG',
            null,
            null,
            ['revoked_all' => true, 'token_version_bumped' => true],
            'All active sessions terminated and token version rotated',
            $request,
            'user',
            $targetUserId
        );
    }

    /**
     * CEO-only update to HACOS console session security policy.
     *
     * @return array<string, mixed>
     */
    public static function updateSessionPolicy(Database $db, array $ctx, array $payload, Request $request): array
    {
        HacosFoundationService::ensureInitialized($db);
        HacosPermissionService::requireCeo($ctx, $db, $request, 'update_session_policy');

        if (!empty($payload['allow_ai_interactive_login'])) {
            HacosFoundationService::appendAuditEvent($db, $ctx['user'], 'HACOS_AI_LOGIN_POLICY_BLOCKED', 'session_policy', 'allow_ai_interactive_login', ['attempted' => true], 'denied', $request);
            Response::error('Security invariant violated: AI interactive login is permanently forbidden.', 403, null, 'AI_ACTOR_FORBIDDEN');
        }

        $policyKey = trim((string)($payload['policy_key'] ?? 'default_console'));
        $existing = $db->fetchOne('SELECT * FROM hacos_session_policies WHERE policy_key = :k LIMIT 1', ['k' => $policyKey]);
        if (!$existing) {
            Response::notFound("Session policy '{$policyKey}' not found.");
        }

        $idle = isset($payload['idle_timeout_minutes']) ? max(5, min(720, (int)$payload['idle_timeout_minutes'])) : (int)$existing['idle_timeout_minutes'];
        $maxConc = isset($payload['max_concurrent_sessions']) ? max(1, min(10, (int)$payload['max_concurrent_sessions'])) : (int)$existing['max_concurrent_sessions'];
        $reqMfa = isset($payload['require_mfa_for_ceo_actions']) ? (!empty($payload['require_mfa_for_ceo_actions']) ? 1 : 0) : (int)$existing['require_mfa_for_ceo_actions'];
        $reqUa = isset($payload['require_ua_binding']) ? (!empty($payload['require_ua_binding']) ? 1 : 0) : (int)$existing['require_ua_binding'];
        $revOnChange = isset($payload['revoke_on_role_change']) ? (!empty($payload['revoke_on_role_change']) ? 1 : 0) : (int)$existing['revoke_on_role_change'];

        $db->execute(
            'UPDATE hacos_session_policies
             SET idle_timeout_minutes = :idle,
                 max_concurrent_sessions = :maxc,
                 require_mfa_for_ceo_actions = :mfa,
                 require_ua_binding = :ua,
                 revoke_on_role_change = :roc,
                 allow_ai_interactive_login = 0,
                 updated_by_user_id = :uby
             WHERE policy_key = :pk',
            [
                'idle' => $idle,
                'maxc' => $maxConc,
                'mfa' => $reqMfa,
                'ua' => $reqUa,
                'roc' => $revOnChange,
                'uby' => $ctx['user_id'],
                'pk' => $policyKey,
            ]
        );

        self::recordHistoryAndAudit(
            $db,
            $ctx,
            'SESSION_POLICY_UPDATED',
            null,
            null,
            'hacos.sessions.manage',
            '*',
            null,
            [
                'idle_timeout_minutes' => (int)$existing['idle_timeout_minutes'],
                'max_concurrent_sessions' => (int)$existing['max_concurrent_sessions'],
                'require_mfa_for_ceo_actions' => (bool)$existing['require_mfa_for_ceo_actions'],
                'require_ua_binding' => (bool)$existing['require_ua_binding'],
                'revoke_on_role_change' => (bool)$existing['revoke_on_role_change'],
            ],
            [
                'idle_timeout_minutes' => $idle,
                'max_concurrent_sessions' => $maxConc,
                'require_mfa_for_ceo_actions' => (bool)$reqMfa,
                'require_ua_binding' => (bool)$reqUa,
                'revoke_on_role_change' => (bool)$revOnChange,
            ],
            "Updated session policy {$policyKey}",
            $request,
            'session_policy',
            $policyKey
        );

        $updated = $db->fetchOne('SELECT * FROM hacos_session_policies WHERE policy_key = :pk LIMIT 1', ['pk' => $policyKey]);
        if ($updated) {
            $updated['idle_timeout_minutes'] = (int)$updated['idle_timeout_minutes'];
            $updated['max_concurrent_sessions'] = (int)$updated['max_concurrent_sessions'];
            $updated['require_mfa_for_ceo_actions'] = (bool)$updated['require_mfa_for_ceo_actions'];
            $updated['require_ua_binding'] = (bool)$updated['require_ua_binding'];
            $updated['revoke_on_role_change'] = (bool)$updated['revoke_on_role_change'];
            $updated['allow_ai_interactive_login'] = false;
        }
        return $updated ?: [];
    }

    /**
     * List immutable identity & permission change history.
     *
     * @return array<int, array<string, mixed>>
     */
    public static function listPermissionHistory(Database $db, array $ctx, int $limit = 80, ?string $targetUserId = null): array
    {
        HacosFoundationService::ensureInitialized($db);
        $safeLimit = max(1, min(200, $limit));

        $sql = 'SELECT h.*, tu.full_name AS target_name, tu.email AS target_email,
                       au.full_name AS actor_name, au.email AS actor_email
                FROM hacos_permission_history h
                LEFT JOIN users tu ON tu.id = h.target_user_id
                LEFT JOIN users au ON au.id = h.actor_user_id
                WHERE 1=1';
        $params = [];
        if ($targetUserId !== null && trim($targetUserId) !== '') {
            $sql .= ' AND h.target_user_id = :tuid';
            $params['tuid'] = trim($targetUserId);
        }
        if (!empty($ctx['is_department_scoped'])) {
            $depts = $ctx['scoped_departments'] ?? [];
            if (empty($depts)) {
                return [];
            }
            $phs = [];
            foreach ($depts as $i => $d) {
                $k = 'hd_' . $i;
                $phs[] = ':' . $k;
                $params[$k] = strtoupper($d);
            }
            $sql .= ' AND h.department_code IN (' . implode(', ', $phs) . ')';
        }

        $sql .= " ORDER BY h.seq_no DESC LIMIT {$safeLimit}";
        $rows = $db->fetchAll($sql, $params);
        foreach ($rows as &$row) {
            $row['before'] = json_decode((string)($row['before_json'] ?? 'null'), true);
            $row['after'] = json_decode((string)($row['after_json'] ?? 'null'), true);
            unset($row['before_json'], $row['after_json']);
        }
        unset($row);
        return $rows;
    }

    /**
     * @return array<string, mixed>
     */
    private static function requireConsoleTargetUser(Database $db, string $userId, bool $requireActive = true): array
    {
        $row = $db->fetchOne(
            'SELECT id, full_name, email, role, status, assigned_permissions FROM users WHERE id = :id LIMIT 1',
            ['id' => $userId]
        );
        if (!$row) {
            Response::notFound('Target user account was not found.');
        }
        if ($requireActive && ($row['status'] ?? '') !== 'active') {
            Response::error('Target console user account is not active.', 422);
        }
        if (!Auth::isConsoleRole((string)($row['role'] ?? ''))) {
            Response::error('Target account is not an internal console employee. External portal accounts cannot hold HACOS roles or permissions.', 403, null, 'HACOS_PORTAL_ROLE_FORBIDDEN');
        }
        return $row;
    }

    /**
     * @return array<int, string>
     */
    private static function decodeBasePermissions(array $userRow, string $platformRole): array
    {
        if ($platformRole === 'superadmin') {
            return ['*'];
        }
        foreach ([$userRow['assigned_permissions'] ?? null, $userRow['profile_permissions'] ?? null] as $raw) {
            if (is_string($raw) && trim($raw) !== '') {
                $decoded = json_decode($raw, true);
                if (is_array($decoded)) {
                    return array_values(array_unique(array_map('strval', $decoded)));
                }
            }
        }
        return DashboardConfigService::getDefaultPermissionsForRole($platformRole);
    }

    /**
     * @return array{effective: array<int, string>, denied: array<int, string>}
     */
    private static function computeEffectivePermissions(string $platformRole, bool $isCeo, array $basePerms, array $overrides): array
    {
        if ($isCeo || $platformRole === 'superadmin') {
            return ['effective' => ['*'], 'denied' => []];
        }
        $allowed = $basePerms;
        $denied = [];
        foreach ($overrides as $ov) {
            $pk = trim((string)($ov['permission_key'] ?? ''));
            if ($pk === '') continue;
            if (strtolower((string)($ov['effect'] ?? 'allow')) === 'deny') {
                $denied[] = $pk;
            } elseif (!in_array($pk, HacosPermissionService::CEO_LOCKED_PERMISSIONS, true)) {
                $allowed[] = $pk;
            }
        }
        $allowed = array_values(array_diff(array_unique($allowed), HacosPermissionService::CEO_LOCKED_PERMISSIONS, $denied));
        return ['effective' => $allowed, 'denied' => array_values(array_unique($denied))];
    }

    private static function resolveDisplayHacosRole(string $platformRole, array $perms, array $roleSlugs): string
    {
        if ($platformRole === 'superadmin') return 'ceo';
        if (in_array('hacos.role.auditor', $perms, true) || in_array('auditor', $roleSlugs, true)) return 'auditor';
        if (in_array('hacos.role.chief_of_staff', $perms, true) || in_array('chief_of_staff', $roleSlugs, true)) return 'chief_of_staff';
        if (in_array('hacos.role.dept_head', $perms, true) || in_array('dept_head', $roleSlugs, true)) return 'dept_head';
        if (in_array('hacos.role.developer', $perms, true) || in_array('developer', $roleSlugs, true)) return 'developer';
        if (in_array('hacos.role.reviewer', $perms, true) || in_array('reviewer', $roleSlugs, true)) return 'reviewer';
        if ($platformRole === 'admin') return 'admin';
        if ($platformRole === 'manager') return 'manager';
        return 'reviewer';
    }

    private static function revokeSessionsIfPolicyEnabled(Database $db, string $targetUserId, string $reason): void
    {
        try {
            $policy = $db->fetchOne('SELECT revoke_on_role_change FROM hacos_session_policies WHERE policy_key = "default_console" LIMIT 1');
            $shouldRevoke = !$policy || !empty($policy['revoke_on_role_change']);
            if ($shouldRevoke) {
                Auth::revokeAllUserSessions($targetUserId, $reason, true);
            }
        } catch (Throwable) {
            Auth::revokeAllUserSessions($targetUserId, $reason, true);
        }
    }

    private static function normalizeOptionalDatetime(mixed $raw): ?string
    {
        if (!is_string($raw) || trim($raw) === '') {
            return null;
        }
        $ts = strtotime(trim($raw));
        return $ts ? gmdate('Y-m-d H:i:s', $ts) : null;
    }

    private static function recordHistoryAndAudit(
        Database $db,
        array $ctx,
        string $changeType,
        ?string $targetUserId,
        ?string $roleSlug,
        ?string $permKey,
        string $countryCode,
        ?string $deptCode,
        ?array $before,
        ?array $after,
        string $reason,
        Request $request,
        string $resourceType,
        string $resourceId
    ): void {
        $reqId = AdminAuditService::resolveRequestReference($request);
        $ip = $request->getIp();
        $beforeRedacted = $before !== null ? AdminAuditService::redactDetails($before) : null;
        $afterRedacted = $after !== null ? AdminAuditService::redactDetails($after) : null;

        try {
            $db->execute(
                'INSERT INTO hacos_permission_history
                 (id, target_user_id, actor_user_id, change_type, role_slug, permission_key, country_code, department_code, before_json, after_json, reason, request_id, ip_address, created_at_utc)
                 VALUES
                 (:id, :tuid, :auid, :ctype, :rslug, :pkey, :cc, :dc, :bjson, :ajson, :rsn, :reqid, :ip, :cat)',
                [
                    'id' => Security::generateUuid(),
                    'tuid' => $targetUserId,
                    'auid' => $ctx['user_id'],
                    'ctype' => substr($changeType, 0, 64),
                    'rslug' => $roleSlug ? substr($roleSlug, 0, 48) : null,
                    'pkey' => $permKey ? substr($permKey, 0, 96) : null,
                    'cc' => substr($countryCode, 0, 4),
                    'dc' => $deptCode ? substr($deptCode, 0, 24) : null,
                    'bjson' => $beforeRedacted !== null ? json_encode($beforeRedacted) : null,
                    'ajson' => $afterRedacted !== null ? json_encode($afterRedacted) : null,
                    'rsn' => mb_substr($reason, 0, 255),
                    'reqid' => $reqId,
                    'ip' => substr((string)$ip, 0, 64),
                    'cat' => gmdate('Y-m-d H:i:s'),
                ]
            );
        } catch (Throwable $e) {
            Security::logPrivateError('HacosPermissionHistoryInsert', $e, ['change_type' => $changeType]);
        }

        $diff = AdminAuditService::buildDiff($before ?? [], $after ?? []);
        $diff['target_user_id'] = $targetUserId;
        $diff['reason'] = $reason;

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_' . $changeType,
            $resourceType,
            $resourceId,
            $diff,
            'success',
            $request
        );
        AdminAuditService::record(
            $db,
            $ctx['user'],
            'HACOS_' . $changeType,
            'hacos_' . $resourceType,
            $resourceId,
            $diff,
            'success',
            $request,
            $reqId
        );
    }
}
