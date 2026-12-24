<?php
/**
 * @file HacosPermissionService.php
 * HACOS Phase C + D — Central Server-Side Identity, CEO Governance, Role & RBAC Resolution Engine
 *
 * Security Guarantees:
 * - Denies all portal roles (customer, student, agent, instructor) -> 403 HACOS_PORTAL_ROLE_FORBIDDEN
 * - Denies any non-human / AI actor claim -> 403 AI_ACTOR_FORBIDDEN
 * - Supports primary SuperAdmin CEO + multiple CEO/Regional CEO appointments in hacos_ceo_appointments
 * - Never allows non-CEO (including Chief of Staff or Admin) to appoint CEO, override CEO locks, or claim CEO perms
 * - Applies explicit user permission overrides (DENY always supersedes ALLOW) and scoped role bindings
 * - Enforces department + country resource isolation and anti-self-escalation rules
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Services\DashboardConfigService;
use Throwable;

class HacosPermissionService
{
    public const ALL_HACOS_PERMISSIONS = [
        'hacos',
        'hacos.overview.view',
        'hacos.organization.view',
        'hacos.settings.view',
        'hacos.audit.read',
        'hacos.ceo.governance',
        'hacos.role.ceo',
        'hacos.role.chief_of_staff',
        'hacos.role.dept_head',
        'hacos.role.auditor',
        'hacos.role.developer',
        'hacos.role.reviewer',
        'hacos.data.read',
        'hacos.data.write',
        'hacos.identity.view',
        'hacos.roles.manage',
        'hacos.permissions.manage',
        'hacos.sessions.manage',
        'hacos.org.manage',
        'hacos.employees.manage',
        'hacos.ai_employees.view',
        'hacos.ai_employees.manage',
        'hacos.providers.manage',
        'hacos.models.view',
        'hacos.models.manage',
        'hacos.tools.view',
        'hacos.tools.manage',
        'hacos.tools.execute',
        'hacos.approvals.view',
        'hacos.approvals.decide',
        'hacos.budgets.view',
        'hacos.budgets.manage',
        'hacos.usage.view',
        'hacos.developer.view',
        'hacos.developer.audit',
        'hacos.developer.execute',
        'hacos.developer.escalate',
        'hacos.developer.review',
        'hacos.developer.release',
        'hacos.commercial.view',
        'hacos.commercial.manage',
        'hacos.knowledge.view',
        'hacos.knowledge.read',
        'hacos.knowledge.write',
        'hacos.knowledge.publish',
        'hacos.knowledge.manage',
        'hacos.command_centre.view',
        'hacos.command_centre.manage',
        'hacos.briefs.generate',
        'hacos.tasks.view',
        'hacos.tasks.manage',
        'hacos.projects.view',
        'hacos.projects.manage',
        'hacos.tasks.assign',
        'hacos.tasks.verify',
        'hacos.workflows.view',
        'hacos.workflows.manage',
        'hacos.workflows.execute',
        'hacos.integrations.view',
        'hacos.integrations.manage',
        'hacos.integrations.execute',
        'hacos.cs.view',
        'hacos.cs.triage',
        'hacos.cs.approve_reply',
        'hacos.finance.view',
        'hacos.finance.reconcile',
        'hacos.finance.propose_correction',
        'hacos.reports.view',
        'hacos.reports.build',
        'hacos.reports.export',
        'hacos.schedules.view',
        'hacos.schedules.manage',
        'hacos.automation.manage',
        'hacos.automation.execute',
        'hacos.dead_letters.manage',
        'hacos.security.view',
        'hacos.security.manage',
        'hacos.compliance.manage',
        'hacos.privacy.manage',
        'hacos.resilience.view',
        'hacos.resilience.manage',
        'hacos.ops.view',
        'hacos.ops.manage',
        'hacos.incidents.manage',
        'hacos.changes.manage',
        'hacos.platform.tenants.view',
        'hacos.platform.tenants.manage',
        'hacos.countries.manage',
        'hacos.mobile_api.manage',
    ];

    public const CEO_LOCKED_PERMISSIONS = [
        'hacos.ceo.governance',
        'hacos.role.ceo',
        '*',
    ];

    public const CANONICAL_ROLES = [
        'ceo',
        'chief_of_staff',
        'dept_head',
        'ai_employee',
        'admin',
        'manager',
        'auditor',
        'developer',
        'reviewer',
    ];

    public const ROLE_RANK = [
        'ceo' => 1,
        'chief_of_staff' => 2,
        'dept_head' => 3,
        'admin' => 4,
        'manager' => 5,
        'auditor' => 6,
        'developer' => 7,
        'reviewer' => 8,
        'ai_employee' => 90,
    ];

    /**
     * Resolve authenticated HACOS governance context or terminate with 403 + audit trail.
     *
     * @return array<string, mixed>
     */
    public static function resolveActorContext(Database $db, array $user, Request $request): array
    {
        $role = strtolower(trim((string)($user['role'] ?? 'customer')));
        $userId = (string)($user['id'] ?? '');
        $actorTypeClaim = strtolower(trim((string)($user['actor_type'] ?? $request->getHeader('x-hacos-actor-type', '') ?? '')));

        // 1. Block any non-human / AI employee interactive actor claim unconditionally
        if (
            $role === 'ai_employee'
            || !empty($user['is_ai_actor'])
            || $actorTypeClaim === 'ai_employee'
            || $actorTypeClaim === 'ai'
        ) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $user,
                'HACOS_AI_ACTOR_BLOCKED',
                'security_guard',
                $userId ?: null,
                ['claimed_role' => $role, 'actor_type_claim' => $actorTypeClaim],
                'denied',
                $request
            );
            Response::error(
                'AI Employee actors cannot authenticate or access interactive HACOS endpoints.',
                403,
                ['actor_class' => 'ai_employee'],
                'AI_ACTOR_FORBIDDEN'
            );
        }

        // 1b. Verify authenticated user/email is NOT registered as an AI Employee identity
        try {
            $emailLower = strtolower(trim((string)($user['email'] ?? '')));
            $aiReg = $db->fetchOne(
                'SELECT id, employee_code FROM hacos_ai_identity_registry
                 WHERE (user_id IS NOT NULL AND user_id = :uid) OR (LOWER(email) = :em AND :em2 != "")
                 LIMIT 1',
                ['uid' => $userId, 'em' => $emailLower, 'em2' => $emailLower]
            );
            if ($aiReg) {
                HacosFoundationService::appendAuditEvent(
                    $db,
                    $user,
                    'HACOS_AI_ACTOR_BLOCKED',
                    'security_guard',
                    $userId ?: null,
                    ['ai_registry_id' => $aiReg['id'], 'employee_code' => $aiReg['employee_code'] ?? null],
                    'denied',
                    $request
                );
                Response::error(
                    'AI Employee identities cannot authenticate or access interactive HACOS endpoints.',
                    403,
                    ['actor_class' => 'ai_employee'],
                    'AI_ACTOR_FORBIDDEN'
                );
            }
        } catch (Throwable) {
        }

        // 2. Block all external portal roles unconditionally
        if (in_array($role, DashboardConfigService::PORTAL_ROLES, true) || !Auth::isConsoleRole($role)) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $user,
                'HACOS_PORTAL_ACCESS_DENIED',
                'security_guard',
                $userId ?: null,
                ['role' => $role, 'path' => $request->getPath()],
                'denied',
                $request
            );
            Response::error(
                'Access denied. External portal accounts cannot access internal HACOS governance workspaces.',
                403,
                ['role' => $role],
                'HACOS_PORTAL_ROLE_FORBIDDEN'
            );
        }

        // 2b. Enforce forced password rotation before accessing any HACOS endpoint
        if (Auth::isPasswordResetRequired($user)) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $user,
                'HACOS_PASSWORD_CHANGE_REQUIRED_BLOCK',
                'security_guard',
                $userId ?: null,
                ['role' => $role, 'path' => $request->getPath()],
                'denied',
                $request
            );
            Response::error(
                'You must set a new permanent password before accessing HACOS governance endpoints.',
                403,
                ['must_change_password' => true],
                'PASSWORD_CHANGE_REQUIRED'
            );
        }

        $requestedCountry = strtoupper(trim((string)($request->getHeader('x-country-scope', 'NG') ?? 'NG'))) ?: 'NG';
        $basePerms = is_array($user['permissions'] ?? null)
            ? array_values(array_unique(array_map('strval', $user['permissions'])))
            : [];
        $isSuperAdmin = ($role === 'superadmin');

        // 3. Evaluate Phase D CEO appointments (superadmin OR active CEO appointment matching country or '*')
        $ceoAppointment = self::resolveActiveCeoAppointment($db, $userId, $requestedCountry);
        $isCeo = $isSuperAdmin || ($ceoAppointment !== null);
        $isPrimarySuperAdmin = $isSuperAdmin;

        // 4. Load active Phase D scoped role assignments & explicit permission overrides
        $roleAssignments = self::loadActiveRoleAssignments($db, $userId, $requestedCountry);
        $overrides = self::loadActivePermissionOverrides($db, $userId, $requestedCountry);

        // 5. Load active Phase C department scope bindings
        $scopes = [];
        try {
            $scopes = $db->fetchAll(
                'SELECT id, department_code, country_code, hacos_role_override, is_department_head
                 FROM hacos_user_department_scopes
                 WHERE user_id = :uid AND status = "active"
                 ORDER BY department_code ASC',
                ['uid' => $userId]
            );
        } catch (Throwable) {
            $scopes = [];
        }

        $scopedDepartments = [];
        $scopedCountries = [];
        $roleOverrides = [];
        foreach ($scopes as $sc) {
            $code = strtoupper(trim((string)($sc['department_code'] ?? '')));
            if ($code !== '') {
                $scopedDepartments[] = $code;
            }
            $cc = strtoupper(trim((string)($sc['country_code'] ?? '')));
            if ($cc !== '') {
                $scopedCountries[] = $cc;
            }
            $ov = strtolower(trim((string)($sc['hacos_role_override'] ?? '')));
            if ($ov !== '' && $ov !== 'ceo' && $ov !== 'ai_employee') {
                $roleOverrides[] = $ov;
            }
        }
        foreach ($roleAssignments as $ra) {
            $dept = strtoupper(trim((string)($ra['department_code'] ?? '')));
            if ($dept !== '') {
                $scopedDepartments[] = $dept;
            }
            $cc = strtoupper(trim((string)($ra['country_code'] ?? '')));
            if ($cc !== '') {
                $scopedCountries[] = $cc;
            }
            $rSlug = strtolower(trim((string)($ra['role_slug'] ?? '')));
            if ($rSlug !== '' && $rSlug !== 'ceo' && $rSlug !== 'ai_employee') {
                $roleOverrides[] = $rSlug;
            }
        }
        $scopedDepartments = array_values(array_unique($scopedDepartments));
        $scopedCountries = array_values(array_unique($scopedCountries ?: ['NG']));

        // Compute effective permissions: base role/user perms + allowed overrides - denied overrides
        $effectivePerms = $basePerms;
        $deniedPerms = [];
        foreach ($overrides as $ov) {
            $permKey = trim((string)($ov['permission_key'] ?? ''));
            if ($permKey === '') {
                continue;
            }
            $effect = strtolower((string)($ov['effect'] ?? 'allow'));
            if ($effect === 'deny') {
                $deniedPerms[] = $permKey;
            } elseif ($effect === 'allow' && !in_array($permKey, self::CEO_LOCKED_PERMISSIONS, true)) {
                $effectivePerms[] = $permKey;
            }
        }
        if (!$isCeo) {
            // Strip CEO-locked permissions and wildcard escalation from non-CEO actors
            $effectivePerms = array_values(array_diff($effectivePerms, self::CEO_LOCKED_PERMISSIONS));
        }
        $effectivePerms = array_values(array_diff(array_unique($effectivePerms), $deniedPerms));

        // 6. Verify explicit HACOS console grant (unless active CEO)
        if (!$isCeo && !self::hasAnyHacosGrant($effectivePerms) && empty($roleOverrides)) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $user,
                'HACOS_ACCESS_DENIED',
                'rbac_guard',
                $userId ?: null,
                ['role' => $role, 'path' => $request->getPath()],
                'denied',
                $request
            );
            Response::error(
                'Access denied. Your console account does not hold any HACOS governance permissions.',
                403,
                null,
                'HACOS_PERMISSION_DENIED'
            );
        }

        if (!$isCeo && !empty($roleOverrides)) {
            $roleDefaults = self::loadCanonicalRoleDefaultPermissions($db, $roleOverrides);
            if (!empty($roleDefaults)) {
                $effectivePerms = array_merge($effectivePerms, $roleDefaults);
                $effectivePerms = array_values(array_diff($effectivePerms, self::CEO_LOCKED_PERMISSIONS));
                $effectivePerms = array_values(array_diff(array_unique($effectivePerms), $deniedPerms));
            }
        }

        $hacosRole = $isCeo ? 'ceo' : self::resolveCanonicalHacosRole($role, $effectivePerms, $roleOverrides);

        // Enforce CEO country boundary if regional CEO appointment
        $ceoCountryScope = '*';
        if ($isPrimarySuperAdmin) {
            $ceoCountryScope = '*';
        } elseif ($ceoAppointment !== null) {
            $ceoCountryScope = strtoupper((string)($ceoAppointment['country_code'] ?? 'NG')) ?: 'NG';
        }

        $isChiefOfStaff = !$isCeo && $hacosRole === 'chief_of_staff';
        $isAuditor = !$isCeo && $hacosRole === 'auditor';
        $isReadOnlyRole = in_array($hacosRole, ['auditor', 'reviewer'], true);
        $isDepartmentScoped = !$isCeo && !$isChiefOfStaff && !$isAuditor && ($hacosRole === 'dept_head' || !empty($scopedDepartments));

        return [
            'user' => $user,
            'user_id' => $userId,
            'actor_class' => 'human',
            'is_ai_actor' => false,
            'platform_role' => $role,
            'hacos_role' => $hacosRole,
            'is_ceo' => $isCeo,
            'is_primary_superadmin' => $isPrimarySuperAdmin,
            'ceo_appointment' => $ceoAppointment,
            'ceo_country_scope' => $ceoCountryScope,
            'is_chief_of_staff' => $isChiefOfStaff,
            'is_auditor' => $isAuditor,
            'is_read_only' => $isReadOnlyRole,
            'is_department_scoped' => $isDepartmentScoped,
            'scoped_departments' => $scopedDepartments,
            'scoped_countries' => $isCeo && $ceoCountryScope === '*' ? ['*'] : $scopedCountries,
            'denied_permissions' => array_values(array_unique($deniedPerms)),
            'permissions' => $isCeo ? ['*'] : $effectivePerms,
            'country_scope' => $requestedCountry,
        ];
    }

    /**
     * Authoritative human reviewer guard: derives actor identity strictly from server-verified context
     * AND rejects any client claim attempting to verify/approve as an AI actor.
     */
    public static function assertHumanReviewer(
        array $ctx,
        array $payload,
        Database $db,
        Request $request,
        string $errorCode = 'AI_SELF_VERIFY_BLOCKED',
        string $message = 'AI employees cannot verify or approve deliverables.'
    ): void {
        $claimedActorType = strtolower(trim((string)($payload['actor_type'] ?? '')));
        $isClaimingAi = !empty($payload['actor_is_ai']) || in_array($claimedActorType, ['ai', 'ai_employee'], true);
        if (
            $isClaimingAi
            || ($ctx['actor_class'] ?? 'ai_employee') !== 'human'
            || !empty($ctx['is_ai_actor'])
            || ($ctx['hacos_role'] ?? '') === 'ai_employee'
        ) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'] ?? null,
                'HACOS_AI_REVIEW_BLOCKED',
                'security_guard',
                $ctx['user_id'] ?? null,
                ['error_code' => $errorCode, 'claimed_ai' => $isClaimingAi],
                'denied',
                $request
            );
            Response::error($message, 403, ['actor_class' => $ctx['actor_class'] ?? 'unknown'], $errorCode);
        }
    }

    public static function hasPermissionInContext(array $ctx, string $permission): bool
    {
        $denied = is_array($ctx['denied_permissions'] ?? null) ? $ctx['denied_permissions'] : [];
        if (in_array($permission, $denied, true)) {
            return false;
        }

        if (!empty($ctx['is_ceo'])) {
            return true;
        }

        // Strict safeguard: non-CEO may NEVER claim hacos.ceo.governance or hacos.role.ceo even via wildcard
        if (in_array($permission, self::CEO_LOCKED_PERMISSIONS, true)) {
            return false;
        }

        // Strict read-only enforcement for auditor and reviewer across all Phase C/D/E mutation permissions
        if (!empty($ctx['is_read_only']) && in_array($permission, [
            'hacos.data.write',
            'hacos.roles.manage',
            'hacos.permissions.manage',
            'hacos.sessions.manage',
            'hacos.org.manage',
            'hacos.employees.manage',
            'hacos.ai_employees.manage',
            'hacos.providers.manage',
            'hacos.models.manage',
            'hacos.tools.manage',
            'hacos.tools.execute',
            'hacos.approvals.decide',
            'hacos.budgets.manage',
            'hacos.developer.execute',
            'hacos.developer.escalate',
            'hacos.developer.review',
            'hacos.developer.release',
            'hacos.commercial.manage',
            'hacos.knowledge.write',
            'hacos.knowledge.publish',
            'hacos.knowledge.manage',
            'hacos.command_centre.manage',
            'hacos.briefs.generate',
            'hacos.tasks.manage',
            'hacos.projects.manage',
            'hacos.tasks.assign',
            'hacos.tasks.verify',
            'hacos.workflows.manage',
            'hacos.workflows.execute',
            'hacos.integrations.manage',
            'hacos.integrations.execute',
            'hacos.cs.triage',
            'hacos.cs.approve_reply',
            'hacos.finance.reconcile',
            'hacos.finance.propose_correction',
            'hacos.reports.build',
            'hacos.schedules.manage',
            'hacos.automation.manage',
            'hacos.automation.execute',
            'hacos.dead_letters.manage',
            'hacos.security.manage',
            'hacos.compliance.manage',
            'hacos.privacy.manage',
            'hacos.resilience.manage',
            'hacos.ops.manage',
            'hacos.incidents.manage',
            'hacos.changes.manage',
            'hacos.platform.tenants.manage',
            'hacos.countries.manage',
            'hacos.mobile_api.manage',
        ], true)) {
            return false;
        }

        $perms = is_array($ctx['permissions'] ?? null) ? $ctx['permissions'] : [];
        if (in_array('*', $perms, true) || in_array($permission, $perms, true)) {
            return true;
        }

        if (in_array($permission, ['hacos.overview.view', 'hacos.organization.view'], true) && in_array('hacos', $perms, true)) {
            return true;
        }

        if ($permission === 'hacos.identity.view' && (
            in_array('hacos.roles.manage', $perms, true)
            || in_array('hacos.permissions.manage', $perms, true)
            || in_array('hacos.sessions.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.ai_employees.view' && (
            in_array('hacos.ai_employees.manage', $perms, true)
            || in_array('hacos.tools.execute', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }
        if ($permission === 'hacos.models.view' && (
            in_array('hacos.models.manage', $perms, true)
            || in_array('hacos.providers.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }
        if ($permission === 'hacos.tools.view' && (
            in_array('hacos.tools.manage', $perms, true)
            || in_array('hacos.tools.execute', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }
        if ($permission === 'hacos.approvals.view' && (
            in_array('hacos.approvals.decide', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }
        if ($permission === 'hacos.budgets.view' && (
            in_array('hacos.budgets.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }
        if ($permission === 'hacos.usage.view' && (
            in_array('hacos.budgets.view', $perms, true)
            || in_array('hacos.budgets.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.developer.view' && (
            in_array('hacos.developer.audit', $perms, true)
            || in_array('hacos.developer.execute', $perms, true)
            || in_array('hacos.developer.escalate', $perms, true)
            || in_array('hacos.developer.review', $perms, true)
            || in_array('hacos.developer.release', $perms, true)
            || in_array('hacos.role.developer', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.commercial.view' && (
            in_array('hacos.commercial.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if (in_array($permission, ['hacos.knowledge.view', 'hacos.knowledge.read'], true) && (
            in_array('hacos.knowledge.view', $perms, true)
            || in_array('hacos.knowledge.read', $perms, true)
            || in_array('hacos.knowledge.write', $perms, true)
            || in_array('hacos.knowledge.publish', $perms, true)
            || in_array('hacos.knowledge.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }
        if (in_array($permission, ['hacos.knowledge.write', 'hacos.knowledge.publish'], true)
            && in_array('hacos.knowledge.manage', $perms, true)
        ) {
            return true;
        }

        if ($permission === 'hacos.command_centre.view' && (
            in_array('hacos.command_centre.manage', $perms, true)
            || in_array('hacos.briefs.generate', $perms, true)
            || in_array('hacos.tasks.view', $perms, true)
            || in_array('hacos.tasks.manage', $perms, true)
            || in_array('hacos.role.chief_of_staff', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.tasks.view' && (
            in_array('hacos.tasks.manage', $perms, true)
            || in_array('hacos.tasks.assign', $perms, true)
            || in_array('hacos.tasks.verify', $perms, true)
            || in_array('hacos.projects.view', $perms, true)
            || in_array('hacos.projects.manage', $perms, true)
            || in_array('hacos.command_centre.view', $perms, true)
            || in_array('hacos.command_centre.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.projects.view' && (
            in_array('hacos.projects.manage', $perms, true)
            || in_array('hacos.tasks.view', $perms, true)
            || in_array('hacos.tasks.manage', $perms, true)
            || in_array('hacos.tasks.assign', $perms, true)
            || in_array('hacos.tasks.verify', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.workflows.view' && (
            in_array('hacos.workflows.manage', $perms, true)
            || in_array('hacos.workflows.execute', $perms, true)
            || in_array('hacos.organization.view', $perms, true)
            || in_array('hacos.org.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.integrations.view' && (
            in_array('hacos.integrations.manage', $perms, true)
            || in_array('hacos.integrations.execute', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.cs.view' && (
            in_array('hacos.cs.triage', $perms, true)
            || in_array('hacos.cs.approve_reply', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.finance.view' && (
            in_array('hacos.finance.reconcile', $perms, true)
            || in_array('hacos.finance.propose_correction', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.reports.view' && (
            in_array('hacos.reports.build', $perms, true)
            || in_array('hacos.reports.export', $perms, true)
            || in_array('hacos.schedules.view', $perms, true)
            || in_array('hacos.schedules.manage', $perms, true)
            || in_array('hacos.automation.manage', $perms, true)
            || in_array('hacos.automation.execute', $perms, true)
            || in_array('hacos.dead_letters.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.schedules.view' && (
            in_array('hacos.schedules.manage', $perms, true)
            || in_array('hacos.automation.manage', $perms, true)
            || in_array('hacos.automation.execute', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.security.view' && (
            in_array('hacos.security.manage', $perms, true)
            || in_array('hacos.compliance.manage', $perms, true)
            || in_array('hacos.privacy.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.resilience.view' && (
            in_array('hacos.resilience.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.ops.view' && (
            in_array('hacos.ops.manage', $perms, true)
            || in_array('hacos.incidents.manage', $perms, true)
            || in_array('hacos.changes.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        if ($permission === 'hacos.platform.tenants.view' && (
            in_array('hacos.platform.tenants.manage', $perms, true)
            || in_array('hacos.countries.manage', $perms, true)
            || in_array('hacos.mobile_api.manage', $perms, true)
            || in_array('hacos.audit.read', $perms, true)
        )) {
            return true;
        }

        return false;
    }

    public static function requirePermission(array $ctx, string $permission, Database $db, Request $request, ?string $deptCode = null, ?string $countryCode = null): void
    {
        if (!self::hasPermissionInContext($ctx, $permission)) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_PERMISSION_DENIED',
                'rbac_guard',
                $deptCode,
                [
                    'required_permission' => $permission,
                    'hacos_role' => $ctx['hacos_role'] ?? null,
                    'path' => $request->getPath(),
                ],
                'denied',
                $request
            );
            Response::error(
                "Access denied. Missing required HACOS governance permission '{$permission}'.",
                403,
                ['required_permission' => $permission],
                'HACOS_PERMISSION_DENIED'
            );
        }

        if ($deptCode !== null && trim($deptCode) !== '') {
            self::assertDepartmentScope($ctx, strtoupper(trim($deptCode)), $db, $request);
        }
        if ($countryCode !== null && trim($countryCode) !== '') {
            self::assertCountryScope($ctx, strtoupper(trim($countryCode)), $db, $request);
        }
    }

    public static function requireCeo(array $ctx, Database $db, Request $request, string $actionLabel = 'ceo_governance_action', bool $requirePrimarySuperAdmin = false): void
    {
        $hasPrimary = !empty($ctx['is_primary_superadmin']) && ($ctx['platform_role'] ?? '') === 'superadmin';
        $hasCeo = !empty($ctx['is_ceo']);

        if ($requirePrimarySuperAdmin && $hasPrimary) {
            return;
        }
        if (!$requirePrimarySuperAdmin && $hasCeo) {
            return;
        }

        $isCosAttempt = !empty($ctx['is_chief_of_staff']);
        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            $isCosAttempt ? 'HACOS_CHIEF_OF_STAFF_CEO_OVERRIDE_BLOCKED' : 'HACOS_CEO_AUTHORITY_DENIED',
            'ceo_lock',
            $actionLabel,
            [
                'attempted_action' => $actionLabel,
                'hacos_role' => $ctx['hacos_role'],
                'platform_role' => $ctx['platform_role'],
                'require_primary_superadmin' => $requirePrimarySuperAdmin,
                'path' => $request->getPath(),
            ],
            'denied',
            $request
        );

        Response::error(
            $isCosAttempt
                ? 'Blocked: Chief of Staff cannot override CEO authority or mutate CEO-locked governance controls.'
                : ($requirePrimarySuperAdmin
                    ? 'Restricted action: Only the Primary Super Admin CEO can perform this governance change.'
                    : 'Restricted action: Only an active CEO can perform this governance change.'),
            403,
            ['required_role' => $requirePrimarySuperAdmin ? 'primary_superadmin_ceo' : 'ceo', 'current_hacos_role' => $ctx['hacos_role']],
            $isCosAttempt ? 'CEO_OVERRIDE_FORBIDDEN' : 'CEO_AUTHORITY_REQUIRED'
        );
    }

    public static function assertDepartmentScope(array $ctx, string $deptCode, Database $db, Request $request): void
    {
        $clean = strtoupper(trim($deptCode));
        if ($clean === '' || empty($ctx['is_department_scoped'])) {
            return;
        }

        $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
        if (!in_array($clean, $allowed, true)) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_DEPARTMENT_SCOPE_DENIED',
                'department',
                $clean,
                [
                    'requested_department' => $clean,
                    'assigned_departments' => $allowed,
                    'hacos_role' => $ctx['hacos_role'],
                ],
                'denied',
                $request
            );
            Response::error(
                "Access denied. Your governance scope does not permit access to department '{$clean}'.",
                403,
                ['requested_department' => $clean, 'assigned_departments' => $allowed],
                'HACOS_DEPARTMENT_SCOPE_DENIED'
            );
        }
    }

    public static function assertCountryScope(array $ctx, string $countryCode, Database $db, Request $request): void
    {
        $clean = strtoupper(trim($countryCode));
        if ($clean === '' || $clean === '*') {
            return;
        }
        if (!empty($ctx['is_primary_superadmin'])) {
            return;
        }
        $allowedCountries = array_map('strtoupper', $ctx['scoped_countries'] ?? ['NG']);
        if (!empty($ctx['is_ceo'])) {
            $ceoScope = strtoupper((string)($ctx['ceo_country_scope'] ?? '*'));
            if ($ceoScope === '*' || $ceoScope === $clean) {
                return;
            }
            $allowedCountries = [$ceoScope];
        }
        if (in_array('*', $allowedCountries, true) || in_array($clean, $allowedCountries, true)) {
            return;
        }

        HacosFoundationService::appendAuditEvent(
            $db,
            $ctx['user'],
            'HACOS_COUNTRY_SCOPE_DENIED',
            'country',
            $clean,
            ['requested_country' => $clean, 'allowed_countries' => $allowedCountries],
            'denied',
            $request
        );
        Response::error(
            "Access denied. Your identity scope does not permit operations in country '{$clean}'.",
            403,
            ['requested_country' => $clean, 'allowed_countries' => $allowedCountries],
            'HACOS_COUNTRY_SCOPE_DENIED'
        );
    }

    public static function assertNotSelfEscalation(array $ctx, string $targetUserId, string $action, Database $db, Request $request): void
    {
        if ($targetUserId !== '' && $targetUserId === (string)($ctx['user_id'] ?? '') && empty($ctx['is_primary_superadmin'])) {
            HacosFoundationService::appendAuditEvent(
                $db,
                $ctx['user'],
                'HACOS_SELF_ESCALATION_BLOCKED',
                'identity_guard',
                $targetUserId,
                ['action' => $action, 'hacos_role' => $ctx['hacos_role']],
                'denied',
                $request
            );
            Response::error(
                'Security violation blocked: You cannot modify your own role or permission grants.',
                403,
                ['action' => $action],
                'SELF_ESCALATION_FORBIDDEN'
            );
        }
    }

    public static function getRoleRank(string $roleSlug): int
    {
        return self::ROLE_RANK[strtolower(trim($roleSlug))] ?? 50;
    }

    private static function resolveActiveCeoAppointment(Database $db, string $userId, string $countryCode): ?array
    {
        if ($userId === '') {
            return null;
        }
        try {
            $row = $db->fetchOne(
                'SELECT id, user_id, country_code, appointment_type, title, is_primary, status, effective_from, expires_at
                 FROM hacos_ceo_appointments
                 WHERE user_id = :uid
                   AND status = "active"
                   AND (expires_at IS NULL OR expires_at > NOW())
                   AND (country_code = "*" OR UPPER(country_code) = :cc)
                 ORDER BY is_primary DESC, CASE WHEN country_code = "*" THEN 0 ELSE 1 END ASC
                 LIMIT 1',
                ['uid' => $userId, 'cc' => strtoupper($countryCode)]
            );
            return $row ?: null;
        } catch (Throwable) {
            return null;
        }
    }

    private static function loadActiveRoleAssignments(Database $db, string $userId, string $countryCode): array
    {
        if ($userId === '') {
            return [];
        }
        try {
            return $db->fetchAll(
                'SELECT id, role_slug, country_code, department_code, status, expires_at
                 FROM hacos_user_role_assignments
                 WHERE user_id = :uid
                   AND status = "active"
                   AND (expires_at IS NULL OR expires_at > NOW())
                   AND (country_code = "*" OR UPPER(country_code) = :cc)',
                ['uid' => $userId, 'cc' => strtoupper($countryCode)]
            );
        } catch (Throwable) {
            return [];
        }
    }

    private static function loadActivePermissionOverrides(Database $db, string $userId, string $countryCode): array
    {
        if ($userId === '') {
            return [];
        }
        try {
            return $db->fetchAll(
                'SELECT id, permission_key, effect, country_code, department_code, status, expires_at
                 FROM hacos_user_permission_overrides
                 WHERE user_id = :uid
                   AND status = "active"
                   AND (expires_at IS NULL OR expires_at > NOW())
                   AND (country_code = "*" OR UPPER(country_code) = :cc)',
                ['uid' => $userId, 'cc' => strtoupper($countryCode)]
            );
        } catch (Throwable) {
            return [];
        }
    }

    private static function hasAnyHacosGrant(array $perms): bool
    {
        if (in_array('*', $perms, true) || in_array('hacos', $perms, true)) {
            return true;
        }
        foreach ($perms as $p) {
            if (str_starts_with($p, 'hacos.')) {
                return true;
            }
        }
        return false;
    }

    private static function resolveCanonicalHacosRole(string $platformRole, array $perms, array $roleOverrides): string
    {
        if ($platformRole === 'superadmin') {
            return 'ceo';
        }
        if (in_array('hacos.role.auditor', $perms, true) || in_array('auditor', $roleOverrides, true)) {
            return 'auditor';
        }
        if (in_array('hacos.role.chief_of_staff', $perms, true) || in_array('chief_of_staff', $roleOverrides, true)) {
            return 'chief_of_staff';
        }
        if (in_array('hacos.role.dept_head', $perms, true) || in_array('dept_head', $roleOverrides, true)) {
            return 'dept_head';
        }
        if (in_array('hacos.role.developer', $perms, true) || in_array('developer', $roleOverrides, true)) {
            return 'developer';
        }
        if (in_array('hacos.role.reviewer', $perms, true) || in_array('reviewer', $roleOverrides, true)) {
            return 'reviewer';
        }
        if ($platformRole === 'admin') {
            return 'admin';
        }
        if ($platformRole === 'manager') {
            return 'manager';
        }
        return 'reviewer';
    }

    /**
     * Load canonical non-CEO default permissions from hacos_employee_roles with safe built-in fallbacks.
     * Never grants CEO-locked permissions or AI interactive access.
     *
     * @param array<int, string> $roleSlugs
     * @return array<int, string>
     */
    private static function loadCanonicalRoleDefaultPermissions(Database $db, array $roleSlugs): array
    {
        $fallbackDefaults = [
            'chief_of_staff' => ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.audit.read', 'hacos.role.chief_of_staff', 'hacos.data.read'],
            'dept_head' => ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.role.dept_head', 'hacos.data.read'],
            'admin' => ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.data.read'],
            'manager' => ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.data.read'],
            'auditor' => ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.audit.read', 'hacos.role.auditor', 'hacos.data.read'],
            'developer' => ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.role.developer', 'hacos.data.read'],
            'reviewer' => ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.role.reviewer'],
        ];

        $perms = [];
        foreach (array_values(array_unique($roleSlugs)) as $slug) {
            $clean = strtolower(trim((string)$slug));
            if ($clean === '' || $clean === 'ceo' || $clean === 'ai_employee') {
                continue;
            }
            $loaded = false;
            try {
                $row = $db->fetchOne(
                    'SELECT default_permissions_json FROM hacos_employee_roles WHERE role_slug = :slug LIMIT 1',
                    ['slug' => $clean]
                );
                if ($row && !empty($row['default_permissions_json'])) {
                    $decoded = json_decode((string)$row['default_permissions_json'], true);
                    if (is_array($decoded) && !empty($decoded)) {
                        foreach ($decoded as $p) {
                            $ps = trim((string)$p);
                            if ($ps !== '' && !in_array($ps, self::CEO_LOCKED_PERMISSIONS, true)) {
                                $perms[] = $ps;
                            }
                        }
                        $loaded = true;
                    }
                }
            } catch (Throwable) {
            }
            if (!$loaded && isset($fallbackDefaults[$clean])) {
                foreach ($fallbackDefaults[$clean] as $p) {
                    $perms[] = $p;
                }
            }
        }
        return array_values(array_unique($perms));
    }
}
